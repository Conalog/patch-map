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
  x *= object.scaleX ?? 1;
  y *= object.scaleY ?? 1;
  return {
    x: object.x + x * cosine - y * sine,
    y: object.y + x * sine + y * cosine,
  };
}

function placement(value = {}) {
  const result = {
    x: finite(value.x, 'x'),
    y: finite(value.y, 'y'),
    angle: finite(value.angle ?? 0, 'angle'),
  };
  for (const key of ['scaleX', 'scaleY']) {
    if (!Object.hasOwn(value, key)) continue;
    if (!Number.isFinite(value[key]) || value[key] === 0) throw new Error('INVALID_PLACEMENT_SCALE');
    result[key] = value[key];
  }
  return result;
}

export function readBounds(value = {}) {
  return {width: positive(value.width, 'width'), height: positive(value.height, 'height')};
}

export function admitStructure(structure) {
  if (structure && typeof structure === 'object' && !Array.isArray(structure) &&
      (Object.hasOwn(structure, 'schemaVersion') || Object.hasOwn(structure, 'structure'))) {
    if (structure.schemaVersion !== 1) throw new Error('UNSUPPORTED_SCHEMA_VERSION');
    return admitStoredStructure(structure.structure);
  }
  if (!structure || typeof structure !== 'object' || Array.isArray(structure)) {
    throw new Error('STRUCTURE_OBJECT_REQUIRED');
  }

  const objects = new Map();
  const grids = new Map();
  const relations = new Map();
  const reverseRelations = new Map();
  function requireUniqueId(id, error) {
    if (typeof id !== 'string' || !id || objects.has(id) || grids.has(id) || relations.has(id)) {
      throw new Error(error);
    }
  }

  function addObject(id, coordinates, size, group) {
    requireUniqueId(id, 'DUPLICATE_OR_INVALID_ID');
    objects.set(id, {id, ...coordinates, ...size, group});
  }

  for (const item of structure.objects ?? []) {
    addObject(item.id, placement(item.placement), readBounds(item.bounds));
  }

  for (const input of structure.grids ?? []) {
    requireUniqueId(input.id, 'DUPLICATE_OR_INVALID_GRID');
    if (!Array.isArray(input.cells) || Array.from(input.cells).some(row => !Array.isArray(row))) {
      throw new Error('GRID_CELLS_REQUIRED');
    }
    const origin = placement(input.placement);
    const size = readBounds(input.cellBounds);
    const gap = {x: finite(input.gap?.x ?? 0, 'gap.x'), y: finite(input.gap?.y ?? 0, 'gap.y')};
    const grid = {id: input.id, placement: origin, cellBounds: size, gap, cells: [], members: []};
    grids.set(grid.id, grid);
    for (const [rowIndex, row] of input.cells.entries()) {
      const cells = [];
      grid.cells.push(cells);
      for (const [columnIndex, id] of row.entries()) {
        cells.push(id);
        if (id === null) continue;
        const point = transformPoint(origin, columnIndex * (size.width + gap.x), rowIndex * (size.height + gap.y));
        const coordinates = {...point, angle: origin.angle};
        for (const key of ['scaleX', 'scaleY']) if (Object.hasOwn(origin, key)) coordinates[key] = origin[key];
        addObject(id, coordinates, size, grid.id);
        grid.members.push(id);
      }
    }
  }

  for (const input of structure.relations ?? []) {
    requireUniqueId(input.id, 'DUPLICATE_RELATION');
    if (!Array.isArray(input.links)) throw new Error('RELATION_LINKS_REQUIRED');
    const links = [];
    for (const {source, target} of input.links) {
      if (!objects.has(source) || !objects.has(target)) throw new Error('UNKNOWN_ENDPOINT');
      links.push({source, target});
      for (const id of [source, target]) {
        if (!reverseRelations.has(id)) reverseRelations.set(id, new Set());
        reverseRelations.get(id).add(input.id);
      }
    }
    relations.set(input.id, {id: input.id, links});
  }

  return {objects, grids, relations, reverseRelations};
}

export function structureQueries({objects, grids, relations, reverseRelations,
  hierarchies = new Map(), parents = new Map(), children = new Map()}, assertActive) {
  function read(table, id) {
    assertActive?.();
    const value = table.get(id);
    if (table !== objects || !value || value.placement === undefined || value.placement === null) {
      return structuredClone(value);
    }
    const current = {x: value.x, y: value.y, angle: value.angle};
    for (const key of ['scaleX', 'scaleY']) if (Object.hasOwn(value, key)) current[key] = value[key];
    return structuredClone({...value, placement: current, bounds: {width: value.width, height: value.height}});
  }

  return {
    object: id => read(objects, id),
    grid: id => read(grids, id),
    relation: id => read(relations, id),
    connection: id => read(relations, id),
    hierarchy: id => read(hierarchies, id),
    parent(id) {
      assertActive?.();
      return parents.get(id);
    },
    children(id) {
      assertActive?.();
      return [...(children.get(id) ?? [])];
    },
    relatedRelationIds(id) {
      assertActive?.();
      return [...(reverseRelations.get(id) ?? [])];
    },
  };
}

export function createStructure(structure) {
  return structureQueries(admitStructure(structure));
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const storedFields = {
  object: new Set(['kind', 'id', 'placement', 'bounds', 'attributes']),
  grid: new Set(['kind', 'id', 'placement', 'rows', 'columns', 'cellBounds', 'gap', 'emptyCells', 'filledCells', 'attributes']),
  connection: new Set(['kind', 'id', 'links']),
  hierarchy: new Set(['kind', 'id', 'source', 'target']),
};

function storedPlacement(value) {
  if (!record(value)) throw new Error('PLACEMENT_REQUIRED');
  return placement(value);
}

function storedBounds(value) {
  if (!record(value)) throw new Error('BOUNDS_REQUIRED');
  return readBounds(value);
}

function storedAttributes(value) {
  if (!record(value)) throw new Error('ATTRIBUTES_OBJECT_REQUIRED');
  return structuredClone(value);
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
  return {rows, columns, indexes, filled: hasFilled};
}

function connectedLinks(links, objects) {
  if (!Array.isArray(links) || links.length === 0) throw new Error('CONNECTION_LINKS_REQUIRED');
  const neighbors = new Map();
  const incoming = new Map();
  const outgoing = new Map();
  const copies = [];
  for (const link of links) {
    if (!record(link) || Object.keys(link).some(key => key !== 'source' && key !== 'target')) {
      throw new Error('INVALID_CONNECTION_LINK');
    }
    const {source, target} = link;
    if (!objects.has(source) || !objects.has(target)) throw new Error('UNKNOWN_ENDPOINT');
    copies.push({source, target});
    for (const [from, to] of [[source, target], [target, source]]) {
      if (!neighbors.has(from)) neighbors.set(from, new Set());
      neighbors.get(from).add(to);
    }
    incoming.set(target, (incoming.get(target) ?? 0) + 1);
    if (!incoming.has(source)) incoming.set(source, 0);
    if (!outgoing.has(source)) outgoing.set(source, []);
    outgoing.get(source).push(target);
  }
  const visited = new Set();
  const pending = [copies[0].source];
  while (pending.length) {
    const id = pending.pop();
    if (visited.has(id)) continue;
    visited.add(id);
    for (const neighbor of neighbors.get(id)) if (!visited.has(neighbor)) pending.push(neighbor);
  }
  if (visited.size !== neighbors.size) throw new Error('DISCONNECTED_CONNECTION');

  const starts = [...incoming].filter(([, degree]) => degree === 0).map(([id]) => id);
  let serialMembers = null;
  if (starts.length === 1 && [...incoming.values()].every(degree => degree <= 1) &&
      [...outgoing.values()].every(targets => targets.length === 1)) {
    serialMembers = [];
    let id = starts[0];
    while (id !== undefined) {
      serialMembers.push(id);
      id = outgoing.get(id)?.[0];
    }
  }
  return {links: copies, serialMembers};
}

export function admitStoredStructure(rows) {
  if (!Array.isArray(rows)) throw new Error('STRUCTURE_ARRAY_REQUIRED');
  const ids = new Set();
  for (const row of rows) {
    if (!record(row) || !Object.hasOwn(storedFields, row.kind)) throw new Error('UNSUPPORTED_STRUCTURE_KIND');
    if (typeof row.id !== 'string' || !row.id || ids.has(row.id)) throw new Error('DUPLICATE_OR_INVALID_ID');
    if (Object.keys(row).some(key => !storedFields[row.kind].has(key))) throw new Error('UNSUPPORTED_STRUCTURE_FIELD');
    ids.add(row.id);
  }

  const objects = new Map();
  const grids = new Map();
  const relations = new Map();
  const reverseRelations = new Map();
  const hierarchies = new Map();
  const parents = new Map();
  const children = new Map();

  for (const input of rows) {
    if (input.kind === 'object') {
      const unplaced = input.placement === null;
      const origin = unplaced ? {placement: null} : storedPlacement(input.placement);
      const size = unplaced && input.bounds === undefined ? {} : storedBounds(input.bounds);
      const object = {id: input.id, ...origin, ...size,
        placement: unplaced ? null : {...origin}, group: undefined};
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
    if (Object.hasOwn(input, 'attributes')) grid.attributes = storedAttributes(input.attributes);
    grids.set(input.id, grid);
    function addCell(index) {
      const row = Math.floor(index / columns);
      const column = index % columns;
      const id = `${input.id}.${row}.${column}`;
      if (ids.has(id)) throw new Error('DUPLICATE_OR_INVALID_ID');
      ids.add(id);
      const point = transformPoint(origin, column * (size.width + gap.x), row * (size.height + gap.y));
      const coordinates = {...point, angle: origin.angle};
      for (const key of ['scaleX', 'scaleY']) if (Object.hasOwn(origin, key)) coordinates[key] = origin[key];
      objects.set(id, {id, ...coordinates, ...size, placement: {...coordinates}, bounds: {...size}, group: input.id});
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
    const connection = {id: input.id, ...connectedLinks(input.links, objects)};
    relations.set(input.id, connection);
    for (const {source, target} of connection.links) {
      for (const id of [source, target]) {
        if (!reverseRelations.has(id)) reverseRelations.set(id, new Set());
        reverseRelations.get(id).add(input.id);
      }
    }
  }

  for (const {kind, id, source, target} of rows) {
    if (kind !== 'hierarchy') continue;
    const exists = ref => objects.has(ref) || grids.has(ref) || relations.has(ref);
    if (!exists(source) || !exists(target)) throw new Error('UNKNOWN_HIERARCHY_ENDPOINT');
    if (source === target) throw new Error('CYCLIC_HIERARCHY');
    if (parents.has(target)) throw new Error('MULTIPLE_HIERARCHY_PARENTS');
    parents.set(target, source);
    if (!children.has(source)) children.set(source, []);
    children.get(source).push(target);
    hierarchies.set(id, {id, source, target});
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
  return {objects, grids, relations, reverseRelations, hierarchies, parents, children};
}
