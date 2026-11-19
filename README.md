# PatchMap renderer rebuild workspace

This branch starts from `release/1.0` at `3ec7687feb00c9dafb0437683fdcd4c721e85d33`.
The previous JavaScript package (`1.0.0-alpha.12`) has been removed to prepare
for a new Three.js-based renderer. The private Three.js PoC in `packages/javascript` reads v1 documents and renders
layout and connection-tree views with WebGL2 or WebGPU.
The original implementation remains available in the base branch and Git history.

- `packages/flutter/`: preserved unchanged (`conalog_patch_map` alpha.3).
- `shared/`: preserved shared icons, fonts and other Flutter inputs.
- `verification/`, `conformance/`, `.github/`, `docs/engineering/`: retained
  shared/Flutter tooling and historical contracts. JavaScript and cross-runtime
  references describe the old implementation, not a contract for the rebuild.
- `packages/javascript/`: the new private local viewer slice, with its own package
  commands and focused checks. The preserved `tests/fixtures/large-grid-scene.json`
  remains at its original path for unchanged Flutter tests.
- `docs/rebuild/`: current authority for new JS work. Start with [SPEC](docs/rebuild/SPEC.md), [v1 storage contract](docs/rebuild/STORAGE-V1.md), [STATUS](docs/rebuild/STATUS.md), then [implementation plan](docs/rebuild/IMPLEMENTATION-PLAN.md) and [actual local APIs/tests](packages/javascript/docs/README.md). Draft fields are not final API contracts.

Use Node.js 22. `npm ci` installs the retained private verification workspace.
`npm run assets:prepare` prepares Flutter assets only. Flutter package source and
its package-local configuration were not changed by this preparation commit.

The inherited combined documentation checks, release planners and CI workflows
still assume both packages exist. They are not a passing validation or publication
path for this temporary scaffold; rework them for the replacement package
before using this branch for releases or merging it. No workflow has
been deployed or run remotely by this change.

The shared evidence helper was moved out of the deleted JS package into
`verification/conformance/legacy-js-package-evidence.mjs` to preserve shared
tooling imports. This does not retain the old renderer.

Flutter's preserved `generate_relation_reference.cjs` references deleted JS geometry
source and cannot regenerate its fixture here; the existing reference JSON remains
unchanged. Revisit its generator when the replacement geometry is implemented.

Existing lab experiments, other worktrees, and release branches are untouched.
