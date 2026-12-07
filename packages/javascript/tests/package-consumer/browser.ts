import {createEditor, createViewer} from '@conalog/patch-map';
import type {EditorOperation, ElementDefinition, StoredDocument, ViewerEvents} from '@conalog/patch-map';
import {convertBlueprint} from '@conalog/patch-map/convert';

const iconNames = ['device', 'loading', 'object', 'warning', 'wifi', 'cloud_alert', 'inverter_frame'];

function imageUrl(name: string) {
  const [entry] = convertBlueprint([{id: name, type: 'image', source: name}]).appearance.layoutView.scene;
  const element = entry && 'elements' in entry ? entry.elements?.[0] : undefined;
  if (element?.kind !== 'image') throw new Error(`Missing file-service image ${name}`);
  return element.asset;
}

const document = {
  structure: [
    {kind: 'object', id: 'panel', placement: {x: 0, y: 0}, bounds: {width: 12, height: 24}},
    {kind: 'polyline', id: 'guide', points: [[0, 2], [12, 2]]},
  ],
  appearance: {
    palette: {primary: {base: '#bbbbbb'}},
    layoutView: {scene: [{ref: 'panel', elements: [
      {kind: 'rect', id: 'body', fill: {token:'primary.base'}},
      ...iconNames.map(name =>
        ({kind: 'image' as const, id: name, asset: imageUrl(name)})),
      {kind: 'image', id: 'dynamic', asset: imageUrl('device'), tint: {token:'primary.base'}},
      {kind: 'text', id: 'label', text: '', alpha: 1, align: 'left-top', font: {weight: 400},
        frame: {width: '75%', height: 'auto', inset: {x: 1, y: 2}}, wrap: 'word'},
    ]}, {ref: 'guide', kind: 'line', color: '#112233'}]},
  },
} as const satisfies StoredDocument;

function documentValue(value: unknown) {
  return JSON.stringify(value, (_, field: unknown) => field && typeof field === 'object' && !Array.isArray(field)
    ? Object.fromEntries(Object.keys(field).sort().map(key => [key, (field as Record<string, unknown>)[key]])) : field);
}

async function verifySnapshotRoundTrip(host: HTMLElement) {
  const panels = Array.from({length: 12}, (_, index) => ({kind: 'object' as const, id: 'board-' + index,
    placement: {x: index * 66, y: 0}, bounds: {width: 60, height: 52}}));
  const elements = (index: number): ElementDefinition[] => [
    {id: 'card', kind: 'rect', fill: {token: 'accent'}, radius: 4, border: {width: 2, color: '#3355aa'}},
    {id: 'caption', kind: 'text', text: 'Board ' + index, font: {size: 18 + (index % 2) * 4},
      frame: {width: '100%', height: 22, inset: {top: 3, left: 4}}},
    {id: 'icon', kind: 'image', asset: index % 2 ? 'device' : 'wifi', frame: {width: 20, height: 24, y: 24}},
  ];
  const source: StoredDocument = {
    structure: [...panels, {kind: 'connection', id: 'wire', links: [{source: panels[0].id, target: panels[1].id}]}],
    appearance: {
      palette: {accent: '#dbdfff'}, assets: {device: {source: imageUrl('device')}, wifi: {source: imageUrl('wifi')}},
      layoutView: {scene: [...panels.map(({id}, index) => ({ref: id, elements: elements(index)})),
        {ref: 'wire', kind: 'line', width: 2, color: '#223366'}]},
      treeView: {roots: panels.map(({id}) => id), defaultNode: {size: {width: 60, height: 52}, elements: elements(0)}},
    },
  };
  const options = {compactAppearance: true};
  const first = createViewer(host, {...source, backend: 'webgl2'});
  let stored: StoredDocument;
  let expected: string[];
  try {
    await first.ready;
    first.objects.updateMany([
      {objectId: 'board-0', placement: {y: 12}, elements: {update: [{id: 'caption', text: 'Edited'}]}},
      {objectId: 'board-4', visible: false},
      {objectId: 'wire', style: {color: '#662233'}},
    ]);
    first.selection.set(['board-0']);
    stored = JSON.parse(JSON.stringify(first.snapshot(options))) as StoredDocument;
    expected = stored.structure.map(({id}) => documentValue(first.objects.get(id)));
    if (JSON.stringify(stored).length >= JSON.stringify(first.snapshot()).length || !stored.appearance.definitions) {
      throw new Error('Snapshot did not compact repeated mixed appearances');
    }
  } finally {
    first.dispose();
  }

  const reopened = createViewer(host, {...stored, backend: 'webgl2'});
  try {
    await reopened.ready;
    const reopenedObjects = stored.structure.map(({id}) => documentValue(reopened.objects.get(id)));
    if (reopenedObjects.some((value, index) => value !== expected[index]) ||
        JSON.stringify(reopened.snapshot(options)) !== JSON.stringify(stored)) {
      throw new Error('Reopened snapshot changed an object or produced a different saved document');
    }
    if (reopened.selection.get().length) throw new Error('Snapshot carried over the previous viewer selection');
    const neighbor = documentValue(reopened.objects.get('board-1'));
    reopened.objects.update('board-0', {elements: {update: [{id: 'caption', text: 'Edited again'}]}});
    if (documentValue(reopened.objects.get('board-1')) !== neighbor) {
      throw new Error('Editing one object changed its neighbor after reopening the snapshot');
    }
  } finally {
    reopened.dispose();
  }
}

async function verifyEditor(host: HTMLElement) {
  const editor = createEditor(document);
  const move: EditorOperation = {type: 'move', id: 'panel', x: 24, y: 12};
  if (!editor.transaction([move]) || !editor.undo() || !editor.redo()) {
    throw new Error('Unexpected history behavior from installed editor');
  }
  const viewer = createViewer(host, {...editor.exportDocument(), backend: 'webgl2'});
  try {
    await viewer.ready;
    const panel = viewer.structure.get('panel');
    if (panel?.kind !== 'object' || panel.placement?.x !== 24 || panel.placement.y !== 12) {
      throw new Error('Installed viewer did not open the document from the root editor export');
    }
  } finally {
    viewer.dispose();
  }
}

async function verifyInlineGridSnapshot(host: HTMLElement) {
  const elements: ElementDefinition[] = [{kind: 'rect', id: 'body', fill: '#123456'}];
  const source: StoredDocument = {
    structure: [{kind: 'grid', id: 'g', rows: 1, columns: 2, placement: {x: 0, y: 0}, cellBounds: {width: 20, height: 20}}],
    appearance: {layoutView: {scene: [{ref: 'g', elements, visible: false}]}},
  };
  const owner = createViewer(host, {...source, backend: 'webgl2'});
  let saved: StoredDocument[];
  try {
    await owner.ready;
    owner.objects.update('g.0.1', {visible: true});
    const plain = owner.snapshot();
    const compressed = owner.snapshot({compactAppearance: true});
    const expected = {layoutView: {scene: [{ref: 'g', elements, cellOverrides: [{cell: [0, 0], visible: false}]}]}};
    if (documentValue(plain.appearance) !== documentValue(expected) ||
        documentValue(owner.snapshot({compactAppearance: false})) !== documentValue(plain)) {
      throw new Error('Plain snapshot did not keep the hidden grid inline');
    }
    if (JSON.stringify(compressed) !== JSON.stringify(plain)) {
      throw new Error('Compaction replaced the smaller inline grid');
    }
    saved = [plain, compressed];
  } finally {
    owner.dispose();
  }
  for (const document of saved) {
    const reopened = createViewer(host, {...document, backend: 'webgl2'});
    try {
      await reopened.ready;
      if (reopened.objects.get('g.0.0')?.appearance?.visible !== false ||
          reopened.objects.get('g.0.1')?.appearance?.visible !== true) {
        throw new Error('Snapshot did not preserve cell visibility after reopening');
      }
    } finally {
      reopened.dispose();
    }
  }
}

async function verifyIframeSnapshot(host: HTMLElement) {
  const source: StoredDocument = {
    structure: [{kind: 'object', id: 'iframe-object', placement: {x: 0, y: 0}, bounds: {width: 20, height: 20}}],
    appearance: {layoutView: {scene: [{ref: 'iframe-object', elements: [{kind: 'rect', id: 'body', fill: '#123456'}]}]}},
    metadata: {labels: ['roof', {name: 'east'}]},
  };
  const frame = window.document.createElement('iframe');
  frame.hidden = true;
  window.document.body.append(frame);
  try {
    const realm = frame.contentWindow as (Window & typeof globalThis) | null;
    if (!realm) throw new Error('Missing iframe realm');
    const input = realm.JSON.parse(JSON.stringify(source)) as StoredDocument;
    const viewer = createViewer(host, {...input, backend: 'webgl2',
      metadata: {...input.metadata, createdAt: new realm.Date(0), note: undefined}});
    const expected = {...source, metadata: {...source.metadata, createdAt: '1970-01-01T00:00:00.000Z'}};
    try {
      await viewer.ready;
      for (const compactAppearance of [false, true]) {
        if (documentValue(viewer.snapshot({compactAppearance})) !== documentValue(expected)) {
          throw new Error('Snapshot changed a document parsed in an iframe');
        }
      }
    } finally {
      viewer.dispose();
    }
  } finally {
    frame.remove();
  }
}

async function run() {
  const host = window.document.querySelector<HTMLElement>('#map');
  if (!host) throw new Error('Missing host');
  try {
    createViewer(host, {...document, selectionOutlineColor: {token: 'primary.missing'}});
    throw new Error('Unknown selection outline token was accepted');
  } catch (error) {
    if (!(error instanceof Error) || error.message !==
        'UNKNOWN_COLOR_TOKEN:options.selectionOutlineColor:primary.missing') throw error;
  }
  const viewer = createViewer(host, {...document, palette: {primary:{base:'#228833'}}, backend: 'webgl2',
    selectionOutlineColor: {token: 'primary.base'}, camera: {animate: false}, ariaLabel: 'Test map'});
  try {
    let revision = 0;
    let selected: readonly string[] = [];
    const stop = viewer.on('objectschange', event => { revision = event.revision; });
    viewer.on('selectionchange', event => { selected = event.selected; });
    viewer.objects.update('panel', {elements: {update: [
      {id:'body',fill:'#228833'},
      {id:'label',text:'ON',alpha:.5,align:'right-bottom',font:{weight:700},fill:{token:'primary.base'},
        frame:{inset:{x:null, y:3, bottom:2}}},
      {id:'dynamic',asset:imageUrl('wifi'),tint:{token:'primary.base'}},
    ]}});
    viewer.objects.updateMany(['panel'], {elements:{update: [{id:'label',alpha:0}]}});
    viewer.objects.updateMany([
      {objectId:'panel',placement:{x: 200},elements:{update: [{id:'label',alpha:null,font:{weight:null}}]}},
      {objectId:'guide',style:{color:{token:'primary.base'}}},
    ]);
    const saved = JSON.parse(JSON.stringify(viewer.snapshot({compactAppearance: true}))) as StoredDocument;
    const savedPanel = saved.structure.find(row => row.id === 'panel');
    const savedRow = saved.appearance.layoutView?.scene.find(row => row.ref === 'panel');
    const savedLabel = savedRow && 'elements' in savedRow ? savedRow.elements?.find(element => element.id === 'label') : undefined;
    const savedBody = savedRow && 'elements' in savedRow ? savedRow.elements?.find(element => element.id === 'body') : undefined;
    if (savedPanel?.kind !== 'object' || savedPanel.placement?.x !== 200 || savedLabel?.kind !== 'text' || savedLabel.text !== 'ON') {
      throw new Error('Snapshot omitted accepted geometry or text before the first frame');
    }
    if (savedBody?.kind !== 'rect' || savedBody.fill !== '#228833') {
      throw new Error('Snapshot did not retain the explicitly assigned palette color');
    }
    stop();
    await viewer.ready;
    const [font] = await window.document.fonts.load('600 64px "PatchMap Fira Code"', 'ON');
    if (font?.status !== 'loaded') throw new Error('Default font must be loaded on the first frame');
    const pose = viewer.camera.getState();
    const appearance = viewer.objects.get('panel')?.appearance;
    const body = appearance?.kind === 'elements' ? appearance.elements[0] : undefined;
    const label = appearance?.kind === 'elements' ? appearance.elements.find(element => element.id === 'label') : undefined;
    const guide = viewer.objects.get('guide')?.appearance;
    if (!pose || !host.querySelector('canvas[aria-label="Test map"]') ||
        revision !== 3 || body?.kind !== 'rect' || body.fill !== '#228833' ||
        label?.kind !== 'text' || label.align !== 'right-bottom' || label.font?.weight !== 400 || label.fill !== '#228833' ||
        guide?.kind !== 'polyline' || guide.style.color !== '#228833') {
      throw new Error('Unexpected state from installed viewer');
    }

    viewer.objects.update('panel', {elements: {add: [{id: 'runtime-note', kind: 'text', text: 'Inspect'}]}});
    const added = viewer.objects.get('panel')?.appearance;
    if (added?.kind !== 'elements' || added.elements.at(-1)?.id !== 'runtime-note') {
      throw new Error('Added element is missing from the installed viewer');
    }
    viewer.objects.update('panel', {elements: {move: [{id: 'runtime-note', before: 'body'}]}});
    const reordered = viewer.objects.get('panel')?.appearance;
    if (reordered?.kind !== 'elements' || reordered.elements[0]?.id !== 'runtime-note') {
      throw new Error('Installed viewer did not move the element before the anchor');
    }
    viewer.objects.updateMany(['panel'], {elements: {remove: ['runtime-note']}});
    const removed = viewer.objects.get('panel')?.appearance;
    if (removed?.kind !== 'elements' || removed.elements.some(element => element.id === 'runtime-note')) {
      throw new Error('Removed element remains in the installed viewer');
    }

    if (!viewer.selection.canSelect('panel') || viewer.selection.canSelect('missing')) {
      throw new Error('Unexpected selection eligibility from installed viewer');
    }
    viewer.interaction.configure({
      resolveGesture: ({modifiers, drag}) => modifiers.shift ? {drag: 'box', operation: 'add'} : {drag},
    });
    viewer.interaction.configure({resolveGesture: null});
    const listenerFailure = new Error('test listener failed');
    const observerFailures: unknown[] = [];
    viewer.on('listenererror', ({event, error}) => {
      if (event === 'selectionchange') observerFailures.push(error);
    });
    viewer.on('selectionchange', () => { throw listenerFailure; });
    if (!viewer.selection.set(['panel']) || observerFailures[0] !== listenerFailure) {
      throw new Error('Expected a successful selection and a reported listener failure');
    }
    const focus = viewer.camera.fit(selected);
    if (selected[0] !== 'panel' || focus.status !== 'applied') throw new Error('Selection fit failed');
    const raw = await viewer.camera.rotateTo(710, {animate: false}).finished;
    if (raw.status !== 'completed' || raw.angle !== 710) throw new Error('Raw rotation lost full turns');
    const settled = new Promise<ViewerEvents['camerasettled']>(resolve => {
      const unsubscribe = viewer.on('camerasettled', event => {
        if (event.camera.rotation === 10) {
          unsubscribe();
          resolve(event);
        }
      });
    });
    const rotation = await viewer.camera.rotateTo(10, {path: 'clockwise', animate: false}).finished;
    if (rotation.status !== 'completed' || rotation.angle !== 10) throw new Error('Directed rotation did not normalize');
    const {worldBounds} = await settled;
    if (worldBounds.length !== 4 || !worldBounds.every(Number.isFinite)) throw new Error('Missing world-space camera bounds');
  } finally {
    viewer.dispose();
  }
  if (host.querySelector('canvas')) throw new Error('Disposal left the canvas attached');
  await verifySnapshotRoundTrip(host);
  await verifyEditor(host);
  await verifyInlineGridSnapshot(host);
  await verifyIframeSnapshot(host);
  host.dataset.result = 'passed';
}

await run();
