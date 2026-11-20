# Runtime and repository boundaries

PatchMap separates service policy, authoritative runtime state and concrete
rendering. The current JavaScript source ownership and change flow live in the
[rebuild implementation plan](../rebuild/IMPLEMENTATION-PLAN.md); the native runtime
has its own [architecture](flutter-runtime/architecture.md).

## Repository roots

| Root | Owner |
| --- | --- |
| `.github/` | preserved pull-request, release, dependency and workflow automation |
| `packages/javascript/` | private Three.js viewer, v1 reader, local docs, examples, tests and performance tools |
| `packages/flutter/` | native runtime, generated assets and development hosts; [qualification status](flutter-runtime/coverage.md) |
| `shared/assets/` | canonical SVG/font sources, license and native provenance; [shared assets](shared-assets.md) |
| `docs/rebuild/` | current JavaScript requirements, decisions and implementation status |
| `docs/engineering/` | engineering navigation, verification, environment and preserved release operations |
| `conformance/` | shared behavior targets and pending runtime qualification inputs |
| `verification/` | private asset preparation, documentation, Flutter artifact and cross-runtime qualification tooling |
| `.artifacts/`, `packages/javascript/artifacts/` | ignored build and measurement output |

Production code never imports tests, verification or performance tooling. Tests
and tools may import product code and explicitly owned fixtures. The JavaScript
`/headless` entry exposes read-only structure queries and runs without the DOM,
Three.js or view compilation. The root viewer entry owns renderer loading and
uses the internal document core for object updates. Flutter and shared assets retain their existing owners.

## State, publication and resources

- Keep one authority for each revision, lifecycle, queue and cleanup sequence.
- Validate a complete candidate before changing authoritative state. A rejected
  update must leave values, revisions and notifications unchanged.
- The renderer derives display data from accepted core state. Service data access,
  business meaning and persistence remain host responsibilities.
- Rendering and pointer selection use the same successfully submitted frame.
- Use the existing frame schedule, with no per-feature RAF, timer or listener loop.
- Async settlement must respect disposal and freshness. Release pending work and
  resources on success, failure, supersession and disposal; teardown is idempotent.
- Keep repeated traversal, allocation and readback out of hot paths. Choose matching
  evidence from the [verification policy](verification.md).
