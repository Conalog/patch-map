export function duplicateScene(input) {
  const result = structuredClone(input);
  const duplicate = structuredClone(input);
  const {objects, grids, relations} = duplicate.structure;
  const extents = objects.map(object => [object.placement.x, object.placement.x + object.bounds.width]);
  for (const grid of grids) {
    const columns = Math.max(0, ...grid.cells.map(row => row.length));
    const width = columns * grid.cellBounds.width + Math.max(columns - 1, 0) * grid.gap.x;
    extents.push([grid.placement.x, grid.placement.x + width]);
  }
  if (!extents.length) throw new Error('Cannot duplicate an empty benchmark scene');
  const shift = Math.ceil(Math.max(...extents.map(([, right]) => right)) - Math.min(...extents.map(([left]) => left))) + 400;
  const prefix = id => `copy2/${id}`;
  for (const object of [...objects, ...grids]) {
    object.id = prefix(object.id);
    object.placement.x += shift;
  }
  for (const grid of grids) grid.cells = grid.cells.map(row => row.map(id => id === null ? null : prefix(id)));
  for (const relation of relations) {
    relation.id = prefix(relation.id);
    for (const link of relation.links) {
      link.source = prefix(link.source);
      link.target = prefix(link.target);
    }
  }
  function rewrite(entry) {
    if (entry.objectId) entry.objectId = prefix(entry.objectId);
    else if (entry.relationId) entry.relationId = prefix(entry.relationId);
    else if (entry.gridId) {
      entry.gridId = prefix(entry.gridId);
      entry.children.forEach(rewrite);
    } else {
      entry.id = prefix(entry.id);
      entry.points = entry.points.map(([x, y]) => [x + shift, y]);
    }
  }
  duplicate.appearance.scene.forEach(rewrite);
  for (const key of ['objects', 'grids', 'relations']) result.structure[key].push(...duplicate.structure[key]);
  result.appearance.scene.push(...duplicate.appearance.scene);
  result.initial.push(...duplicate.initial.map(change => ({...change, objectId: prefix(change.objectId)})));
  return result;
}

export function prepareBenchmarkScene(fixture, mode, {fitPanelLabels = false} = {}) {
  const usesBar = mode !== 'text';
  const usesText = mode === 'mixed' || mode === 'text';
  const formatText = fitPanelLabels ? value => `${value}\nW` : value => `${value} W`;
  const panelIds = fixture.structure.grids.flatMap(grid => grid.cells.flat().filter(Boolean));
  const panelSet = new Set(panelIds);
  if (usesText) {
    const definitions = new Set();
    for (const entry of fixture.appearance.scene) {
      if (entry.gridId) for (const child of entry.children) definitions.add(child.definition);
    }
    const label = {
      id: 'benchmark-text', kind: 'text', text: {input: 'valueText'}, fill: '#10243b',
      ...(fitPanelLabels ? {fit: 'contain', frame: {inset: 2}} : {frame: {height: 20}}),
    };
    for (const id of definitions) fixture.appearance.definitions[id].elements.push(label);
  }
  const inputsById = new Map(fixture.initial.map(({objectId, inputs}) => [
    objectId, panelSet.has(objectId) ? {
      level: .5, barVisible: usesBar, ...(usesText ? {valueText: formatText(500)} : {}),
    } : inputs,
  ]));
  const initial = Array.from(inputsById, ([objectId, inputs]) => ({objectId, inputs}));
  return {panelIds, usesBar, usesText, initial, formatText};
}

export function decodeBenchmarkInputs(updates, {panelIds, usesBar, usesText, formatText}) {
  const changes = [];
  for (let offset = 0; offset < updates.length; offset += 2) {
    const value = updates[offset + 1];
    changes.push({
      objectId: panelIds[updates[offset]],
      inputs: {
        ...(usesBar ? {level: value / 1000} : {}),
        ...(usesText ? {valueText: formatText(value)} : {}),
      },
    });
  }
  return changes;
}

