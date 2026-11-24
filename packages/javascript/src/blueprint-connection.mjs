export function blueprintConnectionAttributes(input) {
  const {metadata, ...attrs} = input ?? {};
  const fields = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {};
  const attributes = {...fields, ...attrs};
  for (const key of ['x','y','angle','rotation','scaleX','scaleY','zIndex','alpha','label']) delete attributes[key];
  return attributes;
}

export function isLegacySingletonString(links, attributes, isCell) {
  if (attributes.display !== 'string' || links?.length !== 1) return false;
  const link = links[0];
  return link != null && link.source === link.target && isCell(link.source);
}
