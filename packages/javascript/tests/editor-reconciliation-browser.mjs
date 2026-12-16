import assert from 'node:assert/strict';

export async function verifyEditorReconciliation(page) {
  const result = await page.evaluate(async () => {
    const {mountViewer} = await import('/src/three-viewer.mjs');
    const {createEditorSession} = await import('/src/editor.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'width:640px;height:440px';
    const center = [100, 60];
    const rectangle = (id, x, y, width, height) => ({id, kind: 'object', placement: {x, y}, bounds: {width, height}});
    const a = rectangle('a', 10, 10, 100, 70);
    const b = rectangle('b', 45, 30, 80, 50);
    const c = rectangle('c', 75, 10, 85, 70);
    const endpoint = rectangle('endpoint', 155, 105, 20, 20);
    // Move b across batch boundaries when its layer is put in front of c.
    const offscreen = Array.from({length: 520}, (_, index) =>
      rectangle('filler-' + index, 1000 + index * 20, 1000, 10, 10));
    const label = {...rectangle('label', 20, 120, 120, 40), attributes: {display: 'text'}};
    const colors = {a: '#ff0000', b: '#00ff00', c: '#0000ff', endpoint: '#666666'};
    const map = (rows, source, target = endpoint, text = label) => ({
      structure: [...rows, ...offscreen, target, text, {id: 'wire', kind: 'connection', links: [{source, target: target.id}]}],
      appearance: {
        definitions: {filler: {elements: [{id: 'body', kind: 'rect', fill: '#fff'}]}},
        layoutView: {scene: [
          ...[...rows, target].flatMap(({id}) => {
            const rect = {ref: id, elements: [{id: 'body', kind: 'rect', fill: colors[id]}]};
            return id === 'c' ? [...offscreen.map(({id}) => ({ref: id, definition: 'filler'})), rect] : [rect];
          }),
          {ref: 'wire', kind: 'line', color: '#222222', width: 4},
          {ref: text.id, elements: [{id: 'text', kind: 'text', text: '크기 자동', font: {size: 24}}]},
        ]},
      },
    });
    let onSubmit;
    const editor = mountViewer(host, {backend: window.patchmapBackend, pixelRatio: 1, transformControls: true,
      interaction: {moveObjects: false, pickConnections: true}, camera: {initial: {center, zoom: 1, rotation: 0}, animate: false}},
      {capture: true, onFrame(frame) { const done = onSubmit; onSubmit = undefined; done?.(frame); }},
      createEditorSession(map([a, b, c], 'a')));
    const canvas = document.createElement('canvas');
    canvas.width = 3;
    canvas.height = 1;
    const pixels = canvas.getContext('2d', {willReadFrequently: true});
    const points = [[60, 55], [95, 55], [140, 98]];
    let changed;
    const stop = editor.on('objectschange', ({ids}) => { changed = new Set(ids); });
    function read(view) {
      const surface = host.querySelector('canvas');
      const bounds = surface.getBoundingClientRect();
      const hits = points.map(([x, y], i) => {
        const localX = x + view.x;
        const localY = y + view.y;
        pixels.drawImage(surface, localX, localY, 1, 1, i, 0, 1, 1);
        return editor.interaction.getTargetAt({clientX: bounds.left + localX, clientY: bounds.top + localY});
      });
      const rgba = pixels.getImageData(0, 0, 3, 1).data;
      return {hits, selected: editor.selection.get(), changed: [...(changed ?? [])].sort(),
        colors: Array.from({length: 3}, (_, i) => [...rgba.slice(i * 4, i * 4 + 3)])};
    }
    function presented(action) {
      return new Promise((resolve, reject) => {
        onSubmit = ({view}) => {
          try { resolve(read(view)); }
          catch (error) { reject(error); }
        };
        action();
      });
    }
    try {
      await editor.ready;
      editor.selection.set(['b', 'c']);
      const deleted = await presented(() => editor.transaction([{type: 'remove', at: 'row', key: 'b'}, {type: 'remove', at: 'layer', key: 'b'},
        {type: 'set', at: 'row', key: 'wire', value: map([a, c], 'c').structure.at(-1)}]));
      const undo = await presented(() => editor.undo());
      const redo = await presented(() => editor.redo());
      const inserted = await presented(() => editor.transaction([{type: 'insert', at: 'row', key: 'b', value: b, before: 'c'},
        {type: 'insert', at: 'layer', key: 'b', value: {ref: 'b', elements: [{id: 'body', kind: 'rect', fill: colors.b}]}, before: offscreen[0].id},
        {type: 'set', at: 'row', key: 'wire', value: map([a, b, c], 'a').structure.at(-1)}]));
      const reordered = await presented(() => editor.transaction([{type: 'move-before', at: 'row', key: 'b', before: offscreen[0].id},
        {type: 'move-before', at: 'layer', key: 'b', before: 'endpoint'}]));
      const colored = await presented(() => editor.objects.update('b', {
        elements: {update: [{id: 'body', fill: '#ff0000'}]},
      }));
      const restored = await presented(() => editor.undo());
      const moved = await presented(() => editor.objects.update('endpoint', {placement: {x: 155, y: 175}}));
      await presented(() => editor.transaction([{type: 'remove', at: 'row', key: 'b'}, {type: 'remove', at: 'layer', key: 'b'},
        {type: 'update', id: 'label', patch: {bounds: null}}]));
      const surface = host.querySelector('canvas').getBoundingClientRect();
      const textHit = editor.interaction.getTargetAt({
        clientX: surface.left + 320 + 25 - center[0],
        clientY: surface.top + 220 + 130 - center[1],
      });
      const rapid = await presented(() => {
        editor.transaction([{type: 'insert', at: 'row', key: 'b', value: b, before: 'c'},
          {type: 'insert', at: 'layer', key: 'b', value: {ref: 'b', elements: [{id: 'body', kind: 'rect', fill: colors.b}]}, before: offscreen[0].id}]);
        editor.transaction([{type: 'move-before', at: 'row', key: 'b', before: offscreen[0].id},
          {type: 'move-before', at: 'layer', key: 'b', before: 'endpoint'}]);
      });
      return {deleted, undo, redo, inserted, reordered, colored, restored, moved, rapid, textHit};
    } finally {
      stop();
      editor.dispose();
      host.remove();
    }
  });
  const red = [255, 0, 0];
  const green = [0, 255, 0];
  const blue = [0, 0, 255];
  assert.deepEqual(result.deleted.hits, ['a', 'c', null]);
  assert.deepEqual(result.deleted.changed, ['b', 'wire']);
  assert.deepEqual(result.deleted.colors.slice(0, 2), [red, blue]);
  assert.deepEqual(result.deleted.selected, ['c']);
  assert.deepEqual(result.redo, result.deleted);
  assert.deepEqual(result.undo.hits, ['b', 'c', 'wire']);
  assert.deepEqual(result.undo.colors.slice(0, 2), [green, blue]);
  assert.deepEqual(result.undo.selected, ['b', 'c']);
  assert.deepEqual(result.undo.changed, ['b', 'wire']);
  assert.deepEqual(result.inserted, {...result.undo, selected: ['c']});
  assert.deepEqual(result.reordered.hits, ['b', 'b', 'wire']);
  assert.deepEqual(result.reordered.colors.slice(0, 2), [green, green]);
  assert.deepEqual(result.colored.colors.slice(0, 2), [red, red]);
  assert.deepEqual(result.colored.hits, result.reordered.hits);
  assert.deepEqual(result.colored.changed, ['b']);
  assert.deepEqual(result.restored.colors, result.reordered.colors);
  assert.deepEqual(result.moved.hits, ['b', 'b', null]);
  assert.deepEqual(result.moved.selected, ['c']);
  assert.deepEqual(result.moved.changed, ['endpoint', 'wire']);
  assert.deepEqual(result.rapid.hits, result.moved.hits);
  assert.equal(result.textHit, 'label');
}

export async function verifyOutlineAfterPaletteChange(page) {
  const color = await page.evaluate(async () => {
    const {mountViewer} = await import('/src/three-viewer.mjs');
    const {createEditorSession} = await import('/src/editor.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'width:160px;height:120px';
    const blueprint = outline => ({
      structure: [{kind: 'object', id: 'rect', placement: {x: 20, y: 20}, bounds: {width: 40, height: 40}}],
      appearance: {palette: {outline}, layoutView: {
        scene: [{ref: 'rect', elements: [{id: 'body', kind: 'rect', fill: '#000000'}]}],
      }},
    });
    let submitted;
    const editor = mountViewer(host, {backend: window.patchmapBackend, pixelRatio: 1,
      selectionOutlineColor: {token: 'outline'},
      camera: {initial: {center: [40, 40], zoom: 1, rotation: 0}, animate: false}},
      {capture: true, onFrame(frame) { const done = submitted; submitted = undefined; done?.(frame); }},
      createEditorSession(blueprint('#ff00ff')));
    const frame = action => new Promise(resolve => { submitted = resolve; action(); });
    try {
      await editor.ready;
      const prior = editor.stateId;
      let failed = false;
      try { editor.transaction([{type: 'remove', at: 'palette', key: 'outline'}]); }
      catch { failed = true; }
      if (!failed || prior !== editor.stateId || editor.undo()) throw new Error('invalid palette edit committed');
      await frame(() => editor.transaction([{type: 'set', at: 'palette', key: 'outline', value: '#0055ff'}]));
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d', {willReadFrequently: true});
      return await new Promise(resolve => {
        submitted = ({view}) => {
          context.drawImage(host.querySelector('canvas'), view.x + 21, view.y + 40, 1, 1, 0, 0, 1, 1);
          resolve([...context.getImageData(0, 0, 1, 1).data]);
        };
        editor.selection.set(['rect']);
      });
    } finally {
      editor.dispose();
      host.remove();
    }
  });
  assert.deepEqual(color, [0, 85, 255, 255]);
}
