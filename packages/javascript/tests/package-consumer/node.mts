import {convertBlueprint} from '@conalog/patch-map/convert';
import type {BlueprintInput, ConversionResult} from '@conalog/patch-map/convert';
import {createStructure} from '@conalog/patch-map/headless';
import type {StructureDocument} from '@conalog/patch-map/headless';

const blueprint = {data: {children: [
  {id: 'roof', label:'Array', type: 'grid', cells: [[1, 0, 1]], item: {size: 20, components: [
    {type: 'background', source: {fill: 'brand'}},
    {type: 'text', id: 'name', text: 'PV', attrs: {alpha: .5}},
  ]}},
  {id: 'wire', type: 'relations', attrs:{display:'string'}, links: [{source: 'roof.0.0', target: {id: 'roof.0.2'}}], style: {opacity: .5}},
  {id: 'guide', type: 'polyline', points: [[0,30],[60,30]], style: {width: 2}},
]}} as const satisfies BlueprintInput;

const incoming: unknown = JSON.parse(JSON.stringify(blueprint));
const converted: ConversionResult = convertBlueprint(incoming, {
  resolveColor: value => {
    if (typeof value !== 'string' && typeof value !== 'number') throw new Error('Unexpected legacy color');
    return value === 'brand' ? '#1565aa' : value;
  },
  componentStyle: (item, component) => item.size === 20 && component.type === 'text'
    ? {font: {size: 9}, fitAlign: 'left-top'}
    : undefined,
});
const document: StructureDocument = converted.document;
const structure = createStructure(document);
const cell = structure.get('roof.0.2');
const wire = structure.get('wire');
const guide = structure.get('guide');
if (cell?.kind !== 'cell' || cell.bounds.width !== 20 || cell.placement.angle !== 0
    || structure.get('roof')?.label !== 'Array'
    || wire?.kind !== 'connection' || wire.attributes?.display !== 'string'
    || guide?.kind !== 'polyline' || guide.points[1]?.[0] !== 60
    || structure.get('roof.0.1') !== undefined
    || structure.cellsOf('roof').join(',') !== 'roof.0.0,roof.0.2'
    || structure.serialMembersOf('wire')?.join(',') !== 'roof.0.0,roof.0.2') {
  throw new Error('Unexpected grid or connectivity from installed headless and converter exports');
}
const roof = converted.document.appearance.layoutView.scene.find(entry => 'ref' in entry && entry.ref === 'roof');
const guideAppearance = converted.document.appearance.layoutView.scene.find(entry => entry.ref === 'guide');
if (!guideAppearance || !('kind' in guideAppearance) || guideAppearance.kind !== 'line' || guideAppearance.width !== 2) {
  throw new Error('Unexpected line presentation from installed converter');
}
const presentation = roof && 'definition' in roof && roof.definition
  ? converted.document.appearance.definitions[roof.definition] : roof;
const label = presentation && 'elements' in presentation
  ? presentation.elements?.find(element => element.kind === 'text') : undefined;
const fontSize = label?.kind === 'text' ? label.font?.size : undefined;
if (!label || label.kind !== 'text' || label.id !== 'text' || label.alpha !== .5 || fontSize !== 9 || label.text !== 'PV' ||
    converted.targets.get(cell.id)?.componentBindings[1].id !== 'name' ||
    converted.resolveAsset('/unregistered.svg') !== null ||
    converted.resolveImageSource('/unregistered.svg') !== '/unregistered.svg') {
  throw new Error('Unexpected text or binding from installed converter');
}

const namedKinds: StructureDocument = {schemaVersion:1,structure:[
  {id:'object',kind:'object',label:'Device',placement:null},
  {id:'grid',kind:'grid',label:'Array',placement:{x:0,y:0},rows:1,columns:1,cellBounds:{width:20,height:40}},
  {id:'connection',kind:'connection',label:'Circuit',links:[{source:'object',target:'grid.0.0'}]},
  {id:'hierarchy',kind:'hierarchy',label:'Membership',source:'object',target:'connection'},
]};
if(createStructure(namedKinds).get('hierarchy')?.label!=='Membership')throw Error('Installed structural label missing');

const imageTemplate: ConversionResult['document'] = {
  schemaVersion:1,structure:[{id:'device',kind:'object',placement:{x:0,y:0},bounds:{width:40,height:40}}],
  appearance:{assets:{},definitions:{equipment:{elements:[{id:'icon',kind:'image'}]}},layoutView:{scene:[
    {ref:'device',definition:'equipment',overrides:{elements:[{id:'icon',asset:'builtin:device'}]}},
  ]}},
};
if(createStructure(imageTemplate).get('device')?.kind!=='object')throw Error('Shared image template type missing');
