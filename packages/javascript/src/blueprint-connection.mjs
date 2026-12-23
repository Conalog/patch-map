import {splitBlueprintAttributes} from './blueprint-label.mjs';

export function blueprintConnectionFields(input) {
  const {metadata, attrs} = splitBlueprintAttributes(input);
  const fields = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {};
  const attributes = {...fields, ...attrs};
  for (const key of ['x','y','angle','rotation','scaleX','scaleY','zIndex','alpha','label']) delete attributes[key];
  const parent = attributes.parent;
  if (attributes.display === 'string') {
    delete attributes.color;
    delete attributes.parent;
  }
  return {attributes, parent};
}

export function blueprintLinks(links = []) {
  function endpointId(endpoint) {
    const id = typeof endpoint === 'string' ? endpoint : endpoint?.id;
    return typeof id === 'string' ? id : undefined;
  }
  const unique = [];
  const targetsBySource = new Map();
  for (const link of links) {
    const source = endpointId(link?.source), target = endpointId(link?.target);
    if (source !== undefined && target !== undefined) {
      let targets = targetsBySource.get(source);
      if (!targets) targetsBySource.set(source, targets = new Set());
      if (targets.has(target)) continue;
      targets.add(target);
    }
    unique.push({source, target});
  }
  return unique;
}

export function isLegacySingletonString(links, attributes, isCell) {
  if (attributes.display !== 'string' || links?.length !== 1) return false;
  const link = links[0];
  return link != null && link.source === link.target && isCell(link.source);
}
