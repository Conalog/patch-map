import {gridCellPlacement, transformPoint} from './structure.mjs';

export function cellRect(grid, row, column) {
  const {cellBounds, gap = {x:0, y:0}} = grid.geometry;
  return {kind:'rect', ...gridCellPlacement(grid.geometry, cellBounds, gap, row, column), ...cellBounds};
}

export function visitCells(grid, visit) {
  const {filledCells, emptyCells, columns, rows} = grid;
  if (filledCells) {
    for (const [r,c] of filledCells.toSorted(([i,j],[k,l]) => i-k || j-l)) visit(r,c);
    return;
  }
  const empty = emptyCells && new Set(emptyCells.map(([r,c]) => r * columns + c));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) if (!empty?.has(r * columns + c)) visit(r,c);
  }
}

function corners(rect) {
  const {x, y, width, height} = rect;
  const w = transformPoint(rect, width, 0);
  const h = transformPoint(rect, 0, height);
  return [[x,y],[w.x,w.y],[w.x+h.x-x,w.y+h.y-y],[h.x,h.y]];
}

export function physicalBounds(id, lookup) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  function add([x,y]) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const row = lookup(id);
  if (row?.kind === 'grid') {
    const addCell = (r,c) => corners(cellRect(row,r,c)).forEach(add);
    if (row.filledCells || row.emptyCells?.length) visitCells(row, addCell);
    else {
      // Every linear coordinate reaches an extremum at a corner cell.
      addCell(0,0);
      addCell(row.rows-1,0);
      addCell(0,row.columns-1);
      addCell(row.rows-1,row.columns-1);
    }
  } else if ((row?.kind === 'entity' || row?.kind === 'cell') && row.geometry) {
    const g = row.geometry;
    if (g.kind === 'point') add([g.x,g.y]);
    if (g.kind === 'rect') corners(g).forEach(add);
    if (g.kind === 'path') g.points.forEach(add);
    if (g.kind === 'polygon') g.rings[0].forEach(add);
  } else if (!row && typeof id === 'string') {
    const parts = /^(.*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/su.exec(id);
    if (!parts) return;
    const grid = lookup(parts[1]), r = Number(parts[2]), c = Number(parts[3]);
    if (grid?.kind !== 'grid' || r >= grid.rows || c >= grid.columns) return;
    const match = ([i,j]) => i === r && j === c;
    if (grid.emptyCells?.some(match) || (grid.filledCells && !grid.filledCells.some(match))) return;
    corners(cellRect(grid, r, c)).forEach(add);
  }
  if (minX !== Infinity) return {x:minX, y:minY, width:maxX-minX, height:maxY-minY};
}

const same = (a,b) => a[0] === b[0] && a[1] === b[1];
const cross = (a,b,p) => (b[0]-a[0]) * (p[1]-a[1]) - (b[1]-a[1]) * (p[0]-a[0]);
const between = (x,y,z) => Math.min(x,y) <= z && z <= Math.max(x,y);
const onSegment = (a,b,p) => between(a[0],b[0],p[0]) && between(a[1],b[1],p[1]);

function intersects(a,b,c,d) {
  const ac = cross(a,b,c), ad = cross(a,b,d);
  const ca = cross(c,d,a), cb = cross(c,d,b);
  return (!ac && onSegment(a,b,c)) || (!ad && onSegment(a,b,d)) ||
    (!ca && onSegment(c,d,a)) || (!cb && onSegment(c,d,b)) ||
    (ac * ad < 0 && ca * cb < 0);
}

function inside(ring, [x,y]) {
  let result = false;
  for (let i = 1; i < ring.length; i++) {
    const [a,b] = ring[i-1], [c,d] = ring[i];
    if ((b > y) !== (d > y) && x < a + (c-a) * (y-b) / (d-b)) result = !result;
  }
  return result;
}

function invalid() {
  throw new RangeError('INVALID_ROUNDED_GEOMETRY');
}

// Test orientation and intersections on the quantized integer lattice. Using
// local differences avoids cancellation near large longitude offsets.
function normalize(rings) {
  for (const [index, ring] of rings.entries()) {
    const n = ring.length - 1;
    if (n < 3 || !same(ring[0],ring[n])) invalid();
    let area = 0;
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[i+1], c = ring[(i+2)%n];
      if (same(a,b) || (!cross(a,b,c) && !onSegment(a,c,b))) invalid();
      area += cross(ring[0],a,b);
      for (let j = i+2; j < n; j++) {
        if (!(i === 0 && j === n-1) && intersects(a,b,ring[j],ring[j+1])) invalid();
      }
    }
    if (!area) invalid();
    if ((area > 0) !== (index === 0)) ring.reverse();
    for (let k = 0; k < index; k++) {
      const other = rings[k];
      if (inside(other,ring[0]) !== (k === 0) || inside(ring,other[0])) invalid();
      for (let i = 1; i <= n; i++) {
        for (let j = 1; j < other.length; j++) {
          if (intersects(ring[i-1],ring[i],other[j-1],other[j])) invalid();
        }
      }
    }
  }
}

function degrees(pair) {
  pair[0] /= 1e8;
  pair[1] /= 1e8;
  return pair;
}

export function projectGeometry(g, direct) {
  const quantize = ([x,y]) => {
    const pair = direct(x,y);
    pair[0] = Math.round(pair[0] * 1e8) || 0;
    pair[1] = Math.round(pair[1] * 1e8) || 0;
    return pair;
  };
  if (g.kind === 'point') return {type:'Point', coordinates:degrees(quantize([g.x,g.y]))};
  if (g.kind === 'path') {
    const coordinates = g.points.map(quantize);
    if (coordinates.every(p => same(p,coordinates[0]))) invalid();
    coordinates.forEach(degrees);
    return {type:'LineString', coordinates};
  }
  const coordinates = (g.kind === 'rect' ? [corners(g)] : g.rings).map(points => {
    const ring = points.map(quantize);
    if (g.kind === 'rect') ring.push([...ring[0]]);
    return ring;
  });
  normalize(coordinates);
  for (const ring of coordinates) ring.forEach(degrees);
  return {type:'Polygon', coordinates};
}
