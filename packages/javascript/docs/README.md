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
or `ConvertedDocument` from `/convert`. Both subpaths can
be used in a Node project without DOM types. The converter validates legacy data
at runtime. Use `BlueprintInput` when authoring legacy fixtures in TypeScript.
`/diagnostics` remains an untyped entry for local instrumentation.

## Open a stored document

See [the structure and appearance boundary](../../../docs/rebuild/STORAGE-V1.md#structure와-appearance의-경계) for the rules and a complete JSON example.

```js
import {createViewer} from '@conalog/patch-map';

const host = document.getElementById('map');
if (!host) throw new Error('Missing map container');

const response = await fetch('/examples/storage-v1.json');
if (!response.ok) throw new Error('Could not load the drawing');
const drawing = await response.json();
const viewer = createViewer(host, {
  ...drawing, view: 'layoutView', ariaLabel: 'Panel layout',
});

const stopDetails = viewer.on('click', ({objectId}) => {
  if (objectId === null) return;
  console.log('Object details', viewer.objects.get(objectId));
});
viewer.on('selectionchange', ({selected}) => console.log('Selected IDs', selected));
viewer.on('camerasettled', ({camera}) => {
  localStorage.setItem('patch-map-camera', JSON.stringify(camera));
});
await viewer.ready;

// Call stopDetails() when the inspector closes.
// Call viewer.dispose() when the host unmounts to release remaining subscriptions.
```

Pass the required `structure` and `appearance` fields at the top level of the options. Optional document `metadata` can be passed at the same level. The viewer validates the storage fields before mounting and keeps its runtime state independent of the caller’s object.

Give each host a nonzero size. Use `view: 'treeView'` for a second, independently controlled tree. Each viewer returns `objects`, `structure`, `camera`, `selection`, `interaction`, `highlight`, `on`, `ready` and `dispose`. [Interactive layout example](../examples/storage-v1.html)

## Viewer events

Subscribe with `viewer.on(type, listener)`. The return value is a function
that removes that listener. Subscribe before the action you want to observe.
Read current selection with `selection.get()` and the last submitted pose with
`camera.getState()`.

| Use | Event | When it fires |
|---|---|---|
| Open or refresh details for a clicked object | `click` | A click is confirmed, including a repeat click. `objectId` is the pointer hit's ID, or `null` if there is no hit. |
| Refresh a selection list | `selectionchange` | The logical selection changes. The selection outline updates on a subsequent frame. |
| Preview or finish box and paint selection | `gesture` | On start, update, end or cancel. End reports candidates even when selection stays the same. |
| Track the pointer over objects | `hover` | On entering a new target (`phase: 'hover'`), moving within it, or leaving it. |
| Show, move, hide or pin a host tooltip | `tooltip` | The tooltip target, position or pin state changes. |
| Refresh an inspector after a runtime update | `objectschange` | A revision is accepted. Rendering can follow in subsequent frames. |
| Save the current camera pose | `camerasettled` | A submitted pose has been quiet for 100 ms. |
| Handle renderer failure | `error` | The renderer fails after the first successful frame and the viewer closes. |
| Report a failing event subscriber | `listenererror` | A `viewer.on()` listener throws or returns a rejected Promise. |

### Handling errors

```js
try {
  const viewer = createViewer(host, {...drawing});
  viewer.on('error', error => console.error('Renderer failed', error));
  viewer.on('listenererror', ({event, error}) => console.error(event, error));
  await viewer.ready;
  // Keep the viewer for this host. Call viewer.dispose() when it unmounts.
} catch (error) {
  console.error('Could not open the map', error);
}
```

Invalid setup, commands and configuration can throw synchronously. Startup
failures after the handle is returned reject `ready`. Input policy errors in
`isSelectable`, `resolveGesture` and `resolvePointSelection` propagate through
the browser's pointer event handler and abort the active press.
The `listenererror` path handles observer failures and preserves the accepted
change and other listeners. The viewer logs the failure to the console if
there is no `listenererror` subscriber or a handler for it fails.

## Import an existing blueprint

Import `convertBlueprint` from `@conalog/patch-map/convert` in Node or the browser.
Pass a legacy record array, `{children}`, or a service envelope with that data under
`data`. Run it once when opening or replacing a blueprint. Existing v1 documents
go directly into `createViewer`.

```js
import {convertBlueprint} from '@conalog/patch-map/convert';
import {createViewer} from '@conalog/patch-map';

const document = convertBlueprint(blueprint);
const viewer = createViewer(host, {
  ...document,
  view: 'layoutView',
  palette: {primary: {base: '#1875bb'}},
});
await viewer.ready;
```

`document` is the serializable v1 layout. Identical ordered element definitions
are shared. A definition used once is emitted as scene `elements` without a definition wrapper; grid templates
used by multiple cells remain shared. Element IDs are preserved when inlining,
and structural IDs are preserved. Elements store their initial values directly. Later changes use
object and element IDs through the viewer’s object APIs. The importer supports groups,
layers, grids, items, standalone images/text/rectangles and connections. Owner
transforms accept `attrs.angle` in degrees and `attrs.rotation` in radians.
Each grid cell's element alpha includes the authored group, grid, cell template
and component alpha factors.
The converter also accepts coordinate paths as `type: 'polyline'` with local
`points` and optional `style`. It applies the owner transform to the points
and emits a structural polyline and a line style reference in the scene.
Stored placement contains `x`, `y` and an optional nonzero `angle`. Legacy `attrs.scaleX` and
`attrs.scaleY` are omitted during import. Set dimensions through object `bounds` or grid `cellBounds`.
Metadata fields are written directly to the converted object or grid
`attributes`. An existing attribute takes precedence for a duplicate key.
For `display: 'panelGroup'`, imported metadata omits `size` and `spec.model`.
For `display: 'inverter'`, the importer omits the model and cached string list.
DC switches and MPPTs become unplaced objects in `structure` with their original
IDs. The legacy scoped parent path resolves to a hierarchy edge from the MPPT to
the original connection. Distinct nodes whose IDs collide in the v1 namespace
get numeric suffixes.
Other inverter specification fields are preserved.
For scene object references, `visible` and `interactive` fall back to the chosen
definition and then to `true`. The converter omits redundant `true` flags.
An authored `locked: true` disables interaction for the imported object or grid.
Group, layer and canvas locks apply to all their descendants. A locked grid item
template also disables interaction for its cells.
Complete converted elements omit neutral defaults such as `visible: true`,
zero frame offsets/insets, center anchoring, square corners,
`wrap: 'none'` and `overflow: 'clip'`. Opaque lines omit `alpha: 1`.
Colors, text (including empty strings), font sizes, dimensions and authored bar
`heightFraction` remain explicit. Partial overrides are not compacted.
Lines with the same width, cap, join and alpha share one named line definition.
Different colors are stored as scene `overrides.color`; a color common to the
whole group is stored once in the definition. A line style used once stays inline.
Imported hierarchy rows have generated 15-character alphanumeric Nano IDs.
The importer uses the child ID and checks for collisions with existing IDs.
Changing only the parent keeps the hierarchy ID stable.
Child components retain their local offsets. Child-local rotations are omitted. Standalone text starts at its authored origin and uses
`style.fill` with a black default. Pixi item and grid text use `tint` with a white
default. The importer maps both source color fields to v1 text `fill`.
A valid legacy `autoFont: {min, max}` becomes a size range,
and a positive numeric `style.fontSize` becomes a fixed size. An omitted font size
uses Pixi's default of 16. Supported `style.fontWeight` values become numeric
`font.weight`. `wordWrap: true` maps to `wrap: 'word'`, including
when Pixi sets `breakWords: true`. Legacy ellipsis maps to v1 ellipsis.
Text wraps within its v1 frame and uses the v1 font and line metrics.
Legacy visible overflow is clipped. Standalone Pixi text with
no authored size becomes a content-sized structural object and a legacy auto-font
range uses its minimum size, as it does in Pixi without a content frame.
The importer combines inherited and authored Pixi `attrs.alpha` into element
`alpha`. For text, it also multiplies the result by `style.alpha`. Connections
combine the inherited alpha with the legacy line style's `opacity` or `alpha`.

Use `frame.inset` for element spacing in v1. A number applies to all four sides.
`inset: {x: 3, y: 4}` applies 3 to the left and right and 4 to the top and bottom,
in local units. An explicit `top`, `right`, `bottom`, or `left` takes precedence over its axis.
Unspecified sides on a base element default to zero. A negative side extends the
available area. Object-valued overrides and runtime patches retain unspecified sides.
A runtime axis value of `null` restores each side on that axis to its own authored
value. Object-valued insets are exposed as individual sides in viewer queries.
The importer writes a single number for four equal sides and uses `x` or `y`
for an equal pair of opposite sides.
The importer handles Pixi padding and margins
by component: a background fills the owner, bars and icons retain their padded
size and only anchored edges shift, and all four text margins affect fitting.
Fitted text preserves the padded center on each unanchored axis. Use `align`
to position its lines within the frame (see [Text elements](#text-elements)).

The importer uses the `primary.light` palette token for connections and polylines
whose source omits `style.color`. Set `palette.primary.light` to change that default.
The importer keeps the first link for each directed endpoint pair. Grid cells
with `1` or a string, including `''`, are visible. A cell with `0` is retained
as hidden when `inactiveCellStrategy: 'hide'`. Other entries remain empty.

Element layout, IDs and status image variants follow fixed conversion rules.
An element ID uses its role such as `background`, `bar`, `text` or `icon`. When
that role repeats, it uses `role:<encoded component ID>`, or `role:@<index>` for an
unnamed component. The index starts at zero in paint order. An image variant
appends `:image:<encoded source alias>` so two aliases can share an asset and still
have separate frames. Each object or grid cell can update its own elements using
the stored IDs.
The importer applies the inverter label, bar and frame layout and prepares the
status image variants. The converter resolves standard PlantMap aliases to the
file-service SVG URLs and writes those URLs into the v1 document. For custom
images, put the URL in the legacy `source` field as a string or `{src}`.
Runtime element patches take final color strings and v1 image references.
The importer writes a source used once directly into its inline element or
element override. When multiple serialized fields reference the same source,
it registers the source once under a readable role name such as `edge` or
`inverter` in `appearance.assets`. Name collisions use numbered suffixes. An `asset: null` patch restores each object's effective authored source.

Standalone images, rectangles and text are structural objects. The importer sets `attributes.display` to `'rect'` for standalone rectangles and `'text'` for standalone text. Their scene entries use `ref` to link to the structural object's placement and bounds. Natural-size text can omit either structural bounds axis. It remains addressable by the same object and element APIs, including bounds updates. The converter marks standalone shapes `interactive: false`.

Conversion rounds numeric stored fields to two decimal places, including opaque attribute values; decimal ties round away from zero (`10.075 → 10.08`, `-10.075 → -10.08`). It preserves strings and runtime update precision. Positive bounds or font sizes that round to zero are rejected. Only actual numeric values are rounded; text, IDs and URLs are unchanged.

The importer accepts Pixi connection endpoints as string IDs or `{id}` and writes string IDs to v1. It preserves custom connection attributes and omits empty `attributes`. For string circuits it keeps `attributes.display: 'string'` and drops `attributes.color` and `attributes.parent`. The line color is stored in appearance, and the importer uses the original parent reference to build the hierarchy. A standalone image's element ID is `image`; a standalone rectangle uses `rect`. Internal object components retain role IDs such as `icon` and `background`; runtime consumers update elements by these stored local IDs.

Shared object definition names come from their source display classification (`edge`, `combiner`, `inverter`, `panel`) or primitive kind. Asset, image tint, fill and border-color differences can use `overrides.elements` when other fields and field presence match. Shared equipment roles use `equipment`; other mixed roles use `object`. The converter omits the asset in named shared image definitions. Each scene binding supplies it through `overrides.elements`, even when the asset is the same. An unresolved asset-less binding is rejected. Inline images require `asset`. Composition differences keep separate definitions with numbered suffixes. Definition names and structural IDs have separate roles.

## Image elements

```js
const waiting = {id: 'waiting', kind: 'image', asset: '/images/loading.svg'};
const plan = {id: 'plan', kind: 'image', asset: '/images/site-plan.png'};
const status = {id: 'status', kind: 'image',
  asset: '/images/default-device.svg', tint: {token: 'primary.base'}};
viewer.objects.update('inverter-1', {elements: {update: [
  {id: 'status', asset: '/images/warning.svg', tint: '#ff8844'},
]}});
```

Image elements accept names in `appearance.assets`, HTTP(S) URLs, root-relative
paths, image data URLs and blob URLs. Asset declarations can also use a
page-relative path. A replacement appears once loaded.
An optional `tint` multiplies the image's RGB by a `#RGB` or `#RRGGBB` color,
RGB integer or stored palette token. White preserves the source colors. Opacity
uses `alpha`. Runtime patches take the same color values, and
`tint: null` restores the authored tint. The converter preserves supported
legacy image colors, including palette references.

The viewer can batch small images through shared texture
pages. It keeps draw order and the same asset references. While a page is
being prepared or when an image cannot use the page safely, the viewer draws
the original texture. Pages and pending uploads are bounded per viewer.
An element patch with `asset: null` restores its authored image.

## Text elements

```js
const powerLabel = {
  id: 'power', kind: 'text', text: '0 W', fill: '#fff',
  frame: {inset: 4}, font: {size: {min: 8, max: 14}},
  wrap: 'none', overflow: 'clip',
};
const equipmentName = {
  id: 'name', kind: 'text', text: 'INV 01', orientation: 'readable',
  font: {size: 9, weight: 700}, wrap: 'word', overflow: 'ellipsis', align: 'top',
};
const note = {
  id: 'note', kind: 'text', text: 'Note',
  frame: {width: '75%', height: 'auto', anchor: 'left-top'},
  wrap: 'word', align: 'left-top',
};
// Structure owns placement; the referenced scene owns the text element.
const zoneObject = {kind:'object',id:'zone-a',placement:{x:20,y:16}};
const zoneName = {ref:'zone-a',elements:[{id:'label',kind:'text',text:'A 구역'}]};
```

| Option | Values and behavior |
| --- | --- |
| `text` | A string, including empty. Omission produces empty text. |
| `fill` | A CSS color string or a [stored color token](#color-palette). Defaults to `'#10243b'`. |
| `alpha` | A number from 0 to 1. The same field applies to rectangles and images. See [Element alpha](#element-alpha). |
| `frame.width`, `frame.height` | Set each axis independently. Omit it to use the inset-adjusted outer size, or the content size if the outer size is absent. Use `'auto'` to size to content even inside an owner. A number sets a size in diagram units. A percentage requires an outer size on that axis. |
| `font.size` | A positive number fixes the size in diagram units. `{min, max}` selects the largest size that fits both frame dimensions within the positive limits. Range fitting requires both frame dimensions to be resolved before measuring the text. Update `font.size` through an element patch. |
| `font.weight` | `300`, `400`, `500`, `600`, or `700`. Defaults to `600`. An element patch with `font: {weight: null}` restores the authored weight. |
| `wrap` | `'none'` (default) keeps authored lines. `'word'` adds breaks at breakable spaces and keeps unbroken tokens together. Both honor explicit line breaks. |
| `overflow` | `'clip'` (default) crops excess ink at the frame. `'ellipsis'` shortens a line that exceeds its width and marks the last visible line when additional lines exceed the height. A frame narrower than the ellipsis leaves that line blank. |
| `align` | Aligns each line horizontally within the inset frame and the whole block vertically. Defaults to `'center'` and accepts the same edges and corners as `frame.anchor`. With `'left-top'`, a long equipment name and a short status on the next line both start at the left edge, even if the name is clipped. |

Text style fields can be updated through an element patch.

The example equipment name uses `readable`. The owner and camera rotations set the
screen angle. If the name would read upside down, it turns 180° about the frame
center. For example, an owner at 45° and camera at 50° gives the name a screen
angle of −85°. Vertical names read at −90°. The frame keeps its position and
hit area. The default `follow` orientation applies both rotations directly.

Auto width fits the widest authored line. Auto height grows with the lines
produced by wrapping at the resolved width. Text-only objects can omit either
or both outer bounds. The frame starts at the placement on an axis without outer
bounds, plus its inset and offset. When outer bounds exist, `frame.anchor`
positions the frame within them. Camera fit includes auto-sized text frames.

Zoom scales text along with the drawing. Measurement and rasterization use
the bundled Fira Code 6.2 Variable and a 1.25 em line advance. The shared glyph
atlas is for weight 600. Other weights use the whole-label texture path.
The browser uses its sans-serif fallback for glyphs such as Korean that Fira Code
does not cover. Omitting `font.size` uses 14 diagram units. A label at its minimum
size applies the selected overflow policy. The reader validates element and
frame fields when admitting the document.

## Element alpha

Rectangles, text and images accept a finite numeric `alpha` in `[0, 1]`.
Omission defaults to `1`. Runtime `null` restores the authored alpha or this default.
Element alpha multiplies the alpha of text ink and image pixels. Use `visible`
to control visibility and selection participation. Connection and polyline styles
accept a numeric `alpha`.

```js
const label = {id: 'status', kind: 'text', text: 'Standby', alpha: 1};
viewer.objects.update('inverter-1', {elements: {update: [{id: 'body', alpha: 0.5}]}});
```

## Headless structure queries

`createStructure(doc)` validates the v1 structure once and returns a read-only query object. Pass a full document or just its `structure`. It reads no appearance and loads no renderer.

```js
import {createStructure} from '@conalog/patch-map/headless';

const structure = createStructure({structure: rows});
const panel = structure.get(panelId);
const orderedPanelIds = structure.serialMembersOf(stringId);
```

Each result is detached. The standalone structure keeps the data it was created from. Use `viewer.structure` to query the state of an open view after `viewer.objects.update()`.

Every stored structure kind accepts an optional string `label`. Empty and duplicate names are valid. Read the label through `structure.get(id)?.label` or `objects.get(id)?.structure.label`. Write display text separately on a text element. The blueprint importer promotes legacy names to this root field, preferring `label`, then `attrs.label`, then `attrs.metadata.label`, and removes the duplicate attribute field. Grid names belong to the grid record.

## Reading objects and connections

```js
const cell = viewer.objects.get('roof.0.2');
cell.structure;   // {kind: 'cell', id, gridId, row, column, placement, bounds}
cell.appearance;  // {kind: 'elements', visible, elements} in this view
cell.appearance.elements; // Effective element values, including runtime patches
const circuits = viewer.structure.connectionsOf('roof.0.2');
const links = viewer.structure.get(circuits[0]).links;
```

- `objects.get(id)` reads detached copies of the latest accepted structure, effective appearance and element values. Optional element defaults can remain omitted in these records; for example, read visibility as `element.visible ?? true`. A hidden binding has `visible: false`. A structure with no representation in this view has `appearance: undefined`. Connections use `{kind: 'line', visible, style}` and polylines use `{kind: 'polyline', visible, style}` in layout appearance. Polyline points are available in `structure.points` and through `structure.get(id)`.
- Standalone rectangles, images, text and polylines have structural IDs. An unknown ID or an empty grid cell returns `undefined` for the whole lookup. A repeated tree node identifies the original logical object.
- `structure.get(id)` reads just the kind-tagged structure. Enumerate occupied cell IDs with `cellsOf(gridId)`, explicit hierarchy edges with `parentOf(id)` and `childrenOf(id)`, and incident connection IDs with `connectionsOf(id)`. `serialMembersOf(id)` returns endpoint order when all links form one directed path, `null` for other connections and `undefined` for any other ID. Empty list queries return `[]`. Headless `createStructure(doc)` supports the same six methods.

## Camera and viewport

```js
const saved = viewer.camera.getState(); // {center: [x, y], zoom, rotation}
viewer.camera.focus('roof.0.2');        // Center with the current zoom.
viewer.camera.fit(viewer.selection.get(), {padding: [24, 16]});
viewer.camera.fit();                    // Fit the whole view.
viewer.camera.panBy([40, 0]);           // Canvas-local CSS pixels.
viewer.camera.zoomBy(1.25, {anchor: [120, 80]});
viewer.camera.rotateBy(90);             // Clockwise degrees around the view center.
if (saved) viewer.camera.setState(saved, {animate: false});
```

- `camera.getState()` returns `undefined` before the first successful submission. Afterward, center, zoom and rotation come from the same submitted frame, including mid-animation. Pass that pose to `camera.setState(pose)` or mount with `camera: {initial: pose}`. Without an initial pose, the first measurable mount fits once with 24 px padding. Resizes preserve center, zoom and angle.
- Camera commands animate by default. Use `camera: {animate: false}` at mount, `viewer.camera.configure({animate: false})` while open, or `{animate: false}` on a single command. Disabling animation while moving brings the pose to its destination on the next submission. Reduced motion and direct wheel, trackpad and drag input skip interpolation.
- `focus` and `fit` accept one logical ID or an array. Omitting targets uses the whole view. An empty list yields `{status: 'empty', changed: false}`. `{status: 'applied', changed}` is the synchronous result of accepting the request. The final pose becomes readable after the renderer submits the target frame, including with `animate: false`. `changed` compares the new destination to the previous destination, which can still be in progress. Unknown and unplaced targets contribute no geometry. A synchronous `filter({id, kind, visible})` can restrict either command. Fit padding defaults to 16 CSS pixels per side and also accepts an `[x, y]` pair.
- A startup `focus` or `fit` uses the prepared font geometry for its first submitted pose. Filter decisions are reused for that measurement. When a filter issues a camera command, the outer `focus` or `fit` measures and applies from its original camera basis.
- In layout, bounds come from structure. Explicit grids include represented cells, and connections include their placed endpoint owners. In the tree, matching occurrences contribute their projected boxes. Fitting a grid uses its own tree node when present, or its represented cells otherwise. Whole-view fit includes decorations and placed line segments. Selection and data updates preserve the camera.
- Animated fit moves the target center toward the screen center while changing zoom by equal ratios. Fit uses smoothstep over 320–400 ms depending on the zoom ratio. Other commands use a 250 ms cubic ease-out by default. Repeated relative commands accumulate their destinations.
- `rotateTo(degrees, {path, durationMs, animate})` returns `{cancel, finished}`. The default path, `raw`, preserves the requested angle, including full turns. The `clockwise`, `counterclockwise` and `shortest` paths normalize the reported angle to `[0, 360)` after the final frame is submitted. This angle is available from `getState().rotation` and `finished.angle`. Completion reports `completed`, `cancelled` or `failed`.
- `viewer.camera.configure({zoomLimits: [min, max], wheel: {activationModifier: 'control'}})` constrains scale and requires Ctrl or ⌘ to activate wheel zoom. The mount options under `camera` accept the same settings. The default interactive range of 0.1–8 accommodates scales established by content fitting. Wheel zoom keeps the cursor anchor fixed and leaves native scrolling available if rejected or at a limit.
- `camerasettled` reports the view after 100 ms of quiet following camera submission. Each event describes the latest stable pose. Use `camera.getState()` to read the current submitted pose when subscribing. An individual `fit()` or `focus()` has no completion event. The event's `worldBounds` is the axis-aligned rectangle enclosing the visible area in **world coordinates**, in left/top/right/bottom order.

## Stored scene appearances

`definition` accepts a shared definition name only. Inline object
entries write `elements` directly, including explicit local IDs for a single
text or image. A scene entry cannot combine `definition` with inline `elements`,
or attach `overrides` to its own inline presentation.

```js
{ref: 'panel', elements: [{id: 'bar', kind: 'rect', fill: '#008800'}]}
{ref: 'other', definition: 'panelStyle', overrides: {elements: [{id: 'bar', fill: '#ff0000'}]}}
{ref: 'title', elements: [{id: 'caption', kind: 'text', text: 'Area'}]}
```

Grid cells and tree nodes can inherit a default presentation and supply only
`overrides`. Element overrides match existing IDs and retain element order and
kind. Overrides cannot specify definition or element `kind`, including an unchanged kind. Stored overrides are partial authored values; runtime `null` resets to the
initial value after those overrides have been applied.

An inline connection writes `{ref: 'wire', kind: 'line', width: 4, color: '#112233'}`.
Shared line styles use `{ref: 'wire', definition: 'line1', overrides: {color: '#112233'}}`.
A connection can store separate link paths under one ID. The layout draws each path
with the connection's style, and the tree retains the connection and its explicit
hierarchy. Automatic panel children require a single directed path.
A standalone polyline has a structure row
`{id: 'boundary', kind: 'polyline', points: [[0, 0], [120, 0], [120, 40]]}`.
Its scene entry uses the same inline or shared line style as a connection,
for example `{ref: 'boundary', definition: 'line1'}`. Reference and inline
style fields are mutually exclusive. Definitions resolve when opening a view;
changing the source document does not modify an already open viewer.

`join` shapes each continuous turn in polylines and connections. Use `round`
for a rounded corner, `bevel` for a clipped corner, or `miter` for a pointed
corner. See the [v1 line style contract](../../../docs/rebuild/STORAGE-V1.md#두-뷰의-표현)
for defaults, sharp turns and connection branches.

### Color palette

Store default colors in nested groups in `appearance.palette`, for example
`{primary: {base: '#1875bb', dark: '#083967'}}`. A rectangle or text `fill`, a rectangle
`border.color`, and a connection or polyline `color` can use a direct
color string or a reference such as `{token: 'primary.base'}`.
Dots separate the path segments and cannot appear in a palette key.
Line colors accept browser CSS syntax such as `rgb(255 0 0)`. Set line opacity with `alpha`.

Pass `palette: {primary: {base: '#228833'}}` to `createViewer` to override
just `primary.base`. `primary.dark` still uses the document's color.
Palette leaves are opaque `#RRGGBB` strings. The viewer ignores host-only
color paths. Unknown token references and invalid declared colors fail
when opening the view.

Color fields in `objects.update()` and both `updateMany()` forms accept the
same references. The viewer resolves them against its active palette during
validation. An undeclared or malformed token rejects the whole batch.
Object queries return resolved colors. A runtime color reset via `null`
restores the color after applying the stored overrides and the viewer's palette.

The Pixi importer always writes the default `primary.light/base/dark`,
`gray.base/dark`, `red.base`, `black` and `white` to the document palette.
It maps legacy Pixi color names to current token names and accepts direct color
values. To store a themed document, edit `appearance.palette` after conversion.
If a legacy color combination cannot be represented by one token, the importer
calculates and stores a literal color using the defaults. A pure white mask
preserves the other color token.

## Updating objects

Use `viewer.objects.update(objectId, patch)` for one logical ID,
`updateMany(ids, patch)` for the same change across objects, or
`updateMany([{objectId, ...patch}])` for different changes.

```js
viewer.objects.update('inv', {
  bounds: {width: 60, height: 70},
  elements: {update: [
    {id: 'bar', fill: '#138476', frame: {heightFraction: 0.64}},
    {id: 'text', text: '640 W', fill: {token: 'white'}, font: {size: 12}},
    {id: 'icon', frame: {inset: {top: 8}}},
  ]},
});
viewer.objects.update('inv', {elements: {update: [{id: 'bar', fill: null}]}});
viewer.objects.update('wire', {style: {color: {token: 'primary.dark'}}});
```

| Patch field | Meaning |
|---|---|
| `elements.add` | Inline element definitions with free local IDs. Images require an asset. Additions appear above the owner's surviving elements in list order. |
| `elements.update` | Partial changes to existing elements selected by local `id`. Nested fields merge. Omitted fields retain their values. `null` restores the corresponding authored field, including scene or cell overrides. A field absent from the baseline returns to its field default. |
| `elements.remove` | Local element IDs to remove. Removing an absent ID succeeds. |
| `elements.move` | Place a local element immediately `before` or `after` another element in the same object. |
| `animate` | Overrides the supplied rectangles’ authored height animation policies for this row. `false` also snaps an active animation to its unchanged target. |
| `visible` | The entire object's visibility in this viewer, including repeated tree occurrences. |
| `placement` | Partial `{x, y, angle}` for placed layout objects. |
| `bounds` | Positive finite `width` and `height` for placed layout objects. |
| `style.color` | Color string, palette reference, or `null` for a connection or polyline in the layout view. `null` restores the authored color. |

Element patches support the scalar and nested fields of the element's kind,
including frame, inset, alpha, rectangle fill, text, font, image asset and image tint.
Use the same operations in either `updateMany` form. Each operation is optional.
The runtime `elements` field accepts this operation object. Stored definitions
and `overrides.elements` use their element arrays.

```js
viewer.objects.update('inv', {
  elements: {
    add: [{id: 'alarm', kind: 'text', text: 'Inspection required'}],
    update: [{id: 'text', text: '640 W'}],
    remove: ['old-note'],
    move: [{id: 'alarm', after: 'text'}],
  },
});
```

Element IDs are unique within the owner. Adding an existing ID or using the same
ID across `add`, `update`, and `remove` in one row rejects the batch. Repeated updates within
one operation merge in order. Repeated removals succeed. Both `updateMany` forms
process their rows in order, including repeated object IDs. A later row can update
an earlier addition, or add an ID removed by an earlier row. Invalid requests
throw synchronously before any state changes or events for the batch. A successful
update returns `undefined`.

Each row applies `move` after its other element operations. A move needs an `id`
and exactly one of `before` and `after`. Both IDs must exist in the owner's
resulting list and identify different elements. The row can add or update a moved
element, and a newly added element can serve as the anchor. Moves run in array
order. For example, moving `a` and then `b` after `label` puts `b` immediately
after `label`, followed by `a`. Use `b` after `a` to keep `a` and `b` in that order.

`objects.get(id).appearance.elements` reads the accepted back-to-front order.
A move preserves the owner's scene order, the elements' reset values, active
animations, and image loads. Repeated tree occurrences use their logical owner's
order. When the final sequence and identities match the starting list, the viewer
skips reordering and processes any other accepted changes as usual.

An owner with `objects.get(id)?.appearance?.kind === 'elements'` can receive
operations while hidden or while its list is empty. Removing the last element
keeps that owner available. Additions preserve the object's scene order and the
relative order of surviving elements. Removing an ID and adding it again creates
a new element. Its reset baseline is the definition supplied in that addition.
The previous element's pending image or animation work cannot change the new one.
Stored definitions and unaffected objects retain their shared data. An omitted `font.size` uses 14; an omitted rectangle border width/color uses 0/white. Clearing an unauthored nested style restores those field defaults.
A patch only changes this viewer's runtime. The host owns persistence.

Repeated rows merge in order by object ID, element ID and nested field.
`frame.heightFraction` applies to rectangles. The last row supplying the fraction or resetting the rectangle's frame controls its animation. Style-only patches keep an active height animation running.
Rectangles accept `animate: false` in `appearance` to apply height fraction changes on the update frame. The authored default is `true`, which uses a fixed 200 ms quadratic ease-out. A boolean `animate` on the update row takes precedence for that update. Use `frame.height` to resize an image or text frame on the update frame.
For readable rectangles, the effective authored frame selects the rotation
pivot for all runtime height patches, including resets.
Input binding expressions and `inputs` updates are rejected.

Subscribe with `viewer.on('objectschange', ({revision, ids}) => …)` to refresh
an open inspector. The event gives the accepted revision and distinct logical
IDs. The list can include affected connections after a geometry update and can
be empty, for example after `updateMany([])`. Reentrant changes are delivered
in revision order. A query inside a listener reads the latest accepted state.

### Updating an object's layout

With a compound update the object's new placement or size and its element
patches reach the same submitted frame. Numeric bars can still animate toward
their new targets. The object's selection outline, pointer hits and attached
lines follow the submitted geometry. Selection and camera stay in place.
Subsequent `focus` and `fit` commands read the updated bounds. Large element-only
batches may continue across several frames.

## Selection and host input

Each mounted view keeps its own runtime selection of logical IDs. Clicking a grid
cell returns its generated ID in either view. The camera stays in place.
Use the `selectionOutlineColor` option when creating a viewer to set the outline
color for all selected objects in that view. It accepts a Three.js color string
or a reference such as `selectionOutlineColor: {token: 'primary.base'}`.
The reference must be declared in `document.appearance.palette` and uses any
matching `palette` override supplied to the viewer. The default is orange
(`#ef6c00`).
The selection outline is drawn inside the object bounds. Its screen width is
`clamp(3 × zoom, 2, 3)` CSS pixels, so it measures 2 px at 50% zoom and
stays at 3 px from 100% zoom upward. Picking uses the same object geometry at every zoom.

```js
// For example, a toolbar button enables additive box selection.
viewer.interaction.configure({drag: 'box', operation: 'add', clearOnBlankClick: 'never'});
```

### Shift shortcuts

```js
viewer.interaction.configure({
  drag: 'pan',
  operation: 'replace',
  clearOnBlankClick: 'single',
  resolveGesture: ({modifiers}) => modifiers.shift ? {drag: 'box', operation: 'add'} : undefined,
  resolvePointSelection: ({objectId, selected, modifiers}) => {
    if (!modifiers.shift) return undefined;
    return selected.includes(objectId)
      ? selected.filter(id => id !== objectId)
      : [...selected, objectId];
  },
});
```

Dragging with Shift adds the box candidates. A short Shift click toggles one
target. Pressing or releasing Shift during an active input leaves its press
decision in effect. Blank clicks follow `clearOnBlankClick`, including when
the effective operation is `add`. The default `'single'` clears selection.

### Selection and pointer details

- `selection.get()` returns a detached ID array. `set/add/remove/toggle(ids)` and
  `clear()` validate and apply the change once. IDs must refer to interactive
  objects bound in this view. To restore selection after a document replacement,
  keep only IDs for which the new viewer's `selection.canSelect(id)` returns
  true. This check includes eligible hidden objects and uses the same rules as
  `selection.set`. Pointer-only host policy applies separately. Repeated tree
  occurrences share one ID and selection outline. A membership change emits
  `{selected, added, removed, source, gesture}` through `viewer.on('selectionchange', listener)`.
  Filter on `source === 'pointer'` for selection committed by the viewer's
  pointer handler. Host calls such as `selection.set()` report `source: 'api'`,
  including when invoked by a keyboard shortcut. When a point click changes
  selection, the viewer sends `selectionchange` before `click`. For an area
  drag, it sends `selectionchange` before `gesture.end` if the set changes.
- Pass `interaction` on mount or change it with `viewer.interaction.configure(policy)`.
  Primary drag defaults to `pan`. Use `box` or `paint` for region selection.
  Middle drag pans in all modes. The four operations are `replace` (default),
  `add`, `remove` and `toggle`. The active pointer keeps the policy from its
  press. Wheel and context menu events use their current settings. The service
  handles keyboard events, shortcut scope and toolbar state. For example, a
  host Escape handler can call `viewer.interaction.cancelGesture()`.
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
- `isSelectable(id)` filters pointer selection candidates. A rejected hit
  follows the blank-click policy for selection. `click`, `hover`, and `tooltip`
  report that hit owner's ID. Pointer hit testing passes through hidden objects
  and objects marked `interactive: false` in the appearance. Noninteractive
  objects remain visible and support ordinary object and element updates.
- `resolveGesture({objectId, selected, drag, operation, modifiers})` runs once per
  accepted primary press, after the selectable target is resolved. It receives
  `objectId: null` for blank or excluded targets and a detached selection array.
  Return a synchronous object with `drag`, `operation` or both. Omitted fields
  use the configured defaults. A `null` or `undefined` result keeps both defaults.
  Invalid results and thrown errors cancel the press. Use `configure({resolveGesture: null})`
  to remove the callback. The active press keeps its chosen settings and
  `ctrl/meta/shift/alt` flags. A middle-button drag always pans.
- `resolvePointSelection({objectId, selected, operation, modifiers})` runs for
  a confirmed target click. It receives the current selection at release, the
  operation chosen for the press and the press modifiers. Return the complete
  selection, including an empty array, or `undefined` to use the chosen operation.
  The host owns the relation lookup. `clearOnBlankClick` accepts
  `single` (default), `double` or `never`. `deselectOnTargetDoubleClick: true`
  removes a target already selected before a pair of ordinary replace clicks. A result returned by the host resolver takes precedence.
- `viewer.on('hover', fn)` emits `hover/move/leave`; `viewer.on('tooltip', fn)` emits
  `show/move/hide/pin` with `pinned`. Both include the logical `objectId`,
  canvas-local CSS-pixel `screen`, map `world`, `pointerId`, `pointerType` and
  `modifiers`. A leave or hide event identifies the previous target and its
  last sampled position. Set `hoverDuringPress: true` to receive hover while dragging
  and `pinOnContextMenu: true` for right-click pinning. On mouse or pen drag release,
  hover and the unpinned tooltip reflect the release position. A different pointer
  leaving the canvas preserves those observations. A subsequent point
  interaction releases the pin. The host renders the tooltip. A pinned event
  carries the sampled position at the time of pinning. Set
  `wheelZoom: false` to leave wheel scrolling to the host. Each subscription
  returns a release function.

In the [layout example](../examples/storage-v1.html), Shift+click toggles a
panel and Shift+drag adds panels. The example keeps a blank click from clearing
the accumulated selection in add mode. Releasing Shift restores the toolbar
mode and operation. Alt enables paint, Ctrl/⌘ toggles membership, and Escape
cancels the active gesture.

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
Selection outlines and connecting lines keep their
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
node tests/camera-readiness-browser.mjs
node tests/backend-assets-browser.mjs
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
- One logical object is a paint unit. Only bound, visible, interactive objects
  participate in pointer selection. The owner bounds supply the default area.
  `extendHitArea` defaults to `false`. Set it to `true` to include a visible
  element's rectangular frame in its owner's hit area. Transparent pixels
  within these rectangles count toward the hit area.
  Pointer selection uses the placement, visibility, order and camera submitted
  by the last successful frame. The diagnostic `core.hit` reads current core state.
  The current PoC checks repeated scene entries during admission. The public policy for multiple bindings of one ref is open.
- `objects.updateMany([{objectId, elements: {add, update, remove, move}}])` validates the whole batch,
  merges nested fields, preserves omitted properties and restores authored
  fields with `null`. Changed element IDs identify renderer work.
  Reentrant subscribers retain revision order and detached notification data.
- Shared element definitions retain per-object runtime changes.
  Stored `overrides.elements` matches by element ID and preserves order.
- Runtime visibility overrides are removed when an object returns to its
  authored visibility. The service owns the original structure and appearance
  documents for editing and persistence. `paintPlan()` returns a detached
  drawing sequence and effective bindings. Flattening consumes grid groups
  and omits unused definitions.
- Changed element IDs invalidate their corresponding elements. The renderer merges
  pending changes per object and processes them in queue order with a 2 ms
  value-preparation budget. A stationary frame starting with more than 1,024
  pending objects uses 5 ms to drain a bulk update. Placement also marks attached
  relations. On camera, placement or visibility changes, labels entering the
  viewport consume the object's pending input before the first visible draw.
  A bar already visible continues its current interpolation.
- Each painter-order block uses instanced rectangles. When at least two visible
  labels share a texture and they form a majority of the block's visible labels,
  their quads occupy their original positions in the rectangle runs. A block can
  also bind up to two ready textures for image pages or ordinary images in use
  by multiple elements. Each instance keeps its original paint position, source colors, alpha and highlight.
  Toggling a repeated icon updates its instance slot. Other visible images
  and labels with separate textures interrupt the run at their paint position.
  The atlas can rasterize small SVG URL and SVG data URL sources at a higher
  resolution once per resident image. It uses the visible image frames at
  admission, the viewer pixel ratio and the camera range to choose a size with
  enough room for safe minification. The existing page and copy limits apply.
  Zooming reuses the uploaded raster. Images outside the atlas use their
  ordinary source texture.
  Blocks using the same label texture share one mixed material. Each run stores
  its five instance attributes in one interleaved buffer and uploads the changed
  range once. Offscreen labels release their references and
  the last block to stop using a whole-string texture releases its mixed material.
- Numeric labels can share a viewer-owned 512×512 bitmap glyph page. The atlas
  uses the existing 600-weight system sans-serif. The renderer measures whole
  lines, preserves their draw order and writes each glyph into its label's
  position in the existing instance runs. It admits numeric labels of up to 32
  characters including line breaks, with a budget of 3,072 new glyph slots per
  768-element block. If reordering brings more admitted glyphs into one block,
  the renderer divides them into draw runs with at most 3,072 glyphs each.
  Other scripts, unsupported CSS fills, clipped text, highly magnified or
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
custom font registration, asset retry policy or long-run leak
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
`--initial` applies external object patches before the workload prepares its bar heights and visibility.
The 기준 도면 fixture converter assigns the operational rectangle on each
panel the `bar` ID used by the benchmark. A custom benchmark fixture should
provide a `bar` element on each panel.
Use `--backend webgpu` to compare the native backend. A budget failure produces
a nonzero exit and preserves the result.

`apiMs` sums row construction, change tracking and synchronous SDK acceptance
over the measured workload. `apiBuildMs` and `apiAcceptMs` separate those two
stages; they are cumulative costs, not individual call latency. `--diagnostic`
also saves a Chrome CPU profile beside the result. Use separate unprofiled runs
for timing comparisons.

Open [the renderer benchmark page](http://127.0.0.1:4319/examples/benchmark.html)
with the same server, `artifacts/kuchinashi/full-v1.json` and its external initial updates. It uses the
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
- `tests/core.test.mjs`: focused state/ID/element/order/change/disposal assertions.
- `tests/element-updates.test.mjs` and `tests/element-updates-browser.mjs`: atomic element patches, shared-definition isolation, nested resets and runtime geometry/picking.
- `tests/browser.mjs`: headless installed Chrome WebGPU and WebGL2, interaction,
  zero/missing, visibility, selected owner, alpha-composite pixel, sRGB fill color pixel, dispose.
- `artifacts/browser-result.json`, `artifacts/small-viewer.png`: latest run.
  Set `PATCHMAP_TEST_ARTIFACT_DIR` to keep results from separate runs.
- Pixel test catches missing rendering, not just positive geometry dimensions.
  Initial backface culling and custom-shader output color-space defects were caught and fixed before the passing run.
- Browser tests are automated browser input, not OS/hardware input or a benchmark.
  A successful dispose assertion does not prove absence of long-duration leaks.
