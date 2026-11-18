# Local viewer vertical slice

**Unreleased, private implementation experiment.** `0.0.0-local` and the JSON
fields are local assumptions, not an approved public SDK or migration format.
The rebuild specification in `docs/rebuild/SPEC.md` owns the product
requirements. This page describes the implemented package behavior.

## Run

Use Node 22, then from `packages/javascript`:

```sh
npm ci --ignore-scripts
npm test
npm run serve
# open http://127.0.0.1:4319/examples/index.html
npm run test:browser   # server running; installed Google Chrome required
```

Server and browser tests default to port 4319. For another port use the same `PORT`
for both commands (or `PATCHMAP_TEST_URL` for the test). Before launching Chrome,
the test checks the server workspace identity and refuses a different worktree.
No server process is started automatically by the browser test.
`PATCHMAP_TEST_BACKEND=webgpu`, `webgl2`, or `auto-no-webgpu` selects the test
path. The default test path is forced WebGL2. The demo uses automatic selection.

Standalone package install is intentional; root workspace/release scripts have
not been reintroduced. Do not publish or treat historical CI as a new SDK gate.

## Implemented local contract

- `createStructure(structure)` from `@conalog/patch-map-rebuild/core` admits
  structure without appearance, Three, or the DOM. `object(id)`, `grid(id)`, and
  `relation(id)` return copies or `undefined`. `relatedRelationIds(objectId)`
  returns a detached array of relation IDs. This independent analysis retains
  the admitted placement. Use `viewer.structure` or `core.structure` for the
  same read-only queries against the running model, including accepted moves.
  Query methods on a disposed runtime throw `DISPOSED`.
- Grid cells use explicit IDs, `null` means absent. Hidden objects retain IDs,
  relation endpoints and input state. Cell order does not rewrite IDs.
- `scene`/grid `children`/definition `elements` array order is hierarchical;
  numeric `order`/`zIndex` input is rejected rather than silently ignored.
- One logical object is a paint unit. Only bound, visible, selectable objects
  participate in structural-rectangle hit testing; last paint owner wins.
  Pointer selection uses the placement, visibility, order and camera submitted
  by the last successful frame. The diagnostic `core.hit` reads current core state.
  Repeated scene IDs, including relation and decoration collisions, are rejected.
- `setInputs([{objectId, inputs}])`: validate whole batch before changing state;
  omitted input keys retain prior values; **null explicitly clears a key**;
  numeric 0 remains valid. These are local API assumptions, not finalized
  full-replacement semantics. Service chooses no-data text/icon policy.
  Repeated objects merge by key in input order. A rejected batch preserves core
  values and revision. Identical inputs and keys without render dependencies
  do not schedule a frame. Core subscribers receive accepted revisions in
  order, including changes made by another subscriber. Queries in a listener
  read the latest accepted state. Listener failures propagate to the outermost
  setter after the remaining notifications have been delivered.
- Per-object input slots drive rect height/fill, text and visibility. Shared
  definitions do not share input values. Override is shallow per element in
  this slice, not a general merge language.
- `setVisible(id, boolean)`, `setPlacement(id, {x?,y?,angle?})`. Placement is
  limited to individual non-grid objects; unknown fields/ID changes reject.
  Runtime visibility overrides are removed when an object returns to its
  authored visibility. The service owns the original structure and appearance
  documents for editing and persistence. `paintPlan()` returns a detached
  drawing sequence and effective bindings. Flattening consumes grid groups
  and omits unused definitions.
- Effective input keys invalidate their dependent elements. The renderer merges
  pending changes per object and processes them in queue order with a 2 ms
  initial value-preparation budget per frame. Placement also marks attached
  relations. On camera, placement or visibility changes, labels entering the
  viewport consume the object's pending input before the first visible draw.
  A bar already visible continues its current interpolation.
- Each painter-order block uses instanced rectangles. When at least two visible
  labels share a texture and they form a majority of the block's visible labels,
  their quads occupy their original positions in the rectangle runs. Visible
  images and labels with other textures interrupt a run at their paint position.
  Blocks using the same label texture share one mixed material. Each run stores
  its five instance attributes in one interleaved buffer and uploads the changed
  range once. Offscreen labels release their references and
  the last block to stop using a whole-string texture releases its mixed material.
- Numeric labels can share a viewer-owned 512×512 bitmap glyph page. The atlas
  uses the existing 600-weight system sans-serif. The renderer measures whole
  lines, preserves their authored order and writes each glyph into its label's
  position in the existing instance runs. It admits up to two lines and 32
  characters, with at most 2,048 active glyphs per 512-element block.
  Other scripts, unsupported CSS fills, wide default lines, highly magnified or
  very small glyphs, and labels exceeding the slot budget use the whole-string
  Canvas path. Hiding a label drops its layout reference. The page is created
  on demand, reused across zoom changes, and released with the viewer.
  `stats.glyphPages`, `glyphLabels` and `glyphInstances` count active pages,
  visible atlas labels and their current glyphs. `textUploads` counts created
  text textures, including the page.
- Three WebGPU and WebGL2 share ordered, transparent, depth-disabled 2D
  materials. Rounded bars clamp the analytic radius to the actual size.
  Eligible 0–1 height slots interpolate on the GPU using the viewer's frame
  timestamp. A new goal starts at the height of the last submitted frame.
- `createViewer` returns a handle immediately. `ready` resolves after the first
  successful submitted frame. Input during startup is accepted. `backend: 'auto'`
  tries WebGPU and uses WebGL2 when unavailable during startup. Explicit
  `webgpu` or `webgl2` requires that backend. Initialization failure or early
  disposal rejects `ready`. Device loss or uncaptured GPU error closes the view.
- `viewer.dispose()` and `viewer.core.dispose()` close the same viewer.
  The viewer detaches its canvas and clears both canvas getters synchronously.
  Backend teardown releases the owned WebGL2 context or WebGPU device and
  canvas configuration. A retained `viewer.stats` is a read-only live view.
- Browser pan/wheel zoom, structural object selection event, highlight,
  resize, optional numeric slot animation and idempotent dispose.
  An interrupted animation begins from the last rendered number. A hidden
  object's first visible frame and text returning from LOD use the latest value.
  Failed images are omitted and reported by asset ID in `snapshot().assets`.
- With the optional `onFrame` diagnostic, `logical` reports the latest
  offscreen-only revision per object since the previous frame. These updates
  do not request an extra draw.
- Basic multiline CanvasTexture text and supplied SVG images. Text LOD below
  zoom .4 is a local placeholder. All contents rotate with their object;
  **upright is not implemented or implicitly decided**.
  A text element can set `fit: 'contain'` to size its existing lines together
  within the configured frame while preserving glyph proportions.
- Relation lines connect object centers, including hidden endpoints. Decoration
  lines are not relations. Port/anchor/hidden-endpoint policies are local limits.
- `setCamera({pan: {x, y}, zoom})` queues a finite pan and positive zoom for
  the same frame publication used by pointer and wheel input. Rectangles accept
  `border: {width, color}` and converted links can use `cap: 'round'`.
- With `capture: true`, `frameCanvas` provides the last submitted image for
  pixel inspection. The actual `canvas` mounts once the backend is ready.

## Local qualification and limits

The local renderer keeps one description per element. Hit testing uses the
published order in a reverse linear scan. Numeric labels can use the shared
glyph page. Other labels use CanvasTexture entries keyed by string, color and
fitted dimensions. The rebuild status records measured scenarios
and qualification results.

Live backend switching, general alpha conversion, editing/Undo and grid mutation
are out of the local scope, along with
shape-general geometry, overflow/image-alpha precise hit, relation selection,
full schema validation, shared-definition replacement, SVG editor, font loader,
automatic text wrapping, wide-line joins/caps, asset retry policy or long-run leak
qualification. Structural analysis can import `/core`; root export imports the
renderer. Package build/export/types/release compatibility remains unfinished.

## Real-map checks

Supply the original JSON and a resources JSON with `colors` (token to CSS
color) and `images` (legacy URL to local SVG path relative to that resources
JSON). The adapter writes the sample, full scene and manifest under the chosen
output directory, validates source references and reports unsupported fields.

```sh
node tools/kuchinashi.mjs --source "$PATCHMAP_KUCHINASHI_SOURCE" \
  --resources "$PATCHMAP_KUCHINASHI_RESOURCES" --out artifacts/kuchinashi
PATCHMAP_TEST_SCENE=artifacts/kuchinashi/sample.json npm run test:browser
node tools/benchmark-viewer.mjs --protocol tools/benchmark-protocol.json \
  --input artifacts/kuchinashi/full.json --backend webgl2 --case mixed --factor 2
```

Run the local server for the last two commands. Results are written under
`artifacts/benchmark/`. Omit the case and factor filters for the full matrix.
Use `--backend webgpu` to compare the native backend. A budget failure produces
a nonzero exit and preserves the result.

Open [the renderer benchmark page](http://127.0.0.1:4319/examples/benchmark.html)
with the same server and prepared `artifacts/kuchinashi/full.json`. It uses the
same panel duplication, workload configuration and input worker as the CLI.
Choose ×1 or ×2, a backend and a workload, then start or stop updates while
exploring the map. The interactive panel labels fit the number and unit on
two lines. The page reports the active canvas size's interactive
frame and draw statistics. Use the CLI for the fixed camera and viewport
comparison.

To enable the PixiJS comparison after `npm ci --ignore-scripts`, run
`npm run build:benchmark-alpha` in this package. The page loads the npm
`@conalog/patch-map@1.0.0-alpha.12` release with PixiJS 8.22.0 when selected.
Both sides use the same 기준 도면 panel IDs, links, scale, input seed and
period. **장면 적용** loads a static view. **부하 실행** uses the selected
scenario's schedule. **전체 패널 부하 실행** updates every panel on every tick,
including offscreen panels. Bar, text and mixed scenarios keep their 300 ms
period. The full-visibility scenario runs every 200 ms with either button.
With automatic backend selection, alpha uses WebGL2. Choose a specific
backend for both runs to compare it. Alpha uses its native middle-button pan,
text layout and 200 ms bar easing. Callback intervals are sampled by the
page for both renderers. Alpha's public API reports input acceptance and
does not expose the CPU frame and draw-call metrics displayed for Three.js.

## Evidence

- `tests/core.test.mjs`: focused state/ID/binding/order/change/disposal assertions.
- `tests/browser.mjs`: headless installed Chrome WebGPU and WebGL2, interaction,
  zero/missing, visibility, selected owner, alpha-composite pixel, sRGB fill color pixel, dispose.
- `artifacts/browser-result.json`, `artifacts/small-viewer.png`: latest run.
  Set `PATCHMAP_TEST_ARTIFACT_DIR` to keep results from separate runs.
- Pixel test catches missing rendering, not just positive geometry dimensions.
  Initial backface culling and custom-shader output color-space defects were caught and fixed before the passing run.
- Browser tests are automated browser input, not OS/hardware input or a benchmark.
  A successful dispose assertion does not prove absence of long-duration leaks.
