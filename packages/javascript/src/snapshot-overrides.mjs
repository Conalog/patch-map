import {cloneSnapshotJSON} from './snapshot-json.mjs';
import {overrideDefinition, requiresImageAsset, sameStoredAppearance} from './stored-appearance.mjs';

export function readPresentation(row, definitions, inherited) {
  const base = row.elements ? {elements: row.elements} :
    row.definition === undefined ? inherited : definitions[row.definition];
  return {base, effective: row.overrides ? overrideDefinition(base, row.overrides) : base};
}

function containsUndefined(value) {
  return value === undefined ||
    (value !== null && typeof value === 'object' && Object.values(value).some(containsUndefined));
}

function normalizedOverride(row, definitions, inherited) {
  if (!row?.overrides || !containsUndefined(row.overrides)) return;
  const {base, effective} = readPresentation(row, definitions, inherited);
  const clean = cloneSnapshotJSON(effective, {forExport: true});
  const retained = overrideDefinition(base, cloneSnapshotJSON(row.overrides, {forExport: true}));
  if (!sameStoredAppearance(clean, cloneSnapshotJSON(retained, {forExport: true}))) return clean;
}

// Materialize only overrides whose meaning changes when written as JSON.
export function preserveUndefinedOverrides({structure, appearance}) {
  if (!appearance || !Array.isArray(structure)) return;
  const definitions = appearance.definitions ?? {};
  const grids = new Set(structure.filter(row => row?.kind === 'grid').map(row => row.id));
  let definitionNumber = 0;
  function materialize(row, effective, flags = {}, keepDefinition = false) {
    const {definition, overrides, ...fields} = row;
    if (effective.kind === 'line') {
      const {kind, visible, ...line} = fields;
      return visible === undefined ? {...effective, ...line} : {...effective, ...line, visible};
    }
    if (keepDefinition || effective.elements.some(requiresImageAsset)) {
      let name;
      do { name = 'snapshot' + ++definitionNumber; } while (Object.hasOwn(definitions, name));
      (appearance.definitions ??= definitions)[name] = effective;
      return {...fields, ...flags, definition: name};
    }
    return {...fields, ...flags, elements: effective.elements};
  }

  const ownFlags = (row, effective) => ({
    visible: row.visible ?? effective.visible ?? true,
    interactive: row.interactive ?? effective.interactive ?? true,
  });
  function layoutObject(row) {
    const clean = normalizedOverride(row, definitions);
    return clean ? materialize(row, clean, ownFlags(row, clean)) : row;
  }
  function layoutRow(row) {
    if (!grids.has(row?.ref)) return layoutObject(row);
    if (row.children) return {...row, children: row.children.map(layoutObject)};
    if (!row.cellOverrides?.length && !row.overrides) return row;
    const clean = normalizedOverride(row, definitions);
    if (!row.cellOverrides?.length) {
      // Grid scene visibility flags have precedence over every cell. Keep the
      // definition's flags at their original precedence.
      return clean ? materialize(row, clean, {}, true) : row;
    }
    const {effective} = readPresentation(row, definitions);
    const common = ownFlags(row, effective);
    const grid = clean ? materialize(row, clean, {}, true) : row;
    return {...grid, cellOverrides: row.cellOverrides.map(cell => {
      const clean = normalizedOverride(cell, definitions, effective);
      if (!clean) return cell;
      const interactive = cell.interactive ?? cell.overrides?.interactive ??
        (cell.definition !== undefined ? clean.interactive ?? true : undefined);
      return materialize(cell, clean, {
        visible: cell.visible ?? cell.overrides?.visible ??
          (cell.definition !== undefined ? clean.visible : undefined) ?? common.visible,
        ...(interactive === undefined ? {} : {interactive}),
      });
    })};
  }

  const {layoutView, treeView} = appearance;
  if (Array.isArray(layoutView?.scene)) layoutView.scene = layoutView.scene.map(layoutRow);
  if (treeView?.defaultNode) {
    const base = treeView.defaultNode;
    const {effective} = readPresentation(base, definitions);
    const common = ownFlags(base, effective);
    const clean = normalizedOverride(base, definitions);
    if (clean) treeView.defaultNode = materialize(base, clean, {}, true);
    if (Array.isArray(treeView.nodes)) treeView.nodes = treeView.nodes.map(row => {
      const clean = normalizedOverride(row, definitions, effective);
      if (!clean) return row;
      const flags = {};
      for (const key of ['visible', 'interactive']) {
        flags[key] = row[key] ?? row.overrides[key] ?? (row.definition !== undefined ? clean[key] : undefined) ?? common[key];
      }
      return materialize(row, clean, flags);
    });
  }
}
