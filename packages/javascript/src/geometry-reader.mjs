export const runtimeReaders = new WeakMap();

// The renderer reads live records. Public and diagnostic queries return copies.
function readers(core) {
  const runtime = runtimeReaders.get(core);
  if (!runtime) throw new Error('DISPOSED');
  return runtime;
}

export function readObjectGeometry(core, id) {
  return readers(core).geometry(id);
}

export function readPaintEntries(core) {
  return readers(core).paintEntries();
}

export function readObjectBinding(core, id) {
  return readers(core).binding(id);
}

export function readElementValues(core, id) {
  return readers(core).elements(id);
}

export function readElementMembership(core, id) {
  return readers(core).membership(id);
}
