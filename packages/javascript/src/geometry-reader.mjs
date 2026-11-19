export const geometryReaders = new WeakMap();

// Renderer-only accessor. Public object snapshots include detached attributes.
export function readObjectGeometry(core, id) {
  const read = geometryReaders.get(core);
  if (!read) throw new Error('DISPOSED');
  return read(id);
}
