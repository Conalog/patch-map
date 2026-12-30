import {artwork, authored, layoutOf, pointOrigin, scale} from './blueprint-layout.mjs';
import {validateGeoreference} from './spatial.mjs';

const pairs = (points, factor) =>
  points.map(([x, y]) => (factor === scale ? [x * scale, y * scale] : [x / scale, y / scale]));
function check(value, code) {
  if (!value) throw new TypeError(code);
}
function boxFor(layer, definitions) {
  if (!layer?.definition) return layer?.box;
  check(!layer.box, 'MIXED_INLINE_APPEARANCE');
  const base = definitions?.[layer.definition]?.box;
  return layer.overrides?.box ? {...base, ...layer.overrides.box} : base;
}
export function compileRow(input, layer, definitions) {
  const {kind, geometry: g, ...rest} = input;
  if (kind === 'entity' || kind === 'annotation' || kind === 'grid') {
    check(
      Object.keys(rest).every(
        (key) =>
          ['id', 'label', 'attributes'].includes(key) ||
          (kind === 'grid' && ['rows', 'columns', 'emptyCells', 'filledCells'].includes(key))
      ),
      'UNSUPPORTED_STRUCTURE_FIELD'
    );
  }
  if (kind === 'connection' || kind === 'hierarchy') return input;
  if (kind === 'grid') {
    check(g?.gap && g.cellBounds && !('kind' in g), 'GRID_GEOMETRY_REQUIRED');
    check(g.gap.x >= 0 && g.gap.y >= 0 && Object.keys(g.gap).every((k) => k === 'x' || k === 'y'), 'INVALID_GRID_GAP');
    const {gap, cellBounds, ...placement} = g;
    check(!boxFor(layer, definitions), 'UNEXPECTED_BOX');
    return {...rest, kind, placement: artwork(placement), gap: artwork(gap), cellBounds: artwork(cellBounds)};
  }
  check(kind === 'entity' || kind === 'annotation', 'INVALID_BLUEPRINT_KIND');
  check(kind !== 'annotation' || (g && !('attributes' in rest)), 'INVALID_ANNOTATION');
  const row = {...rest, role: kind, kind: 'object'};
  if (g === null) return {...row, placement: null};
  check(g && typeof g === 'object', 'GEOMETRY_REQUIRED');
  const box = boxFor(layer, definitions);
  if (g.kind === 'point') {
    check(
      Object.keys(g).every((k) => ['kind', 'x', 'y'].includes(k)),
      'INVALID_POINT'
    );
    const {angle = 0, anchor = 'center', ...size} = box ?? {};
    check(
      Object.keys(size).every((k) => ['width', 'height'].includes(k) && Number.isFinite(size[k]) && size[k] > 0),
      'INVALID_POINT_BOX'
    );
    check(Number.isFinite(angle), 'INVALID_POINT_ANGLE');
    const bounds = artwork(size);
    const placement = {...pointOrigin({x: g.x * scale, y: g.y * scale, angle}, bounds, anchor), angle};
    check(Number.isFinite(g.x) && Number.isFinite(g.y), 'INVALID_POINT');
    return {...row, placement, pointAnchor: anchor, ...(Object.keys(bounds).length && {bounds})};
  }
  check(!box, 'UNEXPECTED_BOX');
  if (g.kind === 'rect') {
    const {kind, width, height, ...placement} = g;
    return {...row, placement: artwork(placement), bounds: artwork({width, height})};
  }
  check(g.kind === 'path' || g.kind === 'polygon', 'INVALID_GEOMETRY');
  const rings = g.kind === 'polygon' ? g.rings : [g.points];
  check(Array.isArray(rings) && rings.length, 'INVALID_RINGS');
  for (const points of rings) {
    check(
      Array.isArray(points) && points.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)),
      'INVALID_VERTICES'
    );
    if (g.kind === 'polygon')
      check(points.length >= 4 && points[0].every((x, i) => x === points.at(-1)[i]), 'INVALID_RING');
  }
  return {
    ...row,
    kind: 'polyline',
    points: pairs(rings[0], scale),
    ...(g.kind === 'polygon' && {rings: rings.map((r) => pairs(r, scale))}),
  };
}

export function sourceRow(row) {
  if (!row) return;
  const {kind, role, placement, bounds, pointAnchor, rings, points, ...rest} = row;
  if (kind === 'connection' || kind === 'hierarchy') return row;
  if (kind === 'grid') {
    const {cellBounds, gap, ...fields} = rest;
    return {
      ...fields,
      kind,
      geometry: {...authored(placement), cellBounds: authored(cellBounds), gap: {x: 0, y: 0, ...authored(gap)}},
    };
  }
  if (kind === 'polyline')
    return {
      ...rest,
      kind: role,
      geometry: rings
        ? {kind: 'polygon', rings: rings.map((r) => pairs(r, 1 / scale))}
        : {kind: 'path', points: pairs(points, 1 / scale)},
    };
  const result = {...rest, kind: kind === 'cell' ? 'cell' : (role ?? 'entity'), geometry: null};
  if (placement) {
    if (pointAnchor) {
      const {x, y} = layoutOf(row);
      result.geometry = {kind: 'point', x, y};
    } else result.geometry = {kind: 'rect', ...authored(placement), ...authored(bounds)};
  }
  return result;
}

export function compileLayer(layer) {
  return artwork(layer);
}

export function compileBlueprint(input) {
  check(Array.isArray(input?.structure), 'STRUCTURE_ARRAY_REQUIRED');
  validateGeoreference(input.georeference);
  const {appearance = {}, structure, metadata, georeference} = input;
  const {layoutView, definitions, treeView} = appearance;
  const bindings = new Map(layoutView?.scene.map((e) => [e.ref, e]));
  const rows = structure.map((r) => compileRow(r, bindings.get(r.id), definitions));
  const visual = {...appearance};
  if (definitions)
    visual.definitions = Object.fromEntries(Object.entries(definitions).map(([k, v]) => [k, artwork(v)]));
  if (layoutView) visual.layoutView = {...layoutView, scene: layoutView.scene.map(compileLayer)};
  if (treeView)
    visual.treeView = {
      ...treeView,
      defaultNode: artwork(treeView.defaultNode),
      ...(treeView.nodes && {nodes: artwork(treeView.nodes)}),
    };
  return {
    structure: rows,
    appearance: visual,
    ...(metadata !== undefined && {metadata}),
    registration: {value: georeference ?? null},
  };
}

export function sourceLayer(layer, row, definitions) {
  if (!layer) return;
  const value = authored(layer);
  if (!row?.pointAnchor) return value;
  const base = boxFor(layer, definitions) ?? {};
  const {x, y, ...box} = layoutOf(row);
  const delta = {};
  for (const [key, v] of Object.entries(box)) {
    const fallback = key === 'angle' ? 0 : key === 'anchor' ? 'center' : undefined;
    if (v !== (base[key] ?? fallback)) delta[key] = v;
  }
  if (Object.keys(delta).length) {
    const target = layer.definition ? (value.overrides ??= {}) : value;
    target.box = {...target.box, ...delta};
  }
  return value;
}

export function sourceDocument(doc) {
  const {structure, appearance, metadata, registration} = doc;
  const rows = new Map(structure.map((r) => [r.id, r]));
  const visual = {...appearance};
  if (visual.definitions)
    visual.definitions = Object.fromEntries(Object.entries(visual.definitions).map(([k, v]) => [k, authored(v)]));
  if (visual.layoutView)
    visual.layoutView = {
      scene: visual.layoutView.scene.map((l) => sourceLayer(l, rows.get(l.ref), visual.definitions)),
    };
  if (visual.treeView) {
    const t = visual.treeView;
    visual.treeView = {...t, defaultNode: authored(t.defaultNode), ...(t.nodes && {nodes: authored(t.nodes)})};
  }
  return {
    structure: structure.map(sourceRow),
    appearance: visual,
    ...(metadata !== undefined && {metadata}),
    ...(registration && {georeference: registration.value}),
  };
}
