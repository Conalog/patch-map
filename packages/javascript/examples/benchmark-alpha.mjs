import {frameAnchors, layout} from '../src/element-geometry.mjs';
import {normalizeFrameInset} from '../src/frame-inset.mjs';
import {heightAnimationMs} from '../src/height-motion.mjs';

async function loadAlphaPackage() {
  try {
    return await import('../artifacts/benchmark-alpha/index.mjs');
  } catch (cause) {
    throw new Error('alpha 비교 번들을 준비하세요. npm run build:benchmark-alpha', {cause});
  }
}

// External comparison boundary: the published alpha accepts its own record format.
// Three.js and alpha both start from the same storage v1 document and element patches.
export function adaptV1ToAlpha(fixture, {usesBar, usesText, formatText}) {
  const {document} = fixture;
  if (!Array.isArray(document?.structure) || !Array.isArray(fixture.initial)) {
    throw new Error('alpha comparison requires storage v1 and external initial updates');
  }
  const {structure, appearance} = document;
  const rows = new Map(structure.map(row => [row.id, row]));
  const heights = new Map();
  const definition = entry => entry.definition ? appearance.definitions[entry.definition] : entry;

  function item(value, size, grid, placement) {
    const elements = definition(value).elements.map(element => {
      const frame = normalizeFrameInset(element.frame);
      return frame === element.frame ? element : {...element, frame};
    });
    const components = [];
    // Alpha has one padding frame per item. Resolve each v1 element against
    // that frame, then express its exact size and offset in alpha's vocabulary.
    const padding = elements.filter(element => element.frame?.heightFraction !== undefined || element.kind === 'image')
      .map(element => element.frame?.inset).find(value => value !== undefined) ?? 0;
    const reference = layout({inset: padding}, size);
    let barHeight = 0;
    const oriented = elements.filter(element => element.frame?.heightFraction !== undefined || ['image', 'text'].includes(element.kind));
    const readable = oriented.some(element => element.orientation === 'readable');
    if (readable && oriented.some(element => element.orientation !== 'readable') && (placement?.angle ?? 0) !== 0) {
      throw new Error('alpha comparison cannot mix readable and following content');
    }
    for (const element of elements) {
      const frame = element.frame ?? {};
      const rectangle = layout(frame.heightFraction === undefined ? frame : {...frame,heightFraction:1}, size);
      const anchor = frame.anchor ?? 'center';
      const [alignX, alignY] = frameAnchors[anchor];
      const x = rectangle.x - (anchor === 'none' ? 0 : reference.x + (reference.width - rectangle.width) * alignX);
      const y = rectangle.y - (anchor === 'none' ? 0 : reference.y + (reference.height - rectangle.height) * alignY);
      const alpha = element.alpha;
      const attrs = {...(x === 0 ? {} : {x}), ...(y === 0 ? {} : {y}),
        ...(Number.isFinite(alpha) && alpha !== 1 ? {alpha: Math.max(0, Math.min(1, alpha))} : {})};
      if (element.kind === 'text') {
        // Native alpha text metrics remain the comparison baseline; its fit
        // box and glyph alignment still follow the same v1 element rectangle.
        const horizontal = (reference.width - rectangle.width) / 2;
        const vertical = (reference.height - rectangle.height) / 2;
        const textAnchor = element.align ?? 'center';
        const size = element.font?.size ?? 14;
        // Alpha requires bounded autoFont, so unrestricted v1 contain is
        // approximated by this comparison range. Omitted size is v1's 14px.
        let font = typeof size === 'number' ? {fontSize:size} : {autoFont:{min:6,max:48}};
        if (typeof size === 'object') {
          // Alpha only admits safe-integer automatic bounds. Keep candidates inside
          // a fractional v1 range; a subpixel-only range uses its upper bound.
          const min = Math.ceil(size.min), max = Math.floor(size.max);
          font = min <= max && Number.isSafeInteger(min) && Number.isSafeInteger(max)
            ? {autoFont:{min,max}} : {fontSize:size.max};
        }
        const wrap = element.wrap ?? 'none';
        components.push({
          id: element.id, type: 'text', show: usesText, text: formatText(500), placement: textAnchor,
          tint: element.fill, margin: {left: horizontal, right: horizontal, top: vertical, bottom: vertical},
          attrs: {...attrs, x: rectangle.x - reference.x - horizontal,
            y: rectangle.y - reference.y - vertical}, style: {
            fontFamily: 'FiraCode', fontWeight: 600, align: 'center',
            wordWrap: wrap !== 'none', ...(wrap === 'none' ? {} : {breakWords:wrap === 'char'}),
            ...font, overflow: element.overflow === 'ellipsis' ? 'ellipsis' : 'hidden',
          },
        });
        continue;
      }
      const base = {id: element.id, show: element.visible !== false,
        ...(element.kind === 'rect' && element.tint !== undefined ? {tint:element.tint} : {})};
      if (element.kind === 'image') {
        components.push({...base, type: 'icon', size: {width: rectangle.width, height: rectangle.height},
          placement: anchor, attrs, source: appearance.assets[element.asset].source});
        continue;
      }
      if (element.kind !== 'rect') throw new Error('alpha comparison supports only rectangles, images and text');
      const source = {type: 'rect', fill: element.fill, radius: element.radius,
        borderWidth: element.border?.width ?? 0, borderColor: element.border?.color ?? element.fill};
      if (frame.heightFraction !== undefined) {
        barHeight = rectangle.height;
        components.push({...base, type: 'bar', source, placement: anchor, attrs,
          size: {width: rectangle.width, height: rectangle.height}, show: grid ? usesBar : element.visible !== false,
          animation: true, animationDuration: heightAnimationMs});
      } else {
        // Alpha backgrounds always start with the owner size. Scaling preserves
        // partial v1 rectangle bounds; alpha's radius/stroke under nonuniform
        // scaling remains a comparison approximation, as do its native metrics.
        components.push({...base, type: 'background', source,
          attrs: {...attrs, x: rectangle.x, y: rectangle.y,
            ...(rectangle.width === size.width ? {} : {scaleX:rectangle.width / size.width}),
            ...(rectangle.height === size.height ? {} : {scaleY:rectangle.height / size.height})}});
      }
    }
    return {template: {size, components, padding, contentOrientation: readable ? 'upright' : 'follow-item'}, barHeight};
  }

  const records = appearance.layoutView.scene.map(entry => {
    const row = rows.get(entry.ref);
    if (!row || row.kind === 'polyline' || entry.overrides) throw new Error('alpha comparison does not support polylines or appearance overrides');
    if (row.kind === 'grid') {
      if ((!entry.definition && !entry.elements) || entry.children || entry.cellOverrides) {
        throw new Error(`alpha comparison requires a common grid definition: ${row.id}`);
      }
      const {template, barHeight} = item(entry, row.cellBounds, true, row.placement);
      const filled = row.filledCells && new Set(row.filledCells.map(([r,c]) => `${r}.${c}`));
      const empty = new Set((row.emptyCells ?? []).map(([r,c]) => `${r}.${c}`));
      const cells = Array.from({length: row.rows}, (_, r) => Array.from({length: row.columns}, (_, c) => {
        if (filled ? !filled.has(`${r}.${c}`) : empty.has(`${r}.${c}`)) return 0;
        heights.set(`${row.id}.${r}.${c}`, barHeight);
        return 1;
      }));
      return {id: row.id, type: 'grid', attrs: row.placement, show: entry.visible !== false,
        gap: row.gap, cells, inactiveCellStrategy: 'destroy', item: template};
    }
    if (row.kind === 'object') {
      const {template} = item(entry, row.bounds, false, row.placement);
      return {id: row.id, type: 'item', attrs: row.placement, show: entry.visible !== false, ...template};
    }
    if (row.kind === 'connection') {
      const style = definition(entry);
      return {id: row.id, type: 'relations', links: row.links, show: entry.visible !== false,
        style: {color: style.color, width: style.width, cap: style.cap, join: style.join,
          ...(style.alpha !== undefined ? {alpha: style.alpha} : {})}};
    }
    throw new Error('alpha comparison does not support this layout entry');
  });
  return {records, heights};
}

export async function createAlphaBenchmarkViewer(stage, {fixture, data, backend, protocol, camera}) {
  const {PatchMap} = await loadAlphaPackage();
  const {records, heights} = adaptV1ToAlpha(fixture, data);
  const host = document.createElement('div');
  host.style.cssText = 'width:100%;height:100%;position:relative';
  stage.append(host);
  const requested = backend === 'webgpu' ? 'webgpu' : 'webgl2';
  const stats = {backend: null, disposed: false};
  let map;
  let canvas;
  let unsubscribe;
  const clickListeners = new Set();

  async function dispose() {
    if (stats.disposed) return;
    stats.disposed = true;
    unsubscribe?.();
    clickListeners.clear();
    try {
      await map?.destroy();
    } finally {
      host.remove();
    }
  }

  function apply(updates, {animate = true, includeText = data.usesText} = {}) {
    if (!updates.length || (!data.usesBar && !includeText)) return;
    const targets = updates.map(change => change.objectId);
    const input = {targets};
    if (data.usesBar) input.bar = {height: Float32Array.from(updates,
      ({objectId, elements}) => heights.get(objectId) * elements.find(element => element.id === 'bar').frame.heightFraction)};
    if (includeText) input.text = {text: updates.map(change => change.elements.find(element => element.id === 'benchmark-text').text)};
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
    // The common scene defines the initial text. Only bar heights are initialized by patches.
    apply(data.initial.filter(change => heights.has(change.objectId)), {animate: false, includeText: false});
    unsubscribe = map.selection.onChange(ids => {
      const [objectId = null] = ids;
      for (const listener of clickListeners) listener({objectId});
    });
  } catch (error) {
    await dispose();
    throw error;
  }
  return {
    diagnostics: {canvas, stats}, objects: {updateMany: apply}, dispose,
    on(type, listener) {
      if (type !== 'click' || typeof listener !== 'function') throw new Error('INVALID_BENCHMARK_LISTENER');
      clickListeners.add(listener);
      return () => clickListeners.delete(listener);
    },
    camera: {setState({center, zoom}) {
      map.viewport.restore({centerWorld: center, scale: zoom});
    }},
  };
}
