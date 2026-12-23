// Legacy names have one canonical destination in the v1 structure record.
export function blueprintLabel(record) {
  const attrs = record.attrs ?? {};
  const label = record.label !== undefined ? record.label
    : attrs.label !== undefined ? attrs.label
    : typeof attrs.name === 'string' ? attrs.name : attrs.metadata?.label;
  if (label !== undefined && typeof label !== 'string')
    throw new TypeError(`Blueprint ${record.id}.label: expected a string`);
  return label === undefined ? {} : {label};
}

// Keep metadata.name independent from the Pixi display object's name.
export function splitBlueprintAttributes(input) {
  const {metadata, ...attrs} = input ?? {};
  if (typeof attrs.name === 'string') delete attrs.name;
  return {metadata, attrs};
}
