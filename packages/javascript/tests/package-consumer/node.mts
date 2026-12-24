import {createReader} from '@conalog/patch-map/headless';
import type {StructureDocument} from '@conalog/patch-map/headless';

const document = {
  structure: [
    {kind:'grid', id:'matrix', label:'Array', placement:{x:0,y:0}, rows:1, columns:3,
      cellBounds:{width:20,height:20}, emptyCells:[[0,1]]},
    {kind:'connection', id:'wire', links:[{source:'matrix.0.0',target:'matrix.0.2'}]},
    {kind:'polyline', id:'guide', points:[[0,30],[60,30]]},
  ],
  appearance:{layoutView:{scene:[
    {ref:'matrix',elements:[{kind:'rect',id:'body',fill:'#eee'}]},
    {ref:'guide',kind:'line',width:2}, {ref:'wire',kind:'line'},
  ]}},
} as const;
const {structure, appearance, objects, fragments} = createReader(document);
if (appearance.get('matrix')?.kind !== 'grid' || objects.get('matrix.0.2')?.appearance?.kind !== 'elements')
  throw Error('Installed layout queries missing');
const captured = fragments.capture(['matrix']);
if (fragments.remap(captured, {structureIds: {matrix: 'copy'}}).structure[0]?.id !== 'copy')
  throw Error('Installed fragment methods missing');
const cell = structure.get('matrix.0.2');
const wire = structure.get('wire');
const guide = structure.get('guide');
if (cell?.kind !== 'cell' || cell.bounds.width !== 20 || cell.placement.angle !== 0
    || structure.get('matrix')?.label !== 'Array'
    || wire?.kind !== 'connection'
    || guide?.kind !== 'polyline' || guide.points[1]?.[0] !== 60
    || structure.get('matrix.0.1') !== undefined
    || structure.cellsOf('matrix').join(',') !== 'matrix.0.0,matrix.0.2'
    || structure.serialMembersOf('wire')?.join(',') !== 'matrix.0.0,matrix.0.2') {
  throw new Error('Unexpected grid or connectivity from installed headless export');
}
const namedKinds: StructureDocument = {structure:[
  {id:'object',kind:'object',label:'Device',placement:null},
  {id:'grid',kind:'grid',label:'Array',placement:{x:0,y:0},rows:1,columns:1,cellBounds:{width:20,height:40}},
  {id:'connection',kind:'connection',label:'Circuit',links:[{source:'object',target:'grid.0.0'}]},
  {id:'hierarchy',kind:'hierarchy',label:'Membership',source:'object',target:'connection'},
]};
if(createReader(namedKinds).structure.get('hierarchy')?.label!=='Membership')throw Error('Installed structural label missing');

const imageTemplate = {
  structure:[{id:'device',kind:'object',placement:{x:0,y:0},bounds:{width:40,height:40}}],
  appearance:{assets:{},definitions:{card:{elements:[{id:'icon',kind:'image'}]}},layoutView:{scene:[
    {ref:'device',definition:'card',overrides:{elements:[{id:'icon',asset:'/images/device.svg'}]}},
  ]}},
} as const;
if(createReader(imageTemplate).structure.get('device')?.kind!=='object')throw Error('Shared image template type missing');
