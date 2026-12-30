import assert from 'node:assert/strict';

export async function verifyRuntimeStyles(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const svg = (width, color) => 'data:image/svg+xml,' + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect fill="${color}" width="${width}" height="24"/></svg>`);
    const fallback = svg(24, '#ff0000'), replacement = svg(12, '#00ff00'), single = svg(24, '#ffffff');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:200px;height:130px';
    const structure = [['a', 10], ['b', 60], ['label', 110], ['swatch', 160]].map(([id, x]) => ({
      kind: 'object', id, bounds: {width: 40, height: 60}, placement: {x, y: 10},
    }));
    const icon = {id: 'icon', kind: 'image', asset: fallback,
      frame: {width: 40, height: 40}};
    const text = {id: 'text', kind: 'text', text: '88', fill: '#fff',
      font: {size: 10, weight: 600}};
    const definitions = {icon: {elements: [icon]}, label: {elements: [text]}, swatch: {elements: [
      {id:'body',kind:'rect',fill:{token:'primary.default'},border:{width:4,color:{token:'primary.default'}}},
    ]}};
    const scene = structure.map(({id}) => ({ref: id, definition: id === 'a' || id === 'b' ? 'icon' : id}));
    structure.push(
      {id:'leftEnd',kind:'object',placement:{x:10,y:95},bounds:{width:2,height:2}},
      {id:'rightEnd',kind:'object',placement:{x:160,y:95},bounds:{width:2,height:2}},
      {id:'wire',kind:'connection',links:[{source:'leftEnd',target:'rightEnd'}]},
      {id:'guide',kind:'polyline',points:[[10,114],[90,114],[90,128]]},
    );
    scene.push({ref:'wire',kind:'line',width:6,color:{token:'primary.default'}}, {ref:'guide',kind:'line',width:6});
    const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, capture: true, pixelRatio: 1,
      palette: {primary:{default:'#4488cc',accent:'#ff6600'}},
      initialCamera: {pan: {x: 0, y: 0}, zoom: 1},
      structure, appearance: {
        palette:{primary:{default:'#112233',accent:'#cc0000'},blue:'#0000ff'},definitions,layoutView:{scene},
      }});
    const ctx = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
    ctx.canvas.width = 200;
    ctx.canvas.height = 130;
    function sample() {
      ctx.clearRect(0, 0, 200, 130);
      ctx.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      const pixel = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3);
      const label = ctx.getImageData(110, 10, 40, 60).data;
      let ink = 0, accentInk = 0;
      for (let i = 0; i < label.length; i += 4) {
        if (label[i + 3] !== 255 || label[i] <= 250) continue;
        // Ignore the FAFAFA canvas while counting antialiased white and orange glyphs.
        const accent = label[i + 1] > label[i + 2] && label[i + 2] < 250;
        const white = label[i] === label[i + 1] && label[i] === label[i + 2];
        if (white || accent) ink++;
        if (accent) accentInk++;
      }
      return {left: pixel(18, 40), right: pixel(42, 40), neighbor: pixel(68, 40), swatch:pixel(180,40),
        border:pixel(161,40), wire:pixel(50,96), movedWire:pixel(120,108), guide:pixel(50,114), ink, accentInk};
    }
    async function waitFor(check) {
      const deadline = performance.now() + 5000;
      do {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (check()) return;
      } while (performance.now() < deadline);
      throw new Error('Timed out waiting for runtime style publication');
    }
    try {
      await viewer.ready;
      const assets = () => viewer.diagnostics.snapshot().assets;
      await waitFor(() => assets().some(asset => asset.id === fallback && asset.ready));
      const initial = sample();
      const ids = ['a', 'b'];
      viewer.objects.updateMany(ids, {elements:{update: [{id:"icon",asset:replacement}]}});
      viewer.objects.updateMany([
        {objectId:'label',elements:{update: [{id:'text',font:{size:30},fill:{token:'primary.accent'}}]}},
        {objectId:'swatch',elements:{update: [{id:'body',fill:{token:'primary.accent'},border:{color:{token:'blue'}}}]}},
        {objectId:'wire',style:{color:{token:'primary.accent'}}},
        {objectId:'guide',style:{color:{token:'blue'}}},
      ]);
      await waitFor(() => {
        const current = sample();
        return current.left[0] === 0 && current.right[0] > 200 && current.neighbor[0] === 0 &&
          current.accentInk > initial.ink && current.swatch[0] === 255 && current.wire[0] === 255;
      });
      const replaced = sample();
      viewer.objects.update('a', {visible: false});
      await waitFor(() => viewer.diagnostics.snapshot().objects.find(object => object.id === 'a').visible === false);
      const sharedWhileHidden = assets().filter(asset => asset.id === replacement).length;
      viewer.objects.update('b', {elements:{update: [{id:'icon',asset:single,tint:{token:'blue'}}]}});
      await waitFor(() => sample().neighbor[2] === 255);
      const unbatched = sample().neighbor;
      viewer.objects.update('b', {elements:{update: [{id:'icon',asset:null,tint:null}]}});
      viewer.objects.update('label', {elements:{update: [{id:'text',font:{size:null},fill:null}]}});
      viewer.objects.update('swatch', {elements:{update: [{id:'body',fill:null,border:{color:null}}]}});
      viewer.objects.updateMany(['wire','guide'], {style:{color:null}});
      await waitFor(() => {
        const current = sample();
        return assets().every(asset => asset.id !== replacement) &&
          current.ink === initial.ink && current.swatch[0] === initial.swatch[0];
      });
      const reset = sample();
      viewer.objects.update('b', {visible: false});
      await waitFor(() => viewer.diagnostics.snapshot().objects.find(object => object.id === 'b').visible === false);
      const fallbackWhileHidden = assets().some(asset => asset.id === fallback && asset.ready);
      viewer.objects.update('b', {visible: true});
      await waitFor(() => sample().neighbor[0] === 255);
      viewer.objects.updateMany([
        {objectId:'rightEnd',placement:{y:111}},
        {objectId:'wire',style:{color:{token:'blue'}}},
      ]);
      await waitFor(() => sample().movedWire[2] === 255);
      return {initial, replaced, unbatched, reset, sharedWhileHidden, fallbackWhileHidden, movedWire:sample().movedWire};
    } finally {
      viewer.dispose();
      host.remove();
    }
  });
  assert.deepEqual(result.initial.left, [255, 0, 0]);
  assert.deepEqual(result.initial.swatch, [68, 136, 204]);
  assert.deepEqual(result.replaced.left, [0, 255, 0], JSON.stringify(result));
  assert.notDeepEqual(result.replaced.right, [0, 255, 0]);
  assert.deepEqual(result.replaced.neighbor, [0, 255, 0]);
  assert.deepEqual(result.replaced.swatch, [255, 102, 0]);
  assert.deepEqual(result.replaced.border, [0, 0, 255]);
  assert.deepEqual(result.replaced.wire, [255, 102, 0]);
  assert.deepEqual(result.replaced.guide, [0, 0, 255]);
  assert.ok(result.replaced.ink >= 3 * result.initial.ink && result.initial.ink > 0,
    JSON.stringify({initialInk: result.initial.ink, resizedInk: result.replaced.ink}));
  assert.equal(result.sharedWhileHidden, 1);
  assert.equal(result.fallbackWhileHidden, true);
  assert.deepEqual(result.unbatched, [0, 0, 255]);
  assert.deepEqual(result.reset.neighbor, result.initial.neighbor);
  assert.equal(result.reset.ink, result.initial.ink);
  assert.deepEqual(result.reset.swatch, result.initial.swatch);
  assert.deepEqual(result.reset.border, [68, 136, 204]);
  assert.deepEqual(result.reset.wire, [68, 136, 204]);
  assert.deepEqual(result.reset.guide, [255, 255, 255]);
  assert.deepEqual(result.movedWire, [0, 0, 255]);
  return result;
}
