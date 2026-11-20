import {layout} from '../src/core.mjs';

async function loadAlphaPackage() {
  try {
    return await import('../artifacts/benchmark-alpha/index.mjs');
  } catch (cause) {
    throw new Error('alpha 비교 번들을 준비하세요. npm run build:benchmark-alpha', {cause});
  }
}

function alphaScene(fixture, {usesBar, usesText, formatText}, animationMs) {
  const {structure, appearance} = fixture;
  const grids = new Map(structure.grids.map(grid => [grid.id, grid]));
  const objects = new Map(structure.objects.map(object => [object.id, object]));
  const relations = new Map(structure.relations.map(relation => [relation.id, relation]));
  const initial = new Map(fixture.initial.map(change => [change.objectId, change.inputs]));
  const heights = new Map();

  function item(definitionId, size, grid, inputs) {
    const elements = appearance.definitions[definitionId].elements;
    const components = [];
    let padding;
    let barHeight = 0;
    for (const element of elements) {
      if (element.kind === 'text') {
        components.push({
          id: element.id, type: 'text', show: usesText, text: formatText(500), placement: 'center',
          tint: element.fill, margin: 0, style: {
            fontFamily: 'sans-serif', fontWeight: 600, align: 'center', wordWrap: false,
            autoFont: {min: 6, max: 48}, overflow: 'hidden',
          },
        });
        continue;
      }
      const frame = element.frame;
      const base = {id: element.id, tint: element.tint, show: element.visible !== false};
      if (element.kind === 'image') {
        padding ??= frame.inset;
        components.push({...base, type: 'icon', size: {width: frame.width, height: frame.height},
          placement: frame.anchor, margin: frame.margin, source: appearance.assets[element.asset].source});
        continue;
      }
      const source = {type: 'rect', fill: element.fill, radius: element.radius,
        borderWidth: element.border?.width ?? 0, borderColor: element.border?.color ?? element.fill};
      if (frame.heightFraction) {
        padding ??= frame.inset;
        barHeight = layout(frame, size, {level: 1}).height;
        components.push({...base, type: 'bar', source, placement: frame.anchor, margin: frame.margin,
          size: {width: frame.width, height: frame.height}, show: grid ? usesBar : inputs?.barVisible === true,
          animation: animationMs > 0, animationDuration: animationMs});
      } else {
        components.push({...base, type: 'background', source});
      }
    }
    return {template: {size, components, padding, contentOrientation: 'follow-item'}, barHeight};
  }

  const records = appearance.scene.map(entry => {
    if (entry.gridId) {
      const grid = grids.get(entry.gridId);
      const definition = entry.children[0]?.definition;
      if (!definition || entry.children.some(child => child.definition !== definition || child.visible === false ||
          child.elementOverrides)) throw new Error(`alpha 비교에서 지원하지 않는 격자 · ${grid.id}`);
      const {template, barHeight} = item(definition, grid.cellBounds, true);
      const cells = grid.cells.map((row, r) => row.map((id, c) => {
        if (id === null) return 0;
        if (id !== `${grid.id}.${r}.${c}`) throw new Error(`alpha 셀 ID 규칙 불일치 · ${id}`);
        heights.set(id, barHeight);
        return 1;
      }));
      return {id: grid.id, type: 'grid', attrs: grid.placement, show: true,
        gap: grid.gap, cells, inactiveCellStrategy: 'destroy', item: template};
    }
    if (entry.objectId) {
      const object = objects.get(entry.objectId);
      const {template} = item(entry.definition, object.bounds, false, initial.get(object.id));
      return {id: object.id, type: 'item', attrs: object.placement, show: entry.visible !== false, ...template};
    }
    if (entry.relationId) {
      const relation = relations.get(entry.relationId);
      return {id: relation.id, type: 'relations', links: relation.links, show: entry.visible !== false,
        style: {color: entry.color, width: entry.width, cap: entry.cap, join: entry.cap}};
    }
    throw new Error('alpha 비교에서 지원하지 않는 장면 항목');
  });
  return {records, heights};
}

export async function createAlphaBenchmarkViewer(stage, {fixture, data, backend, protocol, camera, onSelect}) {
  const {PatchMap} = await loadAlphaPackage();
  const {records, heights} = alphaScene(fixture, data, protocol.animationMs);
  const host = document.createElement('div');
  host.style.cssText = 'width:100%;height:100%;position:relative';
  stage.append(host);
  const requested = backend === 'webgpu' ? 'webgpu' : 'webgl2';
  const stats = {backend: null, disposed: false};
  let map;
  let canvas;
  let unsubscribe;

  async function dispose() {
    if (stats.disposed) return;
    stats.disposed = true;
    unsubscribe?.();
    try {
      await map?.destroy();
    } finally {
      host.remove();
    }
  }

  function apply(updates, animate = true) {
    const targets = updates.map(change => change.objectId);
    const input = {targets};
    if (data.usesBar) input.bar = {height: Float32Array.from(updates,
      ({objectId, inputs}) => heights.get(objectId) * inputs.level)};
    if (data.usesText) input.text = {text: updates.map(change => change.inputs.valueText)};
    const result = map.updateBatch(input, {animate: animate && data.usesBar, recordHistory: false});
    if (result.status !== 'committed' && result.status !== 'unchanged') {
      throw new Error(`alpha 업데이트 실패 · ${result.code ?? result.status}`);
    }
  }

  try {
    map = await PatchMap.mount({
      container: host, data: records, pixelRatio: protocol.dpr,
      backend: requested === 'webgpu' ? 'webgpu' : 'webgl', antialias: true,
      background: '#edf1f7', resizeMode: 'observe', fit: false, zoomLimits: [.001, 8],
      viewport: {initial: {centerWorld: [camera.x, camera.y], scale: camera.zoom}},
      historyLimit: 0,
    });
    canvas = host.querySelector('canvas');
    const actual = map.debug.snapshot().resources.renderer?.backend;
    if (!canvas || actual !== (requested === 'webgpu' ? 'webgpu' : 'webgl')) {
      throw new Error(`alpha가 요청한 ${requested} 백엔드를 열지 못했습니다.`);
    }
    stats.backend = requested;
    apply(data.initial.filter(change => heights.has(change.objectId)), false);
    unsubscribe = map.selection.onChange(ids => {
      const [objectId = null] = ids;
      onSelect({objectId});
    });
  } catch (error) {
    await dispose();
    throw error;
  }
  return {
    canvas, stats, objects: {updateMany: apply}, dispose,
    setCamera({zoom, pan}) {
      map.viewport.restore({
        centerWorld: [(stage.clientWidth / 2 - pan.x) / zoom, (stage.clientHeight / 2 - pan.y) / zoom], scale: zoom,
      });
    },
  };
}
