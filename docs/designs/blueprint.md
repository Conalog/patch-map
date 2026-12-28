# Blueprint spatial model and GeoJSON delivery

**Status** Local proposal for independent review. No runtime change or release approval.

**Owner** MinHo Lim · PatchMap · 2026-12-28

**Scope** JavaScript and Flutter SDKs, service, API and storage. The proposal supersedes earlier design sketches. Current behavior remains documented in the [SDK guide](../../packages/javascript/docs/README.md) and [storage contract](../../packages/javascript/docs/storage-v1.md).

**Decision status** The agreed direction includes metre storage, 40 design pixels per metre, top-left Rect and Grid origins, entity and annotation, path, separate box and frame, rect heightFraction, objects.update and updateMany without transform, and shared appearance references. The detailed projection, API signatures, edge cases, client submission and rollout below are review candidates. A review candidate does not authorize a change.

## 1. Problem and goals

An operator wants to place a drawing over satellite imagery, edit it without moving its geographic anchor by accident, and share equipment locations with someone who has only a map or geographic information system (GIS). Today JavaScript stores local placement and bounds, which can represent either physical dimensions or icon size. The release/v3.0 host synchronizes a Pixi canvas with a satellite background using temporary metadata. Flutter still reads the Pixi format. The API accepts either legacy data or structure plus appearance and produces both forms on save.

Keep one editable source, one spatial interpretation, and stable object IDs across views. Make spatial exchange usable without a renderer, with optional shared styling. Preserve real-time updates, selection, undo, restore, and large-grid performance. Keep equipment policy, authentication and legacy conversion in the host systems. The unreleased Three.js format can change without aliases. Existing stored drawings require explicit migration.

**Outside this release** GeoJSON import, perfect visual round trips through GIS tools, map-specific style adapters, arbitrary coordinate systems, per-object registration, altitude, curve commands, skew, generic spatial analysis and screen-fixed artwork.

## 2. Source of truth and units

A Blueprint has required `structure: StructureItem[]` and `appearance: Appearance`, optional `georeference` and optional host `metadata`. An empty structure and empty scene are valid. The database also holds revision identity, date, plant, legacy data and optionally materialized GeoJSON. Neither export is an editable field in the SDK. Keep computed layout, generated cells, geographic coordinate copies, zoom rules and transient states out of the source.

Local coordinates use metres, x right, y down, clockwise degrees. Absolute geometric and visual lengths are finite numbers in metres. Positive authored sizes, nonnegative gaps, and finite coordinates are required. One metre is 40 design pixels at zoom 1. At zoom 2 the same length occupies 80 logical screen pixels. Device pixel ratio affects rasterization only. Apply the factor once at projection and invert it for input. The inspector converts design values in both directions. A host may snap drag input to 0.025 m. Preserve precise programmatic writes. Ratios, zoom thresholds, selection handles and screen hit tolerance retain their own units. Tree layout is schematic and has no geographic location.

## 3. Registration and spatial operations

`georeference: {origin: [longitude, latitude], bearing: 15}` places local (0,0) on WGS84. Bearing is the clockwise direction of local up from true north. Use the WGS84 ellipsoidal azimuthal equidistant projection centered at origin. For bearing b in radians, east = x cos b − y sin b and north = −x sin b − y cos b. Apply the inverse projection to obtain longitude and latitude. Reverse both steps on import of a position. At bearing 90 local up points east. Use site-scale drawings. Validate longitude and latitude ranges. Bound the supported geographic extent before release.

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

Connections use Point positions and Rect or Cell centres. Changing icon size leaves endpoints fixed. Unplaced endpoints yield no displayed segment. Exclude paths and polygons as endpoints until a connection-point convention exists. Keep single-member self-links. A hierarchy may include connection nodes. Derive tree children for serial paths only. Keep the source ID across both views. The host owns the existing unconnected-equipment convention.

## 5. Appearance and editing regions

Share assets, palette and definitions across views. The layoutView.scene array sets back-to-front order by ref. A binding uses either inline artwork or a definition plus local overrides. Grid cells inherit grid artwork with sparse cellOverrides. Resolve inheritance before validation. Preserve the existing treeView node sizes, roots and direction, independent of the physical scene. Keep local visibility and interactive flags under group masks. Unlocking restores prior cell flags.

- A Point box has width, height, angle (default 0) and anchor (default center). The anchor attaches to the physical point. Only placed Points use box. Shared definitions may supply it and overrides may change it. Element-only definitions can serve a Point with a local box or a Rect with intrinsic size.
- Rect, Grid and Cell derive display size from geometry. Elements are ordered rect, text or image records with local IDs. A frame sets x, y, width, height, inset and anchor. Missing frame fills the parent where size is known. Numeric lengths use metres. Percent inset uses the original parent axis, then percent sizes and offsets use the remaining axis. Side overrides axis, which overrides common inset. Align inside the region before applying offsets.
- A single text Point can omit either box dimension independently. Measure missing axes from content. Allow auto on text frame axes. Reject percentage dependencies on an unresolved parent axis. Keep regular weight, line spacing, letter spacing, wrapping, alignment and readable orientation. Headless reads omit unmeasured axes. Never persist measured size as authored size.
- Move heightFraction from frame to rect. Range 0 through 1 scales the displayed bar in its frame without changing handles. Preserve animation, transparent fill, corner-specific radii and border alignment. Path uses line paint with width, join and cap. Polygon uses fill and border. No nested element layout for these two geometries.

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

Apply absolute values separately per object in inspector edits. Resize Rect about its local top left, rotate about its resulting centre by recalculating x/y, then apply explicit final coordinates per axis. Keep a Point's anchor fixed, including bottom anchors. Mixed values appear as mixed. No automatic width or height handle on an unresolved text axis.

For handle gestures, resize a single Rect about the opposite handle and a Point about its anchor. Translate every movable member by the same delta. Rotate a group around the selection centre, moving real positions. Scale group positions and sizes about the opposite handle. Swap axes at quarter turns. Require uniform scaling for oblique rectangles to prevent shear. Retain Shift axis constraints and 15-degree rotation snapping. Preserve the existing resizable subset for handles. Explicit writes with an unsupported field reject the entire batch. Process repeated IDs in order. Publish once and record one undo step per gesture or transaction. Escape or failure restores the prior selection, geometry and external commands. Keep historyId grouping and redo on no-op.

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

Use RFC 7946 FeatureCollection. Export one Feature per placed entity and occupied cell, including hidden items. Keep source ID as Feature.id. Point stays Point, Rect and each Cell become a rotated Polygon, path becomes LineString, and polygon becomes Polygon with holes. Close rings and normalize geographic winding to counterclockwise exterior and clockwise holes. Exclude annotations, empty cells, unplaced entities, connections, hierarchy and separate grid envelopes. Registered empty drawings yield an empty collection.

Keep label when authored and copy attributes under properties.attributes. A cell carries gridId, row, column and inherited grid attributes. Keep business-specific interpretation out of the SDK. No extra equipment IDs inferred. Omit local coordinates, view state and live measurements.

Default export is plain. With `toGeoJSON({includeAppearance:true})`, place shared definitions, palette and assets in optional top-level appearance. Feature properties.appearance holds definition and optional overrides. Preserve only reachable static layout assets. Apply existing compaction where profitable. An unshared binding can use inline appearance rather than creating a unique definition for every object. This inline fallback is proposed for review. No product namespace, SimpleStyle or mandatory external style parser.

A standalone example of the extension follows.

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

RFC 7946 sections 6 and 7 allow extra members without changing standard semantics. Consumers can drop appearance and still read coordinates. Earlier trials with a flat reference showed OpenLayers 10.6.1 dropped the shared table on rewrite and GDAL 3.12.4 preserved it with native data enabled. Retest the nested format. A missing table must leave geometry usable. Neither rotation metadata nor all view details can be recovered from GeoJSON.

## 9. Rendering on maps

For fidelity, use a transparent Three.js overlay synchronized with map projection, pan, rotation and zoom. Reuse selection, artwork and live updates without passing through GeoJSON. The host supplies map integration. The SDK owns camera and drawing calculations. An independent canvas and a shared WebGL custom layer remain candidates. Test pointer ownership, camera jitter, tilt limitations and renderer disposal before choosing. Keep external map dependencies optional.

## 10. Revision storage, delivery and access

The selected proposal uses the JavaScript SDK as the single GeoJSON generator. patch-service finishes image substitution, captures one final detached source revision and runs createReader(snapshot).spatial.toGeoJSON on that snapshot. It sends date, structure, appearance, metadata, georeference and geojson together. Keep an edit made during the request dirty. Never regenerate from a later live scene. Clear geographic data with null when unregistered. Stored appearance inclusion and placement in a field versus a related collection remain open.

    Editor export → finalized source → headless projection → one service request
    API → validate and authorize → derive legacy data → persist revision → notify
    External reader → scope by plant and revision → GeoJSON only

patch-api owns validation, existing Pixi conversion in both directions and revision persistence. A failed write must leave no partial revision. Read back the exact revision on an ambiguous result. Preserve history position, camera and undo state. Restore by writing the selected historical source into a new revision with its own registration and matching projection.

Keep ordinary reads free of the GeoJSON body. Serve the derivative separately under existing plant, time, account and equipment rules. Derive authority from server records and source structure. Filter properties, cell references and reachable assets to the allowed scope. Never use submitted GeoJSON to grant equipment access. Unfiltered stored JSON must stay inaccessible when a caller has a narrower scope.

Open gates include how to establish that client-submitted geometry and attributes match the saved source, whether raw host attributes are safe to redistribute, and how to serve legacy writers lacking a projection. A valid JSON shape and matching IDs alone cannot prove geographic equality. Older Pixi writers cannot express all shapes and registration. Do not silently retain a stale projection or lose nonrepresentable source data. Decide rejection versus source-preserving migration before enabling such writes.

## 11. Capacity and failure boundaries

The service posts to /api/v3/plants/{plant_id}/blueprints/record. The current API registers that operation without MaxBodyBytes. Huma v2.39.1 sets 1,048,576 bytes for a typed body and rejects a read reaching the limit with HTTP 413. Source inspection establishes a blocker for the proposed uncompressed request, pending an end-to-end boundary test. An unrelated route's 21 MiB setting does not apply.

Synthetic sample, 120 × 200 cells, 1 × 2 m, 0.1 m gaps, eight-decimal illustrative coordinates, short IDs, inherited attributes and a three-element tile. UTF-8 compact JSON bytes include date and source. Gzip level 6 is a comparison only. These figures measure serialization, not a running upload, storage or coordinate accuracy.

| Request | Raw bytes | Gzip bytes |
|---|---:|---:|
| Source alone | 681 | 398 |
| Plain GeoJSON and source | 7,282,493 | 503,754 |
| Nested shared appearance and source | 8,122,828 | 500,761 |
| Inline appearance and source | 14,722,493 | 539,623 |

The browser must expand 24,000 cells into 120,000 coordinate pairs and serialize them. Repeated attributes, asset URLs, individual overrides and history versions can dominate costs. Check main-thread stalls, worker copy costs, client timeout, proxy limits, decoded size, API memory under concurrency, storage field limits and historical growth. Avoid unbounded request sizes. A compressed byte count cannot stand in for the decoded limit.

## 12. Alternatives and rollout boundaries

- GeoJSON as the editable source loses compact grid topology, graph operations and authoring semantics. Keep a rebuildable derivative.
- Independent Go and JavaScript generators reduce upload size but can diverge in projection and appearance. The client proposal avoids duplicate conversion. A trusted process using the same SDK at save or on demand could remove client consistency and upload risks at the cost of extra infrastructure or first-read delay.
- Per-feature style duplication increases storage. Shared definitions reduce repeated bytes while optional styling keeps geographic readers independent.
- A uniform layout writer for every shape cannot invert zero-width paths or infer grid gap policy. Use type-specific vertex and grid edits.
- Per-object registration increases edit and migration complexity. Calibrate at the drawing level. Dividing historical units by 40 preserves design scale only. Validate against measured control points before enabling geographic delivery.

Keep legacy data for existing consumers. Backfill in dry-run mode first, including historical and empty drawings. Record failures by revision, preserve originals and verify idempotence. Rehearse restore and rollback before enabling writes. Ship the new clients only after compatible storage, permissions, conversion and read paths exist.

## Detailed Implementation Plan

### A. Lock a portable contract

Before changing runtime code, finish the decision gates in sections 3, 8, 9, 10 and 11. Record the wire schema, allowable combinations, null semantics, error cases and maximum expansion in packages/javascript/docs/storage-v1.md. Attach a corpus of paired source and expected features to verification. Include the sample above, rotated and sparse cells, point markers, repeated labels, holes, an empty drawing, a single self-link, missing registration, invalid references, namespace collisions and huge declared dimensions. Require consistent rejection before large allocations. Distinguish fixtures for physical positions from examples of artwork. Keep host equipment fields in service fixtures.

### B. Implement the shared reader and projection

In packages/javascript/src, adapt structure.mjs, stored-appearance.mjs and geometry-reader.mjs together. Resolve ID indexes, occupancy, physical extents, effective artwork and editable layout from one snapshot. Add spatial.mjs for forward and inverse position conversion and feature generation. Wire the same reader through headless.mjs and index.mjs, public types and SDK guide. Check north, east, all quarter turns, surveyed distances, winding and round trips against independent geographic fixtures. Define tolerance and extent before accepting the projection. Ensure plain output works after deleting the appearance table. Round-trip the nested extension through GIS readers and report dropped fields.

### C. Integrate rendering and editing

Use camera-geometry.mjs and viewport.mjs to apply the unit conversion exactly once. Connect element-geometry.mjs, text-layout.mjs, selection-picking.mjs and view-bounds.mjs to common layout. Update editor-patch.mjs, editor-transform.mjs, editor-records.mjs and editor-history.mjs for transactional layout and registration edits. Retain incremental invalidation by affected IDs and incident links. Keep export and projection off pointer and frame paths. Verify WebGL2 and WebGPU selection, mixed gestures, cancellation, copy, deletion, undo and redo. Compare prior and proposed 24,000-object scenes with 12,000 selected using identical hardware, viewport and trajectories. Record frame tails, release lag, memory and export separately under the repository performance policy.

### D. Prepare persistence before enabling clients

In patch-data-extend, introduce revision-bound registration and the selected derivative storage, restrict raw access and test each account with parent and child plants. In patch-api, extend internal/blueprint/handler_model.go and write.go, then review internal/server/route_v3.go for the record operation. Keep existing legacy responses and scope checks. Validate source, derivative association and decoded budgets before committing. On a disposable local database, post bodies of 1,048,575, 1,048,576 and 1,048,577 bytes using a valid fixture padded with whitespace. Repeat around the chosen new limit through the proxy. Check 413, validation failures, transaction rollback, concurrent memory and exact saved bytes. Include partial permissions, stale export, duplicate retry, restore, legacy-only writes and forbidden properties. Block launch if a narrow reader can obtain excluded data through any field or asset.

### E. Integrate clients and migrate

In patch-service, share one finalization path between src/lib/editor/plantmap/blueprint.js, editor-save-session.js in the same folder and src/lib/features/blueprint/history.resources.js. Capture revision identity before asynchronous uploads. Test dirty edits, image substitutions, ambiguous timeouts, unregistered writes and restore in the browser. Verify consumers on editor, viewer, dashboard and map. Keep Flutter on the legacy path until the portable corpus and Android and iOS checks pass for a direct reader. Inventory losses before enabling new shape writes.

Run the host converter against copies of historical revisions. Compare IDs, counts, cell links, artwork and permissions, then repeat and require zero changes. Keep uncalibrated drawings local. Stage storage, API, client and export access in order. If verification fails, stop new writes, disable derivative delivery and retain both original and converted revisions for recovery. This document does not execute a migration.
