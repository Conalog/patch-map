import assert from 'node:assert/strict';
import {test} from 'node:test';
import {appendPolygonFill} from '../src/polygon-mesh.mjs';
import {connectionEndpoint, layout} from '../src/element-geometry.mjs';
import {pathEdits} from '../src/path-transform.mjs';
import {connectionFootprints, pickConnectionBox, pickConnectionPoint, shapeStrokeEntry} from '../src/connection-picking.mjs';
import {createDocumentCore} from '../src/core.mjs';
import {readPaintEntries} from '../src/geometry-reader.mjs';
import {compileBlueprint, sourceDocument} from '../src/blueprint.mjs';

const exterior = [[0,0],[100,0],[100,50],[70,50],[70,100],[0,100],[0,0]];
const hole = [[20,20],[50,20],[50,50],[20,50],[20,20]];
const rings = [exterior, hole];
const point = (x,y) => ({x,y});
const row = {kind:'polyline', id:'p', points:exterior, rings};
const layer = {kind:'line', ref:'p', rings, polygonFill:'#ff0000', width:2, polygonBorder:true};

test('concave fill batches with one degenerate quad per triangle and excludes holes in either winding', () => {
  for (const inner of [hole, hole.toReversed()]) {
    const quads = [];
    appendPolygonFill(quads, [exterior, inner]);
    let area = 0;
    for (let i = 0; i < quads.length; i += 8) {
      const [ax, ay, bx, by, cx, cy, dx, dy] = quads.slice(i, i + 8);
      assert.deepEqual([cx, cy], [dx, dy]);
      area += Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
    }
    assert.equal(area, 10000 - 1500 - 900);
  }
});

test('polygon picking follows visible fill and contour with rotated partial box and brush tests', () => {
  const pickFootprints = rings.flatMap(ring => connectionFootprints(ring, 2));
  const node = {id:'p', style:layer, group:{visible:true}, pickFootprints};
  const pick = (x, y) => pickConnectionPoint([node], point(x, y), 1);
  assert.equal(pick(35, 35), null);
  assert.equal(pick(20, 36), 'p');
  assert.equal(pick(60, 60), 'p');
  assert.equal(pick(85, 85), null);
  assert.deepEqual(pickConnectionBox([node], point(30,30), point(40,40), true), []);
  assert.deepEqual(pickConnectionBox([node], point(-65,55), point(-60,65), true, null, {angle:90}), ['p']);
  assert.deepEqual(pickConnectionBox([node], point(-65,55), point(-60,65), false, null, {angle:90}), []);
  assert.equal(shapeStrokeEntry(node, point(30,30), point(40,40), 1, 1), Infinity);
  assert.equal(shapeStrokeEntry(node, point(60,60), point(65,65), 1, 1), 0);
  node.style = {...layer, polygonFill:undefined};
  assert.equal(pick(60,60), null);
  assert.equal(pick(100,20), 'p');
  node.group.visible = false;
  assert.equal(pick(100,20), null);
});

test('path transform keeps closure, holes and committed geometry independent of repeated previews', () => {
  const records = {get: at => at === 'row' ? row : layer};
  const [edited] = pathEdits(records, [{type:'transform-path', id:'p', placement:{angle:90,x:100,y:0}}]);
  assert.deepEqual(edited.value.rings[0], edited.value.points);
  assert.deepEqual(edited.value.rings[1][0], [80,20]);
  assert.deepEqual(edited.value.rings[1].at(-1), [80,20]);
  assert.deepEqual(row.rings[1][0], [20,20]);
});

test('shared polygon paint survives overrides, palette resolution and structured round trips', () => {
  const blueprint = {
    structure:[{id:'p',kind:'entity',geometry:{kind:'polygon',rings}}],
    appearance:{palette:{brand:'#ff0000'},definitions:{
      area:{kind:'polygon',fill:{token:'brand'},border:{color:'#0000ff',width:0.05}},
    },layoutView:{scene:[{ref:'p',definition:'area',interactive:false,overrides:{border:{width:0.1}}}]}},
    georeference:null,
  };
  const document = compileBlueprint(blueprint);
  const core = createDocumentCore(document);
  try {
    const [{style}] = readPaintEntries(core);
    assert.deepEqual(style.rings[1][0], [800,800]);
    assert.equal(style.polygonFill, '#ff0000');
    assert.equal(style.width, 4);
    assert.equal(style.interactive, false);
    assert.deepEqual(core.objects.get('p').appearance.style, {fill:'#ff0000',border:{width:4,color:'#0000ff'}});
    assert.deepEqual(sourceDocument(document), blueprint);
  } finally {
    core.dispose();
  }
  document.appearance.layoutView.scene = [{ref:'p',kind:'polygon',border:{color:'#cccccc',width:-1}}];
  assert.throws(() => createDocumentCore(document), /INVALID_POLYGON_BORDER/);
});

test('Point anchors set the connection endpoint and center only unresolved text axes', () => {
  const endpoint = connectionEndpoint({x:10,y:20,width:40,height:30,angle:90,pointAnchor:'right-top'});
  assert.ok(Math.abs(endpoint.x - 10) < 1e-8 && endpoint.y === 60);
  assert.deepEqual(layout({}, {pointAnchor:'center'}, () => ({width:50,height:16})),
    {x:-25,y:-8,width:50,height:16});
  assert.deepEqual(layout({}, {pointAnchor:'center',width:50}, () => ({width:50,height:16})),
    {x:0,y:-8,width:50,height:16});
});

test('a Point-only runtime anchor edit updates geometry even if its diagram origin is unchanged', () => {
  const core = createDocumentCore(compileBlueprint({
    structure: [
      {id: 'label', kind: 'annotation', geometry: {kind:'point', x:1, y:2}},
      {id: 'box', kind: 'entity', geometry: {kind:'rect', x:2, y:1, width:1, height:1}},
    ],
    appearance:{layoutView:{scene:[
      {ref: 'label', box:{width:1}, elements:[{id:'text',kind:'text',text:'x'}]},
      {ref: 'box', elements:[{id:'r', kind:'rect', fill:'#000000'}]},
    ]}},
  }));
  try {
    const events = [];
    core.subscribe(event => events.push(event));
    core.objects.update('label', {pointAnchor:'top'});
    assert.equal(core.structure.get('label').pointAnchor, 'top');
    assert.equal(events.length, 1);
    assert.throws(() => core.objects.update('box', {pointAnchor:'top'}), /POINT_REQUIRED/);
    core.objects.update('label', {bounds:{width:80}});
    assert.deepEqual(core.structure.get('label').bounds, {width:80});
  } finally {
    core.dispose();
  }
});
