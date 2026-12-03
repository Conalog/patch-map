function requireFixture(fixture) {
  if (!Array.isArray(fixture?.document?.structure) || !Array.isArray(fixture.initial)) {
    throw new Error('Benchmark requires a storage v1 document and external initial update array');
  }
}

export function duplicateScene(input) {
  requireFixture(input);
  const result = structuredClone(input);
  const duplicate = structuredClone(input.document);
  const extents = duplicate.structure.flatMap(row => {
    if (row.kind === 'polyline') {
      let left = Infinity, right = -Infinity;
      for (const [x] of row.points) {
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
      return [[left, right]];
    }
    if (!row.placement) return [];
    const width = row.kind === 'grid'
      ? row.columns * row.cellBounds.width + Math.max(0, row.columns - 1) * (row.gap?.x ?? 0)
      : row.bounds?.width ?? 0;
    return [[row.placement.x, row.placement.x + width]];
  });
  if (!extents.length) throw new Error('Cannot duplicate an empty benchmark scene');
  const shift = Math.ceil(Math.max(...extents.map(([, right]) => right)) - Math.min(...extents.map(([left]) => left))) + 400;
  const prefix = id => `copy2/${id}`;
  for (const row of duplicate.structure) {
    row.id = prefix(row.id);
    if (row.placement) row.placement.x += shift;
    if (row.kind === 'polyline') row.points = row.points.map(([x,y]) => [x + shift,y]);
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
    entry.ref = prefix(entry.ref);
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
        if (entry.definition || entry.elements) definitions.add(entry.definition ?? entry);
        for (const child of entry.children ?? []) definitions.add(child.definition ?? child);
        for (const child of entry.cellOverrides ?? []) if (child.definition || child.elements) definitions.add(child.definition ?? child);
      }
    }
    const label = {
      id: 'benchmark-text', kind: 'text', text: formatText(500), fill: '#10243b',
      ...(fitPanelLabels ? {font: {size:{min:6,max:48}}, frame: {inset: 2}} : {frame: {height: 20}}),
    };
    for (const id of definitions) {
      const definition = typeof id === 'string' ? appearance.definitions[id] : id;
      definition.elements.push(label);
    }
  }
  const initial = panelIds.map(objectId => ({objectId, elements: {update: [
    {id: 'bar', visible: usesBar, frame: {heightFraction: .5}},
  ]}}));

  return {panelIds, usesBar, usesText, initial, formatText};
}

export function initializeBenchmarkScene(viewer, fixture, {initial}) {
  requireFixture(fixture);
  viewer.objects.updateMany(fixture.initial);
  viewer.objects.updateMany(initial);
}

export function decodeBenchmarkInputs(updates, {panelIds, usesBar, usesText, formatText}) {
  const changes = [];
  for (let offset = 0; offset < updates.length; offset += 2) {
    const value = updates[offset + 1];
    changes.push({
      objectId: panelIds[updates[offset]],
      elements: {update: [
        ...(usesBar ? [{id: 'bar', frame: {heightFraction: value / 1000}}] : []),
        ...(usesText ? [{id: 'benchmark-text', text: formatText(value)}] : []),
      ]},
    });
  }
  return changes;
}
