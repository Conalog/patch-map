# Verification policy

Choose checks from changed behavior and resources. JavaScript uses Node 22 and
standalone commands in `packages/javascript/`; the
[implementation plan](../rebuild/IMPLEMENTATION-PLAN.md) and
[package documentation](../../packages/javascript/docs/README.md#evidence) identify
focused tests. The removed alpha TypeScript/PixiJS checks and root `js:*` commands
are not rebuild gates. Flutter checks remain in the
[development environment](flutter-package.md) and [runtime qualification](flutter-runtime/coverage.md).

For documentation-only changes, review affected owners and run
`npm run verify:docs` from the repository root, followed by `git diff --check`.
The documentation gate checks current links, source paths and page budgets.
Shared or Flutter tooling changes retain their applicable focused checks.

## Performance

- Treat user-visible performance as an invariant, measuring when a hot path changes
  or concrete evidence shows scaling risk. Start with correctness checks.
- Hold environment, workload, warmup, sampling and concurrency constant between
  baseline and candidate. Use the current JavaScript benchmark commands and
  protocol linked from the implementation plan, or Flutter's owning runtime runner.
- Report absolute milliseconds before percentages. A one-off 1–2 ms delta within
  noise is neutral; repeated comparable regressions that miss a frame, delay input
  or create a long task are material. Small repeated costs can compound.
- Preserve submitted-frame correctness and final values when comparing speed.
  A command smoke check demonstrates execution, not performance qualification.
- Store current-run evidence under ignored artifact paths, together with source,
  input and environment identity. Historical results do not qualify changed code.

## Preserved shared and Flutter release checks

The following routing describes retained tooling and historical npm qualification.
It does not establish build, declarations, package or release readiness for the
private JavaScript rebuild. See [release operations](releases.md).

## Documentation and package boundaries

- JavaScript local behavior, commands and qualification limits live in the
  [package documentation](../../packages/javascript/docs/README.md). Flutter consumer
  API usage lives in its [package README](../../packages/flutter/README.md);
  runtime contracts and qualification belong to the [runtime owner](flutter-runtime/README.md).
- Internal ownership and gate routing live under `docs/engineering/` and are not
  published in the package.
- JavaScript package/configuration/docs inputs select npm checks without Flutter
  SDK or native hosts. Shared assets use `verification/assets/catalog.mjs` consumer
  ownership: native TTF/provenance select Flutter; SVG/WOFF2/license select both.
  Asset verifier changes and unknown inputs retain both gates. Actual shared
  contracts also retain both gates. Mixed changes use the union of affected gates.
- Immutable lock comparisons include each workspace's dependency declarations and
  resolved transitive records. JavaScript closure changes select npm and contract
  checks; verifier closure changes select both packages. Understood version-only
  metadata retains independent routing. Invalid identity, unresolved dependencies,
  unreadable inputs and unclassified lock changes fail closed to broad checks.
- Classification and the shared planner check repository release configuration;
  npm and Dart gates/publishers check their own consumer readiness. Dart artifact
  jobs install only the verifier workspace with scripts disabled and defer pair
  compatibility to required native/shared publication qualification. Shared CI
  tooling and TypeScript API inventory retain the full npm install. Workspace
  selection limits installed packages, but npm still validates the shared lock
  and manifests; it does not isolate malformed global npm metadata.
- npm artifact audit covers its workspace build/runtime closure; shared contract
  CI separately audits the full repository lock, including private release tools.
- Repository tooling (typecheck, lint and tests) runs once in the shared contract
  job when selected, otherwise in the JavaScript core job. JavaScript static
  checks remain in the core job regardless of shared contract routing.
- Planner unit fixtures own their package versions, changelogs and release
  history; they must not inherit mutable publication artifacts from the current
  checkout. `node --test verification/release-inputs.test.mjs` runs the release
  suites in temporary input sandboxes for unreleased, independent JS/Dart,
  later Dart, beta and stable metadata. The normal tooling gate includes these
  witnesses and requires the nested suites to actually execute.
- Selected Flutter verification and Android/iOS host builds start independently
  after classification. Each prepares its own SDK, assets and dependencies; the
  final `CI` aggregate waits for both and requires both to succeed. This reduces
  dependency waiting on successful runs, but host builds may consume runner time
  even when Flutter verification fails.
- Routers link to one owner instead of copying contracts.
- For the private JavaScript rebuild, run `npm run test:package` in
  `packages/javascript/` to check the installed ESM tarball and declarations.
  Release qualification remains pending.
- Tests, source, engineering docs, performance tooling, verification code, and
  generated artifacts must not enter the published tarball.
