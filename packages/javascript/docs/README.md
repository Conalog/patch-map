# Local viewer vertical slice

This worktree contains the private Three.js implementation of `@conalog/patch-map@1.0.0-alpha.12`. It reads the agreed [v1 stored document](../../../docs/rebuild/STORAGE-V1.md). The registry release at the same version uses PixiJS.
Use `createViewer` from the package root to open a view. For read-only structural queries in Node or the browser, import `createStructure` from `@conalog/patch-map/headless`. The [viewer contract](../../../docs/rebuild/VIEWER-API-PROPOSAL.md) defines the service interface. Package release qualification is pending.

Run `npm run pack:local` in `packages/javascript` to build the ESM entry points
with TypeScript declarations and create a private npm tarball in
`artifacts/packages`. To install it alongside
an existing PatchMap version, copy the tarball into the consumer and install it
under a separate dependency name, for example
`npm install @conalog/patch-map-three@file:vendor/conalog-patch-map-1.0.0-alpha.12.tgz`.
The tarball declares its exact Three.js dependency.

The root entry exports types such as `StoredDocument`, `ViewerOptions` and
`Viewer`. Import `StructureDocument` and `StructureQueries` from `/headless`
or `ConvertOptions` and `ConversionResult` from `/convert`. Both subpaths can
be used in a Node project without DOM types. The converter validates legacy data
at runtime. Use `BlueprintInput` when authoring legacy fixtures in TypeScript.
`/diagnostics` remains an untyped entry for local instrumentation.

## Open a stored document

```js
import {createViewer} from '@conalog/patch-map';

const doc = await fetch('/examples/storage-v1.json').then(response => response.json());
const viewer = createViewer(document.getElementById('map'), {
  document: doc, view: 'layoutView', ariaLabel: 'Panel layout',
});
const members = viewer.structure.serialMembersOf('string');
viewer.on('click', ({objectId}) => console.log(objectId, viewer.objects.get(objectId)));
viewer.on('error', reportError);
viewer.objects.update(members[1], {inputs: {output: 0.64}});
await viewer.ready;
// When the host unmounts, call viewer.dispose().
```

Give each host a nonzero size. Use `view: 'treeView'` for a second, independently controlled tree. Each viewer returns `objects`, `structure`, `camera`, `selection`, `interaction`, `highlight`, `on`, `ready` and `dispose`. [Interactive layout example](../examples/storage-v1.html)

## Import an existing blueprint

Import `convertBlueprint` from `@conalog/patch-map/convert` in Node or the browser.
Pass a legacy record array, `{children}`, or a service envelope with that data under
`data`. Run it once when opening or replacing a blueprint. Existing v1 documents
go directly into `createViewer`.

```js
import {convertBlueprint} from '@conalog/patch-map/convert';
import {createViewer} from '@conalog/patch-map';

const {document, initialInputs, losses} = convertBlueprint(blueprint, {
  resolveColor: value => value === 'brand' ? '#1875bb' : value,
  resolveImage: key => key === 'equipment' ? '/icons/equipment.svg' : key,
});
const viewer = createViewer(host, {document, view: 'layoutView'});
for (const {objectIds, inputs} of initialInputs) {
  viewer.objects.updateMany(objectIds, {inputs});
}
await viewer.ready;
```

`document` is the serializable v1 layout. Identical ordered element definitions
are shared. Element IDs are generated within each definition, and structural IDs
are preserved. `initialInputs` groups objects with identical authored input
values for seeding the viewer before the first frame. Later changes use the
viewer’s object APIs. Inspect `losses` (entries with `id`, `field` and
`reason`) for approximations or omitted content. The importer supports groups,
layers, grids, items, standalone images/text/rectangles and connections. Owner
transforms accept `attrs.angle` in degrees and `attrs.rotation` in radians.
Stored placement contains `x`, `y` and `angle`. Legacy `attrs.scaleX` and
`attrs.scaleY` are omitted during import. Values other than `1` are reported in
`losses`. Set dimensions through object `bounds` or grid `cellBounds`.
Metadata fields are written directly to the converted object or grid
`attributes`. An existing attribute takes precedence for a duplicate key.
For `display: 'panelGroup'`, imported metadata omits `size` and `spec.model`.
For `display: 'inverter'`, the importer omits the model and cached string list.
DC switches and MPPTs become unplaced objects in `structure` with their original
IDs. The legacy scoped parent path resolves to a hierarchy edge from the MPPT to
the original connection. Distinct nodes whose IDs collide in the v1 namespace
get numeric suffixes and conversion diagnostics.
Other inverter specification fields are preserved.
Imported hierarchy rows have generated 15-character alphanumeric Nano IDs.
The importer uses the child ID and checks for collisions with existing IDs.
Changing only the parent keeps the hierarchy ID stable.
Child components retain their local offsets, and unsupported child rotations are
reported in `losses`. Standalone text starts at its authored origin and uses
`style.fill` with a black default. Pixi item and grid text use `tint` with a white
default. The importer maps both source color fields to v1 text `fill`.
A valid legacy `autoFont: {min, max}` becomes a size range,
and a positive numeric `style.fontSize` becomes a fixed size. An omitted font size
uses Pixi's default of 16. `wordWrap: true` enables word wrapping,
or character wrapping with `breakWords: true`. Legacy ellipsis maps to v1
ellipsis. Inspect `losses` for differences such as a visible overflow, an
independent wrap width, custom fonts and line metrics. Standalone Pixi text with
no authored size becomes a content-sized decoration and a legacy auto-font
range uses its minimum size, as it does in Pixi without a content frame.
The importer combines inherited and authored Pixi `attrs.alpha` into element
`alpha`. For text, it also multiplies the result by `style.alpha`. Connections
combine the inherited alpha with the legacy line style's `opacity` or `alpha`.

Use `frame.inset` for element spacing in v1. A number applies to all sides and an
object supplies individual `top/right/bottom/left` values in local units. A negative
side extends the available area. Per-element overrides can replace individual
inset sides. The importer handles Pixi padding and margins
by component: a background fills the owner, bars and icons retain their padded
size and only anchored edges shift, and all four text margins affect fitting.
Fitted text preserves the padded center on each unanchored axis. Use `fitAlign`
to position its lines within the frame (see [Text elements](#text-elements)).

Hosts may supply `lineColor` for unstyled connections and
`componentStyle(item, component)` to return optional sizing `bounds`, `inset`,
partial `frame`, text options `font`, `wrap`, `overflow`, `fitAlign`, or
`imageVariants` (each with `source`, optional
`tint` and partial `frame`). Host-specific approximations can append
`losses: [{field, reason}]`. Import also returns a `targets` Map keyed by the
original IDs with component bindings for applying later source-format updates.
These bindings retain the original component IDs used by the host adapter.
Converted inputs use role names such as `backgroundFill`, `barVisible`, `barFill`,
and `barHeight` (a fraction between 0 and 1). Within one definition, repeated
roles are numbered in render order (`barHeight`, `bar2Height`, and so on).
Consumers translating source updates can read the exact keys from each
`componentBindings[].inputKeys` and the visibility keys for fixed images from
`componentBindings[].variants`. Each object or grid cell supplies its own values.
`resolveColor(value)` and `resolveAsset(source)` on the result use the same color
policy and asset references as the import. Use `resolveImageSource(source)` to
resolve an image URL or a built-in reference for runtime use. Pixi aliases for
the five built-in icons default to their `builtin:` references. A host resolver
can supply a custom image source for an alias.
The importer writes an image source used by a single element directly into the
definition. When multiple elements reference the same source, it registers
the source once in `appearance.assets`.

## Image elements

```js
const waiting = {id: 'waiting', kind: 'image', asset: 'builtin:loading'};
const plan = {id: 'plan', kind: 'image', asset: '/images/site-plan.png'};
const status = {id: 'status', kind: 'image',
  asset: {input: 'iconSource', fallback: '/images/default-device.svg'},
  tint: {input: 'iconColor', fallback: '#fff'}};
viewer.objects.update('inverter-1', {inputs: {iconSource: 'builtin:warning', iconColor: '#f00'}});
```

The installed package includes `builtin:object`, `builtin:device`,
`builtin:loading`, `builtin:warning` and `builtin:wifi`. Use those references
directly as literals, fallbacks, or input values. These fields also accept names
in `appearance.assets`, HTTP(S) URLs, root-relative paths, image data URLs,
and blob URLs. A replacement appears
once loaded. Tint multiplies the source pixel color and defaults to white.
Deleting a bound input with `null` restores its fallback.

## Text elements

```js
const powerLabel = {
  id: 'power', kind: 'text', text: {input: 'watts'}, fill: '#fff',
  frame: {inset: 4}, font: {size: {min: 8, max: 14}},
  wrap: 'none', overflow: 'clip',
};
const equipmentName = {
  id: 'name', kind: 'text', text: {input: 'name'}, orientation: 'readable',
  font: {size: 9}, wrap: 'word', overflow: 'ellipsis', fitAlign: 'top',
};
const note = {
  id: 'note', kind: 'text', text: {input: 'note'},
  frame: {width: '75%', height: 'auto', anchor: 'left-top'},
  wrap: 'word', fitAlign: 'left-top',
};
// A layoutView.scene decoration with no outer bounds.
const zoneName = {id: 'zone-a', kind: 'text', placement: {x: 20, y: 16}, text: 'A 구역'};
```

| Option | Values and behavior |
| --- | --- |
| `text` | A string (including empty) or exactly `{input: name}` with a nonempty string name. Omission produces empty text. Runtime input values retain their existing conversion behavior. |
| `fill` | The final text color as a CSS color string or an input binding, such as `{input: 'labelColor'}`. Defaults to `'#10243b'`. |
| `alpha` | A number from 0 to 1 or an input binding such as `{input: 'fade'}`. The same field applies to rectangles and images. See [Element alpha](#element-alpha). |
| `frame.width`, `frame.height` | Set each axis independently. Omit it to use the inset-adjusted outer size, or the content size if the outer size is absent. Use `'auto'` to size to content even inside an owner. A number sets a size in diagram units. A percentage requires an outer size on that axis. |
| `font.size` | A positive number fixes the size in diagram units. `{min, max}` selects the largest size that fits both frame dimensions, bounded by the positive limits. `'contain'` fits the block without a size limit. Both fit modes require two frame dimensions that can be resolved before measuring the text. Use `{input: 'labelSize', fallback: 14}` to update the fixed size at runtime. |
| `wrap` | `'none'` (default) keeps authored lines. `'word'` adds breaks at breakable spaces and keeps unbroken tokens together. `'char'` allows breaks between grapheme clusters, including combined emoji. All three honor explicit line breaks. |
| `overflow` | `'clip'` (default) crops excess ink at the frame. `'ellipsis'` shortens a line that exceeds its width and marks the last visible line when additional lines exceed the height. A frame narrower than the ellipsis leaves that line blank. |
| `fitAlign` | Aligns each line horizontally within the inset frame and the whole block vertically. Defaults to `'center'` and accepts the same edges and corners as `frame.anchor`. With `'left-top'`, a long equipment name and a short status on the next line both start at the left edge, even if the name is clipped. |

`wrap` and `overflow` also accept `{input, fallback}`. Invalid or absent
runtime style inputs use the authored fallback or the field default.

The example equipment name uses `readable`. With the camera at 0° and its owner at 135°,
the name reads at −45°. With its owner at 0°, rotating the camera by 180° turns the name
through 180° on screen. The half-turn correction uses diagram coordinates.

Auto width fits the widest authored line. Auto height grows with the lines
produced by wrapping at the resolved width. Text-only decorations can omit either
or both outer bounds. The frame starts at the placement on an axis without outer
bounds, plus its inset and offset. When outer bounds exist, `frame.anchor`
positions the frame within them. Camera fit includes auto-sized decoration frames.

Zoom scales text along with the drawing. Text measurement and both raster paths
use the bundled Fira Code 6.2 Variable at weight 600 and a 1.25 em line advance.
The browser uses its sans-serif fallback for glyphs such as Korean that Fira Code
does not cover. Omitting `font.size` uses 14 diagram units. A label at its minimum
size applies the selected overflow policy. The reader validates element and
frame fields when admitting the document.

## Element alpha

Rectangles, text and images accept `alpha: 0.5` or a binding such as
`alpha: {input: 'fade'}`. A binding uses the latest value on the frame that
applies the update. Finite runtime numbers are clamped to `[0, 1]`. Missing or
non-numeric values use the default of `1`. Element alpha multiplies the alpha of
text ink and image pixels. Use `visible` to control visibility and selection
participation. Connection and polyline styles accept a numeric `alpha`.

```js
const label = {id: 'status', kind: 'text', text: 'Standby', alpha: {input: 'fade'}};
viewer.objects.update('inverter-1', {inputs: {fade: 0.5}});
```

## Headless structure queries

`createStructure(doc)` validates the v1 structure once and returns a read-only query object. Pass a full document or just its `schemaVersion` and `structure`. It reads no appearance and loads no renderer.

```js
import {createStructure} from '@conalog/patch-map/headless';

const structure = createStructure({schemaVersion: 1, structure: rows});
const panel = structure.get(panelId);
const orderedPanelIds = structure.serialMembersOf(stringId);
```

Each result is detached. The standalone structure keeps the data it was created from. Use `viewer.structure` to query the state of an open view after `viewer.objects.update()`.

## Reading objects and connections

```js
const cell = viewer.objects.get('roof.0.2');
cell.structure;   // {kind: 'cell', id, gridId, row, column, placement, bounds}
cell.appearance;  // {kind: 'elements', visible, elements} in this view
cell.inputs;      // {output: 0.64}
const circuits = viewer.structure.connectionsOf('roof.0.2');
const links = viewer.structure.get(circuits[0]).links;
```

- `objects.get(id)` reads detached copies of the latest accepted structure, effective appearance and inputs. Input bindings in authored elements remain expressions. A hidden binding has `visible: false`. A structure with no representation in this view has `appearance: undefined`. Connections in a layout use `{kind: 'line', visible, style}`; coordinate decorations use `{kind: 'polyline', visible, points, style}`.
- A layout decoration has `structure: undefined`. An input owner starts with `inputs: {}`. A row which cannot receive inputs has `inputs: undefined`. An unknown ID or an empty grid cell returns `undefined` for the whole lookup. A repeated tree node identifies the original logical object. Its structural placement always refers to the source drawing.
- `structure.get(id)` reads just the kind-tagged structure. Enumerate occupied cell IDs with `cellsOf(gridId)`, explicit hierarchy edges with `parentOf(id)` and `childrenOf(id)`, and incident connection IDs with `connectionsOf(id)`. `serialMembersOf(id)` returns the directed path in endpoint order, `null` for a nonlinear connection and `undefined` for any other ID. Empty list queries return `[]`. Headless `createStructure(doc)` supports the same six methods.

## Camera and viewport

```js
const saved = viewer.camera.getState(); // {center: [x, y], zoom, rotation}
viewer.camera.focus('roof.0.2');        // Center with the current zoom.
viewer.camera.fit(viewer.selection.get(), {padding: [24, 16]});
viewer.camera.fit();                    // Fit the whole view.
viewer.camera.panBy([40, 0]);           // Canvas-local CSS pixels.
viewer.camera.zoomBy(1.25, {anchor: [120, 80]});
viewer.camera.rotateBy(90);             // Clockwise degrees around the view center.
viewer.camera.setState(saved, {animate: false});
const stop = viewer.on('camerasettled', ({camera, screenBounds}) => saveView(camera));
stop();
```

- `camera.getState()` returns `undefined` before the first successful submission. Afterward, center, zoom and rotation come from the same submitted frame, including mid-animation. Pass that pose to `camera.setState(pose)` or mount with `camera: {initial: pose}`. Without an initial pose, the first measurable mount fits once with 24 px padding. Resizes preserve center, zoom and angle.
- Camera commands animate by default. Use `camera: {animate: false}` at mount, `viewer.camera.configure({animate: false})` while open, or `{animate: false}` on a single command. Disabling animation while moving brings the pose to its destination on the next submission. Reduced motion and direct wheel, trackpad and drag input skip interpolation.
- `focus` and `fit` accept one logical ID or an array. Omitting targets uses the whole view. An empty list yields `{status: 'empty', changed: false}`. A successful command reports `{status: 'applied', changed}`. Unknown and unplaced targets contribute no geometry. A synchronous `filter({id, kind, visible})` can restrict either command. Fit padding defaults to 16 CSS pixels per side and also accepts an `[x, y]` pair.
- In layout, bounds come from structure. Explicit grids include represented cells, and connections include their placed endpoint owners. In the tree, matching occurrences contribute their projected boxes. Fitting a grid uses its own tree node when present, or its represented cells otherwise. Whole-view fit includes decorations and placed line segments. Selection and data updates preserve the camera.
- Animated fit moves the target center toward the screen center while changing zoom by equal ratios. Fit uses smoothstep over 320–400 ms depending on the zoom ratio. Other commands use a 250 ms cubic ease-out by default. Repeated relative commands accumulate their destinations. `rotateTo(degrees, {path, durationMs, normalizeOnComplete, animate})` returns `{cancel, finished}`. Paths are `raw`, `clockwise`, `counterclockwise` and `shortest`. Completion reports `completed`, `cancelled` or `failed`.
- `viewer.camera.configure({zoomLimits: [min, max], wheel: {activationModifier: 'control'}})` constrains scale and requires Ctrl or ⌘ to activate wheel zoom. The mount options under `camera` accept the same settings. The default interactive range of 0.1–8 accommodates scales established by content fitting. Wheel zoom keeps the cursor anchor fixed and leaves native scrolling available if rejected or at a limit.
- `camerasettled` fires after 100 ms of quiet following submission. Its `screenBounds` is the visible area's enclosing world rectangle in left/top/right/bottom order.

## Updating objects

Use `viewer.objects.update(objectId, patch)` for one logical ID. Use
`updateMany(ids, patch)` to apply the same change to a list of IDs, or
`updateMany(rows)` when each object has its own changes. Each row is
`{objectId, ...patch}`.

```js
viewer.objects.update('roof.0.2', {inputs: {output: 0.64}});
viewer.objects.updateMany(viewer.structure.cellsOf('roof'), {visible: false});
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
| `animate` | Optional boolean. Set to `false` to apply the supplied height inputs on their first frame without interpolation, including when resending the current target of an active animation. Applies to each row in a batch. |
| `visible` | Boolean controlling the object's entire bound representation in this view, including repeated occurrences of its logical ID in the tree. Hiding a layout object preserves its values and its connections. |
| `placement` | A partial `{x, y, angle}` for a placed layout object or a standalone decoration with placement. Each supplied coordinate must be finite. |
| `bounds` | Both `width` and `height` in diagram units, finite and positive. Resizing uses the object's existing top-left pivot. Cells, decorations, unplaced equipment and tree nodes retain their authored or projected geometry. |

Each call validates every field and ID before committing. On a validation error
all prior values and the revision remain intact. Repeated rows for the same ID
apply in order, with the last supplied value winning for each key or field.
The core publishes at most one accepted revision per call. A subscriber's
exception is reported after the accepted change. An update affects this viewer's
runtime. The host owns persistence and can pass shared inputs to each open view.

The viewer option `animationMs` sets how long a rectangle or image takes to
reach a new numeric `frame.heightFraction` with quadratic ease-out. It defaults
to 0 (immediate). If repeated rows supply the same input, the last row controls
both its target and whether it animates.
A text label shows the new value on the first frame that applies the update,
even when a bar uses the same input. A change used only for text ends there.

Subscribe with `viewer.on('objectschange', ({revision, ids}) => …)` to refresh an open inspector. Each event gives the accepted revision and distinct logical IDs. Reentrant changes are delivered in revision order. A query inside a listener reads the latest accepted state. All `viewer.on` calls return an unsubscribe function. Post-mount rendering failures raise `error` with the error object and close the view. Startup failures reject `ready`.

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
viewer.interaction.configure({drag: 'box', operation: 'add', partialIntersection: true});
const release = viewer.on('selectionchange', ({selected, source}) => {
  if (source === 'pointer') updateInspector(selected);
});
viewer.selection.set(['roof.0.0', 'roof.0.2']); // Emits selectionchange if the set changes.
viewer.interaction.cancelGesture();                       // For example, the host handled Escape.
release();
```

- `selection.get()` returns a detached ID array. `set/add/remove/toggle(ids)` and
  `clear()` validate and apply the change once. IDs must refer to selectable
  objects bound in this view. API calls can select hidden objects. Repeated tree
  occurrences share one ID and selection outline. A membership change emits
  `{selected, added, removed, source, gesture}` through `viewer.on('selectionchange', listener)`.
  Filter on `source === 'pointer'` for pointer-only changes. `click` fires for a repeated point click
  and carries `objectId: null` for a blank click. After a click commits, independent subscribers
  receive their notifications even if another listener throws.
- Pass `interaction` on mount or change it with `viewer.interaction.configure(policy)`.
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
- `viewer.on('gesture', fn)` reports `gesture` (box or paint), `phase`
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
- `viewer.on('hover', fn)` emits `hover/move/leave`; `viewer.on('tooltip', fn)` emits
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
npm run test:package  # fresh tarball install, TypeScript and installed Google Chrome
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

- A viewer's structural queries reflect accepted moves. A disposed viewer rejects queries with `DISPOSED`.
- The viewer requires the selected appearance view. Grids generate IDs from zero-based positions. Hidden cells retain their IDs, connections and input state.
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
  preserves element order.
- Runtime visibility overrides are removed when an object returns to its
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
  position in the existing instance runs. It admits numeric labels of up to 32
  characters including line breaks, with at most 2,048 active glyphs per
  512-element block. Other scripts, unsupported CSS fills, clipped text, highly magnified or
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
- `createViewer` returns a handle immediately. Views containing text load the
  bundled font once per document before the initial fit and frame. `ready`
  resolves after the first successful submitted frame. Input during startup is
  accepted. `backend: 'auto'`
  tries WebGPU and uses WebGL2 when unavailable during startup. Explicit
  `webgpu` or `webgl2` requires that backend. Initialization failure or early
  disposal rejects `ready`. Device loss or uncaptured GPU error closes the view.
- `viewer.dispose()` releases its subscriptions and detaches the canvas synchronously.
  Backend teardown releases the owned WebGL2 context or WebGPU device and
  canvas configuration.
- Browser pan/wheel zoom, structural object selection event, selection outline,
  resize and idempotent dispose.
  An interrupted height animation begins from the last rendered value. A hidden
  object's first visible frame and text returning from LOD use the latest value.
  Failed images are omitted and reported by asset ID in `diagnostics.snapshot().assets`.
- Benchmarks import `createDiagnosticViewer` from `@conalog/patch-map/diagnostics`. It returns the same service handle with an additional `diagnostics` property providing live read-only stats, the mounted canvas, captured frame, core inspection and `snapshot()`. Set `capture` or pass `onFrame` to that factory to enable readback or frame instrumentation. With an `onFrame` observer, `logical` reports the latest
  offscreen-only revision per object since the previous frame. These updates
  do not request an extra draw.
- Basic multiline CanvasTexture text and supplied SVG images. Text LOD below
  zoom .4 is a local threshold. Stored elements follow the object by default.
  See [Text elements](#text-elements) for readable orientation, frame sizing, wrapping and overflow.
- Relation lines connect object centers, including hidden endpoints. Decoration
  lines are not relations. An unplaced endpoint omits its segment. Ports and custom endpoint anchors remain open.
- In diagnostic runs, `diagnostics.setCamera({pan: {x, y}, zoom})` sets the raw canvas translation for reproducible pixel checks. `diagnostics.frameCanvas` exposes the latest submitted image when capture is enabled. Rectangles accept `border: {width, color}` and converted links may use `cap: 'round'`.

## Local qualification and limits

The local renderer keeps one description per element. Hit testing uses the
published order in a reverse linear scan. Numeric labels can use the shared
glyph page. Other labels use CanvasTexture entries keyed by string, color and
frame dimensions and text policy. Wide frames sample the fitted glyph size and
crop the Canvas texture to the visible ink. Zoom and pan reuse the texture.
Each Canvas raster is limited to 4,096 texels per side and one megapixel
(1,048,576 texels) for unusually long or multiline text. The rebuild status records measured scenarios
and qualification results.

Live backend switching, full alpha round-trip conversion, editing/Undo and grid mutation
are out of the local scope, along with
shape-general geometry, overflow/image-alpha precise hit, relation selection,
public editor transactions, shared-definition replacement, SVG editor,
custom font registration, general miter/bevel joins, asset retry policy or long-run leak
qualification. The local tarball passes strict TypeScript checks in a fresh
NodeNext project and a Bundler project. The same consumer runs structure and
conversion in Node and renders in Chrome WebGL2. Registry release qualification
is pending.

## Real-map checks

Supply the original JSON and a resources JSON with `colors` (token to CSS
color) and `images` (legacy URL to local SVG path relative to that resources
JSON). The converter validates references, reports conversion losses and writes
`full-v1.json`, `sample-v1.json`, their `*-v1-initial.json` update arrays and
`manifest-v1.json` under the output directory.

```sh
node tools/kuchinashi.mjs --source "$PATCHMAP_KUCHINASHI_SOURCE" \
  --resources "$PATCHMAP_KUCHINASHI_RESOURCES" --out artifacts/kuchinashi
```

To check the converted sample and its sidecar, run
`PATCHMAP_TEST_SCENE=/artifacts/kuchinashi/sample-v1.json npm run test:browser`.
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
with the same server, `artifacts/kuchinashi/full-v1.json` and its external initial inputs. It uses the
same panel duplication, workload configuration and input worker as the CLI.
Choose ×1 or ×2, a backend and a workload, then start or stop updates while
exploring the map. The interactive panel labels fit the number and unit on
two lines. The page reports the active canvas size's interactive
frame and draw statistics. Use the CLI for the fixed camera and viewport
comparison.

To enable the PixiJS comparison after `npm ci --ignore-scripts`, run
`npm run build:benchmark-alpha` in this package. The page loads the npm
`@conalog/patch-map@1.0.0-alpha.12` release with PixiJS 8.22.0 when selected. The benchmark installs that release under the dev dependency alias `@conalog/patch-map-pixi`.
Both engines read the same v1 document and initial input array. A benchmark-only adapter
projects that document into the comparison release’s records. It scales partial static rectangles to their v1 bounds. With unequal horizontal and vertical scales, the Pixi comparison also scales their corner radii and stroke widths. The panel IDs, links, scale, input seed and period are shared. **장면 적용** loads a static view. **부하 실행** uses the selected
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
- `tests/stored-views-browser.mjs` compares actual panel clicks, camera and pixels in both views. `tests/schema-geometry-browser.mjs` covers rotated placement, unplaced segments and extended hit on a submitted frame.
- `tests/core.test.mjs`: focused state/ID/binding/order/change/disposal assertions.
- `tests/browser.mjs`: headless installed Chrome WebGPU and WebGL2, interaction,
  zero/missing, visibility, selected owner, alpha-composite pixel, sRGB fill color pixel, dispose.
- `artifacts/browser-result.json`, `artifacts/small-viewer.png`: latest run.
  Set `PATCHMAP_TEST_ARTIFACT_DIR` to keep results from separate runs.
- Pixel test catches missing rendering, not just positive geometry dimensions.
  Initial backface culling and custom-shader output color-space defects were caught and fixed before the passing run.
- Browser tests are automated browser input, not OS/hardware input or a benchmark.
  A successful dispose assertion does not prove absence of long-duration leaks.
