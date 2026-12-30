import assert from 'node:assert/strict';

export async function verifyRectangleStyle(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:100px;height:100px';
    const viewer = createDiagnosticViewer(host, {
      structure: [{id:'box', kind:'object', placement:{x:10,y:10}, bounds:{width:80,height:80}}],
      appearance: {layoutView:{scene:[{ref:'box',elements:[
        {id:'face',kind:'rect',fill:'#ff0000',border:{width:4,color:'#0000ff'}},
      ]}]}},
      backend: window.patchmapBackend, capture:true, pixelRatio:1, initialCamera:{pan:{x:0,y:0},zoom:1},
    });
    const reader = document.createElement('canvas');
    reader.width = reader.height = 100;
    const ctx = reader.getContext('2d');
    const sample = (x,y) => {
      ctx.drawImage(viewer.diagnostics.frameCanvas,0,0);
      return [...ctx.getImageData(x,y,1,1).data].slice(0,3);
    };
    const update = async style => {
      const frames = viewer.diagnostics.stats.frames;
      viewer.objects.update('box',{elements:{update:[{id:'face',...style}]}});
      const deadline = performance.now() + 3000;
      while (frames === viewer.diagnostics.stats.frames) {
        if (performance.now() >= deadline) throw new Error('Rectangle style did not submit');
        await new Promise(requestAnimationFrame);
      }
    };
    try {
      await viewer.ready;
      const blank = sample(0,0), solid = sample(50,50), border = sample(50,12);
      const cornerPixels = () => [[12,12],[87,12],[87,87],[12,87]].map(([x,y]) => sample(x,y));
      await update({radius:{topLeft:30,topRight:0,bottomRight:30,bottomLeft:0}});
      const asymmetric = cornerPixels();
      await update({radius:{topLeft:0,topRight:30,bottomRight:0,bottomLeft:0}});
      const topRight = cornerPixels();
      await update({radius:{topLeft:0,topRight:0,bottomRight:0,bottomLeft:30}});
      const bottomLeft = cornerPixels();
      await update({fill:'#00000000'});
      const unfilled = sample(50,50);
      const retainedBorder = sample(50,12);
      await update({radius:null,fill:null});
      return {blank, solid, border, asymmetric, topRight, bottomLeft, unfilled, retainedBorder, filledAgain:sample(50,50)};
    } finally {
      viewer.dispose();
      host.remove();
    }
  });
  assert.deepEqual(result.solid,[255,0,0]);
  assert.deepEqual(result.border,[0,0,255]);
  assert.deepEqual(result.asymmetric,[result.blank,result.border,result.blank,result.border]);
  assert.deepEqual(result.topRight,[result.border,result.blank,result.border,result.border]);
  assert.deepEqual(result.bottomLeft,[result.border,result.border,result.border,result.blank]);
  assert.deepEqual(result.unfilled,result.blank);
  assert.deepEqual(result.retainedBorder,result.border);
  assert.deepEqual(result.filledAgain,result.solid);
  return result;
}
