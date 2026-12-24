import {projectGridVacancyRecords} from '../src/editor.mjs';

export function projectGridVacancies(document, id) {
  const rows = new Map(document.structure.map(row => [row.id, row]));
  const layers = new Map(document.appearance.layoutView.scene.map(layer => [layer.ref, layer]));
  const records = {get: (at, key) => (at === 'row' ? rows : layers).get(key)};
  const {row, layer} = projectGridVacancyRecords(records, id);
  if (row === records.get('row', id)) return document;
  const scene = document.appearance.layoutView.scene.map(entry => entry.ref === id ? layer : entry);
  if (!records.get('layer', id)) scene.push(layer);
  return {...document, structure: document.structure.map(entry => entry.id === id ? row : entry),
    appearance: {...document.appearance, layoutView: {scene}}};
}
