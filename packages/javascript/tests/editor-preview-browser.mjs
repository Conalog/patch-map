import assert from 'node:assert/strict';

export async function verifyEditorPreviews(browser, origin, backend) {
  const page = await browser.newPage({viewport: {width: 300, height: 160}});
  try {
    await page.goto(new URL('/tests/fixtures/browser.html', origin).href);
    const result = await page.evaluate(async backend => {
      const {createEditor} = await import('/src/index.mjs');
      const doc = {
        structure: [
          {kind: 'object', id: 'text', placement: {x: 5, y: 5}, bounds: {width: 50, height: 30}},
          {kind: 'grid', id: 'grid', rows: 1, columns: 3, emptyCells: [[0, 2]],
            placement: {x: 80, y: 40}, cellBounds: {width: 25, height: 25}},
        ],
        appearance: {layoutView: {scene: [
          {ref: 'text', elements: [{id: 'label', kind: 'text', text: 'before', fill: '#000000'}]},
          {ref: 'grid', elements: [{id: 'body', kind: 'rect', fill: '#ffffff'}], cellOverrides: [{cell: [0, 1], visible: false}]},
        ]}},
      };
      const editor = createEditor(document.getElementById('map'), doc,
        {backend, camera: {initial: {center: [150, 80], zoom: 1, rotation: 37}}});
      await editor.ready;
      const assert = (condition, message) => { if (!condition) throw new Error(message); };
      const label = () => editor.preview.get('text').appearance.elements[0];
      const before = JSON.stringify(editor.export());
      editor.selection.set(['grid.0.0']);
      const lower = editor.preview.create();
      lower.updateMany([{objectId: 'text', elements: [{id: 'label', text: 'preview', alpha: .4}]}]);
      const upper = editor.preview.create();
      upper.updateMany([{objectId: 'text', elements: [{id: 'label', text: 'upper'}]}]);
      lower.updateMany([{objectId: 'text', elements: [{id: 'label', text: 'lower'}]}]);
      assert(label().text === 'upper', 'Creation order must define overlapping precedence');
      upper.dispose();
      assert(label().text === 'lower', 'Dispose must restore previous preview');
      lower.setGridVacancies('grid', {opacity: .3});
      assert(editor.preview.get('grid.0.2').appearance.visible, 'Vacant cell must be visible');
      assert(editor.preview.get('grid.0.1').appearance.visible, 'Hidden cell must be visible');
      assert(editor.preview.get('grid.0.2').appearance.elements[0].alpha === .3, 'Vacant opacity');
      assert(editor.selection.get()[0] === 'grid.0.0', 'Projection must retain selection');
      assert(JSON.stringify(editor.export()) === before, 'Preview must not change export');
      editor.selection.set(['grid.0.2']);
      editor.objects.update('text', {elements: {update: [{id: 'label', text: 'committed'}]}});
      assert(label().text === 'lower', 'Preview must survive authored appearance edit');
      editor.undo();
      assert(label().text === 'lower', 'Preview must survive undo');
      editor.redo();
      assert(label().text === 'lower', 'Preview must survive redo');
      editor.objects.update('text', {placement: {x: 8}});
      assert(label().text === 'lower', 'Preview must survive geometry edit');
      assert(editor.selection.get()[0] === 'grid.0.2', 'Vacant selection must survive projection');
      editor.transaction([{type: 'set', at: 'layer', key: 'text', value: {
        ref: 'text', elements: [{id: 'label', kind: 'rect', fill: '#ff0000'}],
      }}]);
      assert(label().kind === 'rect', 'An incompatible element must not receive the text preview');
      editor.undo();
      assert(label().text === 'lower', 'Undo must restore the compatible preview');
      lower.dispose(); lower.dispose();
      assert(label().text === 'committed', 'Restore must use latest authored appearance');
      assert(label().alpha === undefined, 'Restore must clear temporary opacity');
      assert(!editor.preview.get('grid.0.2'), 'Vacant cell must disappear on dispose');
      assert(editor.preview.get('grid.0.1').appearance.visible === false, 'Hidden cell must be restored');
      await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
      const point = [12, 23], screen = editor.camera.toScreen(point), roundtrip = editor.camera.toWorld(screen);
      assert(roundtrip.every((value, index) => Math.abs(value - point[index]) < 1e-9), 'Camera transform roundtrip');
      const rect = document.querySelector('#map canvas').getBoundingClientRect();
      const center = editor.camera.toWorld([rect.width / 2, rect.height / 2]);
      assert(center.every((value, index) => Math.abs(value - editor.camera.getState().center[index]) < 1e-9), 'Camera viewport coordinates');
      editor.dispose();
      const grids = createEditor(document.getElementById('map'), {
        structure: [
          {kind: 'grid', id: 'sparse', rows: 1, columns: 2, emptyCells: [[0, 1]],
            placement: {x: 0, y: 0}, cellBounds: {width: 20, height: 20}},
          {kind: 'grid', id: 'dense', rows: 1, columns: 1,
            placement: {x: 60, y: 0}, cellBounds: {width: 20, height: 20}},
        ],
        appearance: {layoutView: {scene: [
          {ref: 'dense', elements: [{id: 'body', kind: 'rect', fill: '#ffffff'}],
            cellOverrides: [{cell: [0, 0], visible: false}]},
        ]}},
      }, {backend});
      await grids.ready;
      const dense = grids.preview.create();
      dense.setGridVacancies('dense');
      assert(grids.preview.get('dense.0.0').appearance.visible, 'Dense hidden cell preview');
      dense.dispose();
      assert(!grids.preview.get('dense.0.0').appearance.visible, 'Dense hidden cell restore without geometry projection');
      const sparse = grids.preview.create();
      sparse.setGridVacancies('sparse');
      assert(grids.preview.get('sparse.0.1').appearance.visible, 'A grid without a layer must show vacancies');
      grids.selection.set(['sparse.0.1']);
      grids.transaction([{type: 'set-cell', gridId: 'sparse', cell: [0, 1], occupied: true}]);
      assert(grids.selection.get()[0] === 'sparse.0.1', 'Restored cell remains selected');
      grids.undo();
      assert(grids.preview.get('sparse.0.1').appearance.visible, 'Undo occupancy preserves vacancy preview');
      grids.redo();
      sparse.dispose();
      assert(grids.structure.cellsOf('sparse').includes('sparse.0.1'), 'Occupied cell remains after scope disposal');
      grids.dispose();
      return true;
    }, backend);
    assert.equal(result, true);
  } finally { await page.close(); }
}
