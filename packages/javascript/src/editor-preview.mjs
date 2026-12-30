import {readObjectBinding} from './geometry-reader.mjs';

// Presentation layers contain patches, never copies of authored values. Restoring a
// layer therefore uses the current authored value, including edits and replay.
export function createEditorPreview({core, alive, projectVacancies, vacancyRows}) {
  const base = {rows: new Map(), grids: new Map()};
  const layers = [base];
  const touched = new Map();
  const binding = id => readObjectBinding(core(), id);
  const kindOf = (object, id) => object?.authored[object.elementIndex.get(id)]?.kind;
  let closed = false;
  const merge = (left, right) => {
    const result = {...left};
    for (const [key, value] of Object.entries(right)) result[key] = value && typeof value === 'object' && !Array.isArray(value)
      ? merge(result[key] && typeof result[key] === 'object' ? result[key] : {}, value) : value;
    return result;
  };
  function remember(rows) {
    for (const row of rows) {
      let entry = touched.get(row.objectId);
      if (!entry) touched.set(row.objectId, entry = {visible: false, elements: new Map()});
      entry.visible ||= row.visible !== undefined;
      for (const element of row.elements ?? []) {
        let item = entry.elements.get(element.id);
        if (!item) entry.elements.set(element.id, item = {kind: kindOf(binding(row.objectId), element.id), keys: new Set()});
        for (const key of Object.keys(element)) if (key !== 'id') item.keys.add(key);
      }
    }
  }
  const admit = rows => rows.map(({objectId, visible, elements}) => ({objectId,
    ...(visible === undefined ? {} : {visible}), ...(elements ? {elements: {update: elements}} : {})}));
  function present(rows, ids, reset = false) {
    const existing = rows.flatMap(row => {
      if (ids && !ids.has(row.objectId)) return [];
      const object = binding(row.objectId);
      if (!object) return [];
      const elements = row.elements?.filter(element => {
        const kind = kindOf(object, element.id);
        return kind && (!row.kinds || row.kinds.get(element.id) === kind);
      });
      if (!elements?.length && row.visible === undefined) return [];
      return [{...row, ...(elements && {elements})}];
    });
    if (!existing.length) return;
    try {
      core().previewEditorObjects(admit(existing));
      if (!reset) remember(existing);
    } catch (error) {
      // Edits can remove assets or invalidate a previously valid frame. Isolate
      // stale overrides during replay without rejecting the authored transaction.
      if (reset || !/^(UNKNOWN_ASSET|INVALID_|TEXT_|UNKNOWN_COLOR)/.test(error.message)) throw error;
      if (existing.length > 1) for (const row of existing) present([row], ids);
    }
  }
  function restore(ids) {
    const rows = [];
    for (const [objectId, entry] of ids ? [...ids].filter(id => touched.has(id)).map(id => [id, touched.get(id)]) : touched) {
      rows.push({objectId, kinds: new Map([...entry.elements].map(([id, item]) => [id, item.kind])),
        ...(entry.visible && {visible: binding(objectId)?.visible !== false}),
        elements: [...entry.elements].map(([id, {keys}]) => ({id, ...Object.fromEntries([...keys].map(key => [key, null]))}))});
    }
    if (ids) for (const id of ids) touched.delete(id);
    else touched.clear();
    present(rows, ids, true);
  }
  function replay(ids) {
    if (touched.size) restore(ids);
    for (const layer of layers) {
      for (const [id, options] of layer.grids) present(vacancyRows(id, options, ids), ids);
      const rows = ids ? [...ids].map(id => layer.rows.get(id)).filter(Boolean) : [...layer.rows.values()];
      present(rows.map(row => ({...row, elements: [...row.elements.values()]})), ids);
    }
  }
  function update(layer, rows) {
    alive();
    // Validate the entire input through the same atomic core boundary before
    // storing it. Reapplication below restores creation-order precedence.
    core().previewEditorObjects(admit(rows));
    remember(rows);
    for (const row of structuredClone(rows)) {
      let saved = layer.rows.get(row.objectId);
      if (!saved) layer.rows.set(row.objectId, saved = {objectId: row.objectId, elements: new Map(), kinds: new Map()});
      if (row.visible !== undefined) saved.visible = row.visible;
      for (const element of row.elements ?? []) {
        const kind = kindOf(binding(row.objectId), element.id);
        const previous = saved.kinds.get(element.id) === kind ? saved.elements.get(element.id) : undefined;
        saved.kinds.set(element.id, kind);
        saved.elements.set(element.id, merge(previous, element));
      }
    }
    if (layer !== layers.at(-1)) replay(new Set(rows.map(row => row.objectId)));
  }
  function grids() { return new Set(layers.flatMap(layer => [...layer.grids.keys()])); }
  return {
    // Fresh bindings already contain authored values. Skip the reset pass.
    rebase(changed) {
      if (layers.length === 1 && !base.rows.size) { touched.clear(); return; }
      if (!changed) touched.clear();
      else for (const id of changed) touched.delete(id);
      replay(changed);
    },
    refresh: replay,
    updateMany: rows => update(base, rows),
    gridIds: grids,
    create() {
      alive();
      const layer = {rows: new Map(), grids: new Map()};
      layers.push(layer);
      let disposed = false;
      const check = () => { alive(); if (disposed) throw new Error('DISPOSED'); };
      return Object.freeze({
        updateMany(rows) { check(); update(layer, rows); },
        setGridVacancies(id, options = {}) {
          check();
          if (core().structure.get(id)?.kind !== 'grid') throw new Error('EDITOR_GRID_REQUIRED');
          const opacity = options.opacity ?? .3;
          if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw new Error('INVALID_OPACITY');
          if (layer.grids.get(id)?.opacity === opacity) return;
          layer.grids.set(id, {opacity});
          projectVacancies(new Set([id]));
        },
        dispose() {
          if (disposed || closed) return;
          alive();
          disposed = true;
          const hadGrids = layer.grids.size > 0;
          layers.splice(layers.indexOf(layer), 1);
          replay(new Set(layer.rows.keys()));
          if (hadGrids) projectVacancies(new Set(layer.grids.keys()));
          layer.rows.clear();
          layer.grids.clear();
        },
      });
    },
    clear() { closed = true; for (const layer of layers) { layer.rows.clear(); layer.grids.clear(); } layers.length = 0; touched.clear(); },
  };
}
