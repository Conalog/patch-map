# Rebuild branch: current authority

The old alpha JavaScript implementation was removed in preparation commit
`c9f0a65c1`. A local Three.js WebGL2/WebGPU viewer and v1 document reader now exist in
`packages/javascript`; it is not the completed performance-qualified library.

For new JavaScript work, read in this order:
1. `docs/rebuild/SPEC.md`, `docs/rebuild/STORAGE-V1.md` and `docs/rebuild/DECISIONS.md`: agreed requirements, stored document and reversals.
2. `docs/rebuild/STATUS.md`: current state, limits and next work.
3. `docs/rebuild/IMPLEMENTATION-PLAN.md`: ownership and change-flow plan.
4. `packages/javascript/docs/README.md`: actually implemented local APIs and tests.
The original conversation excerpts are evidence, not newer implementation commands.

The routing below applies to the current JavaScript implementation and preserved
Flutter/shared work; it must not restore alpha APIs.
Use Node 22 and the standalone JavaScript package commands. Root `js:*` and
combined historical release/CI checks are not qualification gates for this slice.
Preserve Flutter/shared assets, the original fixture and lab results.

---

# PatchMap agent instructions

## Bootstrap and documentation routing

- Use Node.js 22 for repository work (`nvm use`) and npm for project commands.
- Read this file, then choose one documentation router. For JavaScript behavior,
  usage, integration, or compatibility, start at
  `packages/javascript/docs/README.md`. Flutter
  consumer setup starts at `packages/flutter/README.md`. For implementation,
  refactoring, testing, architecture, or
  performance work, start at `docs/engineering/README.md`; its system map routes
  to the current JavaScript implementation plan or Flutter runtime owner.
- Do not scan all of `docs/**` or `packages/javascript/src/**` first. Expand from the selected owner
  only when it links to another authority or evidence shows cross-owner impact.
  Routers locate owners; they do not duplicate feature contracts.
- Read the owning source before its callers. Extend an existing authority or
  coordinator instead of creating a parallel state, publication, frame, or
  cleanup path.
- JavaScript behavior and local API shapes are documented in
  `packages/javascript/docs/README.md`; shipped declarations and package
  qualification are unfinished. Flutter's
  implemented, unreleased API is documented in `packages/flutter/README.md`;
  runtime contracts and qualification live in `docs/engineering/flutter-runtime/`.
  Engineering ownership and verification policy live under `docs/engineering/`.
- When code and documentation disagree, do not assume code is correct. Decide
  whether the drift is in the document, the implementation, or an unresolved
  product decision before changing either side.
- When a documented public contract changes, update its owning page in the
  same change.

## Package ownership

- The root and `verification/` are private npm workspaces. JavaScript source,
  tests, examples and performance tools are relative to `packages/javascript/`.
- Run JavaScript commands in `packages/javascript/`; root has no `js:*` scripts.
  Flutter environment is owned by `docs/engineering/flutter-package.md`;
  independent npm and Dart releases are owned by `docs/engineering/releases.md`.
- Shared contract definitions never substitute for executed cross-runtime or
  Android/iOS qualification. The first Dart release qualifies the Flutter renderer.

## Keep changes focused

- Preserve unrelated worktree changes and remove code made obsolete by the
  change. Do not retain old paths, branch-specific guidance, migration aliases,
  or compatibility layers without a current product requirement. Before the first
  Three.js release, apply [D40](docs/rebuild/DECISIONS.md) to schema and API changes.
  Update local callers and fixtures together. Pixi blueprints enter through the explicit converter.
- Production code must not import tests, verification or performance tooling.
  Keep renderer dependencies within the boundaries in
  `docs/engineering/architecture.md`.
- Consult repository code and documentation first. Use current official
  external documentation when a dependency or platform fact must be verified;
  do not impose a blanket external-reference restriction.

## Verify by changed risk

- Follow `docs/engineering/verification.md`. During implementation, run the
  smallest focused test owned by the changed boundary.
- Add typecheck, lint, build, package, browser, memory, or performance checks
  only when the changed risk calls for them. Do not repeatedly run `npm test`,
  the full unit suite, the full benchmark matrix, or release verification for
  a narrow change; pull-request CI owns broad validation.
- Treat user-visible performance as an invariant. Avoid adding repeated
  traversal, allocation, readback, listener, timer, ticker, RAF, or retained
  resources on hot paths. When a hot path changes, use the matching project
  runner and the materiality rules in `docs/engineering/verification.md`.

## Git and review

- Commit each completed, reviewable work unit without waiting for a separate
  request, unless the user explicitly asks not to commit. A unit is complete
  only after its implementation, related tests or documentation, and targeted
  verification are finished.
- Do not commit work in progress, partial iterations, unresolved failures, or
  an intent that is still being edited. A larger request may continue, but
  commit a category only when that category is independently complete.
- Split independent intents into separate commits. Push, open or merge a PR,
  publish, or modify a release only when explicitly requested.
- Use `type: summary` commit messages consistent with repository history and
  keep one intent per commit.
- For large refactors or pre-PR reviews, request an independent subagent review
  of architecture, regression risk, and performance evidence before finishing.
