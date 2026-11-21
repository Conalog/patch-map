function requireFixture(fixture) {
  if (fixture?.document?.schemaVersion !== 1 || !Array.isArray(fixture.document.structure) || !Array.isArray(fixture.initial)) {
    throw new Error('Benchmark requires a storage v1 document and external initial update array');
  }
}

export function duplicateScene(input) {
  requireFixture(input);
  const result = structuredClone(input);
  const duplicate = structuredClone(input.document);
  const placed = duplicate.structure.filter(row => ['object','grid'].includes(row.kind) && row.placement !== null);
  const extents = placed.map(row => {
    const width = row.kind === 'grid'
      ? row.columns * row.cellBounds.width + Math.max(0, row.columns - 1) * (row.gap?.x ?? 0)
      : row.bounds.width;
    return [row.placement.x, row.placement.x + width];
  });
  if (!extents.length) throw new Error('Cannot duplicate an empty benchmark scene');
  const shift = Math.ceil(Math.max(...extents.map(([, right]) => right)) - Math.min(...extents.map(([left]) => left))) + 400;
  const prefix = id => `copy2/${id}`;
  for (const row of duplicate.structure) {
    row.id = prefix(row.id);
    if (row.placement) row.placement.x += shift;
    if (row.kind === 'connection') for (const link of row.links) {
      link.source = prefix(link.source);
      link.target = prefix(link.target);
    }
    if (row.kind === 'hierarchy') {
      row.source = prefix(row.source);
      row.target = prefix(row.target);
    }
  }
  function rewrite(entry) {
    if (entry.ref) entry.ref = prefix(entry.ref);
    else {
      entry.id = prefix(entry.id);
      if (entry.placement) entry.placement.x += shift;
      if (entry.points) entry.points = entry.points.map(([x,y]) => [x + shift,y]);
    }
    entry.children?.forEach(rewrite);
  }
  duplicate.appearance.layoutView.scene.forEach(rewrite);
  result.document.structure.push(...duplicate.structure);
  result.document.appearance.layoutView.scene.push(...duplicate.appearance.layoutView.scene);
  if (duplicate.appearance.treeView) {
    const tree = duplicate.appearance.treeView;
    const current = result.document.appearance.treeView;
    current.roots = [...(current.roots ?? []), ...(tree.roots ?? []).map(prefix)];
    current.nodes = [...(current.nodes ?? []), ...(tree.nodes ?? []).map(node => ({...node,ref:prefix(node.ref)}))];
  }
  result.initial.push(...input.initial.map(change => ({...structuredClone(change),objectId:prefix(change.objectId)})));
  return result;
}

export function prepareBenchmarkScene(fixture, mode, {fitPanelLabels = false} = {}) {
  const usesBar = mode !== 'text';
  const usesText = mode === 'mixed' || mode === 'text';
  const formatText = fitPanelLabels ? value => `${value}\nW` : value => `${value} W`;
  requireFixture(fixture);
  const {appearance, structure} = fixture.document;
  const grids = structure.filter(row => row.kind === 'grid');
  const panelIds = grids.flatMap(grid => {
    if (grid.filledCells) {
      return [...grid.filledCells].sort(([r,c],[s,d])=>r-s || c-d).map(([r,c])=>`${grid.id}.${r}.${c}`);
    }
    const listed = new Set((grid.emptyCells ?? []).map(([r,c]) => `${r}.${c}`));
    const ids = [];
    for (let r = 0; r < grid.rows; r++) for (let c = 0; c < grid.columns; c++) {
      if (!listed.has(`${r}.${c}`)) ids.push(`${grid.id}.${r}.${c}`);
    }
    return ids;
  });
  if (usesText) {
    const definitions = new Set();
    const gridIds = new Set(grids.map(grid => grid.id));
    for (const entry of appearance.layoutView.scene) {
      if (gridIds.has(entry.ref)) {
        if (entry.definition) definitions.add(entry.definition);
        for (const child of entry.children ?? []) definitions.add(child.definition);
        for (const child of entry.cellOverrides ?? []) if (child.definition) definitions.add(child.definition);
      }
    }
    const label = {
      id: 'benchmark-text', kind: 'text', text: {input: 'valueText'}, fill: '#10243b',
      ...(fitPanelLabels ? {font: {size:'contain'}, frame: {inset: 2}} : {frame: {height: 20}}),
    };
    for (const id of definitions) {
      const definition = typeof id === 'string' ? appearance.definitions[id] : id;
      definition.elements.push(label);
    }
  }
  const inputsById = new Map(fixture.initial.map(({objectId, inputs}) => [objectId, inputs]));
  for (const objectId of panelIds) inputsById.set(objectId, {
    level: .5, barVisible: usesBar, ...(usesText ? {valueText: formatText(500)} : {}),
  });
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

