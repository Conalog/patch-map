import {createEditor, createViewer} from '@conalog/patch-map';
import type {Edit, HistoryCommand, CommandTransaction, HistoryChange, ElementDefinition, PatchMapData, ViewerEvents} from '@conalog/patch-map';
const iconNames = ['circle', 'square', 'triangle'];
const imageUrl = (name: string) => 'https://images.example/' + name + '.svg';

const document = {
  georeference: {origin: [127,37], bearing: 0},
  structure: [
    {kind: 'entity', id: 'tile', geometry: {kind: 'rect', x: 0, y: 0, width: 0.5, height: 1}},
    {kind: 'annotation', id: 'guide', geometry: {kind:'path',points:[[0, 0.05], [0.5, 0.05]]}},
  ],
  appearance: {
    palette: {primary: {base: '#bbbbbb'}},
    layoutView: {scene: [{ref: 'tile', elements: [
      {kind: 'rect', id: 'body', heightFraction:0.75, fill: {token:'primary.base'}},
      ...iconNames.map(name =>
        ({kind: 'image' as const, id: name, asset: imageUrl(name)})),
      {kind: 'image', id: 'dynamic', asset: imageUrl('circle'), tint: {token:'primary.base'}},
      {kind: 'text', id: 'label', text: '', alpha: 1, align: 'left-top', font: {weight: 400},
        frame: {width: '75%', height: 'auto', inset: {x: 0.025, y: 0.05}}, wrap: 'word'},
    ]}, {ref: 'guide', kind: 'line', color: '#112233'}]},
  },
} as const satisfies PatchMapData;

function documentValue(value: unknown) {
  return JSON.stringify(value, (_, field: unknown) => field && typeof field === 'object' && !Array.isArray(field)
    ? Object.fromEntries(Object.keys(field).sort().map(key => [key, (field as Record<string, unknown>)[key]])) : field);
}

async function verifyHistoryContract(host: HTMLElement) {
  const editor = createEditor(host, document, {
    backend: 'webgl2', pointerSelectionHistory: gesture => gesture === 'box' ? 'box-selection' : false,
  });
  await editor.ready;
  let privateValue = 0;
  const command: HistoryCommand = {execute() { privateValue = 1; }, undo() { privateValue = 0; }};
  const events: HistoryChange[] = [];
  const stop = editor.onHistoryChange(change => events.push(change));
  const initial = editor.stateId;
  const transaction: CommandTransaction = {commands: [command], selectionBefore: [], historyId: 'host'};
  if (!editor.transaction(transaction) || privateValue !== 1 || editor.stateId !== initial) {
    throw new Error('Command-only history changed the drawing or skipped the command');
  }
  if (!editor.undo() || Number(privateValue) !== 0 || !editor.redo() || Number(privateValue) !== 1) {
    throw new Error('Command-only undo/redo did not restore private state');
  }
  if (events.map(event => event.origin).join() !== 'api,undo,redo' || events.some(event => event.merged)) {
    throw new Error('Unexpected committed history notifications');
  }
  stop();
  editor.dispose();
}

async function verifyExportRoundTrip(host: HTMLElement) {
  const tiles = Array.from({length: 12}, (_, index) => ({kind: 'entity' as const, id: 'board-' + index,
    geometry: {kind: 'rect' as const, x: index * 1.65, y: 0, width: 1.5, height: 1.3}}));
  const elements = (index: number): ElementDefinition[] => [
    {id: 'card', kind: 'rect', fill: {token: 'accent'}, radius: 0.1, border: {width: 0.05, color: '#3355aa'}},
    {id: 'caption', kind: 'text', text: 'Board ' + index, font: {size: 0.45 + (index % 2) * 0.1},
      frame: {width: '100%', height: 0.55, inset: {top: 0.075, left: 0.1}}},
    {id: 'icon', kind: 'image', asset: index % 2 ? 'circle' : 'square', frame: {width: 0.5, height: 0.6, y: 0.6}},
  ];
  const source: PatchMapData = {
    structure: [...tiles, {kind: 'connection', id: 'wire', links: [{source: tiles[0].id, target: tiles[1].id}]}],
    appearance: {
      palette: {accent: '#dbdfff'}, assets: {circle: {source: imageUrl('circle')}, square: {source: imageUrl('square')}},
      layoutView: {scene: [...tiles.map(({id}, index) => ({ref: id, elements: elements(index)})),
        {ref: 'wire', kind: 'line', width: 0.05, color: '#223366'}]},
      treeView: {roots: tiles.map(({id}) => id), defaultNode: {size: {width: 1.5, height: 1.3}, elements: elements(0)}},
    },
  };
  const editor = createEditor(host, source, {backend: 'webgl2'});
  let stored: PatchMapData;
  try {
    await editor.ready;
    editor.objects.update('board-0', {layout: {x: 1.125, y: 0.125}});
    const appearance = editor.appearance.get('board-0');
    if (appearance?.kind !== 'elements' || !appearance.interactive ||
        !appearance.elements.some(element => element.id === 'caption')) {
      throw new Error('Missing committed editor appearance');
    }
    const plain = editor.export();
    stored = JSON.parse(JSON.stringify(editor.export({compactAppearance: true, pruneUnusedAssets: true}))) as PatchMapData;
    if (JSON.stringify(stored).length >= JSON.stringify(plain).length ||
        documentValue(stored.structure) !== documentValue(plain.structure)) {
      throw new Error('Editor export did not produce a smaller equivalent document');
    }
  } finally {
    editor.dispose();
  }

  const reopened = createViewer(host, {...stored, backend: 'webgl2'});
  try {
    await reopened.ready;
    const first = reopened.objects.get('board-0');
    const second = reopened.objects.get('board-1');
    if (first?.structure.kind !== 'entity' || first.layout?.x !== 1.125 ||
        second?.appearance?.kind !== 'elements' ||
        second.appearance.elements.find(element => element.id === 'caption')?.kind !== 'text') {
      throw new Error('Viewer did not reopen the compact editor export');
    }
  } finally {
    reopened.dispose();
  }
}

async function verifyEditor(host: HTMLElement) {
  const editor = createEditor(host, document, {backend: 'webgl2', transformControls: true});
  try {
    const fragment = editor.fragments.capture(['tile']);
    const copy = editor.fragments.remap(fragment, {structureIds: {tile:'copy'}});
    if (copy.structure[0]?.id !== 'copy') throw Error('Installed editor fragment API missing');
    const initial = editor.export();
    if (documentValue(initial) !== documentValue(document) || 'replace' in editor || !editor.objects || 'snapshot' in editor) {
      throw new Error('Unexpected initial state or public editor API');
    }
    await editor.ready;
    if (!editor.transformControls) throw new Error('Installed editor did not mount transform controls');
    let rejected = false;
    try {
      editor.transaction([
        {type:'insert', at:'row', key:'bad', value:{...document.structure[0], id:'bad'}},
        {type:'insert', at:'layer', key:'bad', value:{ref:'bad', definition:'unknown'}},
      ]);
    } catch { rejected = true; }
    if (!rejected || editor.records.get('row','bad') || editor.undo() ||
        documentValue(editor.export()) !== documentValue(initial)) {
      throw Error('Invalid structural edit leaked into editor state or history');
    }
    const original = documentValue(editor.spatial.toGeoJSON());
    editor.preview.transform([{objectId:'tile',layout:{x:2}}]);
    if (documentValue(editor.spatial.toGeoJSON()) !== original) {
      throw Error('Preview changed the committed spatial snapshot');
    }
    editor.preview.resetTransforms(['tile']);
    const move: Edit = {type: 'update', id: 'tile', patch: {layout: {x: 0.75, y: 0.5}}};
    if (!editor.transaction([move]) || !editor.undo() || !editor.redo()) {
      throw new Error('Unexpected history behavior from installed editor');
    }
    const latest = editor.export().structure.find(row => row.id === 'tile');
    const displayed = editor.structure.get('tile');
    if (latest?.kind !== 'entity' || latest.geometry?.kind !== 'rect' || latest.geometry.x !== 0.75 ||
        displayed?.kind !== 'entity' || displayed.geometry?.kind !== 'rect' || displayed.geometry.x !== 0.75 ||
        original === documentValue(editor.spatial.toGeoJSON())) {
      throw new Error('Installed editor did not display and export its changes');
    }
    const updates: string[] = [];
    const unsubscribe = editor.onChange(change => {
      for (const record of change.records) updates.push(record.at);
    });
    if (!editor.spatial.setGeoreference(null) || editor.export().georeference !== null ||
        !editor.undo() || editor.export().georeference?.origin?.[0] !== 127 ||
        !editor.redo() || editor.export().georeference !== null ||
        updates.join() !== 'georeference,georeference,georeference') {
      throw new Error('Registration change missing from history');
    }
    unsubscribe();
  } finally {
    editor.dispose();
  }
}

async function verifyIframeExport(host: HTMLElement) {
  const owner = host.ownerDocument;
  const frame = owner.body.appendChild(owner.createElement('iframe'));
  frame.hidden = true;
  try {
    const realm = frame.contentWindow as (Window & typeof globalThis) | null;
    if (!realm) throw new Error('Missing iframe realm');
    const input = realm.JSON.parse(JSON.stringify(document)) as PatchMapData;
    const editor = createEditor(host, {...input, metadata: {createdAt: new realm.Date(0), note: undefined}}, {backend: 'webgl2'});
    try {
      await editor.ready;
      const expected = {...document, metadata: {createdAt: '1970-01-01T00:00:00.000Z'}};
      if (documentValue(editor.export()) !== documentValue(expected)) {
        throw new Error('Editor did not preserve a document parsed in an iframe');
      }
    } finally {
      editor.dispose();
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
    const initialGeoJSON = documentValue(viewer.spatial.toGeoJSON({includeAppearance:true}));
    let revision = 0;
    let selected: readonly string[] = [];
    const stop = viewer.on('objectschange', event => { revision = event.revision; });
    viewer.on('selectionchange', event => { selected = event.selected; });
    viewer.objects.update('tile', {elements: {update: [
      {id:'body',fill:'#228833'},
      {id:'label',text:'ON',alpha:.5,align:'right-bottom',font:{weight:700},fill:{token:'primary.base'},
        frame:{inset:{x:null, y:0.075, bottom:0.05}}},
      {id:'dynamic',asset:imageUrl('square'),tint:{token:'primary.base'}},
    ]}});
    viewer.objects.updateMany(['tile'], {elements:{update: [{id:'label',alpha:0}]}});
    viewer.objects.updateMany([
      {objectId:'tile',layout:{x: 5},elements:{update: [{id:'label',alpha:null,font:{weight:null}}]}},
      {objectId:'guide',style:{color:{token:'primary.base'}}},
    ]);
    const accepted = viewer.objects.get('tile');
    if (JSON.stringify(viewer.appearance.get('tile')) !== JSON.stringify(accepted?.appearance))
      throw Error('Viewer appearance does not reflect the current object');
    if ('snapshot' in viewer || accepted?.structure.kind !== 'entity' || accepted.layout?.x !== 5 ||
        documentValue(viewer.spatial.toGeoJSON({includeAppearance:true})) !== initialGeoJSON) {
      throw new Error('Unexpected Viewer API or missing accepted geometry before the first frame');
    }
    stop();
    await viewer.ready;
    const [font] = await window.document.fonts.load('400 64px "PatchMap Fira Code"', 'ON');
    if (font?.status !== 'loaded') throw new Error('Default font must be loaded on the first frame');
    const pose = viewer.camera.getState();
    const appearance = viewer.objects.get('tile')?.appearance;
    const body = appearance?.kind === 'elements' ? appearance.elements[0] : undefined;
    const label = appearance?.kind === 'elements' ? appearance.elements.find(element => element.id === 'label') : undefined;
    const guide = viewer.objects.get('guide')?.appearance;
    if (!pose || !host.querySelector('canvas[aria-label="Test map"]') ||
        revision !== 3 || body?.kind !== 'rect' || body.fill !== '#228833' || body.heightFraction !== 0.75 ||
        label?.kind !== 'text' || label.align !== 'right-bottom' || label.font?.weight !== 400 || label.fill !== '#228833' ||
        guide?.kind !== 'line' || guide.style.color !== '#228833') {
      throw new Error('Unexpected state from installed viewer ' + JSON.stringify({pose,body,label,guide,revision}));
    }

    viewer.objects.update('tile', {elements: {add: [{id: 'runtime-note', kind: 'text', text: 'Inspect'}]}});
    const added = viewer.objects.get('tile')?.appearance;
    if (added?.kind !== 'elements' || added.elements.at(-1)?.id !== 'runtime-note') {
      throw new Error('Added element is missing from the installed viewer');
    }
    viewer.objects.update('tile', {elements: {move: [{id: 'runtime-note', before: 'body'}]}});
    const reordered = viewer.objects.get('tile')?.appearance;
    if (reordered?.kind !== 'elements' || reordered.elements[0]?.id !== 'runtime-note') {
      throw new Error('Installed viewer did not move the element before the anchor');
    }
    viewer.objects.updateMany(['tile'], {elements: {remove: ['runtime-note']}});
    const removed = viewer.objects.get('tile')?.appearance;
    if (removed?.kind !== 'elements' || removed.elements.some(element => element.id === 'runtime-note')) {
      throw new Error('Removed element remains in the installed viewer');
    }

    if (!viewer.selection.canSelect('tile') || viewer.selection.canSelect('missing')) {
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
    if (!viewer.selection.set(['tile']) || observerFailures[0] !== listenerFailure) {
      throw new Error('Expected a successful selection and a reported listener failure');
    }
    const focus = viewer.camera.fit(selected);
    if (selected[0] !== 'tile' || focus.status !== 'applied') throw new Error('Selection fit failed');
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
  await verifyHistoryContract(host);
  await verifyExportRoundTrip(host);
  await verifyEditor(host);
  await verifyIframeExport(host);
  host.dataset.result = 'passed';
}

await run();
