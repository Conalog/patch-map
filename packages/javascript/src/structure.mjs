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

function placement(value = {}) {
  return {
    x: finite(value.x, 'x'),
    y: finite(value.y, 'y'),
    angle: finite(value.angle ?? 0, 'angle'),
  };
}

function bounds(value = {}) {
  return {width: positive(value.width, 'width'), height: positive(value.height, 'height')};
}

export function admitStructure(structure) {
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
    addObject(item.id, placement(item.placement), bounds(item.bounds));
  }

  for (const input of structure.grids ?? []) {
    requireUniqueId(input.id, 'DUPLICATE_OR_INVALID_GRID');
    if (!Array.isArray(input.cells) || Array.from(input.cells).some(row => !Array.isArray(row))) {
      throw new Error('GRID_CELLS_REQUIRED');
    }
    const origin = placement(input.placement);
    const size = bounds(input.cellBounds);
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
        addObject(id, {...point, angle: origin.angle}, size, grid.id);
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

export function structureQueries({objects, grids, relations, reverseRelations}, assertActive) {
  function read(table, id) {
    assertActive?.();
    return structuredClone(table.get(id));
  }

  return {
    object: id => read(objects, id),
    grid: id => read(grids, id),
    relation: id => read(relations, id),
    relatedRelationIds(id) {
      assertActive?.();
      return [...(reverseRelations.get(id) ?? [])];
    },
  };
}

export function createStructure(structure) {
  return structureQueries(admitStructure(structure));
}
