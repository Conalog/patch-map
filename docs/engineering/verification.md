# Verification policy

Choose checks from changed behavior and resources. JavaScript uses Node 22 and
standalone commands in `packages/javascript/`. The
[JavaScript runtime guide](javascript-runtime.md) and
[package documentation](../../packages/javascript/docs/README.md#evidence) identify
focused tests. Flutter checks are documented in the
[development environment](flutter-package.md) and [runtime qualification](flutter-runtime/coverage.md).

For documentation-only changes, review affected owners and run
`npm run verify:docs` from the repository root, followed by `git diff --check`.
The documentation gate checks current links, source paths and page budgets.
Shared or Flutter tooling changes retain their applicable focused checks.

## Performance

- Treat user-visible performance as an invariant, measuring when a hot path changes
  or concrete evidence shows scaling risk. Start with correctness checks.
- Hold environment, workload, warmup, sampling and concurrency constant between
  baseline and candidate. For JavaScript, exercise the viewer through its public
  update and camera APIs using the same document, assets, viewport and backend.
  Keep pixel readback off the timed path. For Flutter, use the owning runtime runner.
- Report absolute milliseconds before percentages. A one-off 1–2 ms delta within
  noise is neutral; repeated comparable regressions that miss a frame, delay input
  or create a long task are material. Small repeated costs can compound.
- Preserve submitted-frame correctness and final values when comparing speed.
  A command smoke check demonstrates execution, not performance qualification.
- Store current-run evidence under ignored artifact paths, together with source,
  input and environment identity. Record callback timing, draw submission and
  resource usage separately. Historical workloads and their limits are available
  in the [Three.js release snapshot](https://github.com/Conalog/patch-map/blob/5e79697f820f6b6a3a42a425d48ff91a6bcb4cbc/docs/rebuild/STATUS.md#실험에서-얻은-근거와-한계).

## Pull-request CI and release isolation

The required `CI` status aggregates change classification, the standalone
JavaScript package gate, shared tooling, selected Flutter checks and native host
builds. In `packages/javascript/`, CI installs its own lockfile with scripts disabled,
audits dependencies, runs `npm test`, then `npm run test:package`. The installed tarball is checked with
strict NodeNext and Bundler consumers, Node execution and Chrome WebGL2. Linux
uses SwiftShader. Hardware WebGPU, long-running memory and performance budgets
require their own measurements.

Repository readiness checks the private verifier workspace and retained Dart
commands. Dart release readiness remains independent of JavaScript metadata.
The npm tag workflow tests and audits the exact tarball before publishing it.
Release tooling tests use their own publication fixtures. See
[release operations](releases.md).

## Documentation and package boundaries

- JavaScript behavior, commands and qualification limits live in the
  [package documentation](../../packages/javascript/docs/README.md). Flutter consumer
  API usage lives in its [package README](../../packages/flutter/README.md);
  runtime contracts and qualification belong to the [runtime owner](flutter-runtime/README.md).
- Internal ownership and gate routing live under `docs/engineering/` and are not
  published in the package.
- JavaScript package/configuration/docs inputs select npm checks without Flutter
  SDK or native hosts. Shared assets use `verification/assets/catalog.mjs` consumer
  ownership. Bundled Flutter SVGs, native TTF and its provenance select Flutter.
  WOFF2 and its license select both packages.
  Asset verifier changes and unknown inputs retain both gates. Actual shared
  contracts also retain both gates. Mixed changes use the union of affected gates.
- The standalone JavaScript lock selects package and shared tooling checks.
  Root/verifier lock changes and unknown repository inputs retain both package
  gates; mixed changes use the union. Invalid identity or unreadable release
  metadata fails closed. Dart artifact jobs install only the verifier workspace
  with scripts disabled and keep native/shared publication qualification.
- Shared tooling runs typecheck, lint, tests, documentation verification and a
  repository lock audit. It runs once in the shared job when selected, otherwise
  tooling and documentation run in the JavaScript job. JavaScript dependencies
  are installed independently from the root verifier lock.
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
- For the JavaScript SDK, run `npm run test:package` in
  `packages/javascript/` to check the installed ESM tarball and declarations.
- Tests, source, engineering docs, performance tooling, verification code, and
  generated artifacts must not enter the published tarball.
