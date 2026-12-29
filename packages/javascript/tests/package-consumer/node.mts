import {createReader} from '@conalog/patch-map/headless';
import type {StructureDocument} from '@conalog/patch-map/headless';

const document = {
  georeference:{origin:[127,37],bearing:0},
  structure: [
    {kind:'grid', id:'matrix', label:'Array', rows:1, columns:3,
      geometry:{x:0,y:0,cellBounds:{width:0.5,height:0.5},gap:{x:0.1,y:0.1}}, emptyCells:[[0,1]]},
    {kind:'connection', id:'wire', links:[{source:'matrix.0.0',target:'matrix.0.2'}]},
    {kind:'annotation', id:'guide', geometry:{kind:'path',points:[[0,0.75],[1.5,0.75]]}},
  ],
  appearance:{layoutView:{scene:[
    {ref:'matrix',elements:[{kind:'rect',id:'body',fill:'#eee'}]},
    {ref:'guide',kind:'line',width:0.05}, {ref:'wire',kind:'line'},
  ]}},
} as const;
const {structure, appearance, objects, fragments, spatial} = createReader(document);
if (appearance.get('matrix')?.kind !== 'grid' || objects.get('matrix.0.2')?.appearance?.kind !== 'elements')
  throw Error('Installed layout queries missing');
const captured = fragments.capture(['matrix']);
if (fragments.remap(captured, {structureIds: {matrix: 'copy'}}).structure[0]?.id !== 'copy')
  throw Error('Installed fragment methods missing');
const cell = structure.get('matrix.0.2');
const wire = structure.get('wire');
const guide = structure.get('guide');
if (cell?.kind !== 'cell' || cell.geometry.width !== 0.5 || cell.geometry.angle !== 0
    || structure.get('matrix')?.label !== 'Array'
    || wire?.kind !== 'connection'
    || guide?.kind !== 'annotation' || guide.geometry.kind !== 'path' || guide.geometry.points[1]?.[0] !== 1.5
    || structure.get('matrix.0.1') !== undefined
    || structure.cellsOf('matrix').join(',') !== 'matrix.0.0,matrix.0.2'
    || structure.serialMembersOf('wire')?.join(',') !== 'matrix.0.0,matrix.0.2') {
  throw new Error('Unexpected grid or connectivity from installed headless export');
}
const namedKinds: StructureDocument = {structure:[
  {id:'object',kind:'entity',label:'Device',geometry:null},
  {id:'grid',kind:'grid',label:'Array',rows:1,columns:1,geometry:{x:0,y:0,cellBounds:{width:0.5,height:1},gap:{x:0,y:0}}},
  {id:'connection',kind:'connection',label:'Circuit',links:[{source:'object',target:'grid.0.0'}]},
  {id:'hierarchy',kind:'hierarchy',label:'Membership',source:'object',target:'connection'},
]};
if(createReader(namedKinds).structure.get('hierarchy')?.label!=='Membership')throw Error('Installed structural label missing');

const imageTemplate = {
  structure:[{id:'device',kind:'entity',geometry:{kind:'point',x:0,y:0}}],
  appearance:{assets:{},definitions:{card:{box:{width:1,height:1},elements:[{id:'icon',kind:'image'}]}},layoutView:{scene:[
    {ref:'device',definition:'card',overrides:{elements:[{id:'icon',asset:'/images/device.svg'}]}},
  ]}},
} as const;
if(createReader(imageTemplate).structure.get('device')?.kind!=='entity')throw Error('Shared image template type missing');

const geo = spatial.toGeoJSON({includeAppearance:true});
if (geo.features.map(f => f.id).join(',') !== 'matrix.0.0,matrix.0.2' ||
    geo.features[0].geometry.type !== 'Polygon' || !geo.features[0].properties.appearance ||
    spatial.getBounds('matrix.0.0')?.width !== 0.5 ||
    spatial.fromLngLat(spatial.toLngLat({x:0,y:0})).x !== 0) {
  throw Error('Installed headless spatial contract failed');
}

const site = createReader({
  georeference:{origin:[127,37],bearing:90},
  structure:[{kind:'entity',id:'area',geometry:{kind:'polygon',rings:[[[0,0],[1,0],[1,1],[0,0]]]}}],
  appearance:{layoutView:{scene:[{ref:'area',kind:'polygon',fill:'#0088cc'}]}},
});
const paint = site.appearance.get('area');
if (paint?.kind !== 'polygon' || paint.style.fill !== '#0088cc' ||
    site.spatial.toGeoJSON().features[0].geometry.type !== 'Polygon') {
  throw Error('Installed headless polygon query failed');
}
