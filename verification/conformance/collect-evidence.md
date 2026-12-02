# Collecting finite conformance evidence

`collect-evidence.mjs` joins already executed reports. It does not run the SDK or
convert static mappings directly into passed results. Its output is accepted
only after the `qualify` gate succeeds, including its foundation-stage refusal.

Every API ID needs a reviewed binding with no pending assertions, a successful
analyzer selecting its actual public probe path, and exact file/test or fixture
command observations in both runtimes. Every semantic requirement needs actual
named witnesses in both runtimes. Failed tests or incomplete reports reject the
collection. An unreferenced opt-in skipped test is retained as skipped; a skipped
test can never serve as a witness. Supplementary machine reports are listed in
chronological order; the latest record for an exact file/full test name wins.

The native public runtime exists, but the shared conformance comparison runner
and complete Dart API bindings remain pending. Implement and verify those
producers before supplying their reports. Stored fixtures are targets; the
manifest's foundation stage still blocks qualification. Bounded runtime tests
and CI success do not remove that block; see [delivery coverage](../../docs/engineering/flutter-runtime/coverage.md).

Create a source snapshot after sources have stabilized:

```sh
node verification/conformance/collect-evidence.mjs --snapshot .artifacts/flutter/evidence-source.json
node verification/conformance/collect-evidence.mjs .artifacts/flutter/evidence-inputs.json .artifacts/flutter/qualified-evidence.json
```

Snapshot revision 2 retains the complete pair identity plus `npm`, `dart`,
`native`, `android` and `ios` stamps. Receipts may specify `sourceScope` and its
matching `sourceFingerprint`; omitted scope means the complete pair. A collector
accepts only its expected runtime/platform scope (or complete pair/native scope).
Unrelated JS changes can reuse native receipts; changed native inputs, producers,
actual contracts and prepared bytes still invalidate them. Pair qualification
always rechecks current contracts and both exact installed artifacts. Markdown
under `conformance/` does not change the executable contract digest.

The npm stamp uses the standalone JavaScript lock dependency closure. The Dart
stamp uses the verifier closure in the repository lock. Dart release preparation
captures the Dart scope.

The source snapshot covers production, tests/probes, owning docs, native fixture
and integration producers, and installed-consumer tooling. A snapshot captured
after execution is current-state verification; mark `sourceSnapshotPhase` as
`after-run-verification`. Never label it a historical pre-run capture. Native
artifacts additionally reference the actual retained build-source snapshot,
revision, successful driver log, report path and artifact receipt. If a producer
was omitted from the original snapshot, a separately labelled later verification
records its hash and the operator's unchanged-source confirmation. The old
snapshot remains intact.

Canonical assets and preparation tooling are part of source identity; ignored
package-local copies are not. Before native execution, prepare assets and retain
their actual build-input hashes with the native snapshot command:

```sh
node verification/assets/prepare.mjs flutter
node verification/conformance/collect-evidence.mjs --native-snapshot .artifacts/flutter/native-build-source.json ios
```

Snapshots also bind Flutter SDK metadata, package/example manifests and resolved
locks, and Android/iOS host sources and build settings. Native host inventory uses
Git's tracked files and non-ignored new files; ignored generated SDK files and
build caches are excluded. Run collection from the repository root. Native receipts must include
the selected platform inputs as well as prepared assets, and reject missing or
changed bytes. Omit the final platform argument only to bind both native hosts.
Native snapshots expose `sourceScope` and `sourceFingerprint` for the command
receipt; their separate `fingerprint` also covers the prepared-file inventory.

This command verifies prepared bytes without repairing them. The collector
requires both canonical inputs and matching prepared asset hashes in the native
build receipt, rejecting omitted or stale copies. Retain the snapshot with the
build revision and binary receipt; a later snapshot cannot establish historical
build inputs.

An input config uses this structure (all `path` references also require a real
`sha256`; every command receipt has actual `exitCode: 0`, the current reviewed
`sourceFingerprint` for its scope and current `contractFingerprint`):

```json
{
  "schemaRevision": "patch-map-evidence-inputs/1",
  "contractFingerprint": "<current contract SHA>",
  "sourceSnapshotPhase": "after-run-verification",
  "sourceSnapshot": {"path": ".artifacts/flutter/evidence-source.json", "sha256": "<SHA>"},
  "bindings": ["conformance/api-bindings/assets.json", "conformance/api-bindings/engine.json", "conformance/api-bindings/host.json", "conformance/api-bindings/model.json"],
  "unit": {"npm": [{"report": {"path": "<Vitest JSON>", "sha256": "<SHA>"}}], "dart": [{"report": {"path": "<Dart JSONL>", "sha256": "<SHA>"}}]},
  "analyzers": [{"command": ["flutter", "analyze", "--no-pub", "lib", "test"], "workingDirectory": "packages/flutter", "probes": ["<exact probe paths>"], "log": {"path": "<analyzer log>", "sha256": "<SHA>"}}],
  "traces": {"npm": {"report": {"path": "<npm public JSON>", "sha256": "<SHA>"}}, "dart": {"report": {"path": "<Dart public JSON>", "sha256": "<SHA>"}}},
  "oracles": [{"id": "model", "report": {"path": "<npm model JSON>", "sha256": "<SHA>"}, "expected": "conformance/model/expected.json", "cases": "conformance/model/cases.json", "runner": {"file": "verification/conformance/run-model.mjs", "test": "compareObservations(observations,expected"}}],
  "installed": {"npm": {"report": {"path": "<package-consumer.json>", "sha256": "<SHA>"}, "artifact": {"path": "<tgz>", "sha256": "<SHA>"}}, "dart": {"report": {"path": "<installed Dart report.json>", "sha256": "<SHA>"}, "artifact": {"path": "<tar.gz>", "sha256": "<SHA>"}}},
  "platforms": {"android": {"report": {"path": "<native report>", "sha256": "<SHA>"}, "artifact": {"path": "<APK>", "sha256": "<SHA>"}, "artifactReceipt": {"path": "<artifact receipt>", "sha256": "<SHA>"}, "log": {"path": "<driver log>", "sha256": "<SHA>"}, "sourceSnapshot": {"path": "<original native build snapshot>", "sha256": "<SHA>"}, "revision": "<actual build revision>", "assertions": {"rendering": ["<exact observed assertion>"]}}}
}
```

The abbreviated example is intentionally not runnable: add the successful
receipt fields, the required `text` oracle, `ios` platform, and each platform's
`input`, `lifecycle`, `assets`, `accessibility` and `capture` assertion references.
Each category must reference strings present in the actual native report.
Hashes, driver-log report paths and preserved binary identities are checked;
the tool does not require an impossible binary self-hash.

The qualified envelope records the finite assertion scope and original inputs.
It does not claim exhaustive input-space or pixel-identical rendering proof.
Any source/contract/report drift requires review and fresh affected evidence.
