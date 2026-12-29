import assert from 'node:assert/strict';

export async function verifyGridBorders(page) {
  await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:220px;height:220px;z-index:10000';
    const cellBounds = {width:40, height:80};
    const grid = (id, x, gap) => ({kind:'grid', id, placement:{x,y:0}, rows:1, columns:2,
      cellBounds, gap:{x:gap,y:4}});
    const doc = {
      structure: [grid('matrix', 0, 4), grid('overlap', 110, 0),
        {kind:'object', id:'standalone', placement:{x:0,y:110}, bounds:cellBounds}],
      appearance: {
        definitions: {tile:{elements:[{kind:'rect', id:'tile-frame', fill:'#003399', radius:6,
          border:{width:2,color:'#003399'}}]}},
        layoutView:{scene:[{ref:'matrix',definition:'tile'}, {ref:'overlap',definition:'tile',
          cellOverrides:[{cell:[0,1],overrides:{elements:[{id:'tile-frame',border:{color:'#993300'}}]}}]},
        {ref:'standalone',definition:'tile'}]},
      },
    };
    const options = {backend:window.patchmapBackend, pixelRatio:1};
    const viewer = createDiagnosticViewer(host, {...doc, ...options, capture:true, initialCamera:{pan:{x:20,y:20},zoom:1}});
    window.gridBorderTest = {viewer, host, doc, options};
    await viewer.ready;
  });
  const selected = () => page.evaluate(() => (gridBorderTest.editor ?? gridBorderTest.viewer).selection.get());
  try {
    const pixels = await page.evaluate(() => {
      const {viewer} = gridBorderTest;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 220;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      const mask = (x, y, width) => {
        const data = ctx.getImageData(x, y, width, 1).data;
        return Array.from({length:width}, (_, i) => {
          const [r,g,b,a] = data.subarray(i * 4, i * 4 + 4);
          if (a < 32 || Math.max(r,g,b) - Math.min(r,g,b) < 16) return '.';
          return b - r > 45 ? 'B' : r - b > 45 ? 'R' : '?';
        }).join('');
      };
      return {gap:mask(59,50,6), overlap:mask(167,50,5),
        standalone:mask(19,150,2), left:viewer.structure.get('matrix.0.0'), right:viewer.structure.get('matrix.0.1')};
    });
    assert.equal(pixels.gap, 'BB..BB');
    assert.equal(pixels.overlap, 'BBRRB', 'later cell draws its border over the earlier cell');
    assert.equal(pixels.standalone, '.B');
    assert.deepEqual(pixels.left.bounds, {width:40,height:80});
    assert.deepEqual(pixels.right.placement, {x:44,y:0,angle:0});
    await page.mouse.click(40,50);
    assert.deepEqual(await selected(), ['matrix.0.0']);
    await page.mouse.click(19.5,50);
    assert.deepEqual(await selected(), [], 'outset pixels alone do not change the hit area');
    await page.mouse.click(62,50);
    assert.deepEqual(await selected(), []);
    await page.mouse.click(84,50);
    assert.deepEqual(await selected(), ['matrix.0.1']);

    const fitting = await page.evaluate(async () => {
      const {viewer} = gridBorderTest;
      const fit = async () => {
        viewer.camera.fit('matrix', {padding:0, animate:false});
        await new Promise(requestAnimationFrame);
        return viewer.camera.getState();
      };
      const flat = await fit();
      viewer.camera.setState({...flat, rotation:30}, {animate:false});
      const rotated = await fit();
      viewer.camera.setState({...flat, rotation:0}, {animate:false});
      const align = value => viewer.objects.update('matrix.0.0',
        {elements:{update:[{id:'tile-frame',border:{align:value}}]}});
      align('inside');
      const inside = await fit();
      align('center');
      const centered = await fit();
      viewer.objects.update('matrix.0.0', {elements:{update:[{id:'tile-frame',border:{width:0}}]}});
      viewer.camera.setState({...flat, rotation:0}, {animate:false});
      const withoutLeftBorder = await fit();
      return {flat, rotated, inside, centered, withoutLeftBorder};
    });
    assert.deepEqual(fitting.centered, fitting.flat);
    assert.deepEqual(fitting.inside, fitting.withoutLeftBorder);
    assert.deepEqual(fitting.flat.center, [42,40]);
    assert.ok(Math.abs(fitting.flat.zoom - 220 / 86) < 1e-9);
    const [sin, cos] = [0.5, Math.sqrt(3) / 2];
    assert.ok(Math.abs(fitting.rotated.zoom - 220 / (86 * cos + 82 * sin)) < 1e-9);
    assert.deepEqual(fitting.withoutLeftBorder.center, [42.5,40]);
    assert.ok(Math.abs(fitting.withoutLeftBorder.zoom - 220 / 85) < 1e-9);

    await page.evaluate(async () => {
      const {createEditor} = await import('/src/three-viewer.mjs');
      const {viewer, host, doc, options} = gridBorderTest;
      viewer.dispose();
      const editor = createEditor(host, doc, {...options, transformControls:true,
        camera:{initial:{center:[90,90],zoom:1,rotation:0}}});
      gridBorderTest.editor = editor;
      await editor.ready;
    });
    await page.mouse.click(40,50);
    assert.deepEqual(await selected(), ['matrix']);
    const outline = page.locator('[data-patchmap-transform-controls] path').first();
    await page.waitForFunction(() => document.querySelector('[data-patchmap-transform-controls] path').hasAttribute('d'));
    const edit = await page.evaluate(() => {
      const {doc, editor} = gridBorderTest;
      return {structure:editor.export().structure, input:doc.structure};
    });
    assert.deepEqual(edit.structure, edit.input);
    assert.equal(await outline.getAttribute('d'), 'M20,20L104,20L104,100L20,100Z');
  } finally {
    await page.evaluate(() => {
      const {viewer, host, editor} = gridBorderTest;
      (editor ?? viewer).dispose();
      host.remove();
      delete window.gridBorderTest;
    });
  }
}
