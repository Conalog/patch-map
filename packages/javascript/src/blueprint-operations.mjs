import {artwork, authored, layoutOf, layoutPatch} from './blueprint-layout.mjs';
import {compileBlueprint, compileRow, compileLayer, sourceRow, sourceLayer, sourceDocument} from './blueprint.mjs';
import {readAppearance} from './blueprint-reader.mjs';
import {applyGeometryPatch} from './editor-patch.mjs';
import {createSpatial, validateGeoreference} from './spatial.mjs';

export function query(value) {
  if (!value) return;
  const row = value.structure;
  return {structure: sourceRow(row), layout: layoutOf(row), appearance: readAppearance(value.appearance, row)};
}

function validatePatch(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    ['placement', 'bounds', 'pointAnchor', 'geometry', 'box'].some((key) => Object.hasOwn(input, key))
  )
    throw Error('INVALID_OBJECT_PATCH');
}
export function runtimePatch(input) {
  validatePatch(input);
  return artwork(input);
}
function update(input, id, rows, read) {
  validatePatch(input);
  const {layout, ...fields} = input;
  if (fields.gap && Object.values(fields.gap).some((v) => v !== null && !(v >= 0))) throw Error('INVALID_GRID_GAP');
  if ('attributes' in fields && read(id)?.role === 'annotation') throw Error('INVALID_ANNOTATION');
  const patch = artwork(fields);
  // A later rotation in this batch must use the resized grid's centre.
  if (Object.hasOwn(patch, 'gap') || Object.hasOwn(patch, 'cellBounds')) {
    const dimensions = {};
    if (Object.hasOwn(patch, 'gap')) dimensions.gap = patch.gap;
    if (Object.hasOwn(patch, 'cellBounds')) dimensions.cellBounds = patch.cellBounds;
    rows.set(id, applyGeometryPatch(rows.get(id) ?? read(id), dimensions));
  }
  if (layout !== undefined) {
    const row = rows.get(id) ?? read(id);
    const next = layoutPatch(row, layout);
    rows.set(id, {...row, ...next});
    Object.assign(patch, next);
  }
  return patch;
}

export function runtimeUpdates(updates, patch, read) {
  const rows = new Map();
  return updates.map((item) => {
    if (patch !== undefined) return {objectId: item, ...update(patch, item, rows, read)};
    const {objectId, ...input} = item;
    return {objectId, ...update(input, objectId, rows, read)};
  });
}

function edits(operations, records) {
  const rows = new Map(),
    layers = new Map(),
    definitions = Object.create(null);
  const get = (id) => rows.get(id) ?? records.get('row', id);
  const layer = (id) => layers.get(id) ?? records.get('layer', id);
  const collect = (l) => {
    if (l?.definition && !Object.hasOwn(definitions, l.definition))
      definitions[l.definition] = records.get('definition', l.definition);
    return definitions;
  };
  for (const op of operations) {
    if (!['insert', 'set'].includes(op.type)) continue;
    if (op.at === 'layer') layers.set(op.key, op.value);
    if (op.at === 'definition') definitions[op.key] = op.value;
  }
  return operations.map((op) => {
    if (op.at === 'registration' || ['move', 'transform-grid', 'transform-object', 'transform-path'].includes(op.type))
      throw Error('EDITOR_INVALID_OPERATION');
    if (op.type === 'update') return {...op, patch: update(op.patch, op.id, rows, get)};
    if (op.type === 'set-tree')
      return {...op, options: op.options && {...op.options, defaultNode: artwork(op.options.defaultNode)}};
    if (op.type === 'set-connection-links' && op.draftStyle) return {...op, draftStyle: artwork(op.draftStyle)};
    if (op.type !== 'insert' && op.type !== 'set') return op;
    const {at, key, value} = op;
    if (at === 'row') {
      const l = layer(key);
      const row = compileRow(value, l, collect(l));
      rows.set(key, row);
      return {...op, value: row};
    }
    if (at === 'layer') return {...op, value: compileLayer(value)};
    if (at === 'definition' || at === 'treeNode') return {...op, value: artwork(value)};
    return op;
  });
}

export function editorOperations(editor, session = editor) {
  const {records, preview} = editor;
  const getRow = (id) => records.get('row', id);
  function read(at, key) {
    const value = records.get(at, key);
    if (!value) return value;
    if (at === 'row') return sourceRow(value);
    if (at === 'layer')
      return sourceLayer(
        value,
        getRow(key),
        value.definition ? {[value.definition]: records.get('definition', value.definition)} : {}
      );
    if (at === 'definition' || at === 'treeNode') return authored(value);
    return value;
  }
  function transaction(input, options) {
    if (Array.isArray(input)) return editor.transaction(edits(input, records), options);
    return editor.transaction(input?.edits ? {...input, edits: edits(input.edits, records)} : input, options);
  }
  function snapshot(options) {
    const result = sourceDocument(editor.export(options));
    if (options?.compactAppearance !== true) return result;
    // Compaction only rewrites appearance. Internal frames and units have
    // different byte costs from the authored representation.
    const original = sourceDocument(editor.export({...options, compactAppearance: false}));
    const encoder = new TextEncoder();
    const bytes = (doc) => encoder.encode(JSON.stringify(doc.appearance)).byteLength;
    return bytes(result) < bytes(original) ? result : original;
  }
  const registration = () => ({georeference: records.get('registration', 'value')});
  const spatial = createSpatial(
    registration,
    (id) => read('row', id),
    (options) => {
      // Read the committed session once. Plain export never clones or resolves paint.
      const reference = registration();
      const doc = session.document;
      if (!doc) throw Error('DISPOSED');
      if (options?.includeAppearance) return sourceDocument(doc);
      return {...reference, structure: doc.structure.map(sourceRow)};
    }
  );
  function previewLayer(layer) {
    return Object.freeze({...layer, updateMany: (updates) => layer.updateMany(artwork(updates))});
  }
  return {
    export: snapshot,
    transaction,
    spatial: Object.freeze({
      ...spatial,
      setGeoreference(value) {
        if (value === undefined) throw Error('INVALID_GEOREFERENCE');
        validateGeoreference(value);
        return editor.transaction([{type: 'set', at: 'registration', key: 'value', value}]);
      },
    }),
    records: Object.freeze({
      ...records,
      get: read,
      treeOptions() {
        const options = records.treeOptions();
        return options && {...options, defaultNode: authored(options.defaultNode)};
      },
    }),
    onChange(fn) {
      return editor.onChange((event) =>
        fn({
          ...event,
          records: event.records.map((record) => (record.at === 'registration' ? {at: 'georeference'} : record)),
        })
      );
    },
    fragments: Object.freeze({
      capture: (ids) => sourceDocument(editor.fragments.capture(ids)),
      remap(fragment, mappings) {
        return sourceDocument(editor.fragments.remap(compileBlueprintFragment(fragment), mappings));
      },
    }),
    preview: Object.freeze({
      ...previewLayer(preview),
      get: (id) => query(preview.get(id)),
      create: () => previewLayer(preview.create()),
      setConnectionLinks: (id, links, style) => preview.setConnectionLinks(id, links, artwork(style)),
      transform: (updates) =>
        preview.transform(
          updates.map(({objectId: id, layout}) => {
            const row = getRow(id);
            return {id, type: row.kind === 'grid' ? 'transform-grid' : 'transform-object', ...layoutPatch(row, layout)};
          })
        ),
    }),
    objects: Object.freeze({
      get: (id) => query(editor.objects.get(id)),
      update: (id, patch) => transaction([{type: 'update', id, patch}]),
      updateMany: (items, patch) =>
        transaction(
          items.map((item) => {
            if (patch !== undefined) return {type: 'update', id: item, patch};
            const {objectId: id, ...fields} = item;
            return {type: 'update', id, patch: fields};
          })
        ),
    }),
  };
}

function compileBlueprintFragment(fragment) {
  const {structure, appearance} = compileBlueprint(fragment);
  return {structure, appearance};
}
