import assert from 'node:assert/strict';
import test from 'node:test';
import {convertBlueprint} from '@conalog/patch-map/convert';
import {createDocumentCore} from '../src/core.mjs';

test('standalone images, labels and rectangles own their placement exactly once', () => {
  const attrs = {x: -580, y: 344, angle: 135, scaleX: -1, alpha: 0.3};
  const size = {width: 100, height: 40};
  const children = [
    {id: 'roof', type: 'image', source: '/roof.png', attrs, size},
    {id: 'label', type: 'text', text: 'Roof', attrs, size},
    {id: 'box', type: 'rect', fill: 'red', attrs, size},
    {id: 'item', type: 'item', attrs, size, components: [
      {id: 'icon', type: 'icon', source: '/roof.png', attrs: {x: 3, y: -7}},
    ]},
  ];
  const before = structuredClone(children);
  const {document, initialInputs, losses} = convertBlueprint({data: {children}});
  const core = createDocumentCore(document);
  try {
    core.objects.updateMany(initialInputs);
    for (const id of ['roof', 'label', 'box']) {
      const {structure, appearance} = core.objects.get(id);
      assert.deepEqual([structure.placement.x, structure.placement.y], [-580, 344]);
      // Decompositions can differ for reflections. Compare the actual world-space axes.
      const {angle, scaleX, scaleY} = structure.placement;
      const radians = angle * Math.PI / 180;
      const axes = [scaleX * Math.cos(radians), scaleX * Math.sin(radians),
        -scaleY * Math.sin(radians), scaleY * Math.cos(radians)];
      [1, -1, -1, -1].forEach((sign, i) => assert.ok(Math.abs(axes[i] - sign * Math.SQRT1_2) < 1e-10));
      const [element] = appearance.elements;
      assert.deepEqual([element.frame.x, element.frame.y], [0, 0]);
      assert.notEqual(element.orientation, 'readable');
      assert.equal(document.appearance.definitions['definition:' + id].elements[0].opacity, 0.3);
    }
    const icon = core.objects.get('item').appearance.elements[0];
    assert.deepEqual([icon.frame.x, icon.frame.y], [3, -7]);
    assert.ok(!losses.some(entry => entry.reason.includes('rotation/reflection')));
    assert.deepEqual(children, before);
  } finally { core.dispose(); }
});

test('converted grid shares input definitions and preserves connections and locally placed cells', () => {
  const source = [
    {id: 'group', type: 'group', attrs: {x: 30, y: -15}, children: [
      {id: 'grid', type: 'grid', attrs: {x: 10, y: 5}, cells: [[1, null, 2]], gap: 2,
        item: {size: 20, components: [{type: 'bar', tint: 'brand', source: {fill: 'white'}}]}},
    ]},
    {id: 'wire', type: 'relations', links: [{source: 'grid.0.0', target: 'grid.0.2'}]},
  ];
  const {document, initialInputs, targets} = convertBlueprint(source, {
    resolveColor: token => token === 'brand' ? '#ff0000' : token,
  });
  const core = createDocumentCore(document);
  try {
    core.objects.updateMany(initialInputs);
    assert.deepEqual(core.structure.cellsOf('grid'), ['grid.0.0', 'grid.0.2']);
    assert.deepEqual(core.structure.serialMembersOf('wire'), ['grid.0.0', 'grid.0.2']);
    assert.equal(core.structure.get('grid.0.2').placement.x, 84);
    assert.equal(core.values('grid.0.0')['component:bar:fill'], '#ff0000');
    assert.equal(targets.get('grid.0.0').componentBindings, targets.get('grid.0.2').componentBindings);
    assert.equal(initialInputs[0].inputs, initialInputs[1].inputs);
    assert.throws(() => convertBlueprint(document), /legacy blueprint/);
  } finally { core.dispose(); }
});
