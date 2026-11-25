export function blueprintConnectionFields(input) {
  const {metadata, ...attrs} = input ?? {};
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

export function isLegacySingletonString(links, attributes, isCell) {
  if (attributes.display !== 'string' || links?.length !== 1) return false;
  const link = links[0];
  return link != null && link.source === link.target && isCell(link.source);
}
