import {createEditor as mountEditor, createViewer as mountViewer} from './three-viewer.mjs';
import {compileBlueprint, sourceRow} from './blueprint.mjs';
import {artwork, authored, scale} from './blueprint-layout.mjs';
import {editorOperations, query, runtimePatch, runtimeUpdates} from './blueprint-operations.mjs';
import {readAppearance} from './blueprint-reader.mjs';
import {createSpatial} from './spatial.mjs';

const design = (pair) => pair.map((n) => n * scale);
const metres = (pair) => pair?.map((n) => n / scale);
const pose = (value) => value && {...value, center: design(value.center)};
const world = (value) => value && {...value, center: metres(value.center)};
function options(input = {}) {
  const result = {...input};
  if (input.camera?.initial) result.camera = {...input.camera, initial: pose(input.camera.initial)};
  for (const key of ['useAppearanceForHit', 'canSelectNonInteractive']) {
    if (typeof input[key] === 'function') result[key] = (row) => input[key](sourceRow(row));
  }
  if (input.resolveMoveOrigin) result.resolveMoveOrigin = (point) => artwork(input.resolveMoveOrigin(authored(point)));
  if (input.resolveMoveDelta) result.resolveMoveDelta = (delta) => artwork(input.resolveMoveDelta(authored(delta)));
  if (input.edgePan) result.edgePan = {...input.edgePan, speed: input.edgePan.speed * scale};
  if (input.canSelectDecoration) result.canSelectDecoration = (row) => input.canSelectDecoration(sourceRow(row));
  const controls = input.transformControls;
  if (controls && typeof controls === 'object') {
    result.transformControls = {...controls};
    for (const key of ['canResize', 'canRotate'])
      if (controls[key]) result.transformControls[key] = (row) => controls[key](sourceRow(row));
  }
  return result;
}
function shared(handle) {
  const {camera, selection, transformControls} = handle;
  return {
    structure: Object.freeze({...handle.structure, get: (id) => sourceRow(handle.structure.get(id))}),
    appearance: Object.freeze({get: (id) => readAppearance(handle.appearance.get(id), handle.structure.get(id))}),
    selection: Object.freeze({...selection, getBounds: (id) => authored(selection.getBounds(id))}),
    camera: Object.freeze({
      ...camera,
      toWorld: (p) => metres(camera.toWorld(p)),
      toScreen: (p) => camera.toScreen(design(p)),
      getState: () => world(camera.getState()),
      setState: (p, opts) => camera.setState(pose(p), opts),
    }),
    ...(transformControls && {
      transformControls: Object.freeze({
        ...transformControls,
        getBounds: (id) => authored(transformControls.getBounds(id)),
      }),
    }),
    on(type, fn) {
      if (type === 'camerasettled')
        return handle.on(type, (e) => fn({...e, camera: world(e.camera), worldBounds: metres(e.worldBounds)}));
      if (['hover', 'gesture', 'tooltip'].includes(type))
        return handle.on(type, (e) => fn({...e, world: authored(e.world)}));
      return handle.on(type, fn);
    },
  };
}
export function createViewer(host, input) {
  const doc = compileBlueprint(input);
  const {structure, appearance, georeference} = input;
  const source = new Map(structure.map((row) => [row.id, row]));
  const viewer = mountViewer(host, {...options(input), ...doc});
  const read = (id) => viewer.structure.get(id);
  return Object.freeze({
    ...viewer,
    ...shared(viewer),
    spatial: createSpatial(
      () => ({structure, appearance, georeference}),
      (id) => source.get(id)
    ),
    objects: Object.freeze({
      get: (id) => query(viewer.objects.get(id)),
      update: (id, patch) => viewer.objects.updateMany(runtimeUpdates([id], patch, read)),
      updateMany(items, patch) {
        if (patch && !Object.hasOwn(patch, 'layout')) {
          return viewer.objects.updateMany(items, runtimePatch(patch));
        }
        return viewer.objects.updateMany(runtimeUpdates(items, patch, read));
      },
    }),
  });
}
export function createEditor(host, input, settings) {
  return mountEditor(host, compileBlueprint(input), options(settings), presentEditor);
}
function presentEditor(handle, session) {
  const result = {...handle, ...shared(handle), ...editorOperations(handle, session)};
  Object.defineProperty(result, 'stateId', {enumerable: true, get: () => handle.stateId});
  return Object.freeze(result);
}
