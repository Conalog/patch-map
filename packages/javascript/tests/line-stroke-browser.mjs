import assert from 'node:assert/strict';

export async function verifyLineStrokes(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:410px;height:245px';
    const structure = [], scene = [], probes = [];
    for (const [index, join] of ['bevel','round','miter'].entries()) {
      for (const [row, kind] of ['polyline','connection'].entries()) {
        const id = kind + '-' + join;
        const x = 88 + index * 125, y = 51 + row * 115;
        const points = [[x - 48,y],[x,y],[x,y + 51]];
        if (kind === 'polyline') {
          structure.push({id,kind,points});
        } else {
          const ids = points.map(([x,y], position) => {
            const endpoint = id + '-' + position;
            structure.push({id:endpoint, kind:'object', placement:{x:x-2,y:y-2}, bounds:{width:4,height:4}});
            return endpoint;
          });
          structure.push({id,kind,links:[{source:ids[1],target:ids[2]}, {source:ids[0],target:ids[1]}]});
        }
        scene.push({ref:id, kind:'line', join, cap:'butt', width:24, color:'#28193b', alpha:.5});
        probes.push({id,x,y});
      }
    }
    // A later draw at the same corner also checks the painter order of mixed
    // strokes and ordinary rectangle slots.
    structure.push({id:'marker',kind:'object',placement:{x:325,y:42},bounds:{width:10,height:10}});
    scene.push({ref:'marker',elements:[{id:'body',kind:'rect',fill:'#1ac378'}]});
    const viewer = createDiagnosticViewer(host, {
      document:{schemaVersion:1,structure,appearance:{layoutView:{scene}}},
      backend:window.patchmapBackend, capture:true, pixelRatio:1, initialCamera:{pan:{x:0,y:0},zoom:1},
    });
    const canvas = document.createElement('canvas');
    canvas.width = 410;
    canvas.height = 245;
    const context = canvas.getContext('2d', {willReadFrequently:true});
    const pixel = (x,y) => Array.from(context.getImageData(x,y,1,1).data);
    function sample() {
      context.drawImage(viewer.diagnostics.frameCanvas,0,0);
      return Object.fromEntries(probes.map(({id,x,y}) => [id, {
        body:pixel(x-24,y), corner:pixel(x+2,y-2), arc:pixel(x+7,y-7), tip:pixel(x+10,y-10),
        beforeCap:pixel(x-53,y),
      }]));
    }
    async function move(x,y) {
      const frames = viewer.diagnostics.stats.frames;
      viewer.objects.update('connection-round-2', {placement:{x:x-2,y:y-2}});
      const deadline = performance.now() + 5000;
      while (viewer.diagnostics.stats.frames === frames) {
        if (performance.now() > deadline) throw new Error('Timed out waiting for the moved connection');
        await new Promise(requestAnimationFrame);
      }
      return sample();
    }
    try {
      await viewer.ready;
      const initial = sample();
      const marker = pixel(330,47);
      const image = canvas.toDataURL('image/png');
      const straightened = await move(266,166);
      const restored = await move(213,217);
      return {initial, marker, straightened, restored, backend:viewer.diagnostics.stats.backend, image};
    } finally {
      viewer.dispose();
      host.remove();
    }
  });

  const clear = [237,241,247,255];
  const {initial} = result;
  for (const kind of ['polyline','connection']) {
    for (const join of ['bevel','round','miter']) {
      const {body, corner, arc, tip, beforeCap} = initial[kind + '-' + join];
      assert.notDeepEqual(body,clear);
      assert.deepEqual(corner,body,'a translucent join must paint once');
      assert.deepEqual(arc,join === 'bevel' ? clear : body);
      assert.deepEqual(tip,join === 'miter' ? body : clear);
      assert.deepEqual(beforeCap,clear);
    }
  }
  assert.deepEqual(result.marker,[26,195,120,255],'later object overpaints a stroke');
  // Straightening removes the turn but leaves the horizontal strip across it.
  assert.deepEqual(result.straightened['connection-round'].corner,initial['connection-round'].body);
  assert.deepEqual(result.straightened['connection-round'].tip,initial['connection-round'].body);
  assert.deepEqual(result.straightened['connection-miter'],initial['connection-miter']);
  assert.deepEqual(result.restored,initial);
  return result;
}
