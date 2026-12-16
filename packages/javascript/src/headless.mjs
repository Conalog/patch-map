import {admitStoredStructure, structureQueries} from './structure.mjs';
import {readLayoutIndex} from './layout-bindings.mjs';

export function createReader(document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('STRUCTURE_OBJECT_REQUIRED');
  const graph = admitStoredStructure(document.structure);
  const structure = structureQueries(graph);
  let index;
  function getAppearance(id) {
    if (!index) {
      index = readLayoutIndex(document.appearance, graph);
      document = undefined;
    }
    const value = index.get(id);
    return value && structuredClone(value);
  }
  return Object.freeze({
    structure,
    appearance: Object.freeze({get: getAppearance}),
    objects: Object.freeze({get(id) {
      const row = structure.get(id);
      return row && {structure: row, appearance: getAppearance(id)};
    }}),
  });
}
