import {createViewer} from '@conalog/patch-map';
import type {StoredDocument} from '@conalog/patch-map';

const document = {
  schemaVersion: 1,
  structure: [{kind: 'object', id: 'panel', placement: {x: 0, y: 0}, bounds: {width: 12, height: 24}}],
  appearance: {
    definitions: {panel: {elements: [
      {kind: 'rect', id: 'body', fill: '#bbbbbb'},
      {kind: 'text', id: 'label', text: {input: 'label'}, alpha: {input: 'fade'},
        frame: {width: '75%', height: 'auto'}, wrap: 'word'},
    ]}},
    layoutView: {scene: [{ref: 'panel', definition: 'panel'}]},
  },
} as const satisfies StoredDocument;

async function run() {
  const host = window.document.querySelector<HTMLElement>('#map');
  if (!host) throw new Error('Missing host');
  const viewer = createViewer(host, {document, backend: 'webgl2', camera: {animate: false}, ariaLabel: 'Test map'});
  try {
    const offAsset = viewer.on('assetchange', ({id, status}) => {
      if (viewer.assets.get(id) !== status) throw new Error('Unexpected asset state');
    });
    if (viewer.assets.get('unknown') !== undefined || viewer.assets.retry('unknown')) throw new Error('Unknown asset');
    offAsset();
    let revision = 0;
    let selected: readonly string[] = [];
    const stop = viewer.on('objectschange', event => { revision = event.revision; });
    viewer.on('selectionchange', event => { selected = event.selected; });
    viewer.objects.update('panel', {inputs: {label: 'ON', fade: .5}});
    viewer.objects.updateMany(['panel'], {inputs: {fade: 0}});
    viewer.objects.updateMany([{objectId: 'panel', inputs: {fade: null}}]);
    stop();
    await viewer.ready;
    const [font] = await window.document.fonts.load('600 64px "PatchMap Fira Code"', 'ON');
    if (font?.status !== 'loaded') throw new Error('Default font must be loaded on the first frame');
    const pose = viewer.camera.getState();
    if (!pose || !host.querySelector('canvas[aria-label="Test map"]') ||
        revision !== 3 || viewer.objects.get('panel')?.inputs?.label !== 'ON' ||
        viewer.objects.get('panel')?.inputs?.fade !== undefined) {
      throw new Error('Unexpected state from installed viewer');
    }

    viewer.selection.set(['panel']);
    const focus = viewer.camera.fit(selected);
    if (selected[0] !== 'panel' || focus.status !== 'applied') throw new Error('Selection fit failed');
    const rotation = await viewer.camera.rotateTo(90, {animate: false}).finished;
    if (rotation.status !== 'completed' || rotation.angle !== 90) throw new Error('Rotation did not complete');
  } finally {
    viewer.dispose();
  }
  if (host.querySelector('canvas')) throw new Error('Disposal left the canvas attached');
  host.dataset.result = 'passed';
}

await run();
