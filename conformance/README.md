# Shared behavior targets

This directory owns language-neutral inputs and required behavior targets.
The preserved Pixi declaration identities are recorded in `public-api.json`.
The [JavaScript API docs](../packages/javascript/docs/README.md) remain the current
JavaScript meaning authority; these targets do not establish Flutter support.

`manifest.json` retains `implementationStatus: foundation` as a qualification
block. The [Flutter runtime](../docs/engineering/flutter-runtime/README.md) is
implemented with bounded tests and platform smoke evidence; that does not complete
this manifest's API bindings, named cross-runtime witnesses or native requirements.
Fixtures, reviewed expected observations and codec payloads are target inputs,
not execution reports or support claims. Collection of executed reports belongs
to the [evidence collector](../verification/conformance/collect-evidence.md).

```sh
node verification/conformance/inventory.mjs
node --test verification/conformance/*.test.mjs
node verification/conformance/compare.mjs npm.json dart.json
node verification/conformance/qualify.mjs collected-evidence.json
```

The inventory command prints the current Three.js declarations from the typed
package exports. This listing is separate from the preserved Pixi inventory and
its Dart bindings. To verify those historical identities, run
`node verification/conformance/inventory.mjs --legacy-root /path/to/pixi-checkout`
against their original source checkout. `--write` requires that explicit checkout.
The evidence collector continues to require the Pixi declarations for its
historical comparison contract.

The comparator accepts exact matching finite observations. Qualification requires
every semantic/API assertion, exact installed artifact identities and both native
platforms' rendering, input, lifecycle, assets, accessibility and capture evidence.
It always refuses the foundation stage. The first Flutter renderer uses its own
Android/iOS release qualification without claiming this full comparison passed.
See [release operations](../docs/engineering/releases.md).

Fixtures and model/text expectations are committed targets. Run reports live
under ignored `.artifacts/`. Completing comparison runners, bindings and named
witnesses remains qualification work and requires representative consumer inputs.
Managed package assets belong to `packages/flutter/assets/`, separately
from codec and scene test inputs here.
