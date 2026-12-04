import {convertBlueprint} from '@conalog/patch-map/convert';
import type {BlueprintInput, ConvertedDocument} from '@conalog/patch-map/convert';
import {createStructure} from '@conalog/patch-map/headless';
import type {StructureDocument} from '@conalog/patch-map/headless';
import {readSnapshotDefinitionSharing, snapshotDocument} from '@conalog/patch-map/snapshot';
import type {StoredDocument} from '@conalog/patch-map/snapshot';

const blueprint = {data: {children: [
  {id: 'roof', label:'Array', type: 'grid', cells: [[1, 0, 1]], item: {size: 20, components: [
    {type: 'background', source: {fill: 'primary.default'}},
    {type: 'text', id: 'name', text: 'PV', attrs: {alpha: .5}, style:{fontSize:9}},
  ]}},
  {id:'inv',type:'item',attrs:{display:'inverter'},components:[
    {type:'text',id:'label',text:'INV-01'}, {type:'icon',source:'device'},
  ]},
  {id: 'wire', type: 'relations', attrs:{display:'string'}, links: [{source: 'roof.0.0', target: {id: 'roof.0.2'}}], style: {opacity: .5}},
  {id: 'guide', type: 'polyline', points: [[0,30],[60,30]], style: {width: 2}},
]}} as const satisfies BlueprintInput;

const incoming: unknown = JSON.parse(JSON.stringify(blueprint));
const converted: ConvertedDocument = convertBlueprint(incoming);
const snapshot: StoredDocument = snapshotDocument(converted);
if (snapshot.structure === converted.structure || JSON.stringify(snapshot) !== JSON.stringify(converted)) {
  throw new Error('Unexpected authored document snapshot from installed package');
}
const reopened: StoredDocument = JSON.parse(JSON.stringify(snapshotDocument({
  ...converted, metadata: {patchMapEditor: {version: 1, linkedDefinitions: [], storageDefinitions: []}},
})));
if (readSnapshotDefinitionSharing(reopened)?.version !== 1) throw new Error('Missing editor metadata from installed package');

const labels: StoredDocument = {
  structure: Array.from({length: 10}, (_, index) => ({
    kind: 'object', id: `text-${index}`, placement: {x: index * 40, y: 0}, bounds: {width: 40, height: 40},
  })),
  appearance: {layoutView: {scene: Array.from({length: 10}, (_, index) => ({
    ref: `text-${index}`, elements: [{id: 'label', kind: 'text', text: `Title ${index}`,
      font: {size: 24}, frame: {width: 40, height: 30}, align: 'center', fill: '#000000'}],
  }))}},
};
const compacted = snapshotDocument(labels, {compactAppearance: true});
if (readSnapshotDefinitionSharing(compacted)?.storageDefinitions.length !== 1) {
  throw new Error('Missing compacted text definition from installed package');
}
const document: StructureDocument = converted;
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
const roof = converted.appearance.layoutView.scene.find(entry => 'ref' in entry && entry.ref === 'roof');
const guideAppearance = converted.appearance.layoutView.scene.find(entry => entry.ref === 'guide');
if (!guideAppearance || !('kind' in guideAppearance) || guideAppearance.kind !== 'line' || guideAppearance.width !== 2) {
  throw new Error('Unexpected line presentation from installed converter');
}
const presentation = roof && 'definition' in roof && roof.definition
  ? converted.appearance.definitions[roof.definition] : roof;
const label = presentation && 'elements' in presentation
  ? presentation.elements?.find(element => element.kind === 'text') : undefined;
const fontSize = label?.kind === 'text' ? label.font?.size : undefined;
const inverter = converted.appearance.layoutView.scene.find(entry => entry.ref === 'inv');
const inverterElements = inverter && 'elements' in inverter ? inverter.elements : undefined;
const inverterLabel = inverterElements?.find(element => element.kind === 'text');
if (inverterLabel?.kind !== 'text' || inverterLabel.font?.size !== 9 || inverterLabel.overflow !== 'ellipsis' ||
    !inverterElements?.some(element => element.kind === 'image' && element.id === 'icon:image:cloudAlert' &&
      /^https:\/\/file\.conalog\.com\/files\/patch-map\/.+\.svg$/.test(element.asset))) {
  throw new Error('Unexpected built-in inverter presentation from installed converter');
}
const {primary, gray, red, black, white} = converted.appearance.palette;
if (!label || label.kind !== 'text' || label.id !== 'text' || label.alpha !== .5 || fontSize !== 9 || label.text !== 'PV' ||
    typeof primary !== 'object' || primary.base !== '#0c73bf' ||
    typeof gray !== 'object' || gray.base !== '#D9D9D9' || typeof red !== 'object' || red.base !== '#EF4444' ||
    black !== '#1A1A1A' || white !== '#FFFFFF' ||
    Object.keys(converted).sort().join(',') !== 'appearance,structure') {
  throw new Error('Unexpected text or document from installed converter');
}

const namedKinds: StructureDocument = {structure:[
  {id:'object',kind:'object',label:'Device',placement:null},
  {id:'grid',kind:'grid',label:'Array',placement:{x:0,y:0},rows:1,columns:1,cellBounds:{width:20,height:40}},
  {id:'connection',kind:'connection',label:'Circuit',links:[{source:'object',target:'grid.0.0'}]},
  {id:'hierarchy',kind:'hierarchy',label:'Membership',source:'object',target:'connection'},
]};
if(createStructure(namedKinds).get('hierarchy')?.label!=='Membership')throw Error('Installed structural label missing');

const imageTemplate: ConvertedDocument = {
  structure:[{id:'device',kind:'object',placement:{x:0,y:0},bounds:{width:40,height:40}}],
  appearance:{assets:{},palette:converted.appearance.palette,definitions:{equipment:{elements:[{id:'icon',kind:'image'}]}},layoutView:{scene:[
    {ref:'device',definition:'equipment',overrides:{elements:[{id:'icon',asset:'/images/device.svg'}]}},
  ]}},
};
if(createStructure(imageTemplate).get('device')?.kind!=='object')throw Error('Shared image template type missing');
