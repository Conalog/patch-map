import {admitStoredStructure, structureQueries} from './structure.mjs';
import {compileStoredAppearance} from './stored-appearance.mjs';

// Resolve a detached layout without creating a renderer or an editing session.
export function createLayoutReader(data) {
  const graph = admitStoredStructure(structuredClone(data.structure));
  const index = new Map();
  compileStoredAppearance(data.appearance, graph, 'layoutView', undefined, index);
  return Object.freeze({
    structure: structureQueries(graph),
    appearance: Object.freeze({get(id) {
      const value = index.get(id);
      return value && structuredClone(value);
    }}),
  });
}
