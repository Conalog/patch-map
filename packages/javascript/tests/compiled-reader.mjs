// Isolated reader for renderer-level fixtures already in design pixels.
import {createFragments} from '../src/editor-fragment.mjs';
import {admitStoredStructure, structureQueries} from '../src/structure.mjs';
import {readLayoutIndex} from '../src/layout-bindings.mjs';

export function createReader(document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('STRUCTURE_OBJECT_REQUIRED');
  const graph = admitStoredStructure(document.structure);
  const structure = structureQueries(graph);
  let index;
  function getAppearance(id) {
    if (!index) {
      index = readLayoutIndex(document.appearance, graph);
    }
    const value = index.get(id);
    return value && structuredClone(value);
  }
  return Object.freeze({
    structure,
    fragments: createFragments(() => document),
    appearance: Object.freeze({get: getAppearance}),
    objects: Object.freeze({get(id) {
      const row = structure.get(id);
      return row && {structure: row, appearance: getAppearance(id)};
    }}),
  });
}
