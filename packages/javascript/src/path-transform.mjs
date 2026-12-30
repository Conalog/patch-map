import {transformPoint} from './structure.mjs';

// Always derive previews and the final edit from committed vertices.
export function transformPath(row, placement) {
  const project = path => path.map(([x, y]) => {
    const position = transformPoint(placement, x, y);
    return [position.x, position.y];
  });
  const rings = row.rings?.map(project);
  return rings ? {points: rings[0], rings} : {points: project(row.points)};
}

export function pathEdits(records, operations) {
  if (!operations.some(op => op.type === 'transform-path')) return operations;
  const edits = [];
  for (const operation of operations) {
    if (operation.type !== 'transform-path') {
      edits.push(operation);
      continue;
    }
    const {id: key, placement} = operation;
    const row = records.get('row', key);
    const geometry = transformPath(row, placement);
    edits.push({type: 'set', at: 'row', key, value: {...row, ...geometry}});
  }
  return edits;
}
