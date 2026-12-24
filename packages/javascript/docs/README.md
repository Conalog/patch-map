# PatchMap JavaScript SDK

`@conalog/patch-map` renders [v1 documents](storage-v1.md) with Three.js on WebGL2
or WebGPU. Install prereleases with `npm install @conalog/patch-map@next`.
Use `createViewer` to open a view or `createReader` from
`@conalog/patch-map/headless` for read-only structure and layout queries in Node or the browser.

Run `npm run pack:local` in `packages/javascript` to build the ESM entry points
with TypeScript declarations and create an npm tarball in
`artifacts/packages`. To install it alongside
an existing PatchMap version, copy the tarball into the consumer and install it
under a separate dependency name, for example
`npm install @conalog/patch-map-three@file:vendor/conalog-patch-map-1.0.0-alpha.13.tgz`.
The tarball declares its exact Three.js dependency.

The root entry exports types such as `PatchMapData`, `ViewerOptions` and
`Viewer`. Import `StructureDocument` and `StructureQueries` from `/headless`
or `ConvertedDocument` from `/convert`. Both subpaths can
be used in a Node project without DOM types. The converter validates legacy data
at runtime. Use `BlueprintInput` when authoring legacy fixtures in TypeScript.
`/diagnostics` remains an untyped entry for local instrumentation.

The default canvas background for viewers and editors is `#FAFAFA`.

## Edit a map

Mount a layout editor with `createEditor(host, mapData, options?)`. Its canvas
supports selection, camera navigation, and pointer edits. Drag an interactive
placed object to move it. Drag a selected object to move the selected placed
objects together. Connected lines follow the drag. Release commits one undo
step, and cancelling restores the original positions. Dragging empty space
pans. Set `interaction.moveObjects` to `false` for a pan tool that also pans
when starting over an object. Box and paint selection are also available.
An editor can select a grid or its individual cells. Use
`interaction.resolveSelectionTarget` to map a hit on a cell to its grid ID
when the host is in a group selection mode.

```js
import {createEditor} from '@conalog/patch-map';

const editor = createEditor(host, mapData);
await editor.ready;

// The host supplies controls for the selected string and its panel IDs.
editor.transaction([{type: 'set-string-members', id: 'string-1', memberIds: ['roof.0.0']}]);
editor.undo(); // Restore the string and its links on the same canvas.
editor.redo();
const editedMap = editor.export();
const payload = JSON.stringify(editedMap);
```

- `move` sets the absolute `x` and `y` of a placed object. Its angle, bounds
  and ID are preserved. Link endpoints follow the resulting geometry.
- `transform-object` edits a placed object's position, angle or bounds.
  `transform-grid` edits a grid's placement, cell bounds or gap while preserving
  cell IDs, occupied coordinates and links. Pass only the fields to change.
- `set-string-members` replaces the path of a string connection or gives an
  unplaced string object its first links. The row must have
  `attributes.display: 'string'`. Supply distinct endpoint IDs in path order.
  Each endpoint must be a stored object or generated grid cell. For a new line,
  supply `draftStyle` to create its layout appearance in the same transaction.
  With zero or one member, the default removes the string and its hierarchy and
  view references. Pass `keepIncomplete: true` to keep its ID and hierarchy while
  editing. Zero members leaves an unplaced draft, and one member stores a link
  to that same endpoint. Existing connections keep their appearance when their
  links change.
- A transaction applies its operations in order and creates one undo entry.
  Invalid operations throw before the document or history changes. An unchanged
  transaction returns `false` and preserves redo. The editor retains up to 50
  completed undo groups. Undo and redo return whether they changed committed history.
  `editor.onChange(listener)` reports the accepted revision and `canUndo` and
  `canRedo` after a document-changing transaction, undo, or redo. It returns an
  unsubscribe function.
- Use `editor.structure` to query string membership, `editor.selection` to
  inspect or update the selection, and `editor.on('selectionchange', listener)`
  to update host controls. The editor also exposes the canvas camera,
  interaction and highlight controls. Use `canSelectDecoration` to make selected
  non-interactive decorations editable without altering their stored interactivity.
  Use `canSelectNonInteractive` to allow placed non-interactive objects in
  `editor.selection.set()` and other selection API calls, for example when a
  layer list is clicked. These objects keep their stored pointer and transform
  behavior.
  Both layout viewers and editors accept `canSelectNonInteractive` and can
  select a placed connection by ID. Set `interaction.pickConnections` to
  true for pointer and box picking of visible connections behind objects.
  It defaults to false and can be toggled with `interaction.configure()`.
  Both expose `selection.getBounds(id)` for the displayed layout selection
  envelope in world coordinates (undefined for trees or missing frames).
  Both use the visible elements of standalone rect, image and text objects
  (also objects without a fixed size), the placed body of other objects and
  the union of visible cell bodies for grids. A cell hit can be mapped to its
  grid with `resolveSelectionTarget`.
  To resolve a context menu target, pass the event's `clientX` and `clientY`
  to `interaction.getTargetAt(event)` on either handle. It returns an eligible
  object ID or `null` for empty space. With Editor transform controls,
  `moveObjects` and `boundsMode: 'all'`, the selection frame takes priority.
  The lookup leaves selection unchanged.
- Use `const scope = editor.preview.create()` for a temporary tool. Call
  `scope.updateMany(rows)` or `scope.setGridVacancies(gridId, {opacity: 0.3})`
  to reveal empty and hidden cells. Later scopes take precedence for overlapping
  fields. Edits and undo/redo preserve the preview. Call `scope.dispose()` on
  tool exit to reveal the latest committed values and remaining scopes.
  Activating a vacant cell with `set-cell` uses the grid style or a sibling
  template for explicit children, falling back to a default tile.
- Use `editor.preview.updateMany()` to temporarily change object visibility and
  element presentation, for example to reveal hidden cells during editing.
  Preview state is excluded from exports and does not create a history entry.
  `editor.preview.setGridVacancies(gridId)` makes empty slots in one grid
  available for preview updates and picking. They start hidden. Call it
  without an ID to remove the preview slots. To fill a slot, edit the
  authored grid occupancy and commit the new layout.
  Use `editor.preview.setStringLinks(id, links, draftStyle)` to preview a draft
  string with the same stroke that the host will commit. Existing connections
  use their authored stroke. Omit `links` to clear the preview.
  Hosts that draw their own controls can use `preview.transform()` and
  `preview.resetTransforms()` to manage a temporary resize or rotation.
  To display live coordinates, read `editor.structure.get(id).placement`
  on `objectschange`. For grid transforms, the event can report the affected
  cell IDs. The authored coordinates returned by `editor.export()` update
  only after the transform commits.

### Read committed layout appearance

Use `createReader(data)` from `@conalog/patch-map/headless` for detached layout
inspection. The reader, viewer and editor all expose `structure.get(id)`,
`appearance.get(id)` and `objects.get(id)` (both together). Use the open
editor for committed layout values or the viewer for the current view,
including runtime object updates. In layout viewers the grid binding exposes
its own visibility and interactivity. Placed elements include `interactive`
and cells include `active` before masking by grid visibility.

### Copy selected records

An editor and a headless reader both expose `fragments`. Capture from the source
and remap against the destination. Neither operation edits the drawing.

```js
const fragment = editor.fragments.capture(selectedIds);
const copy = destination.fragments.remap(fragment, {
  structureIds: new Map([['roof', 'roof-copy']]),
  createId: () => crypto.randomUUID(),
});
```

Capture preserves storage order and includes endpoint grids, hierarchy endpoints
and referenced definitions, assets and palette roots. A reader needs the full
input to include appearance. Keep its source immutable for its lifetime.
Remap returns a detached copy. Optional `structureIds`, `definitions`, `assets`
and `palette` maps or dictionaries rename schema references. Generated cells
follow their grid. For different dictionary values under the same destination
key, `createId` supplies a fresh name. Without it the conflict throws. Duplicate
output row IDs or dictionary names within the fragment also throw.
The host owns IDs for inserted rows, domain attributes, labels, placement and
insertion in one edit. Metadata, local element IDs and URLs remain opaque.

Use `editor.appearance.get(id)` for inspector values after the latest accepted
edit, including undo and redo. Saving is unnecessary. Each result is a detached
copy with shared definitions, overrides and the blueprint palette resolved.
Temporary previews, host palette overrides and zoom rules do not affect it.

```js
const style = editor.appearance.get('roof.0.2');
if (style?.kind === 'elements') {
  console.log(style.visible, style.interactive, style.elements);
}
```

- Objects and cells return `kind: 'elements'`, including resolved `visible`
  and `interactive`. For cells, `active` gives visibility before the grid
  visibility mask. A hidden grid can contain active cells. A locked grid
  makes its cells noninteractive without changing their stored settings.
- A grid returns `kind: 'grid'` and its own `visible` and `interactive` flags.
  Read a cell ID for the cell's elements.
- Connections and polylines return `kind: 'line'` or `'polyline'`, `visible`
  and `style`. Optional drawing defaults can remain omitted.
- An unplaced object with a layout binding still has an appearance. Unknown
  IDs, missing layout bindings and preview-only vacancies return `undefined`.

Use `editor.preview.get(id)` for runtime overrides, `editor.structure.get(id)`
for live geometry, and `editor.export()` for original tokens and references.

### Use the built-in transform controls

Pass `{transformControls: true}` to `createEditor` to draw the selection frame
and transform controls in the editor. Clicking a grid cell selects its grid
by default, and Shift adds objects during box selection. A host can provide
its own interaction rules through the existing `interaction` options.

Use `resolveMoveOrigin` to adjust a single object's starting position and
`resolveMoveDelta` to adjust the drag displacement. Group moves use their
original positions, so applying the same displacement preserves spacing.

A single selected object uses its oriented visible bounds. A selected string
uses the axis-aligned bounds of its visible stroke and has no transform handles.
A standalone text outline centers on the visible text along automatic axes
and keeps the text frame size. Read the world-axis envelope of an individual
outline with `editor.transformControls.getBounds(id)`. It returns `undefined`
when that object has no displayed outline geometry.
A group uses the axis-aligned envelope of its members. With `moveObjects` enabled, a pan or Shift
box drag starting inside the frame moves the selected objects together. If a
member cannot move, dragging the frame preserves the selection and its positions.
Shift constrains the default move to the axis with the greater displacement.
Hosts can customize the displacement with `resolveMoveDelta`. Shift box selection
can start outside the frame. A click in the empty part of the frame preserves the
selection. `resolveGesture` receives a selected object ID as the drag target when
pressing the frame. Point selection uses the object
under the pointer. Rectangles and images support resize
from each corner or edge. The resize frame covers the resizable subset.
The handles stay visible while pressing or moving the selection.
Drag just outside any corner to rotate around the center of the selection.
Only rotatable members move. Hold Shift for proportional resizing or
absolute 15-degree rotation snapping. Escape or pointer cancellation restores
the original geometry. Each completed drag creates one undo step.

Use `transformControls: {keepAspectRatio, canResize, canRotate}` to customize
the gestures for your map. `canResize` applies to placed objects and
`canRotate` applies to placed objects and grids. Read-only or mode-specific
hosts can call `editor.transformControls.setEnabled(false)` to hide the
handles while keeping selection outlines. Use
`editor.transformControls.setBoundsMode('elementOnly')` to suppress the
shared outline when editing individual grid cells.

### Edit committed objects and records

Viewer writes affect the running view. Editor writes change the draft returned by
`editor.export()`. Use `editor.preview` for temporary styling. The application
sends the export to storage. To open a different blueprint, create a new session.

```js
editor.objects.update('inv', {label: 'West', placement: {x: 120}});
editor.objects.updateMany(['a', 'b'], {interactive: false});
editor.objects.updateMany([
  {objectId: 'a', elements: {update: [{id: 'body', fill: '#00000000'}]}},
  {objectId: 'b', bounds: {width: 70}},
]);
```

Each call returns the transaction result. `objects.get(id)` returns a detached
committed structure and its resolved layout appearance or `undefined` for an
unknown ID. For the stored fields including tokens and overrides, use
`records.get(at, key)`. `records.keys(at)` enumerates stored keys in order.
`records.treeOptions()` omits individual nodes. `records.hasContainer(at)`
distinguishes a missing map or node array from an empty one.

- Object and grid placements merge by axis. Angle uses the stored origin.
  Placed objects accept partial bounds. Grid patches support gap and cellBounds.
  Label and attributes replace their respective values where the row permits.
- Objects and occupied cells accept the viewer's element operations. Lines
  accept stored style fields. Apply visible to a layer and interactive to an
  object, grid or cell. Group masks preserve individual cell flags.
- Omission leaves a value unchanged. A supported authored null clears the local
  field, allowing inheritance or a storage default. Use transparent rectangle
  fill to suppress inherited paint. Element membership or order changes
  materialize that owner's inline elements, detaching it from its definition.
  The runtime animate option belongs to viewer writes.

Use one transaction for a compound edit. The following inserts a row and its
layer together, then selects the new object. Unavailable selection IDs are
filtered against the resulting view.

```js
editor.transaction([
  {type: 'insert', at: 'row', key: 'box', value: {
    kind: 'object', id: 'box', placement: {x: 10, y: 20}, bounds: {width: 50, height: 30},
  }},
  {type: 'insert', at: 'layer', key: 'box', value: {
    ref: 'box', elements: [{id: 'body', kind: 'rect', fill: '#125faa'}],
  }},
], {selectionAfter: ['box']});
```

- Use `row`, `layer`, `treeNode`, `definition`, `asset`, `palette` or `metadata`
  as the collection. The key is the row ID, binding ref or top-level map key.
  Use JSON data. Insert requires a free key. Set writes a complete record,
  preserving its slot if present. Remove requires an existing key. Repair
  dependent records in the same transaction. Invalid references reject the batch.
- For row, layer and treeNode, supply an existing `before` key on insert or set
  to specify the position. Use `move-before` with at and key to reorder without
  changing the value. An unanchored move or insertion appends.
- Use `{type: 'update', id, patch}` inside a transaction for object writes.
  Use `{type: 'set-cell', gridId, cell: [row, column], occupied}` for occupancy.
  For a batch use `{type: 'set-cells', gridId, cells: [[0, 1], [0, 2]], occupied}`.
  Removing occupied cells also clears their layer, hierarchy and tree references.
  Resolve connected string endpoints in the same transaction before removal.
  Vacating clears the slot's layout binding. Supply any required new child
  bindings explicitly. Use a grid row write for dimension changes.
- Use `{type: 'set-tree', options}` for defaults, direction and roots, or null
  to remove the tree. Use `{type: 'set-empty', at, present}` only for empty
  optional collections.

### Coordinate history with a host

The editor owns the ordered undo timeline, including gestures. Call
`editor.undo()` and `editor.redo()` for both drawing and host state. Do not
re-record change events. A host edit joins that timeline through synchronous
commands with `execute()` and `undo()` methods:

```js
let privateMode = 'view';
const stopHistory = editor.onHistoryChange(({origin, merged, canUndo, canRedo}) => {
  publishControls({mode: privateMode, origin, merged, canUndo, canRedo});
});
editor.transaction({commands: [{
  execute() { privateMode = 'edit'; },
  undo() { privateMode = 'view'; },
}]});
// Call stopHistory() when the controls unmount.
```

The object form requires a nonempty `commands` array. Omit `edits` for a
standalone host change. Include `edits` for a dependent change: if the array is
empty or produces no document change, the entire call returns `false` without
commands, selection changes, events or redo loss. Explicit `edits: undefined`
is invalid. Prepare separate independent changes as separate transactions.
Both forms accept `selectionBefore`, `selectionAfter` and `historyId`. The array form takes them
in its second argument. Combine edit arrays and command arrays explicitly and
choose the final selection and history ID once.
`selectionBefore` overrides the Undo selection for a new step without touching
live selection or emitting an event. A merged group keeps its first starting
selection. Use `selectionAfter` separately for the successful edit and Redo.
When restoring selection, unavailable IDs and IDs rejected by a throwing
selection policy are skipped. Preview cells recreated synchronously during
Undo/Redo history notification participate in the restored selection.

Commands must change private synchronous local state with known previous and
next values. They must return `undefined`. Use block bodies without a return value. In TypeScript,
contextually type standalone commands with `const command: HistoryCommand = …`
to avoid inferred `void`. Commands must not use promises, network, DOM,
public stores or SDK writes. Publish the committed host state from
`onHistoryChange`, including command-only and selection-only steps. That event
reports `{origin, merged, canUndo, canRedo}`. Command-only steps leave the drawing
revision and `stateId` unchanged and do not project the drawing or emit
`onChange`. Arbitrary observer side effects cannot be rolled back.
If a command fails, the editor compensates from the failing command backwards.
A compensation failure or escaped promise requires reloading the session;
further edits and export throw `EDITOR_RELOAD_REQUIRED`.

Use the same `historyId` string for consecutive steps in one host intent.
Undo, redo, direct API selection changes and a different history ID end the group.
Rotate the ID when capturing a save, including while a previous save is pending.
The SDK finishes pointer gestures itself. Use one transaction for prepared
compound actions such as paste. Pure compatible geometry steps can be compacted
within a group; command and selection effects keep their order.

Programmatic `editor.selection.set()` remains outside history. To record an
explicit selection, use `editor.transaction([], {selectionAfter: ids})`.
Unchanged membership returns `false`. Native point, box and paint selection
also remain outside history by default. Opt in with
`pointerSelectionHistory: gesture => true` in editor options, or return a
`historyId` string to group consecutive selections; return `false` to skip.

Compare the opaque `editor.stateId` by identity with the last saved state.
The drawing revision advances even when undo restores an earlier document.
Change events include stateId, origin,
changed records, affectedIds, orderChanged (row, layer or tree node order or membership) and geometryOnly. Use the last flag for batches of
transform commands and numeric object patches limited to placement, bounds,
cellBounds or gap. Field resets and mixed edits use the full draft. An edit
failure during dispatch identifies its zero-based `operationIndex` and target
ID or key in `target`. Input snapshot errors and final validation across records
need not belong to one edit. Use objectschange
for live presentation. Perform writes outside event callbacks.

The editor is available immediately after synchronous input validation.
`editor.ready` resolves after the first successful frame. Startup failure or
early disposal rejects `ready`. Renderer failure after the first frame emits
`error`, ends editing, and releases the canvas and subscriptions. The last
committed document remains available for export after renderer failure.
Call `editor.dispose()` when the host unmounts to release the editor and end
access to its document.

### Export the edited map

`editor.export()` returns detached `PatchMapData` in the v1 format
and is available before the first frame. The result reflects the latest
transaction, undo, or redo. It excludes unfinished drag previews, camera,
selection, and live display state. The host owns permissions and persistence.
Open the export in a viewer to display its layout or tree. Opening a new
editor from the export starts a new undo history.

```js
const compact = editor.export({compactAppearance: true});
const forStorage = editor.export({pruneUnusedAssets: true});
```

The optional compaction compares inline, shared, and shared-with-overrides
appearance encodings across the layout and tree. It preserves the effective
appearance and picks a new encoding only when it reduces the JSON size. The
ordinary export preserves the committed encoding.

`pruneUnusedAssets` removes unreferenced entries from `appearance.assets` in
the exported copy only. Both views, overrides and all retained definitions
count, including hidden images. Runtime updates do not count. Leave this option
off if your application relies on runtime-only asset keys. When both options
are enabled, pruning runs after compaction.

## Open a stored document

See [the structure and appearance boundary](storage-v1.md#structure와-appearance의-경계) for the rules and a complete JSON example.

```js
import {createViewer} from '@conalog/patch-map';

const host = document.getElementById('map');
if (!host) throw new Error('Missing map container');

const response = await fetch('/drawings/site.json');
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

Give each host a nonzero size. Use `view: 'treeView'` for a second, independently controlled tree. Each viewer returns `objects`, `structure`, `camera`, `selection`, `interaction`, `highlight`, `on`, `ready` and `dispose`.

The handle is available immediately and accepts updates during startup.
`ready` resolves after the first successful frame submission. Views containing
text load the bundled font once per document before that frame. `backend: 'auto'`
prefers WebGPU and falls back to WebGL2 during startup. Choose `'webgpu'` or
`'webgl2'` to require that backend. Startup failure or early disposal rejects
`ready`. Device loss closes the running viewer.

`dispose()` detaches the canvas and releases subscriptions synchronously. It
also initiates release of the owned graphics resources and can be called more
than once.

## Zoom presentation rules

`zoomRules` configures the JavaScript `layoutView` viewer or editor independently.
It is not supported in `treeView` or Flutter. Omit it (or pass `undefined` at
creation) to retain the legacy render-only text cutoff below zoom 0.4. An explicit
list, including `[]`, replaces that cutoff. `setZoomRules(rules)` replaces the
entire list; it requires an array. Both entry points synchronously validate and
copy the complete list. An invalid replacement leaves the previous policy intact.
The last valid policy before `ready` applies to the first frame and survives editor
replacement, undo and redo. Zoom is the submitted camera zoom, where 1 is 100%.

```js
const viewer = createViewer(host, {...drawing, view: 'layoutView', zoomRules: [
  {target: {kind: 'text'}, maxZoom: 0.4, set: {visible: false}},
  {target: {kind: 'rect', objectId: 'roof.0.2'}, maxZoom: 0.7,
    set: {border: {color: '#8c98a3'}}},
]});
viewer.setZoomRules([]); // Replace the whole list and show text at every zoom.
```

Each rule has a `target.kind` of `text`, `image`, `rect`, or `line` and a
nonempty `set`. Optional exact `objectId` and `elementId` restrict the target;
lines accept only `objectId`. A generated cell uses its cell ID, and a line uses
its own logical ID. Unmatched IDs are allowed. `minZoom` is inclusive and
`maxZoom` exclusive; omitted bounds are open. Explicit bounds must be positive,
finite and ordered. Allowed values are `visible` and `alpha` (0–1) for all
kinds, `fill` for text and rectangles, `tint` for images, `border.color` for
rectangles, and `color` for lines. Colors are nonempty literal strings; image
tint uses a three- or six-digit hex string or an integer from 0 to 0xffffff.
Palette references are not supported in rules. A border color is visible only
when its ordinary border width is nonzero.

Rules combine by property: a target with two IDs outranks one ID, which outranks
kind alone. At equal specificity the later rule wins. Explicit live style writes
win over rules; resetting a property exposes its rule or authored value. Rule
visibility combines with ordinary visibility and cannot reveal an ordinarily
hidden target. Hidden appearance loses its appearance-based hit area while an
object's structural body remains selectable; alpha zero retains existing hits.
Selection IDs stay selected. Rules do not alter read-only object or preview
queries, exports, history, or emit `objectschange`; fit and focus use ordinary
state rather than zoom visibility.

## Viewer events

Subscribe with `viewer.on(type, listener)`. The return value is a function
that removes that listener. Subscribe before the action you want to observe.
Read current selection with `selection.get()` and the last submitted pose with
`camera.getState()`.

| Use | Event | When it fires |
|---|---|---|
| Open or refresh details for a clicked object | `click` | A click is confirmed, including a repeat click. `objectId` is the pointer hit's ID, or `null` if there is no hit. `clickCount` is 1 or 2. |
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
The importer chooses the structural label from `label`, `attrs.label`, a string `attrs.name` or
`attrs.metadata.label`, in that order, and removes the duplicate attribute.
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
Runtime element patches take v1 image references and accept color strings or palette tokens.
The importer writes a source used once directly into its inline element or
element override. When multiple serialized fields reference the same source,
it registers the source once under a readable role name such as `edge` or
`inverter` in `appearance.assets`. Name collisions use numbered suffixes. An `asset: null` patch restores each object's effective authored source.

Standalone images, rectangles and text are structural objects. The importer sets `attributes.display` to `'rect'` for standalone rectangles and `'text'` for standalone text. Their scene entries use `ref` to link to the structural object's placement and bounds. Natural-size text can omit either structural bounds axis. It remains addressable by the same object and element APIs, including bounds updates. The converter emits `interactive: false` for locked placements, including standalone shapes. Unlocked shapes use the default interactivity.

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
Large standalone labels on the whole-label texture path can gain detail after
camera motion settles. The renderer keeps that detail as the camera zooms back
out while the label remains in view. It shares matching textures and bounds the
extra texture memory per view.
Matching visible copies can reuse an existing detail texture on their first frame,
including when an editor replaces its layout after a paste.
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

`createReader(doc)` validates the v1 structure once. Pass a full document or just `{structure}`.
Structure queries never read appearance. The first appearance lookup (including
`objects.get` for an existing ID) resolves and caches the layout without compiling
a view or loading a renderer. Keep the input immutable and create a new reader
for each revision. A missing ID returns `undefined`. A structure without a layout
binding still returns an object with `appearance: undefined`.

```js
import {createReader} from '@conalog/patch-map/headless';

const {structure} = createReader({structure: rows});
const panel = structure.get(panelId);
const orderedPanelIds = structure.serialMembersOf(stringId);
```

Each result is detached. The standalone structure keeps the data it was created from. Use `viewer.structure` to query the state of an open view after `viewer.objects.update()`.

Every stored structure kind accepts an optional string `label`. Empty and duplicate names are valid. Read the label through `structure.get(id)?.label` or `objects.get(id)?.structure.label`. Write display text separately on a text element. The blueprint importer promotes legacy names to this root field, preferring `label`, then `attrs.label`, then a string `attrs.name`, then `attrs.metadata.label`, and removes the duplicate attribute field. Grid names belong to the grid record.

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
- `structure.get(id)` reads just the kind-tagged structure. Enumerate occupied cell IDs with `cellsOf(gridId)`, explicit hierarchy edges with `parentOf(id)` and `childrenOf(id)`, and incident connection IDs with `connectionsOf(id)`. `serialMembersOf(id)` returns endpoint order when all links form one directed path, `null` for other connections and `undefined` for any other ID. Empty list queries return `[]`. Headless `createReader(doc).structure` supports the same six methods.

## Camera and viewport

```js
const saved = viewer.camera.getState(); // {center: [x, y], zoom, rotation}
viewer.camera.focus('roof.0.2');        // Center with the current zoom.
viewer.camera.fit(viewer.selection.get(), {padding: [24, 16]});
viewer.camera.fit();                    // Fit the whole view.
viewer.camera.toScreen([10, 20]);       // World to viewport CSS coordinates.
viewer.camera.toWorld([32, 48]);        // Inverse, including camera rotation.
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
- `camera.wheel.sensitivity` is the positive logarithmic zoom change per pixel of vertical wheel input. It defaults to `0.001`. `camera.wheel.lineHeight` is the positive pixel multiplier for non-pixel wheel events and defaults to `1`. Configuring one wheel setting retains the other settings.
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
corner. See the [v1 line style contract](storage-v1.md#선-스타일)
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
Readable rectangles correct a half-turn around the owning object's center.
Changing or resetting the height fraction uses the same center.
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
- Viewer and editor emit each confirmed primary click immediately. Two releases on the
  same non-null hit within 500 ms and four CSS pixels per axis, with the same pointer
  type and press modifiers, produce `clickCount` values 1 then 2. A third starts at 1.
  Blank hits report 1 and break the pair. Drag, cancellation and window blur also
  break it. Selection mapping, rejection and custom selection results do not define
  event pairs. Existing double-click selection policies use their own mapped targets.
- Set `interaction.clickContext` (string, initially empty) or call
  `viewer.interaction.configure({clickContext: key})` when the active tool or editing
  target changes. Changing the key breaks event pairs and suppresses an outstanding
  point click, even if the key changes back. A change during selection notification
  keeps the committed selection but suppresses its pending click. Reapplying the same
  key preserves the pair. Use `interaction.cancelGesture()` to stop active drags.
- A point click requires a press and release on the same topmost owner. Moving
  more than four CSS pixels on either axis starts a drag. Box selection includes
  intersecting footprints by default. Set `partialIntersection: false` for full
  containment. Paint visits owners in first-contact order along continuous
  segments, including between pointer events. `paintRadius` is in CSS pixels
  and defaults to 0. Its footprint stays circular when CSS scales the canvas
  by different amounts on each axis. Box and paint preview during the drag and commit once on
  release. A host that gives live feedback from paint updates can set
  `showPaintPath: false` to hide the trail while keeping selection and gesture
  events. If the canvas moves or the camera changes during a box drag, the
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
- Use `interaction.resolveBoxSelectionTargets(ids)` to map box candidates to
  selectable IDs before the SDK applies the box operation. A box gesture's
  `selected` contains the selection to show during the drag and the committed
  selection when the gesture ends or is cancelled. Updates use the selection
  at press as their baseline. `selection.get()` reports committed IDs.
- `isSelectable(id)` filters pointer selection candidates. A rejected hit
  follows the blank-click policy for selection. `click`, `hover`, and `tooltip`
  report that hit owner's ID. Pointer hit testing passes through hidden objects
  and objects marked `interactive: false` in the appearance. Noninteractive
  objects remain visible and support ordinary object and element updates.
- `filterHitCandidate(id, purpose)` runs on pointer hits in front-to-back order.
  Return `false` to continue to the next hit behind it. Point clicks and
  `getTargetAt` use the `'selection'` purpose. Hover and tooltip use the
  `'tooltip'` purpose, including click and context-menu tooltip updates. The
  selection resolver and `isSelectable` still apply to the accepted selection
  candidate. This filter does not affect box, paint or programmatic selection.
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

## Run

Use Node 22, then from `packages/javascript`:

```sh
npm ci --ignore-scripts
npm test
npm run test:package  # fresh tarball install, TypeScript and installed Google Chrome
npm run serve
npm run test:storage-browser
npm run test:browser   # server running; installed Google Chrome required
node tests/camera-readiness-browser.mjs
node tests/backend-assets-browser.mjs
# Both highlight backends; optionally set PATCHMAP_TEST_FULL_V1=/artifacts/fixture/full-v1.json.
node tests/view-highlight-browser.mjs
```

Server and browser tests default to port 4319. For another port use the same `PORT`
for both commands (or `PATCHMAP_TEST_URL` for the test). Before launching Chrome,
the test checks the server workspace identity and refuses a different worktree.
No server process is started automatically by the browser test.
`PATCHMAP_TEST_BACKEND=webgpu`, `webgl2`, or `auto-no-webgpu` selects the test
path. The default test path is forced WebGL2.

Run package commands in `packages/javascript/`. See [release operations](../../../docs/engineering/releases.md) for the npm tag workflow.

## Diagnostics

Import `createDiagnosticViewer` from `@conalog/patch-map/diagnostics` for browser
verification. The handle also exposes read-only live `diagnostics.stats`, the
mounted canvas, a core inspector, and `diagnostics.snapshot()`. Failed images
are omitted from the view and reported by asset ID in the snapshot.

Enable `capture` to read the latest submitted image from
`diagnostics.frameCanvas`. Use `diagnostics.setCamera({pan: {x, y}, zoom})` to
set raw canvas translation for a reproducible pixel check. An `onFrame`
observer enables frame instrumentation. Its `logical` field reports the latest
offscreen-only revision per object since the previous frame. Those updates
do not request an extra draw.

## SDK scope

The SDK supports viewing, selection, runtime object updates, and authored
edits to placement and string membership with v1 export.
The host owns persistence and map replacement. To
swap drawings, open a viewer for the new document, wait for its `ready`,
then show the new view and dispose the previous one. Store and restore
the camera pose through the [camera API](#camera-and-viewport).

The installed-package check verifies the ESM tarball and TypeScript declarations
with NodeNext and Bundler consumers, a Node structure query, and a Chrome
WebGL2 render. Use [the verification policy](../../../docs/engineering/verification.md)
to qualify other rendering paths and performance scenarios.

## Real-map checks

Supply the original JSON and a resources JSON with `colors` (token to CSS
color) and `images` (legacy URL to local SVG path relative to that resources
JSON), plus a nonempty `sampleIds` array of source record IDs. The converter
validates references, reports conversion losses and writes
`full-v1.json`, `sample-v1.json`, their `*-v1-initial.json` update arrays and
`manifest-v1.json` under the output directory.

```sh
node tools/convert-fixture.mjs --source "$PATCHMAP_FIXTURE_SOURCE" \
  --resources "$PATCHMAP_FIXTURE_RESOURCES" --out artifacts/fixture
```

To check the converted sample and its sidecar, run
`PATCHMAP_TEST_SCENE=/artifacts/fixture/sample-v1.json npm run test:browser`.
To check both views of the full map, run the following with the local server
started.

```sh
PATCHMAP_TEST_FULL_V1=/artifacts/fixture/full-v1.json npm run test:storage-browser
```

The full fixture must contain a parented path spanning multiple grids. The
sample check expects a grid with a bar and an object with a visible image.
The sample, source assets, private resource mappings and captures belong in
the ignored local artifacts directory.

## Evidence

- `tests/storage-structure.test.mjs`, `stored-views.test.mjs` and `schema-geometry.test.mjs` cover stored graph, view projection and transforms.
- `tests/stored-views-browser.mjs` compares actual cell clicks, camera and pixels in both views. `tests/schema-geometry-browser.mjs` covers rotated placement, unplaced segments and extended hit on a submitted frame.
- `tests/core.test.mjs`: focused state/ID/element/order/change/disposal assertions.
- `tests/element-updates.test.mjs` and `tests/element-updates-browser.mjs`: atomic element patches, shared-definition isolation, nested resets and runtime geometry/picking.
- `tests/browser.mjs`: headless installed Chrome WebGPU and WebGL2, interaction,
  zero/missing, visibility, selected owner, alpha-composite pixel, sRGB fill color pixel, dispose.
- `artifacts/browser-result.json`, `artifacts/small-viewer.png`: latest run.
  Set `PATCHMAP_TEST_ARTIFACT_DIR` to keep results from separate runs.
- Browser tests are automated browser input, not OS/hardware input or a benchmark.
  A successful dispose assertion does not prove absence of long-duration leaks.
