import {convertBlueprint} from '@conalog/patch-map/convert';
import type {BlueprintInput, ConversionResult} from '@conalog/patch-map/convert';
import {createStructure} from '@conalog/patch-map/headless';
import type {StructureDocument} from '@conalog/patch-map/headless';

const blueprint = {data: {children: [
  {id: 'roof', type: 'grid', cells: [[1, 0, 1]], item: {size: 20, components: [
    {type: 'background', source: {fill: 'brand'}},
    {type: 'text', id: 'name', text: 'PV', attrs: {alpha: .5}},
  ]}},
  {id: 'wire', type: 'relations', links: [{source: 'roof.0.0', target: 'roof.0.2'}], style: {opacity: .5}},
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
if (cell?.kind !== 'cell' || cell.bounds.width !== 20 || cell.placement.angle !== 0
    || structure.get('roof.0.1') !== undefined
    || structure.cellsOf('roof').join(',') !== 'roof.0.0,roof.0.2'
    || structure.serialMembersOf('wire')?.join(',') !== 'roof.0.0,roof.0.2') {
  throw new Error('Unexpected grid or connectivity from installed headless and converter exports');
}
const roof = converted.document.appearance.layoutView.scene.find(entry => 'ref' in entry && entry.ref === 'roof');
const label = roof && 'definition' in roof && typeof roof.definition === 'string'
  ? converted.document.appearance.definitions[roof.definition].elements.find(element => element.kind === 'text')
  : undefined;
const fontSize = label?.kind === 'text' ? label.font?.size : undefined;
if (!label || label.kind !== 'text' || label.id !== 'e2' || label.alpha !== .5 || typeof fontSize !== 'object' ||
    !('input' in fontSize) || fontSize.input !== 'textFontSize' || fontSize.fallback !== 9 ||
    converted.targets.get(cell.id)?.componentBindings[1].id !== 'name' ||
    converted.initialInputs.length !== 1 || converted.initialInputs[0].objectIds.length !== 2 ||
    converted.initialInputs[0].inputs.text !== 'PV' ||
    converted.resolveAsset('/unregistered.svg') !== null ||
    converted.resolveImageSource('/unregistered.svg') !== '/unregistered.svg') {
  throw new Error('Unexpected text or binding from installed converter');
}
