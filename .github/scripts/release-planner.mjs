import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { assetConsumerPaths } from '../../verification/assets/catalog.mjs';
import { isContractInput } from '../../verification/conformance/inputs.mjs';
import { dependencyGraph } from '../../verification/dependencies/closure.mjs';
import { assetCatalogPath, assetPreparationPath, flutterAssetTargets } from './release-assets.mjs';
import { parseVersion, pubspecField } from './release-metadata.mjs';

const require = createRequire(new URL('../../verification/package.json', import.meta.url));
const { GitHub, Manifest } = require('release-please');
const { DuplicateReleaseError, FileNotFoundError } = require('release-please/build/src/errors/index.js');
const { ManifestPlugin } = require('release-please/build/src/plugin.js');
const { TagName } = require('release-please/build/src/util/tag-name.js');
const { BranchName } = require('release-please/build/src/util/branch-name.js');
const { parseDocument, isScalar } = require('yaml');
const jsPath = 'packages/javascript';
const dartPath = 'packages/flutter';
const packagePaths = [jsPath, dartPath];
const legacyVersion = '1.0.0-alpha.9';
const legacyTag = `v${legacyVersion}`;
const legacySha = '6986c632a47d3443ff17903c416291dfe4120340';

function releaseConsumerPaths(path) {
  // Flutter preparation copies declared assets byte for byte. Its tooling can
  // change without changing the inputs or output paths of the shipped package.
  if (path === assetCatalogPath || path === assetPreparationPath) return [jsPath];
  const assetConsumers = assetConsumerPaths(path);
  if (assetConsumers.length > 0) return assetConsumers;
  if (isContractInput(path)) return packagePaths;
  return [];
}

function jsWorkspaceGraph(lock) {
  const records = lock?.packages;
  const workspaces = records?.['']?.workspaces;
  // Older commits owned JavaScript dependencies in the root lock. In the split
  // layout the standalone lock is already covered by package-local routing.
  if (lock?.lockfileVersion === 3 && Array.isArray(workspaces) &&
    workspaces.includes('verification') && !workspaces.includes(jsPath) &&
    Object.hasOwn(records, 'verification') && !Object.hasOwn(records, jsPath)) return undefined;
  return dependencyGraph(lock, jsPath);
}

export function localCommitChanges(sha, cwd = process.cwd()) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
  try {
    const [, parent] = git('rev-list', '--parents', '-n', '1', sha).trim().split(' ');
    const revisions = parent ? [parent, sha] : [sha];
    // Compare the resulting tree only with the branch's prior state.
    // Treat renames as deletion plus addition so both owners see the change.
    const files = git('diff-tree', '--root', '-r', '--no-commit-id',
      '--name-only', '--no-renames', '-z', ...revisions, '--').split('\0').filter(Boolean);
    return { files, parent };
  } catch {
    // The branch may have advanced since checkout. Read the immutable SHA from GitHub.
    return undefined;
  }
}

function commitChangesReader(github, readLocal) {
  const cache = new Map();
  return async (sha) => {
    if (cache.has(sha)) return cache.get(sha);
    if (!/^[a-f0-9]{40}$/u.test(sha)) throw new Error(`Invalid release history commit: ${sha}`);
    let changes = readLocal?.(sha);
    if (!changes) {
      const { octokit } = github.getGitHubApi();
      const files = new Set();
      let count = 0;
      let parent;
      let seen = false;
      for await (const { data } of octokit.paginate.iterator('GET /repos/{owner}/{repo}/commits/{ref}', {
        ...github.repository, ref: sha, per_page: 100,
      })) {
        if (data.sha !== sha || !Array.isArray(data.parents) || !Array.isArray(data.files)) {
          throw new Error(`Incomplete GitHub file list for ${sha}`);
        }
        if (!seen) parent = data.parents[0]?.sha;
        seen = true;
        for (const file of data.files) {
          if (!file.filename || (file.status === 'renamed' && !file.previous_filename)) {
            throw new Error(`Incomplete GitHub file entry for ${sha}`);
          }
          files.add(file.filename);
          if (file.status === 'renamed') files.add(file.previous_filename);
          count++;
        }
      }
      if (!seen || count >= 3000) throw new Error(`GitHub file list may be incomplete for ${sha}`);
      changes = { files: [...files], parent };
    }
    cache.set(sha, changes);
    return changes;
  };
}

// CommitSplit already owns package-local paths. Only project shared product
// assets/contracts onto their consumers; tooling and CI impact is not release ownership.
// This changes planner input only; GitHub files and commit history stay intact.
function withReleaseConsumers(github, packagePath, readChanges) {
  const lockReads = new Map();
  const flutterAssets = new Map();
  function readLock(ref) {
    if (!lockReads.has(ref)) lockReads.set(ref, github.getFileJson('package-lock.json', ref));
    return lockReads.get(ref);
  }
  function readFlutterAssets(ref) {
    if (!flutterAssets.has(ref)) {
      flutterAssets.set(ref, github.getFileContentsOnBranch(assetCatalogPath, ref).then(
        ({ parsedContent }) => flutterAssetTargets(parsedContent),
        error => {
          if (error instanceof FileNotFoundError) return undefined;
          throw error;
        },
      ));
    }
    return flutterAssets.get(ref);
  }
  return new Proxy(github, {
    get(target, key) {
      if (key === 'getFileJson' && packagePath) return async (path, ref) => {
        const content = await target.getFileJson(path, ref);
        if (path !== '.release-please-manifest.json') return content;
        return Object.hasOwn(content, packagePath) ? { [packagePath]: content[packagePath] } : {};
      };
      if (key === 'pullRequestIterator' && packagePath) return async function* (...args) {
        const component = packagePath === jsPath ? 'js' : 'dart';
        for await (const pr of target.pullRequestIterator(...args)) {
          if (BranchName.parse(pr.headBranchName)?.getComponent() === component) yield pr;
        }
      };
      if (key === 'mergeCommitIterator') return async function* (...args) {
        // The SDK's GraphQL history omits old rename paths. Read full immutable
        // commit changes here instead of requesting the SDK's lossy backfill.
        for await (const commit of target.mergeCommitIterator(args[0], { ...args[1], backfillFiles: false })) {
          // The single-package bootstrap lock has no peer workspace records.
          // Yield the boundary untouched so release-please can stop at its SHA.
          if (commit.sha === legacySha) { yield commit; continue; }
          const { files, parent } = await readChanges(commit.sha);
          const consumers = new Set();
          for (const file of files) {
            for (const path of releaseConsumerPaths(file)) consumers.add(path);
          }
          if (packagePath !== jsPath && files.includes(assetCatalogPath)) {
            try {
              const [before, after] = await Promise.all([
                parent ? readFlutterAssets(parent) : undefined, readFlutterAssets(commit.sha),
              ]);
              if (before === undefined && after === undefined) throw new Error('Missing catalog on both revisions');
              if (!isDeepStrictEqual(before, after)) consumers.add(dartPath);
            } catch (cause) {
              throw new Error(`Cannot resolve Flutter asset targets for ${commit.sha}: ${cause.message}`, { cause });
            }
          }
          if (packagePath !== dartPath && files.includes('package-lock.json') && !files.some((file) => file.startsWith(`${jsPath}/`))) {
            // Read immutable first-parent bytes, not the current branch lock.
            // Missing/unresolvable inputs abort planning rather than omit a fix.
            try {
              if (!parent) throw new Error('Missing lockfile parent');
              const [before, after] = await Promise.all([readLock(parent), readLock(commit.sha)]);
              if (!isDeepStrictEqual(jsWorkspaceGraph(before), jsWorkspaceGraph(after))) consumers.add(jsPath);
            } catch (cause) {
              throw new Error(`Cannot resolve JS lock ownership for ${commit.sha}: ${cause.message}`, { cause });
            }
          }
          yield {
            ...commit,
            files: [...new Set([...files, ...[...consumers].map((path) => `${path}/CHANGELOG.md`)])],
          };
        }
      };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

class IndependentManifest extends Manifest {
  async createReleasesForPullRequest(releases, pullRequest) {
    const created = [];
    for (const release of releases) {
      try {
        created.push(await this.createRelease(release, pullRequest));
      } catch (cause) {
        if (!(cause instanceof DuplicateReleaseError)) throw cause;
        const tag = release.tag.toString();
        const { repos } = this.github.getGitHubApi().octokit;
        const [{ data: existing }, { data: target }] = await Promise.all([
          repos.getReleaseByTag({ ...this.repository, tag }),
          repos.getCommit({ ...this.repository, ref: `refs/tags/${tag}` }),
        ]);
        if (existing.tag_name !== tag || existing.draft || target.sha !== release.sha) {
          throw new Error(`Existing release ${tag} does not match merged PR #${pullRequest.number}`, { cause });
        }
      }
    }
    if (created.length > 0) {
      const list = created.map(({ tagName, url }) => `- [${tagName}](${url})`).join('\n');
      await this.github.commentOnIssue(`🤖 Created releases:\n\n${list}\n\n:sunflower:`, pullRequest.number);
    }
    // Leave pending in place if adding the tagged label fails, so the next run can recover.
    await this.github.addIssueLabels(this.releaseLabels, pullRequest.number);
    await this.github.removeIssueLabels(this.labels, pullRequest.number);
    return created;
  }

  async maybeUpdateExistingPullRequest(existing, candidate) {
    if (existing.body !== candidate.body.toString()) return super.maybeUpdateExistingPullRequest(existing, candidate);
    // The pinned SDK's PR.sha is GitHub's test-merge SHA, not the branch head.
    const repos = this.github.getGitHubApi().octokit.repos;
    const { data: head } = await repos.getBranch({ ...this.repository, branch: existing.headBranchName });
    const headSha = head.commit.sha;
    const { data } = await repos.compareCommitsWithBasehead({
      ...this.repository, basehead: `${this.targetBranch}...${headSha}`,
    });
    // Rebuild from the current base after a peer merge even when notes match.
    // This preserves the peer's manifest entry and satisfies latest-base gates.
    if (data.behind_by > 0) return this.updateExistingPullRequest(existing, candidate);
    const changes = await this.github.buildChangeSet(candidate.updates, this.targetBranch);
    for (const [path, change] of changes) {
      const current = await this.github.getFileContentsOnBranch(path, headSha);
      if (current.parsedContent !== change.content) return this.updateExistingPullRequest(existing, candidate);
    }
    return undefined;
  }
}

// Preserve the actual historical boundary and compare URL without creating aliases
// or rewriting published tags. Inactive after the first js-prefixed release.
class LegacyJsBoundary extends ManifestPlugin {
  async preconfigure(strategies, commits, releases) {
    if (releases[jsPath]?.sha) return strategies;
    let previous;
    for await (const release of this.github.releaseIterator()) {
      if (release.tagName === legacyTag) { previous = release; break; }
    }
    if (previous?.sha !== legacySha) throw new Error(`Missing or mismatched historical release ${legacyTag}`);
    const allowed = new Set();
    let found = false;
    for await (const commit of this.github.mergeCommitIterator(this.targetBranch)) {
      if (commit.sha === previous.sha) { found = true; break; }
      allowed.add(commit.sha);
    }
    if (!found) throw new Error(`${legacyTag} is outside the release branch history`);
    commits[jsPath] = (commits[jsPath] ?? []).filter((commit) => allowed.has(commit.sha));
    releases[jsPath] = { tag: TagName.parse(legacyTag), sha: previous.sha, notes: previous.notes ?? '' };
    return strategies;
  }
}

// The pinned Dart updater mistakes prerelease suffixes for app build numbers.
// A published package must use the planner's version without an extra suffix.
class DartPackageVersion extends ManifestPlugin {
  async run(candidates) {
    for (const { path, pullRequest } of candidates) {
      if (this.repositoryConfig[path]?.releaseType !== 'dart') continue;
      const version = pullRequest.version?.toString();
      const pubspecUpdate = pullRequest.updates.find((update) => update.path === `${path}/pubspec.yaml`);
      if (!version || !pubspecUpdate) throw new Error(`Missing Dart version update for ${path}`);
      parseVersion(version);
      pubspecUpdate.updater = {
        updateContent(content) {
          pubspecField(content, 'version');
          return content.replace(/^version: [^\r\n]+/mu, `version: ${version}`);
        },
      };
      pullRequest.updates.push({
        path: `${path}/example/pubspec.lock`,
        createIfMissing: false,
        updater: {
          updateContent(content) {
            const lock = parseDocument(content);
            const entry = ['packages', 'conalog_patch_map'];
            const scalar = lock.getIn([...entry, 'version'], true);
            if (lock.errors.length || lock.getIn([...entry, 'source']) !== 'path' ||
              lock.getIn([...entry, 'description', 'path']) !== '..' || !isScalar(scalar) || typeof scalar.value !== 'string') {
              throw new Error('Example lock must resolve conalog_patch_map from its package directory');
            }
            parseVersion(scalar.value);
            if (scalar.value === version) return content;
            const [start, end] = scalar.range;
            return `${content.slice(0, start)}${JSON.stringify(version)}${content.slice(end)}`;
          },
        },
      });
    }
    return candidates;
  }
}

export async function createReleaseManifest(github, branch = 'release/1.0', packagePath, readChanges = commitChangesReader(github)) {
  if (packagePath !== undefined && !packagePaths.includes(packagePath)) throw new Error('Unknown release package');
  github = withReleaseConsumers(github, packagePath, readChanges);
  const parsed = await Manifest.fromManifest(github, branch, undefined, undefined, {}, packagePath);
  const manifest = new IndependentManifest(github, branch, parsed.repositoryConfig, parsed.releasedVersions, { ...parsed, plugins: [] });
  manifest.plugins = parsed.plugins;
  if (manifest.repositoryConfig[jsPath] && manifest.releasedVersions[jsPath]?.toString() === legacyVersion) {
    manifest.plugins.unshift(new LegacyJsBoundary(github, branch, manifest.repositoryConfig));
  }
  manifest.plugins.push(new DartPackageVersion(github, branch, manifest.repositoryConfig));
  return manifest;
}

export async function runIndependentReleases(github, branch = 'release/1.0', readChanges = commitChangesReader(github)) {
  const failures = [];
  for (const path of packagePaths) {
    try {
      if (path === jsPath && (await github.getFileJson(`${jsPath}/package.json`, branch)).private === true) continue;
      const manifest = await createReleaseManifest(github, branch, path, readChanges);
      await manifest.createReleases();
      await manifest.createPullRequests();
    } catch (cause) {
      failures.push(new Error(`${path}: release planning failed`, { cause }));
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Independent release failures (other package attempts completed)');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.RELEASE_TOKEN) throw new Error('RELEASE_TOKEN is required');
  if (process.env.GITHUB_REPOSITORY !== 'Conalog/patch-map') throw new Error('Unexpected release repository');
  const github = await GitHub.create({ owner: 'Conalog', repo: 'patch-map', token: process.env.RELEASE_TOKEN });
  const shallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { encoding: 'utf8' }).trim() === 'true';
  await runIndependentReleases(github, undefined, commitChangesReader(github, shallow ? undefined : localCommitChanges));
}
