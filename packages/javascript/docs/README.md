# Local viewer vertical slice

The private Three.js PoC reads the agreed [v1 stored document](../../../docs/rebuild/STORAGE-V1.md).
The calls below describe this checkout. The [approved viewer interface](../../../docs/rebuild/VIEWER-API-PROPOSAL.md) defines the target for the next implementation. Package release qualification is pending.

## Open a stored document

```js
import {createStructure, createViewer} from '@conalog/patch-map-rebuild';

const doc = await fetch('/examples/storage-v1.json').then(response => response.json());
const graph = createStructure(doc); // No DOM or GPU is needed for analysis.
const members = graph.connection('string').serialMembers;
const views = ['layoutView', 'treeView'].map(view => createViewer(
  document.getElementById(view), {document: doc, view, onSelect: ({objectId}) => console.log(objectId)}
));
await Promise.all(views.map(v => v.ready));
for (const v of views) v.objects.update(members[1], {inputs: {output: 0.64}});
// When the host unmounts, call dispose() on each viewer.
```

Give each host a nonzero size. A stored document fits once on the first measurable
mount unless the host supplies an initial camera. Tree node coordinates
and size belong to the projected view. `viewer.structure` continues to query the
source graph. [Interactive layout example](../examples/storage-v1.html)

## Camera and viewport

Each mounted view owns its camera. Selection and data updates preserve the current view.
A service can connect toolbar buttons, search results or its keyboard shortcuts directly to the following commands.

```js
viewer.viewport.focus({targets: 'roof.0.2'});                 // Center, keep zoom.
viewer.viewport.fit({targets: viewer.selection.get(), padding: [24, 16]});
viewer.viewport.reset();                                     // Fit the whole current view.
viewer.viewport.panBy([40, 0]);                              // Canvas-local screen units.
viewer.viewport.zoomBy(1.25);                                // Anchor defaults to the center.
viewer.viewport.zoomBy(1.25, [120, 80]);                     // Canvas-local cursor anchor.
viewer.rotation.rotateBy(90);                                // Clockwise, around the center.
const stop = viewer.viewport.onSettled(({centerWorld, scale, screenBounds}) => {
  saveView({centerWorld, scale}, viewer.rotation.value);
});
stop();                                                      // Unsubscribe.
```

Camera commands animate by default. Set the default at mount, change it while the viewer
is open, or override it for one command.

```js
const viewer = createViewer(host, {document: doc, viewport: {animation: false}});
viewer.viewport.animation = true;
viewer.viewport.fit({targets: 'roof', animation: false});
viewer.viewport.zoomBy(1.25, [120, 80], {animation: false});
viewer.rotation.rotateBy(90, {animation: true});
```

- `focus`, `fit`, `reset` and `setCamera` take `animation` in their input object.
  `panBy`, `restore`, `rotation.set` and `rotateBy` take a trailing options object.
  `zoomBy` accepts options with or without an anchor. `rotation.reset({animation: false})`
  returns to zero immediately. Setting `viewport.animation = false` during a transition
  brings the camera to its destination on the next submitted frame.
- Repeated relative commands accumulate their destinations. The viewer starts the
  next transition where the last one was displayed. Wheel and trackpad zoom take over
  the current camera and apply incoming deltas on the next frame, keeping the point
  under the cursor fixed. A drag also follows the pointer directly. Initial
  framing and reduced-motion preferences use the final pose immediately.
- `fit` and `viewport.reset` use smoothstep for both movement and zoom. A scale
  change of up to 2× in either direction takes 320 ms. Each further doubling adds
  20 ms, up to 400 ms at 32×. Other camera commands use a 250 ms cubic ease-out by default.
- During an animated fit, the selected bounds' center moves straight toward the screen center
  as the view zooms in. Scale changes by equal ratios for equal progress along that path.
  Fitting back out to the overview carries the previous center to its place in the overview.

- `focus` and `fit` accept one logical ID, an `{id}` or an array of either. Omit
  `targets` for the scene extent. Unknown or unplaced IDs contribute no geometry.
  The return value is `{status: 'applied' | 'empty', changed: boolean}`.
  `changed` reports whether the requested destination changed. An empty
  selection leaves the view in place. A synchronous `filter({id, kind, visible})`
  can limit the targets, for example `filter: target => target.visible`. Kinds are
  `object`, `cell`, `grid`, `connection` and `decoration`. The default
  includes hidden targets. Explicit grid and connection targets are each filtered once.
- In layout, an object or cell contributes its authored structural bounds, a grid
  its represented cells, and an explicit connection the bounds of its placed endpoint
  owners. Text overflow and extended hit areas do not enlarge a panel. In the tree,
  a logical ID contributes its projected node boxes, including repeated occurrences.
  Whole-view fit includes independent decorations and placed line segments.
  `viewer.core.viewBounds({targets, filter}, angleDegrees)` returns the same
  envelope in the rotated camera axes, or `null` when there are no bounds.
  Fit padding is in CSS pixels per side, with 16 by default or separate `[x, y]`.
- On the first measurable mount, a stored document fits the view with 24 px padding.
  Supply `viewport: {initial: {centerWorld: [x, y], scale}}` to open a saved view.
  This takes precedence over the existing `initialCamera: {pan: {x, y}, zoom}`.
  Subsequent host resizes preserve center, scale and rotation. The existing
  `setCamera({pan, zoom})` accepts an absolute screen translation.
- Set `zoomLimits: [min, max]` to constrain scale. The default interactive range is
  0.1–8 and accommodates scales established by stored-document fitting. Wheel zoom
  is cursor-anchored. With `viewport: {wheel: {activationModifier: 'control'}}`,
  Ctrl or ⌘ activates it. A rejected wheel or one at a zoom limit allows native scrolling.
- `viewport.snapshot()` reads the submitted world center and scale without inspecting
  scene objects. Commands compose before the next draw. `viewport.restore(snapshot)`
  queues the saved center and scale and retains the current angle. `onSettled` fires
  after 100 ms of quiet following submission. Its `screenBounds` is the visible
  area's world-aligned enclosing rectangle, in left/top/right/bottom order.
- `rotation.set(degrees)`, `rotation.value`, `rotateBy(delta)` and `reset()` use clockwise
  degrees. Save the angle separately. `rotation.animateTo(degrees, {durationMs, path,
  normalizeOnComplete})` returns a handle with `cancel()` and a `finished` promise.
  Paths are `raw` (default), `clockwise`, `counterclockwise` and `shortest`. The default
  duration is 250 ms with cubic ease-out. `animateTo` also accepts the per-call
  `animation` override. The promise reports `completed`, `cancelled`
  or `failed`. Reduced motion skips the interpolation. Rotation, pan and zoom use
  the same submitted transform for rendering, label culling and pointer selection.

## Updating objects

Use `viewer.objects.update(objectId, patch)` for one logical ID. Use
`updateMany(ids, patch)` to apply the same change to a list of IDs, or
`updateMany(rows)` when each object has its own changes. Each row is
`{objectId, ...patch}`. The standalone core exposes the same `objects` methods.

```js
viewer.objects.update('roof.0.2', {inputs: {output: 0.64}});
viewer.objects.updateMany(viewer.structure.grid('roof').members, {visible: false});
viewer.objects.updateMany([
  {objectId: 'roof.0.0', inputs: {output: 0}},
  {objectId: 'roof.0.2', inputs: {output: null}},
]);

// For an inverter whose text element reads {input: 'label'}.
viewer.objects.update('inv', {
  bounds: {width: 60, height: 70},
  inputs: {label: 'INV 01'},
});
```

| Patch field | Meaning |
|---|---|
| `inputs` | Values keyed by names chosen in the appearance definition. Accepts finite numbers, strings, booleans and `null`. Omitted keys retain their values, `null` clears a key, and 0 sets a numeric zero. A definition can bind an individual element's visibility or height. Unknown input names are kept until cleared. |
| `visible` | Boolean controlling the object's entire bound representation in this view, including repeated occurrences of its logical ID in the tree. Hiding a layout object preserves its values and its connections. |
| `placement` | A partial `{x, y, angle}` for a placed individual layout object. Each supplied coordinate must be finite. |
| `bounds` | Both `width` and `height` in diagram units, finite and positive. Resizing uses the object's existing top-left pivot. Cells, unplaced equipment and tree nodes retain their authored or projected geometry. |

Each call validates every field and ID before committing. On a validation error
all prior values and the revision remain intact. Repeated rows for the same ID
apply in order, with the last supplied value winning for each key or field.
The core publishes at most one accepted revision per call. A subscriber's
exception is reported after the accepted change. An update affects this viewer's
runtime. The host owns persistence and can pass shared inputs to each open view.

### Updating an object's layout

With a compound update the object's new placement or size and its dependent
inputs reach the same submitted frame. Numeric bars can still animate toward
their new targets. The object's selection outline, pointer hits and attached
lines follow the submitted geometry. Selection and camera stay in place.
Subsequent `focus` and `fit` commands read the updated bounds. Large inputs-only
batches may continue across several frames.

## Selection and host input

Each mounted view keeps its own runtime selection of logical IDs. Clicking a grid
cell returns its generated ID in either view. The camera stays in place.
Use the `selectionOutlineColor` option when creating a viewer to set the outline
color for all selected objects in that view, for example
`createViewer(host, {document: doc, selectionOutlineColor: '#2563eb'})`.
It accepts a Three.js color string and defaults to orange (`#ef6c00`).
The selection outline is drawn inside the object bounds. Its screen width is
`clamp(3 × zoom, 2, 3)` CSS pixels, so it measures 2 px at 50% zoom and
stays at 3 px from 100% zoom upward. Picking uses the same object geometry at every zoom.

```js
// Called by the service's toolbar or shortcut handler.
viewer.setSelectionInteraction({drag: 'box', operation: 'add', partialIntersection: true});
const release = viewer.selection.onPointerChange(({selected, added, removed, gesture}) => {
  updateInspector(selected);
});
viewer.selection.set(['roof.0.0', 'roof.0.2']); // API changes reach onChange subscribers.
viewer.cancelGesture();                       // For example, the host handled Escape.
release();
```

- `selection.get()` returns a detached ID array. `set/add/remove/toggle(ids)` and
  `clear()` validate and apply the change once. IDs must refer to selectable
  objects bound in this view. API calls can select hidden objects. Repeated tree
  occurrences share one ID and selection outline. A membership change emits
  `{selected, added, removed, source, gesture}`. `onChange` receives all changes,
  `onPointerChange` only pointer commits. Both return an unsubscribe function.
  A repeated click still calls the original `onSelect({objectId})` even when
  membership stays the same. Once a click commits, selection and tooltip subscriber
  errors are reported after the remaining click notifications have run. `snapshot().selectedIds` lists the selection and
  `selected` gives its last ID or `null`.
- Pass `selectionInteraction` on mount or patch it with `setSelectionInteraction`.
  Primary drag defaults to `pan`. Use `box` or `paint` for region selection.
  Middle drag pans in all modes. The four operations are `replace` (default),
  `add`, `remove` and `toggle`. The active pointer keeps the policy from its
  press. The service handles keyboard events, shortcut scope and toolbar state.
- A point click requires a press and release on the same topmost owner. Moving
  more than four CSS pixels on either axis starts a drag. Box selection includes
  intersecting footprints by default. Set `partialIntersection: false` for full
  containment. Paint visits owners in first-contact order along continuous
  segments, including between pointer events. `paintRadius` is in CSS pixels
  and defaults to 0. Its footprint stays circular when CSS scales the canvas
  by different amounts on each axis. Box and paint preview during the drag and commit once on
  release. If the canvas moves or the camera changes during a box drag, the
  screen rectangle selects the objects underneath it in the last submitted
  frame at release. A primary mouse click within the movement threshold accepts
  a matching release after early capture loss in all three modes. Mouse box and paint drags accept the final release outside
  the canvas if the browser drops capture as the button lifts. Paint includes
  the final segment up to the release, clipped to the canvas. Losing capture while
  still pressed, pointer cancellation and window blur discard the preview.
- `pointer.onGesture(fn)` reports `gesture` (box or paint), `phase`
  (`start/update/end/cancel`), `objectId` at press, `operation`, press
  `modifiers`, pointer identity, and `screen/world` coordinates. An update’s
  `ids` are the current box candidates or newly encountered paint IDs. An end
  carries the complete hit list, including when selection membership stayed
  the same. Cancelling from a host filter or throwing during candidate lookup ends
  the gesture with a single cancel and discards its candidates. Start and cancel carry an empty list. The host can preview a wire
  from paint updates and finalize it on end.
- `isSelectable(id)` filters selection candidates. A rejected click follows the blank-click policy. Hover and tooltip events still identify the hit owner. `resolveOperation` receives
  `{objectId, selected, operation, drag, modifiers}` on primary press. It can
  choose, for example, to remove panels if the first panel already belongs to
  the string. A `resolvePointSelection({objectId, selected, operation, modifiers})`
  callback can return the complete selection for a target click, or return
  `undefined` for the configured operation. The host owns the relation lookup.
  Modifier flags are `ctrl/meta/shift/alt`. `clearOnBlankClick` accepts
  `single` (default), `double` or `never`. `deselectOnTargetDoubleClick: true`
  removes a target already selected before a pair of ordinary replace clicks. A result returned by the host resolver takes precedence.
- `pointer.onHover(fn)` emits `hover/move/leave`; `pointer.onTooltip(fn)` emits
  `show/move/hide/pin` with `pinned`. Both include the logical `objectId`,
  canvas-local CSS `screen`, map `world`, `pointerId`, `pointerType` and
  `modifiers`. Set `hoverDuringPress: true` to receive hover while dragging
  and `pinOnContextMenu: true` for right-click pinning. On mouse or pen drag release,
  hover and the unpinned tooltip reflect the release position. A different pointer
  leaving the canvas preserves those observations. A subsequent point
  interaction releases the pin. The host renders the tooltip. Set
  `wheelZoom: false` to leave wheel scrolling to the host. Each subscription
  returns a release function.

In the [layout example](../examples/storage-v1.html), holding Shift adds panels
with each box drag. Repeated hits and empty space preserve the accumulated
selection. Releasing Shift restores the toolbar mode and operation. Alt enables
paint, Ctrl/⌘ toggles membership, and Escape cancels the active gesture.

## Highlighting objects in a view

`viewer.highlight.set(ids, {dimMultiplier})` keeps the supplied logical IDs at
their current opacity and dims the other rendered nodes. The service chooses
the IDs and combines selection, filters, and related equipment as needed.
For example, two panels can stay prominent while only one has a selection outline.

```js
viewer.highlight.set(['roof.0.0', 'roof.0.2'], {dimMultiplier: 0.32});
viewer.highlight.clear();
```

Each call replaces the set in this view. ID order and duplicates have no effect.
An empty array clears it. A nonempty array with no rendered matches dims every
eligible node. IDs must be nonempty strings and the multiplier must be a finite
number from 0 through 1. Invalid input preserves the previous highlight.

The multiplier applies to each object's or grid cell's elements in paint order,
including text and images. A tree node uses its original structural ID for
every occurrence. In the layout, callers list the cells they want to highlight.
Selection outlines, independent decorations and connecting lines keep their
original appearance. A dimmed node retains its existing hit behavior even at
zero opacity. Highlighting is local to each mounted view and leaves selection,
camera and stored data intact. The next submitted frame uses the latest set.
The layout example's **패널 결선 설비 강조** checkbox uses the selected panels to
look up connection endpoints and parent equipment in the host. Unchecking it
clears the highlight while keeping the selection.

## Run

Use Node 22, then from `packages/javascript`:

```sh
npm ci --ignore-scripts
npm test
npm run serve
# open http://127.0.0.1:4319/examples/index.html
npm run test:storage-browser
node tests/alpha-orientation.mjs   # optional comparison with the local alpha.12 Git tag
npm run test:browser   # server running; installed Google Chrome required
# Both highlight backends; optionally set PATCHMAP_TEST_FULL_V1=/artifacts/kuchinashi/full-v1.json.
node tests/view-highlight-browser.mjs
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
- Stored grids generate cell IDs from their zero-based positions. The existing
  PoC input with separate `structure.objects/grids/relations` and explicit cells
  remains available to legacy fixtures and benchmarks. A v1 document uses the
  versioned reader. Hidden cells retain their IDs, connections and input state.
- The graph supports `connection(id)`, `hierarchy(id)`, `parent(id)` and `children(id)`.
  A connection can have a directed serial path, a branch, or a cycle. The tree
  derives members only for a directed serial path.
- `scene`/grid `children`/definition `elements` array order is hierarchical;
  numeric `order`/`zIndex` input is rejected rather than silently ignored.
- One logical object is a paint unit. Only bound, visible, selectable objects
  participate in pointer selection. The owner bounds supply the default area.
  A visible element with `extendHitArea: true` can extend its owner’s area.
  Pointer selection uses the placement, visibility, order and camera submitted
  by the last successful frame. The diagnostic `core.hit` reads current core state.
  The current PoC checks repeated scene entries during admission. The public policy for multiple bindings of one ref is open.
- `objects.updateMany([{objectId, inputs}])`: validate whole batch before changing state;
  omitted input keys retain prior values; **null explicitly clears a key**;
  numeric 0 remains valid. An absent height input hides only that bar. The
  service chooses how to display missing labels and icons.
  Repeated objects merge by key in input order. A rejected batch preserves core
  values and revision. Identical inputs and keys without render dependencies
  do not schedule a frame. Core subscribers receive accepted revisions in
  order, including changes made by another subscriber. Queries in a listener
  read the latest accepted state. Listener failures propagate to the outermost
  setter after the remaining notifications have been delivered.
- Per-object input slots drive rect height/fill, text and visibility. Shared
  definitions share dependencies and keep independent input values. Stored
  `overrides.elements` matches by element ID, merges partial nested fields and
  preserves element order. The older PoC fixture adapter accepts shallow `elementOverrides`.
- Existing PoC callers of `setInputs`, `setVisible`, `setPlacement` and `setGeometry`
  remain supported. New integrations use [`objects.update` and `updateMany`](#updating-objects).
  The older `setPlacement` also supports positioned standalone decorations.
  Geometry edits apply to placed layout objects. Unknown fields reject the update.
  Runtime visibility overrides are removed when an object returns to its
  authored visibility. The service owns the original structure and appearance
  documents for editing and persistence. `paintPlan()` returns a detached
  drawing sequence and effective bindings. Flattening consumes grid groups
  and omits unused definitions.
- Effective input keys invalidate their dependent elements. The renderer merges
  pending changes per object and processes them in queue order with a 2 ms
  value-preparation budget. A stationary frame starting with more than 1,024
  pending objects uses 5 ms to drain a bulk update. Placement also marks attached
  relations. On camera, placement or visibility changes, labels entering the
  viewport consume the object's pending input before the first visible draw.
  A bar already visible continues its current interpolation.
- Each painter-order block uses instanced rectangles. When at least two visible
  labels share a texture and they form a majority of the block's visible labels,
  their quads occupy their original positions in the rectangle runs. A block can
  also draw up to two ready image textures used by multiple elements in that
  block. Each instance keeps its original paint position, tint and highlight.
  Toggling a repeated icon updates its instance slot. Other visible images
  and labels with separate textures interrupt the run at their paint position.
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
- Browser pan/wheel zoom, structural object selection event, selection outline,
  resize, optional numeric slot animation and idempotent dispose.
  An interrupted animation begins from the last rendered number. A hidden
  object's first visible frame and text returning from LOD use the latest value.
  Failed images are omitted and reported by asset ID in `snapshot().assets`.
- With the optional `onFrame` diagnostic, `logical` reports the latest
  offscreen-only revision per object since the previous frame. These updates
  do not request an extra draw.
- Basic multiline CanvasTexture text and supplied SVG images. Text LOD below
  zoom .4 is a local threshold. Stored elements follow the object by default.
  `orientation: "readable"` keeps the authored slope with half-turn correction.
  A text element can set `fit: 'contain'` to size its existing lines together
  within the configured frame while preserving glyph proportions.
- Relation lines connect object centers, including hidden endpoints. Decoration
  lines are not relations. An unplaced endpoint omits its segment. Ports and custom endpoint anchors remain open.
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
public editor transactions, shared-definition replacement, SVG editor, font loader,
automatic text wrapping, general miter/bevel joins, asset retry policy or long-run leak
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

For the same input as a versioned document, the converter writes
`full-v1.json`, `sample-v1.json`, corresponding `*-v1-initial.json` runtime
arrays, and a `manifest-v1.json` containing inventories and conversion losses.
The sample, customer assets, private resource mappings and captures belong in
the ignored local artifacts directory. After conversion open the [기준 도면 layout example](http://127.0.0.1:4319/examples/storage-v1.html?fixture=kuchinashi). Its panel button centers the representative cell on the layout.

With the converted map and local server ready, run `node tests/panel-states-browser.mjs`
to exercise time changes while a panel is selected. The monitor fixture sends the value,
bar height and status flags for each cell. Its shared definition uses a fixed status fill,
two image elements with bound visibility, and a value label. The check clicks a cell at
a readable zoom and inspects its pixels, original ID and camera on WebGL2 and WebGPU.

```sh
PATCHMAP_TEST_FULL_V1=/artifacts/kuchinashi/full-v1.json npm run test:storage-browser
node tools/benchmark-viewer.mjs --protocol tools/benchmark-protocol.json \
  --input artifacts/kuchinashi/full-v1.json --initial artifacts/kuchinashi/full-v1-initial.json \
  --backend webgl2 --case mixed --factor 1
```

Run the local server for the browser and benchmark commands. Results are written under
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

- `tests/storage-structure.test.mjs`, `stored-views.test.mjs` and `schema-geometry.test.mjs` cover stored graph, view projection and transforms.
- `tests/stored-views-browser.mjs` compares actual panel clicks, camera and pixels in both views. `tests/schema-geometry-browser.mjs` covers 45°, 135°, reflection, unplaced segments and extended hit on a submitted frame.
- `tests/core.test.mjs`: focused state/ID/binding/order/change/disposal assertions.
- `tests/browser.mjs`: headless installed Chrome WebGPU and WebGL2, interaction,
  zero/missing, visibility, selected owner, alpha-composite pixel, sRGB fill color pixel, dispose.
- `artifacts/browser-result.json`, `artifacts/small-viewer.png`: latest run.
  Set `PATCHMAP_TEST_ARTIFACT_DIR` to keep results from separate runs.
- Pixel test catches missing rendering, not just positive geometry dimensions.
  Initial backface culling and custom-shader output color-space defects were caught and fixed before the passing run.
- Browser tests are automated browser input, not OS/hardware input or a benchmark.
  A successful dispose assertion does not prove absence of long-duration leaks.
