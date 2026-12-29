import {compileBlueprint, compileRow, sourceRow} from './blueprint.mjs';
import {authored, layoutOf} from './blueprint-layout.mjs';
import {admitStoredStructure, structureQueries} from './structure.mjs';
import {readLayoutIndex} from './layout-bindings.mjs';
import {createFragments} from './editor-fragment.mjs';
import {createSpatial} from './spatial.mjs';

export function readAppearance(value, row) {
  if (!value) return;
  const style = authored(value);
  if (style.kind === 'polyline') style.kind = 'line';
  if (row?.pointAnchor) {
    const {x, y, ...box} = layoutOf(row);
    style.box = box;
  }
  return style;
}
export function createReader(input) {
  const projected = compileBlueprint({structure: input?.structure, georeference: input?.georeference});
  const graph = admitStoredStructure(projected.structure);
  const queries = structureQueries(graph);
  let styles;
  function resolve() {
    if (styles) return;
    const source = input.appearance;
    const visual = compileBlueprint({structure: [], appearance: source}).appearance;
    for (const layer of source?.layoutView?.scene ?? []) {
      const row = rows.get(layer.ref);
      if (row?.geometry?.kind !== 'point') {
        if (row && (layer.box || layer.overrides?.box || source.definitions?.[layer.definition]?.box))
          throw Error('UNEXPECTED_BOX');
        continue;
      }
      const {placement, bounds, pointAnchor} = compileRow(row, layer, source.definitions);
      Object.assign(graph.objects.get(row.id), placement, bounds, {placement, pointAnchor});
    }
    styles = readLayoutIndex(visual, graph);
  }
  const rows = new Map(input.structure.map((row) => [row.id, row]));
  const get = (id) => structuredClone(rows.get(id) ?? sourceRow(queries.get(id)));
  const structure = Object.freeze({...queries, get});
  function object(id) {
    resolve();
    const row = queries.get(id);
    if (!row) return;
    return {
      structure: get(id),
      appearance: readAppearance(structuredClone(styles.get(id)), row),
      layout: layoutOf(row),
    };
  }
  const appearance = Object.freeze({get: (id) => object(id)?.appearance});
  return Object.freeze({
    structure,
    appearance,
    spatial: createSpatial(
      () => input,
      (id) => rows.get(id)
    ),
    fragments: createFragments(
      () => input,
      (id) => rows.get(id)
    ),
    objects: Object.freeze({get: object}),
  });
}
