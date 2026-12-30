import {cloneSnapshotJSON} from './snapshot-json.mjs';

export function finite(value, name) {
  if (!Number.isFinite(value)) throw new Error(`FINITE_REQUIRED:${name}`);
  return value;
}

function positive(value, name) {
  finite(value, name);
  if (value <= 0) throw new Error(`POSITIVE_REQUIRED:${name}`);
  return value;
}

export function transformPoint(object, x, y) {
  const radians = (object.angle ?? 0) * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return {
    x: object.x + x * cosine - y * sine,
    y: object.y + x * sine + y * cosine,
  };
}

export function gridCellPlacement(placement, bounds, gap, row, column) {
  return {...transformPoint(placement, column * (bounds.width + gap.x), row * (bounds.height + gap.y)),
    angle: placement.angle ?? 0};
}

export function contains(object, x, y) {
  if (object.placement === null) return false;
  const radians = (object.angle ?? 0) * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const dx = x - object.x;
  const dy = y - object.y;
  const u = dx * cosine + dy * sine;
  const v = -dx * sine + dy * cosine;
  return u >= 0 && v >= 0 && u <= object.width && v <= object.height;
}

export function readBounds(value = {}) {
  return {width: positive(value.width, 'width'), height: positive(value.height, 'height')};
}

function copyAttributes(attributes) {
  if (Object.getPrototypeOf(attributes) !== Object.prototype) return structuredClone(attributes);
  for (const key of Object.keys(attributes)) {
    const value = attributes[key];
    if (value !== null && typeof value === 'object') return structuredClone(attributes);
  }
  return {...attributes};
}

export function structureQueries({objects, grids, relations, reverseRelations, polylines, hierarchies, parents, children}, assertActive) {
  function get(id) {
    assertActive?.();
    const object = objects.get(id);
    if (object) {
      const value = {kind: object.group === undefined ? 'object' : 'cell', id};
      if (object.role) value.role = object.role;
      if (object.pointAnchor) value.pointAnchor = object.pointAnchor;
      if (object.group !== undefined) Object.assign(value, {gridId: object.group, row: object.row, column: object.column});
      value.placement = object.placement === null ? null : {x: object.x, y: object.y, angle: object.angle};
      if (object.width !== undefined || object.height !== undefined) value.bounds = {
        ...(object.width === undefined ? {} : {width:object.width}),
        ...(object.height === undefined ? {} : {height:object.height}),
      };
      if (object.label !== undefined) value.label = object.label;
      if (Object.hasOwn(object, 'attributes')) value.attributes = copyAttributes(object.attributes);
      return value;
    }
    const grid = grids.get(id);
    if (grid) {
      const value = {kind: 'grid', id, placement: {...grid.placement}, rows: grid.rows, columns: grid.columns,
        cellBounds: {...grid.cellBounds}, gap: {...grid.gap}};
      if (grid.label !== undefined) value.label = grid.label;
      if (Object.hasOwn(grid, 'attributes')) value.attributes = copyAttributes(grid.attributes);
      return value;
    }
    const connection = relations.get(id);
    if (connection) return structuredClone({kind: 'connection', id, links: connection.links,
      ...(connection.label === undefined ? {} : {label:connection.label}),
      ...(Object.hasOwn(connection,'attributes') ? {attributes:connection.attributes} : {})});
    const polyline = polylines.get(id);
    if (polyline) return structuredClone(polyline);
    const hierarchy = hierarchies.get(id);
    return hierarchy && {kind: 'hierarchy', ...hierarchy};
  }

  return Object.freeze({
    get,
    parentOf(id) {
      assertActive?.();
      return parents.get(id);
    },
    childrenOf(id) {
      assertActive?.();
      return [...(children.get(id) ?? [])];
    },
    connectionsOf(id) {
      assertActive?.();
      return [...(reverseRelations.get(id) ?? [])];
    },
    cellsOf(id) {
      assertActive?.();
      return [...(grids.get(id)?.members ?? [])];
    },
    serialMembersOf(id) {
      assertActive?.();
      const members = relations.get(id)?.serialMembers;
      return members == null ? members : [...members];
    },
  });
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const storedFields = {
  object: new Set(['kind', 'id', 'label', 'placement', 'bounds', 'attributes','role','pointAnchor']),
  grid: new Set(['kind', 'id', 'label', 'placement', 'rows', 'columns', 'cellBounds', 'gap', 'emptyCells', 'filledCells', 'attributes']),
  connection: new Set(['kind', 'id', 'label', 'links', 'attributes']),
  polyline: new Set(['kind', 'id', 'label', 'points','rings','attributes','role']),
  hierarchy: new Set(['kind', 'id', 'label', 'source', 'target']),
};

export function readPolylinePoints(points) {
  if (!Array.isArray(points) || points.length < 2) throw new TypeError('INVALID_POLYLINE_POINTS');
  return Array.from(points, point => {
    if (!Array.isArray(point) || point.length !== 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
      throw new TypeError('INVALID_POLYLINE_POINTS');
    }
    return [point[0], point[1]];
  });
}

function storedPlacement(value) {
  if (!record(value)) throw new Error('PLACEMENT_REQUIRED');
  if (Object.keys(value).some(key => key !== 'x' && key !== 'y' && key !== 'angle')) {
    throw new Error('INVALID_PLACEMENT_FIELDS');
  }
  return {x: finite(value.x, 'x'), y: finite(value.y, 'y'), angle: finite(value.angle ?? 0, 'angle')};
}

function storedBounds(value) {
  if (!record(value)) throw new Error('BOUNDS_REQUIRED');
  return readBounds(value);
}

export function storedObjectBounds(value) {
  if (!record(value) || Object.keys(value).some(key => key !== 'width' && key !== 'height')) throw new Error('INVALID_OBJECT_BOUNDS');
  return Object.fromEntries(Object.entries(value).map(([axis, size]) => [axis, positive(size, axis)]));
}

function storedAttributes(value) {
  if (!record(value)) throw new Error('ATTRIBUTES_OBJECT_REQUIRED');
  return cloneSnapshotJSON(value, {strict:true});
}

function gridOccupancy(input) {
  const {rows, columns} = input;
  if (!Number.isSafeInteger(rows) || rows <= 0 || !Number.isSafeInteger(columns) || columns <= 0 ||
      !Number.isSafeInteger(rows * columns)) throw new Error('INVALID_GRID_DIMENSIONS');
  const hasEmpty = Object.hasOwn(input, 'emptyCells');
  const hasFilled = Object.hasOwn(input, 'filledCells');
  if (hasEmpty && hasFilled) throw new Error('CONFLICTING_GRID_OCCUPANCY');
  const coordinates = hasEmpty ? input.emptyCells : hasFilled ? input.filledCells : [];
  if (!Array.isArray(coordinates)) throw new Error('GRID_COORDINATES_ARRAY_REQUIRED');
  const indexes = new Set();
  for (const coordinate of coordinates) {
    if (!Array.isArray(coordinate) || coordinate.length !== 2) throw new Error('INVALID_GRID_COORDINATE');
    const [row, column] = coordinate;
    if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0 ||
        row >= rows || column >= columns) throw new Error('INVALID_GRID_COORDINATE');
    const index = row * columns + column;
    if (indexes.has(index)) throw new Error('DUPLICATE_GRID_COORDINATE');
    indexes.add(index);
  }
  if ((hasFilled ? indexes.size : rows * columns - indexes.size) > 250000) throw Error('GRID_EXPANSION_LIMIT');
  return {rows, columns, indexes, filled: hasFilled};
}

function admitConnectionLinks(links, objects) {
  if (!Array.isArray(links) || links.length === 0) throw new Error('CONNECTION_LINKS_REQUIRED');
  const incoming = new Map();
  const outgoing = new Map();
  const copies = [];
  for (const link of links) {
    if (!record(link) || Object.keys(link).some(key => key !== 'source' && key !== 'target')) {
      throw new Error('INVALID_CONNECTION_LINK');
    }
    const {source, target} = link;
    if (!objects.has(source) || !objects.has(target) || objects.get?.(source)?.role === 'annotation' || objects.get?.(target)?.role === 'annotation') throw new Error('UNKNOWN_ENDPOINT');
    copies.push({source, target});
    incoming.set(target, (incoming.get(target) ?? 0) + 1);
    if (!incoming.has(source)) incoming.set(source, 0);
    if (!outgoing.has(source)) outgoing.set(source, []);
    outgoing.get(source).push(target);
  }
  const starts = [...incoming].filter(([, degree]) => degree === 0).map(([id]) => id);
  let serialMembers = copies.length === 1 && copies[0].source === copies[0].target ? [copies[0].source] : null;
  if (starts.length === 1 && [...incoming.values()].every(degree => degree <= 1) &&
      [...outgoing.values()].every(targets => targets.length === 1)) {
    const members = [];
    let id = starts[0];
    while (id !== undefined) {
      members.push(id);
      id = outgoing.get(id)?.[0];
    }
    // A directed path can be the only start while a separate cycle has none.
    if (members.length === copies.length + 1) serialMembers = members;
  }
  return {links: copies, serialMembers};
}

function validateStoredRow(row) {
  if (!record(row) || !Object.hasOwn(storedFields, row.kind)) throw new Error('UNSUPPORTED_STRUCTURE_KIND');
  if (typeof row.id !== 'string' || !row.id) throw new Error('DUPLICATE_OR_INVALID_ID');
  if (Object.keys(row).some(key => !storedFields[row.kind].has(key))) throw new Error('UNSUPPORTED_STRUCTURE_FIELD');
  if (row.label !== undefined && typeof row.label !== 'string') throw new Error('INVALID_STRUCTURE_LABEL');
}

// Prepare against the accepted indexes without changing them. The editor commits
// this result only after appearance validation also succeeds.
export function prepareStoredChanges(admitted, changedRows, getIndex = id => admitted.relationOrder.get(id), context = {}) {
  const {objects, grids, relations, reverseRelations, hierarchies, parents, children, parentEdges, relationOrder} = admitted;
  const current = id => changedRows.has(id) ? changedRows.get(id) : objects.get(id) ?? admitted.polylines?.get(id);
  const finalObjects = {has(id) {
    const row = current(id);
    if (row?.role === 'annotation') return false;
    if (context.objects) return context.objects.has(id);
    return changedRows.has(id) ? row?.kind === 'object' : objects.has(id);
  }};
  const exists = id => {
    const row = current(id);
    if (row?.role === 'annotation') return false;
    if (row?.role === 'entity' && row.kind === 'polyline') return true;
    if (context.exists) return context.exists(id);
    return changedRows.has(id) ? ['object','grid','connection'].includes(row?.kind)
      : objects.has(id) || grids.has(id) || relations.has(id);
  };
  const connections = new Map();
  const edges = new Map();
  const draftParents = new Map();
  for (const [id, row] of changedRows) {
    if (row && row.id !== id) throw new Error('DUPLICATE_OR_INVALID_ID');
    if (row) validateStoredRow(row);
    if (row?.kind === 'connection') {
      const next = {id, ...admitConnectionLinks(row.links, finalObjects),
        ...(row.label === undefined ? {} : {label: row.label})};
      if (Object.hasOwn(row, 'attributes')) next.attributes = storedAttributes(row.attributes);
      connections.set(id, next);
    } else if (relations.has(id)) connections.set(id, undefined);
    if (hierarchies.has(id)) {
      edges.set(id, undefined);
      draftParents.set(hierarchies.get(id).target, undefined);
    }
    if (row?.kind === 'hierarchy') {
      if (!exists(row.source) || !exists(row.target)) throw new Error('UNKNOWN_HIERARCHY_ENDPOINT');
      edges.set(id, {id, source: row.source, target: row.target,
        ...(row.label === undefined ? {} : {label: row.label})});
    }
  }
  // References from unchanged rows also have to survive a removal or conversion.
  // Reverse indexes restrict this check to the incident graph.
  for (const id of changedRows.keys()) {
    if (!finalObjects.has(id)) {
      for (const owner of reverseRelations.get(id) ?? []) {
        if (!connections.has(owner)) throw new Error('UNKNOWN_ENDPOINT');
      }
    }
    if (!exists(id)) {
      const incoming = parentEdges.get(id);
      if (incoming !== undefined && !edges.has(incoming)) throw new Error('UNKNOWN_HIERARCHY_ENDPOINT');
      for (const child of children.get(id) ?? []) {
        if (!edges.has(parentEdges.get(child))) throw new Error('UNKNOWN_HIERARCHY_ENDPOINT');
      }
    }
  }
  for (const edge of edges.values()) {
    if (!edge) continue;
    const parent = draftParents.has(edge.target) ? draftParents.get(edge.target) : parents.get(edge.target);
    if (parent !== undefined) throw new Error('MULTIPLE_HIERARCHY_PARENTS');
    draftParents.set(edge.target, edge.source);
  }
  const complete = new Set();
  for (const edge of edges.values()) {
    if (!edge) continue;
    const path = new Set();
    let id = edge.target;
    while (id !== undefined && !complete.has(id)) {
      if (path.has(id)) throw new Error('CYCLIC_HIERARCHY');
      path.add(id);
      id = draftParents.has(id) ? draftParents.get(id) : parents.get(id);
    }
    for (const member of path) complete.add(member);
  }
  return () => {
    // The record owner publishes packed positions after successful admission.
    const ranks = new Map([...connections.keys(), ...edges.keys()].map(id =>
      [id, getIndex(id) ?? relationOrder.get(id) ?? Infinity]));
    const rank = id => ranks.get(id) ?? getIndex(id) ?? relationOrder.get(id) ?? Infinity;
    const endpoints = new Set();
    for (const [id, next] of connections) {
      const before = relations.get(id);
      const previousEndpoints = new Set((before?.links ?? []).flatMap(({source, target}) => [source, target]));
      const nextEndpoints = new Set((next?.links ?? []).flatMap(({source, target}) => [source, target]));
      for (const endpoint of previousEndpoints) {
        if (nextEndpoints.has(endpoint)) continue;
        const owners = reverseRelations.get(endpoint);
        owners.delete(id);
        if (!owners.size) reverseRelations.delete(endpoint);
      }
      for (const endpoint of nextEndpoints) {
        endpoints.add(endpoint);
        if (previousEndpoints.has(endpoint)) continue;
        let owners = reverseRelations.get(endpoint);
        if (!owners) reverseRelations.set(endpoint, owners = new Set());
        owners.add(id);
      }
      if (next) {
        relations.set(id, next);
      } else {
        relations.delete(id);
      }
    }
    for (const endpoint of endpoints) {
      reverseRelations.set(endpoint, new Set([...reverseRelations.get(endpoint)].sort((a, b) => rank(a) - rank(b))));
    }
    const sources = new Set();
    for (const id of edges.keys()) {
      const previous = hierarchies.get(id);
      if (!previous) continue;
      parents.delete(previous.target);
      parentEdges.delete(previous.target);
      sources.add(previous.source);
      hierarchies.delete(id);
    }
    for (const source of sources) {
      const siblings = children.get(source).filter(target => parentEdges.has(target));
      if (siblings.length) children.set(source, siblings);
      else children.delete(source);
    }
    for (const [id, edge] of edges) {
      if (!edge) continue;
      hierarchies.set(id, edge);
      parents.set(edge.target, edge.source);
      parentEdges.set(edge.target, id);
      let siblings = children.get(edge.source);
      if (!siblings) children.set(edge.source, siblings = []);
      siblings.push(edge.target);
      sources.add(edge.source);
    }
    for (const source of sources) children.get(source)?.sort((a, b) => rank(parentEdges.get(a)) - rank(parentEdges.get(b)));
    for (const [id, index] of ranks) {
      if (relations.has(id) || hierarchies.has(id)) relationOrder.set(id, index);
      else relationOrder.delete(id);
    }
  };
}

export function admitStoredStructure(rows) {
  if (!Array.isArray(rows)) throw new Error('STRUCTURE_ARRAY_REQUIRED');
  const ids = new Set();
  for (const row of rows) {
    validateStoredRow(row);
    if (ids.has(row.id)) throw new Error('DUPLICATE_OR_INVALID_ID');
    ids.add(row.id);
  }

  const objects = new Map();
  const grids = new Map();
  const relations = new Map();
  const reverseRelations = new Map();
  const polylines = new Map();
  const hierarchies = new Map();
  const parents = new Map();
  const children = new Map();
  const parentEdges = new Map();
  const relationOrder = new Map();

  for (const input of rows) {
    if (input.kind === 'polyline') {
      if (Object.hasOwn(input, 'attributes')) storedAttributes(input.attributes);
      polylines.set(input.id, {...structuredClone(input), points: readPolylinePoints(input.points),
        ...(input.label === undefined ? {} : {label: input.label})});
      continue;
    }
    if (input.kind === 'object') {
      const unplaced = input.placement === null;
      const origin = unplaced ? {placement: null} : storedPlacement(input.placement);
      const size = input.bounds === undefined ? {} : storedObjectBounds(input.bounds);
      const object = {id: input.id, ...origin, ...size,
        placement: unplaced ? null : {...origin}, group: undefined};
      if (input.label !== undefined) object.label = input.label;
      if (input.role) object.role = input.role;
      if (input.pointAnchor) object.pointAnchor = input.pointAnchor;
      if (input.bounds !== undefined) object.bounds = {...size};
      if (Object.hasOwn(input, 'attributes')) object.attributes = storedAttributes(input.attributes);
      objects.set(input.id, object);
    }
    if (input.kind !== 'grid') continue;
    const {rows: count, columns, indexes, filled} = gridOccupancy(input);
    const origin = storedPlacement(input.placement);
    const size = storedBounds(input.cellBounds);
    if (input.gap !== undefined && !record(input.gap)) throw new Error('INVALID_GRID_GAP');
    const gap = {x: finite(input.gap?.x ?? 0, 'gap.x'), y: finite(input.gap?.y ?? 0, 'gap.y')};
    const grid = {id: input.id, rows: count, columns, placement: origin, cellBounds: size, gap,
      cells: Object.create(null), members: []};
    if (input.label !== undefined) grid.label = input.label;
    if (Object.hasOwn(input, 'attributes')) grid.attributes = storedAttributes(input.attributes);
    grids.set(input.id, grid);
    function addCell(index) {
      const row = Math.floor(index / columns);
      const column = index % columns;
      const id = `${input.id}.${row}.${column}`;
      if (ids.has(id)) throw new Error('DUPLICATE_OR_INVALID_ID');
      ids.add(id);
      const coordinates = gridCellPlacement(origin, size, gap, row, column);
      objects.set(id, {id, ...coordinates, ...size, placement: {...coordinates}, bounds: {...size}, group: input.id, row, column});
      if (!Object.hasOwn(grid.cells, row)) grid.cells[row] = Object.create(null);
      grid.cells[row][column] = id;
      grid.members.push(id);
    }
    if (filled) {
      for (const index of [...indexes].sort((a, b) => a - b)) addCell(index);
    } else {
      for (let index = 0; index < count * columns; index++) if (!indexes.has(index)) addCell(index);
    }
  }

  for (const input of rows) {
    if (input.kind !== 'connection') continue;
    const connection = {id: input.id, ...admitConnectionLinks(input.links, objects),
      ...(input.label === undefined ? {} : {label:input.label})};
    if (Object.hasOwn(input,'attributes')) connection.attributes = storedAttributes(input.attributes);
    relationOrder.set(input.id, relationOrder.size);
    relations.set(input.id, connection);
    for (const {source, target} of connection.links) {
      for (const id of [source, target]) {
        if (!reverseRelations.has(id)) reverseRelations.set(id, new Set());
        reverseRelations.get(id).add(input.id);
      }
    }
  }

  for (const {kind, id, source, target, label} of rows) {
    if (kind !== 'hierarchy') continue;
    const exists = ref => (objects.has(ref) && objects.get(ref).role !== 'annotation') || grids.has(ref) || relations.has(ref) || polylines.get(ref)?.role === 'entity';
    if (!exists(source) || !exists(target)) throw new Error('UNKNOWN_HIERARCHY_ENDPOINT');
    if (source === target) throw new Error('CYCLIC_HIERARCHY');
    if (parents.has(target)) throw new Error('MULTIPLE_HIERARCHY_PARENTS');
    relationOrder.set(id, relationOrder.size);
    parentEdges.set(target, id);
    parents.set(target, source);
    if (!children.has(source)) children.set(source, []);
    children.get(source).push(target);
    hierarchies.set(id, {id, source, target, ...(label === undefined ? {} : {label})});
  }
  const complete = new Set();
  for (const target of parents.keys()) {
    const path = new Set();
    let id = target;
    while (id !== undefined && !complete.has(id)) {
      if (path.has(id)) throw new Error('CYCLIC_HIERARCHY');
      path.add(id);
      id = parents.get(id);
    }
    for (const member of path) complete.add(member);
  }
  return {objects, grids, relations, reverseRelations, polylines, hierarchies, parents, children, parentEdges, relationOrder};
}
