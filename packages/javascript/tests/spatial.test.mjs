import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createSpatial, validateGeoreference} from '../src/spatial.mjs';

const fixture = name => JSON.parse(readFileSync(new URL('../../../verification/fixtures/blueprint/' + name, import.meta.url),'utf8'));
const example = fixture('example.json');
const spatial = (structure, appearance, georeference = example.georeference) =>
  createSpatial(() => ({structure,appearance,georeference}));
const entity = geometry => ({kind:'entity',id:'shape',geometry});
const grid = example.structure[1];

test('WGS84 forward and inverse match independent reference within 1 mm', () => {
  for (const {origin,bearing,x,y,lngLat} of fixture('geodesic.json').cases) {
    const view = spatial([],{}, {origin,bearing});
    const p = view.toLngLat({x,y});
    assert.ok(Math.hypot(p[0]-lngLat[0],p[1]-lngLat[1]) * 111700 < 0.001);
    for (const geographic of [p,lngLat]) {
      const local = view.fromLngLat(geographic);
      assert.ok(Math.hypot(x-local.x,y-local.y) < 0.001);
    }
    assert.deepEqual(view.fromLngLat(origin),{x:0,y:0});
    assert.deepEqual(view.toLngLat({x:0,y:0}),origin);
  }
});

test('unregistered and unsupported positions never silently clamp', () => {
  validateGeoreference(null);
  assert.throws(() => validateGeoreference({origin:[1,2],bearing:Infinity}),/INVALID_GEOREFERENCE/);
  assert.throws(() => validateGeoreference({origin:[1,85.01],bearing:0}),/POSITION/);
  const local = spatial([grid],{},null);
  assert.equal(local.getBounds('g').width,2.1);
  assert.throws(() => local.toGeoJSON(),/MISSING_GEOREFERENCE/);
  assert.deepEqual(spatial([]).toGeoJSON(),{type:'FeatureCollection',features:[]});
  assert.throws(() => spatial([]).toLngLat({x:5000.01,y:0}),/EXTENT/);
  assert.throws(() => spatial([]).fromLngLat([126,37]),/EXTENT/);
  assert.throws(() => spatial([],{}, {origin:[0,85],bearing:0}).toLngLat({x:0,y:-1}),/POSITION/);
  const edge = spatial([],{}, {origin:[179.999,0],bearing:0});
  assert.throws(() => edge.toLngLat({x:500,y:0}),/ANTIMERIDIAN/);
  assert.throws(() => edge.fromLngLat([-179.999,0]),/ANTIMERIDIAN/);
});

test('portable example matches independent GeoJSON and keeps styled output separate', () => {
  const reader = createSpatial(() => example);
  assert.deepEqual(reader.getBounds('a'),{x:0,y:0,width:0,height:0});
  for (const id of ['wire','rel','note','absent']) assert.equal(reader.getBounds(id),undefined);
  const expected = fixture('example.geojson');
  assert.deepEqual(reader.toGeoJSON(),expected);
  const styled = reader.toGeoJSON({includeAppearance:true});
  assert.deepEqual(styled.appearance.definitions,example.appearance.definitions);
  for (const f of styled.features) delete f.properties.appearance;
  assert.deepEqual(styled.features,expected.features);
});

test('rotated sparse occupancy omits empty cells even at huge logical dimensions', () => {
  const sparse = {...grid,id:'d.g',rows:1000000,columns:1000000,filledCells:[[1,1]],
    geometry:{...grid.geometry,angle:90},label:'Grid',attributes:{a:5}};
  const reader = spatial([sparse,entity(null)]);
  const bounds = reader.getBounds('d.g');
  assert.deepEqual(bounds,reader.getBounds('d.g.1.1'));
  assert.ok(Math.abs(bounds.width-2)<1e-12 && Math.abs(bounds.height-1)<1e-12);
  assert.equal(reader.getBounds('d.g.0.1'),undefined);
  assert.equal(reader.getBounds('shape'),undefined);
  const {features} = reader.toGeoJSON();
  assert.deepEqual(features.map(f=>f.id),['d.g.1.1']);
  assert.deepEqual(features[0].properties,{gridId:'d.g',row:1,column:1,label:'Grid',attributes:{a:5}});
  const {filledCells,...dense} = sparse;
  assert.throws(() => spatial([dense]).toGeoJSON(),/EXPANSION_OVERFLOW/);
  assert.equal(spatial([{...grid,emptyCells:[[0,1],[0,0]]}]).getBounds('g'),undefined);
});

test('path endpoints stay distinct, polygons wind consistently with holes', () => {
  const path = spatial([entity({kind:'path',points:[[-4000,0],[4000,0]]})]);
  assert.equal(path.toGeoJSON().features[0].geometry.coordinates.length,2);
  const outer = [[0,0],[3,0],[3,3],[0,3],[0,0]];
  const hole = [[1,1],[1,2],[2,2],[2,1],[1,1]];
  const polygon = spatial([entity({kind:'polygon',rings:[outer,hole]})]);
  const [a,b] = polygon.toGeoJSON().features[0].geometry.coordinates;
  assert.ok(a[1][1] < a[0][1]);
  assert.ok(b[1][0] > b[0][0]);
  assert.deepEqual(a.at(-1),a[0]);
  assert.deepEqual(polygon.getBounds('shape'),{x:0,y:0,width:3,height:3});
});

test('rounding collapse, self-intersection, invalid hole or unsupported corner fails entire export by ID', () => {
  const outer = [[0,0],[3,0],[3,3],[0,3],[0,0]];
  for (const invalid of [
    {kind:'path',points:[[0,0],[1e-7,0]]},
    {kind:'polygon',rings:[[[0,0],[1e-7,0],[0,1],[0,0]]]},
    {kind:'polygon',rings:[[[0,0],[3,3],[0,3],[3,0],[0,0]]]},
    {kind:'polygon',rings:[outer,[[1e-7,1],[1,1],[1,2],[1e-7,1]]]},
    {kind:'rect',x:4999,y:0,width:2,height:1},
  ]) {
    const reader = spatial([grid,entity(invalid)]);
    for (const includeAppearance of [true,false]) assert.throws(() => reader.toGeoJSON({includeAppearance}),/:shape$/);
  }
});

test('inline grid styles share a collision-free definition and isolate reachable dependencies', () => {
  const appearance = {
    palette:{tone:{blue:'#0055ff',other:'#000000'}},
    definitions:{'@grid/0':{elements:[]},other:{elements:[]}},
    assets:{marker:{source:'/m.png'},unused:{source:'/unused.png'}},
    layoutView:{scene:[{ref:'g',visible:false,elements:[{id:'i',kind:'image',asset:'marker',tint:{token:'tone.blue'}}],
      cellOverrides:[{cell:[0,1],overrides:{elements:[{id:'i',alpha:0.5}]}}]}]},
  };
  const reader = spatial([grid],appearance);
  const styled = reader.toGeoJSON({includeAppearance:true});
  assert.deepEqual(styled.appearance.palette,{tone:{blue:'#0055ff'}});
  assert.deepEqual(styled.appearance.assets,{marker:{source:'/m.png'}});
  const [first,second] = styled.features.map(f => f.properties.appearance);
  assert.deepEqual(first,{definition:'@grid/1',visible:false});
  assert.deepEqual(Object.keys(styled.appearance.definitions),[first.definition]);
  assert.equal(second.definition,first.definition);
  assert.equal(second.overrides.elements[0].alpha,0.5);
  second.overrides.elements[0].alpha = 0;
  assert.equal(appearance.layoutView.scene[0].cellOverrides[0].overrides.elements[0].alpha,0.5);
});

test('grid and cell overrides merge by element ID and keep attribute values detached', () => {
  const appearance = {
    definitions:{tile:{elements:[{id:'body',kind:'rect',fill:'#00ffff',alpha:1}]}},
    layoutView:{scene:[{ref:'g',definition:'tile',overrides:{elements:[{id:'body',alpha:0.4}]},
      cellOverrides:[{cell:[0,1],overrides:{elements:[{id:'body',fill:'#ffffff'}]}}]}]},
  };
  const attributes = {categories:['a']};
  const {features} = spatial([{...grid,attributes}],appearance).toGeoJSON({includeAppearance:true});
  assert.deepEqual(features[1].properties.appearance.overrides.elements,[{id:'body',alpha:0.4,fill:'#ffffff'}]);
  features[0].properties.attributes.categories.push('b');
  assert.deepEqual(features[1].properties.attributes,attributes);
  assert.deepEqual(attributes.categories,['a']);
});
