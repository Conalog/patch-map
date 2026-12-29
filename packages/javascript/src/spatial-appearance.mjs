import {readColorPalette, writeColorPalette} from './color-palette.mjs';
import {createDefinitionOverride, overrideDefinition} from './layout-bindings.mjs';

function withoutRef({ref, ...style}) { return style; }

// Grid-local overrides modify the inherited artwork by element ID. Flatten
// only this second layer, keeping references portable outside the grid.
function resolveCell(common, {cell, ...local}, definitions) {
  if (local.elements || local.definition !== undefined) return local;
  if (!common.overrides || !local.overrides) return {...common,...local};
  const base = definitions[common.definition];
  const updated = overrideDefinition(overrideDefinition(base, common.overrides), local.overrides);
  return {...common,...local,overrides:createDefinitionOverride(base,updated)};
}

export function exportStyles({layoutView, assets = {}, definitions = {}, palette} = {}) {
  const styles = new Map(), grids = new Map();
  const used = new Map(), images = new Map(), colors = new Map();
  const source = readColorPalette(palette, 'appearance.palette');
  let sequence = 0;
  for (const binding of layoutView?.scene ?? []) {
    styles.set(binding.ref, withoutRef(binding));
    for (const child of binding.children ?? []) styles.set(child.ref, withoutRef(child));
  }
  function collect(value) {
    if (!value || typeof value !== 'object') return;
    if (Object.hasOwn(value,'asset') && Object.hasOwn(assets,value.asset)) images.set(value.asset,assets[value.asset]);
    if (source.has(value.token)) colors.set(value.token,source.get(value.token));
    for (const item of Object.values(value)) collect(item);
  }
  function remember(name, definition) {
    if (used.has(name)) return;
    used.set(name, definition);
    collect(definition);
  }
  function gridStyle(grid) {
    const {elements, cellOverrides = [], children, ...common} = styles.get(grid) ?? {};
    if (elements) {
      let name;
      do { name = '@grid/' + sequence++; } while (Object.hasOwn(definitions,name));
      common.definition = name;
    }
    const cells = new Map(cellOverrides.map(item => [item.cell.join('.'), item]));
    return (id,row,column) => {
      const override = cells.get(row+'.'+column);
      const style = styles.get(id) ?? (override ? resolveCell(common,override,definitions) : common);
      if (!style.elements && style.definition === undefined) return;
      if (elements && style.definition === common.definition) remember(common.definition,{elements});
      if (common.visible === false || common.interactive === false) {
        return {...style, ...(common.visible === false && {visible:false}),
          ...(common.interactive === false && {interactive:false})};
      }
      return style;
    };
  }
  function get(id, cell) {
    let style;
    if (cell) {
      if (!grids.has(cell.gridId)) grids.set(cell.gridId,gridStyle(cell.gridId));
      style = grids.get(cell.gridId)(id,cell.row,cell.column);
    } else style = styles.get(id);
    if (!style) return;
    if (style.definition !== undefined && !used.has(style.definition)) remember(style.definition,definitions[style.definition]);
    if (style.elements || style.overrides || style.kind) collect(style);
    return Object.keys(style).length === 1 && style.definition !== undefined ?
      {definition:style.definition} : structuredClone(style);
  }
  function table() {
    return structuredClone({
      ...(used.size && {definitions:Object.fromEntries(used)}),
      ...(images.size && {assets:Object.fromEntries(images)}),
      ...(colors.size && {palette:writeColorPalette(colors)}),
    });
  }
  return {get,table};
}
