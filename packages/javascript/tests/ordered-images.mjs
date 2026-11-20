// Distinct texture identities preserve the individual-image draw path as a reference.
export async function verifyOrderedImages(page) {
  return page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const width = 320, height = 120;
    const colors = ['#efb827', '#396cb5', '#49ad71'];
    const uri = color => 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">' +
      '<path fill="' + color + '" fill-opacity=".62" d="M1 2h27L13 29H1z"/><path fill="white" d="M1 2h7v7H1z"/></svg>');
    const objects = Array.from({length: 12}, (_, index) => ({
      kind: 'object', id: 'o' + index, bounds: {width: 50, height: 50},
      placement: {x: 12 + index * 21, y: index % 2 ? 75 : 20, angle: index % 2 ? -90 : 0,
        scaleX: index === 4 ? -1 : 1},
    }));
    const units = [];
    function mount(shared) {
      const assets = {}, scene = [], definitions = {};
      for (const [index, {id}] of objects.entries()) {
        const key = n => shared ? 'img' + n : id + '-img' + n;
        const img = (n, toggle) => {
          assets[key(n)] = {source: uri(colors[n])};
          return {kind: 'image', id: 'layer' + n, asset: key(n), tint: index % 2 ? '#fe9471' : '#ffffff',
            visible: toggle ? {input: toggle} : true, frame: {width: 40, height: 36}};
        };
        definitions[id] = {elements: [
          {kind: 'rect', id: 'base', fill: '#786254', opacity: .66}, img(0, 'first'),
          {kind: 'text', id: 'label', text: {input: 'word'}, fill: '#aabbcc', frame: {height: 14}},
          img(1, 'second'), ...(index === 6 ? [img(2)] : []),
          {kind: 'rect', id: 'top', fill: '#5df046', opacity: .31, frame: {width: 20, height: 12}},
        ]};
        scene.push({ref: id, definition: id});
      }
      const host = document.body.appendChild(document.createElement('div'));
      host.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:120px';
      const unit = {host, draws: 0};
      unit.viewer = createDiagnosticViewer(host, {document: {schemaVersion: 1, structure: objects, appearance: {assets, layoutView: {scene}, definitions}},
        backend: window.patchmapBackend, capture: true, pixelRatio: 1,
        initialCamera: {pan: {x: 0, y: 0}, zoom: 1}, onFrame: frame => { unit.draws = frame.draws; }});
      units.push(unit);
      return unit;
    }
    const pixels = unit => {
      const ctx = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
      ctx.canvas.width = width; ctx.canvas.height = height;
      ctx.drawImage(unit.viewer.diagnostics.frameCanvas, 0, 0);
      return ctx.getImageData(0, 0, width, height).data;
    };
    const next = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const metrics = [];
    try {
      const shared = mount(true), reference = mount(false);
      await Promise.all(units.map(u => u.viewer.ready));
      const limit = performance.now() + 10000;
      while (units.some(u => u.viewer.diagnostics.snapshot().assets.some(a => !a.ready))) {
        if (performance.now() >= limit) throw new Error('Ordered images failed to load');
        await next();
      }
      for (const step of [0, 1, 2, 3]) {
        for (const {viewer} of units) {
          viewer.objects.updateMany(objects.map(({id}, i) => ({objectId: id, inputs: {
            first: step === 0 || (step !== 2 && (i + step) % 2 === 0),
            second: step !== 2 && (step !== 1 || i % 2 === 0),
            word: step === 1 ? '단자' : step === 3 ? String(i + 101) : null,
          }})));
          viewer.highlight.set(step === 3 ? ['o3', 'o4'] : [], {dimMultiplier: .32});
          viewer.objects.update('o5', {visible: step !== 2});
          viewer.selection.set(['o3']);
        }
        await next();
        const a = pixels(shared), b = pixels(reference);
        let maxDelta = 0;
        for (let i = 0; i < a.length; i++) maxDelta = Math.max(maxDelta, Math.abs(a[i] - b[i]));
        if (maxDelta > 2) throw new Error('Ordered image pixel delta ' + maxDelta + ' at step ' + step);
        if (step === 0 && shared.draws >= reference.draws) throw new Error('Repeated images did not reduce draw calls');
        metrics.push({step, maxDelta, sharedDraws: shared.draws, referenceDraws: reference.draws});
      }
      return metrics;
    } finally {
      for (const {viewer, host} of units) { viewer.dispose(); host.remove(); }
    }
  });
}
