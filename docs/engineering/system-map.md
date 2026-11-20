# System map

| Change | Owner and focused verification |
| --- | --- |
| JavaScript document, runtime state, rendering, selection, camera or backend | [Rebuild implementation plan](../rebuild/IMPLEMENTATION-PLAN.md), then [local APIs and tests](../../packages/javascript/docs/README.md) |
| Native Flutter runtime | [Flutter runtime map](flutter-runtime/README.md) |
| Flutter SDK and native hosts | [Flutter development environment](flutter-package.md) |
| Shared SVG/font sources and generated Flutter assets | [Shared assets](shared-assets.md); `node --test verification/assets/*.test.mjs` from root |
| Preserved release tooling and qualification | [Release operations](releases.md) and [verification policy](verification.md) |

JavaScript commands run in `packages/javascript/`. Root `js:*` scripts and the
removed alpha TypeScript/PixiJS source tree are not current implementation owners.
