import assert from 'node:assert/strict';

export async function verifyLabelDensity(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'width:640px;height:440px';
    const ids = ['first', 'second'];
    const text = {kind: 'text', id: 'text', text: '1234\n안녕하세요', font: {size: 74, weight: 400}};
    const center = [80, 54];
    let nextFrame;
    const viewer = createDiagnosticViewer(host, {
      backend: window.patchmapBackend, pixelRatio: 2, capture: true,
      structure: ids.map((id, i) => ({id, kind: 'object', placement: {x: 8 + i * 12, y: 6}})),
      appearance: {layoutView: {scene: ids.map(ref => ({ref, elements: [text]}))}},
      camera: {initial: {center, zoom: .5, rotation: 0}, animate: false},
      onFrame() { const done = nextFrame; nextFrame = undefined; done?.(); },
    });
    function presented(action) {
      return new Promise(resolve => { nextFrame = resolve; action(); });
    }
    const stats = viewer.diagnostics.stats;
    const measure = () => ({uploads: stats.textUploads, detailBytes: stats.labelDetailBytes});
    const capture = () => {
      const frame = viewer.diagnostics.frameCanvas;
      const copy = document.createElement('canvas');
      copy.width = frame.width;
      copy.height = frame.height;
      const context = copy.getContext('2d');
      context.drawImage(frame, 0, 0);
      return context.getImageData(0, 0, copy.width, copy.height).data;
    };
    const zoomTo = zoom => viewer.camera.setState({center, zoom, rotation: 0}, {animate: false});
    const waitForDetail = async () => {
      const deadline = performance.now() + 5000;
      while (!stats.labelDetailBytes && performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
      }
      return measure();
    };
    try {
      await viewer.ready;
      const initial = measure();
      const initialPixels = capture();
      await presented(() => zoomTo(2));
      const firstZoomFrame = measure();
      const settled = await waitForDetail();
      await presented(() => zoomTo(.5));
      const firstShrinkPixels = capture();
      // Let any deferred texture swap run after the zoom-out frame.
      await new Promise(resolve => setTimeout(resolve, 250));
      const shrinkPixels = capture();
      const shrinkKeptDetail = shrinkPixels.some((value, i) => value !== initialPixels[i]) &&
        shrinkPixels.every((value, i) => value === firstShrinkPixels[i]);
      await presented(() => zoomTo(2));
      await new Promise(resolve => setTimeout(resolve, 160));
      const revisit = measure();
      await presented(() => viewer.objects.updateMany(ids.map(id => ({
        objectId: id, elements: {update: [{id: 'text', text: '설비 교체'}]},
      }))));
      const replaced = measure();
      viewer.dispose();
      await new Promise(resolve => setTimeout(resolve, 160));
      return {initial, firstZoomFrame, settled, shrinkKeptDetail, revisit, replaced, disposed: measure()};
    } finally {
      viewer.dispose();
      host.remove();
    }
  });
  assert.deepEqual(result.initial, {uploads: 1, detailBytes: 0});
  assert.deepEqual(result.firstZoomFrame, result.initial);
  assert.equal(result.settled.uploads, result.initial.uploads + 1, 'matching labels share the detail texture');
  assert.ok(result.settled.detailBytes > 0 && result.settled.detailBytes <= 24 * 1024 ** 2);
  assert.ok(result.shrinkKeptDetail, 'zooming out preserves the sharper texture after the camera settles');
  assert.deepEqual(result.revisit, result.settled, 'zooming back reuses the retained texture');
  assert.deepEqual(result.replaced, {uploads: result.settled.uploads + 1, detailBytes: 0});
  assert.deepEqual(result.disposed, result.replaced, 'a disposed viewer does not complete pending detail work');
  return result;
}

export async function verifyLabelDetailAfterReplace(page) {
  const result = await page.evaluate(async () => {
    const {mountViewer} = await import('/src/three-viewer.mjs');
    const {createEditorSession} = await import('/src/editor.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'width:640px;height:440px';
    const text = {kind: 'text', id: 'text', text: '복사할 글자', font: {size: 74, weight: 400}};
    const original = {kind: 'object', id: 'original', placement: {x: 8, y: 6}};
    const map = objects => ({structure: objects, appearance: {layoutView: {
      scene: objects.map(({id}) => ({ref: id, elements: [text]})),
    }}});
    const originalDoc = map([original]);
    const copiedDoc = map([original, {...original, id: 'copy', placement: {x: 8, y: 100}}]);
    const center = [80, 54];
    const rasters = [];
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (line, ...args) {
      if (line === text.text) rasters.push([this.canvas.width, this.canvas.height]);
      return fillText.call(this, line, ...args);
    };
    let nextFrame, editor;
    function presented(action) {
      return new Promise(resolve => { nextFrame = resolve; action(); });
    }
    try {
      editor = mountViewer(host, {
        backend: window.patchmapBackend, pixelRatio: 2,
        camera: {initial: {center, zoom: .5, rotation: 0}, animate: false},
      }, {
        onFrame() { const done = nextFrame; nextFrame = undefined; done?.(); },
      }, createEditorSession(originalDoc));
      await editor.ready;
      await presented(() => editor.camera.setState({center, zoom: 2, rotation: 0}));
      const deadline = performance.now() + 5000;
      while (rasters.length < 2 && performance.now() < deadline) await new Promise(requestAnimationFrame);
      const beforePaste = rasters.slice();
      await presented(() => editor.transaction(copiedDoc.structure.filter(row => !editor.records.get('row', row.id)).flatMap(row => [
        {type: 'insert', at: 'row', key: row.id, value: row},
        {type: 'insert', at: 'layer', key: row.id, value: {ref: row.id, elements: [text]}},
      ])));
      const afterPaste = rasters.slice();
      await new Promise(resolve => setTimeout(resolve, 250));
      const settled = rasters.slice();
      await presented(() => editor.transaction(['original', 'copy'].flatMap(key => [
        {type: 'remove', at: 'layer', key}, {type: 'remove', at: 'row', key},
      ])));
      await presented(() => editor.transaction(copiedDoc.structure.filter(row => !editor.records.get('row', row.id)).flatMap(row => [
        {type: 'insert', at: 'row', key: row.id, value: row},
        {type: 'insert', at: 'layer', key: row.id, value: {ref: row.id, elements: [text]}},
      ])));
      return {beforePaste, afterPaste, settled, reinserted: rasters.slice(settled.length)};
    } finally {
      CanvasRenderingContext2D.prototype.fillText = fillText;
      editor?.dispose();
      host.remove();
    }
  });
  assert.equal(result.beforePaste.length, 2);
  assert.ok(result.beforePaste[1][0] > result.beforePaste[0][0]);
  assert.deepEqual(result.afterPaste, result.beforePaste, 'replacement reuses the existing visible text raster');
  assert.deepEqual(result.settled, result.beforePaste, 'matching copies need no deferred redraw');
  assert.deepEqual(result.reinserted, [result.beforePaste[0]], 'an unmatched texture is released on replacement');
  return result;
}

export async function verifyLabelCullingAfterPaste(page) {
  const cases = await page.evaluate(async () => {
    const {mountViewer} = await import('/src/three-viewer.mjs');
    const {createEditorSession} = await import('/src/editor.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'width:640px;height:440px';
    const original = {kind: 'object', id: 'original', placement: {x: 1000, y: 1000}};
    const copy = {...original, id: 'copy', placement: {x: 1000, y: 1080}};
    const map = structure => ({structure, appearance: {layoutView: {
      scene: structure.map(({id}) => ({ref: id, elements: [
        {kind: 'text', id: 'label', text: id + ' 도면', font: {size: 74, weight: 400}},
      ]})),
    }}});
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    const drawn = new Set();
    CanvasRenderingContext2D.prototype.fillText = function (line, ...args) {
      if (line.endsWith(' 도면')) drawn.add(line);
      return fillText.call(this, line, ...args);
    };
    try {
      const results = [];
      for (const pasteFirst of [true, false]) {
        drawn.clear();
        let nextFrame;
        const editor = mountViewer(host, {
          backend: window.patchmapBackend,
          camera: {initial: {center: [0, 0], zoom: 2, rotation: 0}, animate: false},
        }, {
          onFrame() { const done = nextFrame; nextFrame = undefined; done?.(); },
        }, createEditorSession(map([original])));
        try {
          await editor.ready;
          const before = [...drawn];
          const submitted = new Promise(resolve => { nextFrame = resolve; });
          const move = () => editor.camera.setState({center: [1060, 1090], zoom: 2, rotation: 0});
          if (!pasteFirst) move();
          editor.transaction([{type: 'insert', at: 'row', key: 'copy', value: copy},
            {type: 'insert', at: 'layer', key: 'copy', value: map([copy]).appearance.layoutView.scene[0]}]);
          if (pasteFirst) move();
          await submitted;
          results.push({before, after: [...drawn].sort()});
        } finally { editor.dispose(); }
      }
      return results;
    } finally {
      CanvasRenderingContext2D.prototype.fillText = fillText;
      host.remove();
    }
  });
  for (const {before, after} of cases) {
    assert.deepEqual(before, []);
    assert.deepEqual(after, ['copy 도면', 'original 도면']);
  }
}
