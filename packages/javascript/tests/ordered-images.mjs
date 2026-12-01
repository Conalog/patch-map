// The reference keeps independent texture identities and uses the ordinary image path.
export async function verifyOrderedImages(page) {
  return page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const {WebGPURenderer} = await import('three/webgpu');
    const width = 320, height = 120;
    const colors = ['#efb827', '#396cb5', '#49ad71', '#bba653', '#3261c6'];
    const uri = color => 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">' +
      '<path fill="' + color + '" fill-opacity=".62" d="M1 2h27L13 29H1z"/><path fill="white" d="M1 2h7v7H1z"/></svg>');
    const sources = colors.map(uri);
    const objects = Array.from({length: 12}, (_, index) => ({
      kind: 'object', id: 'o' + index, bounds: {width: 50, height: 50},
      placement: {x: 12 + index * 21, y: index % 2 ? 75 : 20, angle: index % 2 ? -90 : 0,
        angle: index === 4 ? 135 : 0},
    }));
    const units = [];
    function mount(shared) {
      const assets = {}, scene = [], definitions = {};
      for (const [index, {id}] of objects.entries()) {
        const key = n => shared ? 'img' + n : id + '-img' + n;
        const img = (n, toggle) => {
          assets[key(n)] = {source: sources[n]};
          return {kind: 'image', id: 'layer' + n, asset: key(n),
            ...(index === 0 && n === 4 ? {tint: {token: 'primary.base'}} : {}),
            visible: true, frame: {width: 40, height: 36}};
        };
        definitions[id] = {elements: [
          {kind: 'rect', id: 'base', fill: '#786254', alpha: .66}, img(0, 'first'),
          {kind: 'text', id: 'label', text: '', fill: '#aabbcc', frame: {height: 14}},
          img(1, 'second'), ...(index === 6 ? [img(2)] : []),
          img(index % 2 ? 3 : 4),
          {kind: 'rect', id: 'top', fill: '#5df046', alpha: .31, frame: {width: 20, height: 12}},
        ]};
        scene.push({ref: id, definition: id});
      }
      const host = document.body.appendChild(document.createElement('div'));
      host.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:120px';
      const unit = {host, draws: 0, pending: 0};
      unit.viewer = createDiagnosticViewer(host, {document: {schemaVersion: 1, structure: objects,
        appearance: {assets, palette: {primary: {base: '#0c73bf'}}, layoutView: {scene}, definitions}},
        backend: window.patchmapBackend, capture: true, pixelRatio: 1, imageAtlas: shared,
        camera: {zoomLimits: [.1, 2]},
        initialCamera: {pan: {x: 0, y: 0}, zoom: 1}, onFrame: frame => {
          unit.draws = frame.draws;
          unit.pending = frame.pending;
        }});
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
      while (units.some(u => u.viewer.diagnostics.snapshot().assets.some(a => !a.ready)) ||
          shared.viewer.diagnostics.imageAtlas().regions < sources.length) {
        if (performance.now() >= limit) throw new Error('Ordered images failed to load');
        await next();
      }
      for (const step of [0, 1, 2, 3, 4]) {
        for (const {viewer} of units) {
          if (step === 4) viewer.camera.setState({center: [95, 34], zoom: .5, rotation: 0}, {animate: false});
          if (step === 1 || step === 2) {
            viewer.objects.update('o0', {elements: [{id: 'layer4', tint: step === 1 ? '#f08060' : null}]});
          }
          viewer.objects.updateMany(objects.map(({id}, i) => ({objectId: id, elements: [{id:'layer0',visible:step === 0 || (step !== 2 && (i + step) % 2 === 0)},{id:'layer1',visible:step !== 2 && (step !== 1 || i % 2 === 0)},{id:'label',text:step === 1 ? '단자' : step === 3 ? String(i + 101) : null}]})));
          viewer.highlight.set(step === 3 ? ['o3', 'o4'] : [], {dimMultiplier: .32});
          viewer.objects.update('o5', {visible: step !== 2});
          viewer.selection.set(['o3']);
        }
        await next();
        const deadline = performance.now() + 5000;
        while (units.some(unit => unit.pending)) {
          if (performance.now() >= deadline) throw new Error('Ordered image updates did not settle');
          await next();
        }
        const a = pixels(shared), b = pixels(reference);
        let maxDelta = 0;
        for (let i = 0; i < a.length; i++) maxDelta = Math.max(maxDelta, Math.abs(a[i] - b[i]));
        if (maxDelta > 2) throw new Error('Ordered image pixel delta ' + maxDelta + ' at step ' + step);
        if (step < 3) {
          const sample = (33 * width + 23) * 4;
          const expected = step === 1 ? [240, 128, 96, 255] : [12, 115, 191, 255];
          if (expected.some((channel, index) => Math.abs(a[sample + index] - channel) > 2)) {
            throw new Error('Unexpected image tint at step ' + step + ': ' + a.slice(sample, sample + 4));
          }
        }
        if (step === 0 && shared.draws >= reference.draws) throw new Error('Repeated images did not reduce draw calls');
        metrics.push({step, maxDelta, sharedDraws: shared.draws, referenceDraws: reference.draws});
      }
      const atlas = shared.viewer.diagnostics.imageAtlas();
      if (atlas.pages !== 1 || atlas.regions !== sources.length || atlas.svgRasters !== 0) {
        throw new Error('Expected one shared page with original resolution for all five images');
      }
      for (const fault of ['upload', 'copy']) {
        const replacement = uri(fault === 'upload' ? '#e93988' : '#edeac4');
        const prototype = fault === 'upload' ? WebGPURenderer.prototype : CanvasRenderingContext2D.prototype;
        const method = fault === 'upload' ? 'initTexture' : 'drawImage';
        const original = prototype[method];
        let failures = 0;
        prototype[method] = function(...args) {
          const atlasOperation = fault === 'upload'
            ? args[0].userData.imageAtlas : this.canvas.width === 1024 && this.canvas.height === 1024;
          if (atlasOperation) {
            failures++;
            throw new Error('Rejected atlas ' + fault);
          }
          return original.apply(this, args);
        };
        try {
          for (const {viewer} of units) {
            viewer.objects.update('o0', {elements: [{id: 'layer0', asset: replacement, visible: true}]});
          }
          const deadline = performance.now() + 5000;
          while (!failures || shared.viewer.diagnostics.imageAtlas().pending ||
              units.some(({viewer}) => !viewer.diagnostics.snapshot().assets.some(asset => asset.id === replacement && asset.ready))) {
            if (performance.now() >= deadline) throw new Error('Image fallback never became ready after ' + fault);
            await next();
          }
          await next();
          const current = shared.viewer.diagnostics.imageAtlas();
          if (current.pages !== atlas.pages || current.regions !== atlas.regions) throw new Error('Failed ' + fault + ' changed published pages');
          const a = pixels(shared), b = pixels(reference);
          for (let i = 0; i < a.length; i++) {
            if (Math.abs(a[i] - b[i]) > 2) throw new Error('Failed ' + fault + ' changed visible pixels');
          }
          metrics.push({fault, failures, regionsAfterFailure: current.regions});
        } finally {
          prototype[method] = original;
        }
      }
      return metrics;
    } finally {
      for (const {viewer, host} of units) { viewer.dispose(); host.remove(); }
    }
  });
}

export async function verifySvgDensity(page) {
  return page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const svg = 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">' +
      '<path d="M12.3 8h19v32h-19z" fill="#1077bd"/></svg>');
    const structure = [0, 1].map(index => ({kind: 'object', id: `icon-${index}`,
      placement: {x: index * 48, y: 0}, bounds: {width: 32, height: 32}}));
    const map = {schemaVersion: 1, structure, appearance: {
      definitions: {icon: {elements: [{id: 'icon', kind: 'image', asset: svg}]}},
      layoutView: {scene: structure.map(({id}) => ({ref: id, definition: 'icon'}))},
    }};
    const next = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const mounts = [];
    function mount(imageAtlas) {
      const host = document.body.appendChild(document.createElement('div'));
      host.style.cssText = 'width:320px;height:320px';
      const viewer = createDiagnosticViewer(host, {document: map, backend: window.patchmapBackend,
        capture: true, imageAtlas, pixelRatio: 2, camera: {zoomLimits: [.1, 8],
          initial: {center: [16, 16], zoom: 8, rotation: 0}}});
      mounts.push({host, viewer});
      return viewer;
    }
    function edgeWidth(viewer) {
      const frame = viewer.diagnostics.frameCanvas;
      const canvas = document.createElement('canvas');
      canvas.width = frame.width;
      canvas.height = frame.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(frame, 0, 0);
      const line = ctx.getImageData(0, canvas.height / 2, canvas.width, 1).data;
      const background = line[0], foreground = line[canvas.width * 2];
      if (background - foreground < 100) throw new Error('Expected a blue icon on the background');
      let width = 0;
      for (let i = 0; i < line.length; i += 4) if (line[i] > foreground + 16 && line[i] < background - 16) width++;
      return width;
    }
    try {
      const shared = mount(true), original = mount(false);
      await Promise.all([shared.ready, original.ready]);
      const limit = performance.now() + 5000;
      while (!shared.diagnostics.imageAtlas().regions || !original.diagnostics.snapshot().assets[0]?.ready) {
        if (performance.now() >= limit) throw new Error('SVG density test did not load images');
        await next();
      }
      await next();
      const before = shared.diagnostics.imageAtlas();
      const nativeWidth = edgeWidth(original), enlargedWidth = edgeWidth(shared);
      if (before.pages !== 1 || before.regions !== 1 || before.svgRasters !== 1 ||
          !(nativeWidth > enlargedWidth && enlargedWidth > 0)) {
        throw new Error('Expected one shared raster with a sharper edge: ' + JSON.stringify({before, nativeWidth, enlargedWidth}));
      }
      for (const zoom of [.1, 8, .1, 8]) {
        shared.camera.setState({center: [16, 16], zoom, rotation: 0}, {animate: false});
        await next();
        const current = shared.diagnostics.imageAtlas();
        if (current.uploads !== before.uploads || current.svgRasters !== before.svgRasters ||
            shared.camera.getState().zoom !== zoom) throw new Error('Camera motion changed the SVG raster');
      }
      return {nativeWidth, enlargedWidth, atlasUploads: before.uploads};
    } finally {
      for (const {host, viewer} of mounts) {
        viewer.dispose();
        host.remove();
      }
    }
  });
}
