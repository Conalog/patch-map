# Blueprint spatial model and GeoJSON export

**Status** Local proposal for independent review. No runtime change or release approval.

**Owner** MinHo Lim · PatchMap · 2026-12-28

**Scope** JavaScript and Flutter SDKs, service, API and storage. The proposal supersedes earlier design sketches. Current behavior remains documented in the [SDK guide](../../packages/javascript/docs/README.md) and [storage contract](../../packages/javascript/docs/storage-v1.md).

**Decision status** The agreed direction includes metre storage, 40 design pixels per metre, top-left Rect and Grid origins, entity and annotation, path, separate box and frame, rect heightFraction, objects.update and updateMany without transform, and shared appearance references. GeoJSON is an on-demand SDK export with one Feature per occupied cell. Saving a Blueprint never requires a GeoJSON export. See §13 for remaining decisions. Detailed signatures and the implementation plan remain proposals.

## 1. Problem and goals

An operator wants to place a drawing over satellite imagery, edit it without moving its geographic anchor by accident, and share equipment locations with someone who has only a map or geographic information system (GIS). Today JavaScript stores local placement and bounds, which can represent either physical dimensions or icon size. The release/v3.0 host synchronizes a Pixi canvas with a satellite background using temporary metadata. Flutter still reads the Pixi format. The API accepts either legacy data or structure plus appearance and produces both forms on save.

Keep one editable source, one spatial interpretation, and stable object IDs across views. Make spatial exchange usable without a renderer, with optional shared styling. Preserve real-time updates, selection, undo, restore, and large-grid performance. Keep equipment policy, authentication and legacy conversion in the host systems. The unreleased Three.js format can change without aliases. Existing stored drawings require explicit migration.

**Outside this release** GeoJSON import, perfect visual round trips through GIS tools, map-specific style adapters, arbitrary coordinate systems, per-object registration, altitude, curve commands, skew, generic spatial analysis and screen-fixed artwork.

## 2. Source of truth and units

A Blueprint has required `structure: StructureItem[]` and `appearance: Appearance`, optional `georeference` and optional host `metadata`. An empty structure and empty scene are valid. The database also holds revision identity, date, plant and legacy data. Keep the existing legacy data field and both conversion directions. Defer the proposed blueprints.geojson field. Keep computed layout, generated cells, geographic coordinate copies, zoom rules and transient states out of the source.

Local coordinates use metres, x right, y down, clockwise degrees. Absolute geometric and visual lengths are finite numbers in metres. Positive authored sizes, nonnegative gaps, and finite coordinates are required. One metre is 40 design pixels at zoom 1. At zoom 2 the same length occupies 80 logical screen pixels. Device pixel ratio affects rasterization only. Apply the factor once at projection and invert it for input. The inspector converts design values in both directions. A host may snap drag input to 0.025 m. Preserve precise programmatic writes. Ratios, zoom thresholds, selection handles and screen hit tolerance retain their own units. Tree layout is schematic and has no geographic location.

## 3. Registration and spatial operations

**Decision.** Use one WGS84 ellipsoidal azimuthal equidistant projection (AEQD) per registered Blueprint. The only registration fields are origin and bearing. The SDK fixes the projection, ellipsoid, units and precision. A map provider's projection is a display concern.

`georeference: {origin: [longitude, latitude], bearing: 15}` places local (0,0) at the given longitude and latitude in degrees. Bearing is the clockwise direction of local up from true north. With b in radians, east = x cos b − y sin b and north = −x sin b − y cos b. At bearing 90 local up points east. Apply entity, group and cell transforms before registration.

- Local to geographic. Solve the WGS84 direct geodesic from the origin with distance hypot(east, north) in metres and initial azimuth atan2(east, north). At zero distance return the origin.
- Geographic to local. Solve the inverse geodesic for distance and initial azimuth. Recover east and north from distance times sine and cosine respectively, then apply the inverse axis transform. The origin maps to (0,0).
- Initial coverage. Support radial distances up to and including 5,000 m from local zero. Require longitude in [−180°, 180°] and latitude in [−85°, 85°] for origin and geographic positions. Check actual geometry including rotated corners and occupied cells. Return an explicit geographic error for unsupported extent or antimeridian crossings. Never clamp coordinates or silently omit features. Local editing remains available.
- Precision. Use Float64 throughout CPU calculations. Preserve authored precision in storage. Require at most 1 mm horizontal error against independent reference points and at most 1 mm round-trip error before export rounding. These are numerical targets. Ground survey uncertainty, anchor placement and imagery alignment require separate checks.

Reader, Viewer and Editor expose `spatial.toLngLat({x,y})`, `fromLngLat([lon,lat])`, `getBounds(id)` and `toGeoJSON(options?)`. Spatial bounds are local axis-aligned physical extents, independent of paint. A Point has zero extent. A grid aggregates occupied cells. Return undefined for absent spatial geometry. Without registration, local operations work and geographic operations report missing registration. Only Editor exposes `spatial.setGeoreference(value | null)` as an undoable operation. Moving the registration leaves local coordinates intact.

## 4. Structure and identity

Every row has a unique opaque string id, kind and optional label. Labels may repeat. A label is independent of rendered text. Entity, grid and connection accept host-defined JSON attributes. Resolve forward references before checking the final graph. Generated cell IDs share the row namespace.

| Row | Required payload | Meaning |
|---|---|---|
| entity | geometry or explicit null | Physical or logical object. Unplaced objects can belong to the graph. |
| annotation | non-null geometry | Independent note, image, decoration or guide. Exclude from connections, hierarchy, default spatial analysis and export. |
| grid | rows, columns, geometry | Regular arrangement of generated rectangular cells. |
| connection | nonempty links of source and target IDs | Ordered links can branch, cycle, self-link or form disconnected runs. |
| hierarchy | source and target IDs | Parent to child, one parent at most, no cycles, multiple roots allowed. |

| Geometry kind | Local data | Contract |
|---|---|---|
| point | x, y | One position without physical area. |
| rect | x, y, width, height, angle? | x/y is the world position of the local top-left corner. Rotate local axes there. Default angle is zero. |
| path | points | At least two finite coordinate pairs joined by straight segments. |
| polygon | rings | Closed rings of at least four positions including the repeated endpoint. Exterior first, holes after. |

A grid owns geometry {x,y,angle?,cellBounds:{width,height},gap:{x,y}} without another discriminator. Rows and columns are positive integers. Use at most one of emptyCells and filledCells, each a unique in-range list of zero-based [row,column] pairs. Omit both for full occupancy. Allow sparse grids without enumerating their empty extent. Check allocation budgets before expanding any grid.

Cell IDs use gridId.row.column. Derive each local offset from column or row times size plus the corresponding gaps, then rotate around the grid origin. Logical width is columns × width + (columns − 1) × gap.x. Height follows rows. Removing even an outer cell preserves the grid origin and logical envelope. Expansion to right or bottom preserves existing cell positions. An empty slot has no structure references. Hiding a cell preserves links. Clearing occupancy removes its layer and hierarchy references and requires valid link repairs in the same transaction. Editor vacancy previews never enter storage.

Connections use Point positions and Rect or Cell centres. Changing icon size leaves endpoints fixed. Unplaced endpoints yield no displayed segment. Exclude paths and polygons as endpoints until a connection-point convention exists.

### 4.1. Connections and hierarchy in the tree

**Decision.** A connection records directed links. A hierarchy records explicit parentage and may include a connection node. Preserve link order and source IDs across views. Deriving tree children must never modify links, create hierarchy records or change the result of `childrenOf`.

Use the existing `serialMembersOf` query for automatic tree children. Follow direction from the unique start and require one path covering every link exactly once with no repeated member. A single self-link is the sole exception. A missing connection returns undefined. A non-serial connection returns null.

| Stored links | Ordered members and automatic children |
|---|---|
| B → C, A → B | A, B, C |
| A → A alone | A once |
| A → B, A → C (branch) or A → C, B → C (merge) | None |
| A → B, B → A (cycle) | None |
| A → B, C → D (disconnected) | None |
| A → B, C → D, D → C (path plus cycle) | None |

Keep non-serial connections visible as nodes when included in the tree. Show their explicit hierarchy children and retain all drawable links in the layout. For serial connections, show each member once under that connection, including when an existing explicit edge names the same child. Keep the child's explicit subtree. Use the same rule for initial reads, edits, undo and redo.

For PATCH, keep an empty string as an unplaced entity with null geometry and preserve its ID when it gains links. A one-panel string uses one self-link. The importer need not synthesize a parent edge solely for this case. The host enforces allowed equipment parents, exclusive panel membership and serial string wiring. These restrictions do not limit general SDK connections.

## 5. Appearance and editing regions

Share assets, palette and definitions across views. The layoutView.scene array sets back-to-front order by ref. A binding uses either inline artwork or a definition plus local overrides. Grid cells inherit grid artwork with sparse cellOverrides. Resolve inheritance before validation. Preserve the existing treeView node sizes, roots and direction, independent of the physical scene. Keep local visibility and interactive flags under group masks. Unlocking restores prior cell flags.

- A Point box has width, height, angle (default 0) and anchor (default center). The anchor attaches to the physical point. Only placed Points use box. Shared definitions may supply it and overrides may change it. Element-only definitions can serve a Point with a local box or a Rect with intrinsic size.
- Rect, Grid and Cell derive display size from geometry. Elements are ordered rect, text or image records with local IDs. A frame sets x, y, width, height, inset and anchor. Missing frame fills the parent where size is known. Numeric lengths use metres. Percent inset uses the original parent axis, then percent sizes and offsets use the remaining axis. Side overrides axis, which overrides common inset. Align inside the region before applying offsets.
- A single text Point can omit either box dimension independently. Measure missing axes from content. Allow auto on text frame axes. Reject percentage dependencies on an unresolved parent axis. After resolving inheritance, default an omitted `font.size` to 0.35 m (14 design pixels at zoom 1) and an omitted `font.weight` to regular (400). Apply both defaults consistently in SDK measurement, rendering, host controls and legacy conversion. Convert lengths to the target format's units exactly once. Preserve explicitly authored sizes and weights. When importing an older format that implied 600, materialize 600 to preserve its appearance. Support line spacing, letter spacing, wrapping, alignment and readable orientation. Headless reads omit unmeasured axes. Never persist measured size as authored size.
- Move heightFraction from frame to rect. Range 0 through 1 scales the displayed bar in its frame without changing handles. Preserve animation, transparent fill, corner-specific radii and border alignment. Path uses line paint with width, join and cap. Polygon uses fill and border. No nested element layout for these two geometries.

**Decision.** A binding specifies inline artwork (elements with an optional Point box, or the geometry's paint) or a definition reference with optional overrides. Keep these forms mutually exclusive. Copy and paste preserve sharing within the copied set and keep independent artwork independent. Local edits override inherited values by element ID. A structural change that cannot be expressed as an override detaches only that binding.

Ordinary saves preserve authored definitions, names, sharing and inline bindings. Only explicit `editor.export({compactAppearance: true})` may regroup equivalent artwork on a detached copy. This can change the targets of future definition edits. Accept a rewrite only if it preserves effective appearance in both views, retains anchors and automatic sizing, passes validation and strictly reduces the whole snapshot's compact UTF-8 JSON byte count. Keep the original encoding on ties. Do not run compaction during gestures or ordinary GeoJSON export.

Select a Point by box, a Rect by oriented rectangle, and a grid in edit mode by logical extent. A visible element can extend hit area without enlarging handles. Camera fit accounts for visible overflow. Select paths by stroke with a screen tolerance, polygons by surface and boundary, and pass through holes. Preserve connection selection behavior. Use the presented frame for hit testing.

## 6. SDK and gestures

Keep createReader, createViewer and createEditor. Reader provides renderer-free structure, resolved appearance and object queries. Preserve records, fragment, preview, selection, camera and history APIs in their existing owners. Viewer updates runtime state, Editor updates the draft, and editor.export() returns the committed snapshot. Keep runtime zoom rules out of the document. A tree node's screen position never overwrites a physical position.

`objects.get(id)` returns structure, effective appearance and derived layout where applicable. Use `objects.update(id, patch)`, `objects.updateMany(ids, patch)` or `objects.updateMany([{objectId,...patch}])`. A common patch can be `{layout:{width:2,angle:45}}`. No parallel geometry or box patch aliases and no public transform method. A transaction permits the same update and whole-record edits for topology or type changes. Preserve labels, attributes, interactive, visible and element operations on supported owners.

| Target | Editable layout | Other edits |
|---|---|---|
| Point | x, y, angle, anchor, explicit width and height | Size and angle write the local box override. |
| Rect | x, y, width, height, angle | Write geometry. |
| Grid | x, y, angle | Derived logical size. Change cellBounds, gap and occupancy explicitly. |
| Cell | derived only | Local appearance overrides. |
| Path or Polygon | no editable layout | Change points or rings. Gestures transform vertices. |
| Connection or unplaced entity | none | Links or structural transaction as appropriate. |

### 6.1. Mixed selections and resizing

**Decision.** Keep the full selection outline for movement and rotation. Translate every movable member by the same delta. Rotate the group around the selection centre, moving real positions. Retain Shift axis constraints and 15-degree rotation snapping.

- Draw resize handles around the eligible subset only. Exclude grids, cells, paths, polygons, connections and unplaced entities. Keep excluded positions and sizes unchanged during resize. A grid's cell dimensions and gaps require explicit edits. Hide handles when no eligible object remains. An automatic text axis cannot be resized or converted to an explicit measurement by a gesture. Offer only handles that can preserve that constraint.
- For one eligible object, resize a Rect about the opposite handle or a Point box about its fixed physical anchor. With multiple eligible objects, scale positions and sizes about the opposite handle of their shared frame. Transform each Rect's top left and each Point's actual coordinates. Preserve the Point's anchor setting and write size changes to local box overrides. Never edit a shared definition through a selection gesture.
- With Grid, Rect and Point selected, resizing affects only Rect and Point. For example, doubling their frame about (0, 0) moves a Point from (10, 20) to (20, 40) and doubles its box. The grid stays put. With Grid and Point alone, the Point stays at (10, 20) while its box changes.
- Resolve rotations relative to the resize frame. Swap axes at odd quarter turns. Require uniform scaling for oblique Rects or Point boxes to prevent shear. Shift also requests uniform scaling.
- The inspector enables a dimension only if every selected member supports it. Disable common width and height when a grid participates. Show differing values as mixed. Apply absolute values separately per object. Setting width to 2 on a Rect and Point gives both a width of 2 m while keeping the Rect's local top left and the Point's physical position fixed. For combined Rect edits resize first, rotate about the resulting centre by recalculating x/y, then apply explicit final coordinates per axis.

Explicit writes with an unsupported field reject the entire batch. Process repeated IDs in order. Publish once and record one undo step per gesture or transaction. Escape or failure restores the prior selection, geometry and external commands. Keep historyId grouping and redo on no-op.

## 7. Blueprint example

This small source places two generated cells and a marker, with a label that belongs only to the drawing.

```json
{
  "georeference": {"origin": [127,37], "bearing": 0},
  "structure": [
    {"id":"a","kind":"entity","label":"A","geometry":{"kind":"point","x":0,"y":0}},
    {"id":"g","kind":"grid","rows":1,"columns":2,"geometry":{"x":1,"y":2,"cellBounds":{"width":1,"height":2},"gap":{"x":0.1,"y":0.1}}},
    {"id":"note","kind":"annotation","geometry":{"kind":"point","x":0,"y":4}},
    {"id":"wire","kind":"connection","links":[{"source":"g.0.0","target":"g.0.1"}]},
    {"id":"rel","kind":"hierarchy","source":"a","target":"wire"}
  ],
  "appearance": {
    "definitions":{"tile":{"elements":[{"id":"body","kind":"rect","fill":"#ffffff"}]}},
    "layoutView":{"scene":[
      {"ref":"g","definition":"tile"},
      {"ref":"a","box":{"width":1,"height":1},"elements":[{"id":"body","kind":"rect","fill":"#0077bb"}]},
      {"ref":"note","elements":[{"id":"t","kind":"text","text":"Area A","font":{"size":0.4}}]},
      {"ref":"wire","kind":"line","width":0.05,"color":"#22c55e"}
    ]}
  },
  "metadata": {}
}
```

## 8. GeoJSON exchange

**Decision.** Each call to `spatial.toGeoJSON(options)` uses one consistent Blueprint snapshot for coordinates, registration, attributes and optional appearance.

| Handle | Source at the time of the call |
|---|---|
| Reader | The Blueprint supplied to the reader. |
| Viewer | The loaded Blueprint. Runtime updates such as `viewer.objects.update()` do not change the exported geometry or artwork. |
| Editor | The latest committed local edits, including undo and redo, even before server save. Exclude unfinished gestures and previews. |

For the same options, `editor.spatial.toGeoJSON(options)` must equal `createReader(editor.export()).spatial.toGeoJSON(options)`. Reuse the committed state without requiring another reader or a full copy. Exclude live display values, selection highlights and zoom-dependent styling from every export, including `includeAppearance: true`.

Test with a registered Point at (10, 20). A Viewer runtime move to (30, 40) and a temporary colour change leave the export unchanged. During an Editor drag the original position still applies. After release, convert (30, 40) with the committed registration. Undo restores (10, 20) and redo restores (30, 40). Verify the same snapshot rule for authored colour and registration edits.

**Decision.** Transform only the original vertices, including the derived corners of rectangles and cells. Do not subdivide long edges. Repeat the first position to close a ring. The accuracy target in §3 applies to individual positions before rounding. It does not cover the line between vertices.

Round longitude and latitude to eight decimal places only at the GeoJSON output boundary. Validate the resulting geometry, including ring closure, winding and holes. If rounding invalidates any exported geometry, return an error identifying the affected Feature and stop the entire export. Never drop the feature, repair its shape silently or return a partial collection. The editable Blueprint remains unchanged.

Use RFC 7946 FeatureCollection. Export one Feature per placed entity and occupied cell, including hidden items. Keep source ID as Feature.id. Point stays Point, Rect and each Cell become a rotated Polygon, path becomes LineString, and polygon becomes Polygon with holes. Close rings and normalize geographic winding to counterclockwise exterior and clockwise holes. Exclude annotations, empty cells, unplaced entities, connections, hierarchy and separate grid envelopes. Registered empty drawings yield an empty collection.

Use the cells representation exclusively for grids. Keep the compact grid in the Blueprint. In GeoJSON, each occupied cell carries its own id and properties.gridId, row and column (zero-based), plus a copy of applicable attributes under properties.attributes. Keep authored labels and entity attributes. A single Feature must retain its identity and classification when detached. No grids lookup table, ID parsing, inferred equipment IDs, live values or local coordinates. The SDK exports the supplied scope. Hosts must filter data and asset references before sharing it.

The proposed call returns a normal GeoJSON object without a renderer, network call or compression step.

```js
const reader = createReader(blueprint)
const plain = reader.spatial.toGeoJSON()
const styled = reader.spatial.toGeoJSON({includeAppearance: true})
```

Both calls produce the same IDs, geometry and non-style properties. In the styled export, put reachable static layout definitions, palette and assets in top-level appearance. Use the same inline or reference form in `properties.appearance` as in §5, without the scene binding's ref. For example, an independent rectangle can carry `{"elements":[{"id":"body","kind":"rect","fill":"#ffffff"}]}`. For a grid with common inline artwork, create one collision-free export-only definition and reference it from the cells with their applicable overrides. Preserve independent cell artwork. Resolve inheritance without a grid lookup. Never modify the source or include definitions outside the authorized export scope. Map tools need an adapter to apply these styles.

This standalone styled FeatureCollection illustrates the extension. The §7 input instead yields exactly three Features with IDs a, g.0.0 and g.0.1.

```json
{
  "type":"FeatureCollection",
  "appearance":{"definitions":{"tile":{"elements":[{"id":"body","kind":"rect","fill":"#ffffff"}]}}},
  "features":[{
    "type":"Feature","id":"g.0.1",
    "geometry":{"type":"Polygon","coordinates":[[[127,37],[127.00001,37],[127.00001,37.00002],[127,37.00002],[127,37]]]},
    "properties":{"gridId":"g","row":0,"column":1,"attributes":{"category":"module"},
      "appearance":{"definition":"tile","overrides":{"elements":[{"id":"body","fill":"#ff0000"}]}}}
  }]
}
```

RFC 7946 §6.1 permits extra members. In a three-cell round trip using Google Maps JavaScript API 3.67.5c and OpenLayers 10.6.1, both tools preserved cell IDs and nested Feature properties and dropped the shared appearance table. A definition reference can therefore survive without its style. Treat it as unresolved and keep the geometry usable. Moving common attributes and style references into a collection-level grids table lost both on rewrite. Preservation of nested properties does not imply automatic flattening into GIS columns.

## 9. Rendering on maps

For fidelity, use a transparent Three.js overlay synchronized with map projection, pan, rotation and zoom. Reuse selection, artwork and live updates without passing through GeoJSON. The host supplies map integration. The SDK owns camera and drawing calculations. An independent canvas and a shared WebGL custom layer remain candidates. Test pointer ownership, camera jitter, tilt limitations and renderer disposal before choosing. Keep external map dependencies optional.

Project WGS84 positions into the host map's coordinate system and cache projected geometry. Invalidate changed objects and dependent geometry on edits. Changing registration invalidates the entire projection. Reuse coordinates and update the camera during pan and zoom. Feed camera-relative or origin-relative coordinates to the GPU. Start with AEQD as the single reference and reserve approximations for measured bottlenecks.

Target at most 0.25 CSS pixels of overlay displacement relative to projecting the same geographic points through the map camera. Test across zoom, rotation and supported tilt. A numerical comparison at 37° N and zoom 21 found up to 12.98 px displacement at 250 m for a single scale, versus 0.062 px for local per-axis scaling. The latter reached 1.43 px at 1,200 m. Verify in a browser before qualifying an overlay.

## 10. Revision storage and access

    Save     Editor snapshot → patch-service image finalization → patch-api → patch-data
    Restore  Historical source and its registration → new revision through the same write contract
    Export   Authorized Blueprint snapshot → PatchMap SDK → GeoJSON object

For a structured save, patch-service submits date, structure, appearance, metadata and the revision's georeference object or explicit null. Capture editor.stateId and a detached source before asynchronous image uploads. Substitute uploaded references only on that copy. Later edits stay dirty. Keep editor history and camera position. The local state ID tracks dirty state and cannot identify a server commit.

patch-api validates the source, applies existing permissions and legacy conversion, and persists the revision atomically. Return the registration through current and historical reads under the same access rules. Store `blueprints.georeference` as nullable JSON on each revision alongside structure and appearance. Keep it out of legacy data and host metadata.

**Decision.** Preserve registration through Flutter edits. Moving, aligning or deleting objects, even clearing the drawing, leaves origin and bearing unchanged. The artwork may drift from the map. Do not infer a new calibration from bounds or reject an edit solely because alignment may have changed.

| Write | Registration on the new revision |
|---|---|
| Structured save | Send the complete object or explicit `null` for an unregistered drawing. Only an explicit registration edit changes or clears an existing value. |
| Legacy edit omitting the field | patch-api carries forward the source revision's value, including null. For existing clients without a base ID, use the same plant's effective revision at the write time, resolved atomically with the write. A first drawing starts unregistered. |
| Restore | Copy the selected historical revision's exact value, including null, regardless of the current registration. |

A direct Flutter reader must retain the full registration through import, editing, undo, redo and export without requiring a calibration UI. A legacy write without a base ID cannot identify a stale client. Keep the existing save protocol. Registration preservation does not recover geometry lost in the legacy rendering (§12.2).

**Scope decision.** Keep existing host behavior for save failures and edits made during a save. Only acknowledge the captured editor state after a confirmed save. Preserve unsaved work on failure. The SDK does not manage server revisions. This change introduces no request IDs, base revision fields, retry service, deduplication guarantee or new conflict handling. An ambiguous response can still leave the client uncertain whether the write succeeded.

Export failure leaves saving, restore and local editing available. Hosts provide a snapshot filtered for the caller's plant, revision and equipment scope. Check labels, attributes, definitions and reachable assets as well as geometry. Visibility is a display preference, never an authorization rule.

Defer persistent GeoJSON, a dedicated HTTP endpoint, server generation, caching and precomputation. They are outside the current integration plan. A future delivery layer may negotiate gzip or Brotli. The SDK returns an uncompressed object.

## 11. Capacity and failure boundaries

### Source saves

**Decision.** Retain the current request, database and grid conversion limits. Keep GeoJSON out of the save request. The v3 record operation in patch-api fed7be6 uses the Huma v2.39.1 default. An isolated test accepted 1,048,575 bytes and rejected 1,048,576 bytes with HTTP 413. The production PocketBase legacy data field allows 2,000,000 bytes. Keep structure and appearance field settings unchanged. The Go converter limits the sum of logical grid positions to 250,000 and the estimated cell ID bytes to 16 MiB per drawing.

A read-only production scan included all 6,873 revisions, including 1,573 archived rows. The current Go converter validated each legacy input. A local simulation applied the proposed geometry and appearance rules with null registration. The largest estimated structured request was 801,139 bytes. The largest original data field was 1,891,666 bytes. The current reverse converter produced at most 944,011 bytes. No simulated request or measured field exceeded its limit. These are separate maxima. The scan did not exercise the final converter, proxy or live writes. Repeat on the final implementation before rollout.

A synthetic 24,000-rectangle request took 3,145,809 bytes. Keep this as an over-limit test. In the scan, the largest aggregate grid had 100,000 occupied cells. Count occupied cells for sparse SDK operations and budget the full rectangle only for operations that enumerate it, including legacy conversion and vacancy previews.

### SDK export

**Deferred.** Set no new numeric GeoJSON limits in this decision. Measure the 100,000-cell case, coordinate count, repeated attributes, peak memory and responsiveness on target devices before choosing thresholds. Report export failure without truncating features or blocking ordinary saves.

A separate synthetic test used 24,000 occupied cells, short IDs, 1 × 2 m cells, 0.1 m gaps, eight decimal places, one shared three-element definition and a repeated display attribute. Each row measures only the serialized styled FeatureCollection in bytes. Compression was lossless. The coordinate calculation estimates payload size and provides no accuracy evidence.

| Grid angle | Properties | Compact UTF-8 | Gzip 6 | Brotli 5 |
|---|---|---:|---:|---:|
| 0° | Per cell | 8,122,136 | 500,503 | 412,717 |
| 0° | Grid inheritance | 6,370,225 | 494,512 | 396,121 |
| 17° | Per cell | 8,135,252 | 953,190 | 887,795 |
| 17° | Grid inheritance | 6,383,341 | 969,581 | 862,926 |

Inheritance reduced raw bytes by about 22%. Gzip grew for the rotated grid. With a larger synthetic set of common attributes at 0°, Brotli fell from 433,081 to 396,008 bytes. Keep independent cell properties for interoperability. Budget the expanded feature count, coordinates and repeated properties before allocation. Measure peak memory, parse time and main-thread stalls separately from compressed transfer size.

## 12. Alternatives and rollout boundaries

- GeoJSON as the editable source loses compact grid topology, graph operations and authoring semantics. Generate it on demand from the Blueprint.
- A combined save would upload redundant coordinates and require server verification of the submitted geometry. A second Go generator could drift from the SDK. Revisit server execution only if a shared delivery API becomes necessary.
- Extent includes gaps and vacant slots. A single MultiPolygon loses per-cell Feature identity. Both alternatives stay outside the SDK options for this release.
- Keep the shared style table optional. Cell identity and classification survive when a tool drops the table.

- A uniform layout writer for every shape cannot invert zero-width paths or infer grid gap policy. Use type-specific vertex and grid edits.
- Per-object registration increases edit and migration complexity. Calibrate at the drawing level. Dividing historical units by 40 preserves design scale only. Validate against measured control points before enabling geographic delivery.

Keep legacy data for existing consumers. Backfill in dry-run mode first, including historical and empty drawings. Record failures by revision, preserve originals and verify idempotence. Rehearse restore and rollback before enabling writes. Ship the new clients only after compatible storage, permissions, conversion and read paths exist.

### 12.1. Historical drawing import

**Decision.** The patch-api converter owns classification of existing drawings for migration and any accepted legacy input. Keep equipment names and conversion rules outside the SDK. Inspect the original element type, effective display metadata, registry references and graph roles before normalization. A generic object record or its visual bounds alone cannot establish a physical footprint. Apply this mapping only to historical sources. Never reclassify an explicitly authored entity or annotation by looking at its artwork.

| Historical source | Blueprint result | Placement and meaning |
|---|---|---|
| Placed equipment icon, including storage and monitoring devices | entity with point geometry | The equipment position is the rotated icon centre. Keep the displayed dimensions and angle in a centred box. |
| Panel group | grid with generated rectangular cells | Preserve origin, rotation, row and column indices, cell dimensions, gaps, occupancy and per-cell settings. Keep empty slots distinct from hidden cells. |
| Standalone drawing rectangle | annotation with rect geometry | Preserve visual extent and paint. Old reception-range rectangles become ordinary artwork without restoring their former semantic role. |
| Standalone image | annotation with rect geometry | Preserve top-left placement, angle, dimensions and asset. A background image supplies no survey geometry. |
| Standalone text | annotation with point geometry | Preserve content and text style. Keep automatic axes unmeasured and attach fully automatic text at its top left. |
| Connected string, including a single valid self-link | connection | Preserve link order and cell identity. |
| Empty string or unplaced logical equipment | entity with null geometry | Keep the graph and identity without inventing a geographic position. |

Preserve source IDs, authored labels, hierarchy, visibility, lock state and layer order where applicable. Resolve nested transforms first. Convert legacy lengths to metres once at 40 design units per metre. For a point with both dimensions authored, compute its position as (world top-left + clockwise rotation of [width/2, height/2]) / 40. For an automatic text axis use zero offset and start alignment on that axis. Apply the same scale to the box. Rectangles and grids retain the transformed local top-left corner. This placement rule keeps connector endpoints stable. Site registration still needs independent verification.

No standalone physical rectangle was established by the reviewed historical records. Reserve entity with rect geometry for explicit physical footprints. Do not infer them from the shape, label, icon size or fill. Flag ambiguous inputs, unexpected graph participants or invalid references for review before publishing a converted revision. An annotation cannot replace a required connection endpoint or hierarchy node. Preserve existing account and equipment access rules independently of the new kind.

Migration checks must cover rotated equipment, auto-sized text, images, sparse and hidden cells, shared groups, self-links, empty strings and empty drawings. Compare world positions, artwork, IDs, graph membership and account-specific scope with the original. These rules classify incoming data only.

### 12.2. Legacy output for existing readers

**Decision.** On each structured save or restore, patch-api generates `blueprints.data` from that revision and writes both representations atomically. If conversion fails, reject the write. Never reuse stale artwork or rebuild a structured revision from its legacy rendering. Legacy input still follows §12.1. A round trip through a Pixi editor cannot recover polygon topology.

- Convert Point artwork using its rotated box and anchor. Keep the existing legacy representations for rectangles, images, text, grids and connections. Preserve visibility, layer order, equipment identity and access scope.
- Render a Path using the existing legacy polyline converter. Group locked, rotated rectangle segments under the source ID. Generated segment IDs must be unique and carry no equipment identity.
- Render only the exterior outline of a Polygon in `data`. Pass the first ring through the same Path converter, drawing the closing edge once and skipping zero-length segments. Use the border style where available. For a visible fill-only polygon, use the converter's default line style. Omit fill and interior rings from this rendering. Keep all rings and paint in the Blueprint. GeoJSON export uses the original geometry under §8.

Check open paths, concave polygons, holes, fill-only and hidden shapes, rotated artwork, ID collisions and empty drawings. Compare both readers on the same revision and verify that restoring it retains the original geometry.

## 13. EGM decision register

The IDs refer to the original independent review. The review assessed a combined upload. This register records subsequent decisions and separates policy from implementation work.

| Review | Remaining choice | When needed |
|---|---|---|
| A1 | Combined upload removed. Revisit trusted publication and caching only if a server endpoint is requested. | Deferred |
| A4 | Decided in §§3, 8 and 9. WGS84 ellipsoidal AEQD, 5 km radius, ±85° latitude, explicit antimeridian error, Float64, eight decimal places on export. | Verify numerical and display targets during implementation |
| A3 | Connections, historical import and legacy rendering decided in §§4.1 and 12.1–12.2. | Verify tree membership and conversion in both directions |
| A8 | Decided in §10. Preserve registration across Flutter edits and legacy writes. Restore the selected revision’s value. | Verify before storage cutover |
| A5 | Mixed resizing decided in §6.1. Save protocol changes excluded in §10. | Preserve existing host behavior |
| A2 | Retain save and grid conversion limits under §11. Numeric GeoJSON limits remain deferred. | Verify capacity during implementation |
| A7 | Decided in §§5 and 8. Preserve inline and shared artwork, opt in to compaction and default to 0.35 m at weight 400. | Verify both SDKs, hosts and converters |
| A6, A9 | Inventory exact files, owners, tests and rollout checkpoints. Keep the reader internal until all public consumers agree. | Implementation planning |

Map canvas versus shared WebGL integration (§9) can wait for map-specific trials. It does not block the portable reader. The first release still needs host-level export permission rules for attributes and assets before sharing data externally.

## Detailed Implementation Plan

### A. Lock a portable contract

Record units, geometry, appearance, null semantics, errors and expansion bounds in the storage contract and SDK guide when implemented. Use the accuracy gates in §§3 and 9. Pair the §7 input with independent expected features. Include rotated and sparse cells, point markers, repeated labels, holes, an empty drawing, a single self-link, missing registration, invalid references, namespace collisions and huge declared dimensions. Reject excessive expansion before allocation. Keep host equipment fields in service fixtures.

### B. Implement the shared reader and projection

In packages/javascript/src, adapt structure.mjs, stored-appearance.mjs and geometry-reader.mjs together. Resolve ID indexes, occupancy, physical extents, effective artwork and editable layout from one snapshot. Add spatial.mjs for forward and inverse position conversion and feature generation. Keep the reader internal through this step. Preserve lazy layout-bindings.mjs access and renderer-free use. Check north, east, all quarter turns, surveyed distances, winding and round trips against independent geographic fixtures. Test the origin, limits and just-outside cases, antimeridian errors, high latitudes and long segments. A long two-point path must export exactly two positions. Test a line whose endpoints coincide after rounding and a thin polygon whose ring collapses. In each case, include a valid sibling and assert that both plain and styled exports fail without partial output. Benchmark 96,000 panel vertices separately from rounding and serialization. Remove the styled output’s appearance table and compare IDs, coordinates and classification with the plain output. Round-trip the nested extension through GIS readers and report dropped fields.

### C. Integrate rendering and editing

Switch headless.mjs, index.mjs, public types, editor.mjs and three-viewer.mjs together using the same corpus. Move heightFraction handling in core.mjs, element-patch.mjs and the renderer together. Verify holes, cell overrides and animation. Use camera-geometry.mjs and viewport.mjs to apply the unit conversion exactly once. Connect element-geometry.mjs, text-layout.mjs, selection-picking.mjs and view-bounds.mjs to common layout. Update editor-patch.mjs, editor-transform.mjs, editor-records.mjs and editor-history.mjs for transactional layout and registration edits. Retain incremental invalidation by affected IDs and incident links. Keep export and projection off pointer and frame paths. Verify WebGL2 and WebGPU selection, mixed gestures, cancellation, copy, deletion, undo and redo. Compare prior and proposed 24,000-object scenes with 12,000 selected using identical hardware, viewport and trajectories. Record frame tails, release lag, memory and export separately under the [repository performance policy](../engineering/verification.md).

Verify text defaults and atlas performance during implementation. Compare omitted size with explicit 0.35 m at zoom 1 and across zoom levels. Check that automatic text bounds, line wrapping and selection agree. In default-font.mjs and label-resources.mjs, check which weights use glyphs or whole-label textures. Compare the baseline and candidate on WebGL2 and WebGPU with the same live label updates, zoom and pan. Include default 400, explicit 600 from migrated drawings and a mix of both. Record first render time, frame-time p95, texture uploads and peak texture memory. Decide whether another atlas is warranted only after measuring regressions.

### D. Prepare persistence before enabling clients

In patch-data-extend, add revision registration and expose it through the authorized blueprints_v2 view. In patch-api, update internal/blueprint/handler_model.go, handler.go, write.go, document.go, structure_scope.go and conversion together. Include registration in read projections and change detection. Check legacy responses, account and equipment scope, and both conversion directions.

Review internal/server/route_v3.go for the record operation. Exercise both sides of the existing source limit through the proxy and a disposable database. Verify 413, rollback, generated legacy bytes, and memory under concurrency. Keep export out of these requests.

### E. Integrate clients and migrate

In patch-service, cover the editor query and save flow in src/lib/editor/plantmap/blueprint.js and editor-save-session.js. Update historical reads, the restore body assembled in src/lib/features/blueprint/history.server.js and the command in history.resources.js. Save A, change registration in B, restore A as C and reopen C. Repeat with cleared registration and narrower access. Test dirty edits during uploads, image substitutions, preservation of unsaved edits on failure, camera and undo state. Verify the editor, viewer, dashboard and map.

Save a registered drawing from Flutter after movement, wiring edits and deletion of all objects. Reopen each revision in the web editor and compare origin and bearing at stored precision. Repeat after explicit clearing and ensure an older registration never reappears. Run against legacy omission and direct structured export.

Keep Flutter on the legacy path until the portable corpus and [platform checks](../engineering/flutter-package.md) pass for a direct reader. Rehearse conversion on copies of historical revisions. Compare IDs, cell links, registration, artwork and permissions. Require zero changes on a second run. Keep uncalibrated drawings local. Stage storage, API and clients in order. On failure, stop new writes and retain original and converted revisions for recovery.
