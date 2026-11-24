// Legacy names have one canonical destination in the v1 structure record.
export function blueprintLabel(record) {
  const attrs = record.attrs ?? {};
  const label = record.label !== undefined ? record.label
    : attrs.label !== undefined ? attrs.label : attrs.metadata?.label;
  if (label !== undefined && typeof label !== 'string')
    throw new TypeError(`Blueprint ${record.id}.label: expected a string`);
  return label === undefined ? {} : {label};
}
