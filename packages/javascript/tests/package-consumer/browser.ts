import {createViewer} from '@conalog/patch-map';
import type {StoredDocument, ViewerEvents} from '@conalog/patch-map';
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
    if (savedPanel?.kind !== 'object' || savedPanel.placement?.x !== 200 || savedLabel?.kind !== 'text' || savedLabel.text !== 'ON') {
      throw new Error('Snapshot omitted accepted geometry or text before the first frame');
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
  host.dataset.result = 'passed';
}

await run();
