import {blueprintLabel} from '../src/blueprint-label.mjs';
import {blueprintConnectionFields, blueprintLinks, isLegacySingletonString} from '../src/blueprint-connection.mjs';
import {
  compareConversionDecimals, multiplyConversionDecimals, roundConversionNumber, roundConversionNumbers,
} from '../src/conversion-precision.mjs';
import {createDocumentCore} from '../src/core.mjs';
import {blueprintImageTint, blueprintRectangleFill, blueprintRectangleOpacity} from '../src/blueprint-color.mjs';
import {connectionStrokePaths} from '../src/line-stroke.mjs';
import {BlueprintPercentage, blueprintFrame, blueprintRotation, normalizeBlueprintFrame} from '../src/blueprint-frame.mjs';
import {frameAnchors} from '../src/element-geometry.mjs';
import {blueprintText, blueprintTextColor} from '../src/blueprint-text.mjs';
import {allocateHierarchyId} from '../src/hierarchy-id.mjs';

const sides = ['top', 'right', 'bottom', 'left'];

function hasBlueprintScale(attrs) {
  return (attrs?.scaleX ?? 1) !== 1 || (attrs?.scaleY ?? 1) !== 1;
}

function reportTextLosses(style, {font, wrap}, report) {
  const hasRange = typeof font.size === 'object';
  if (!hasRange && style.autoFont !== undefined)
    report('autoFont','Invalid alpha autoFont bounds were ignored; both positive integer bounds are required');
  if (!hasRange && style.fontSize !== undefined && !(Number.isFinite(style.fontSize) && style.fontSize > 0))
    report('fontSize','Invalid alpha fontSize uses its 16px parser fallback');
  if (style.fontWeight !== undefined && font.weight === undefined)
    report('fontWeight','V1 supports weights 300, 400, 500, 600 and 700');
  if (style.overflow !== 'hidden' && style.overflow !== 'ellipsis')
    report('overflow','Alpha visible overflow is clipped to the v1 text frame');
  if (wrap === 'word' && style.wordWrapWidth !== undefined && style.wordWrapWidth !== 'auto')
    report('wordWrapWidth','V1 wraps at its frame width; a separate alpha wrap width is not preserved');
  if (wrap === 'word' && style.breakWords === true)
    report('breakWords','V1 preserves unbroken words; alpha breakWords can split overflowing words');
  if (style.alpha !== undefined && !Number.isFinite(style.alpha))
    report('alpha','Invalid text style alpha was ignored');
  for (const field of ['fontFamily','fontStyle','lineHeight','letterSpacing','align','whiteSpace','leading',
    'stroke','strokeWidth','dropShadow','padding','trim','textBaseline','fontVariant','tagStyles','filters']) {
    if (style[field] !== undefined) report(field,`Authored ${field} is not represented by the v1 text policy`);
  }
  report('metrics','Alpha semantic font metrics and line-breaking decisions can differ from v1 browser text measurement');
}

function fail(id, field, message) {
  throw new Error(`${id}.${field}: ${message}`);
}

function number(value, id, field, minimum = -Infinity) {
  if (!Number.isFinite(value) || value < minimum) fail(id, field, 'invalid number');
  return value;
}

function spacing(value = {}, id, field) {
  if (typeof value === 'number') value = Object.fromEntries(sides.map(side => [side, value]));
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(id, field, 'expected spacing');
  const x = number(value.x ?? 0, id, `${field}.x`);
  const y = number(value.y ?? 0, id, `${field}.y`);
  return Object.fromEntries(sides.map(side => [side, number(value[side] ?? (['left','right'].includes(side) ? x : y), id, `${field}.${side}`)]));
}

function dimension(value, id, field) {
  if (typeof value === 'number') return number(value, id, field, 0);
  const amount = number(value?.value, id, field, 0);
  if (value.unit === 'px') return amount;
  if (value.unit === '%') return new BlueprintPercentage(amount);
  fail(id, field, 'expected px or %');
}

function cssColor(value, colors, id, field) {
  if (Number.isInteger(value) && value >= 0 && value <= 0xffffff) return `#${value.toString(16).padStart(6, '0')}`;
  if (typeof value === 'string' && Object.hasOwn(colors, value)) value = colors[value];
  if (typeof value === 'string' && (value === 'white' || value === 'black' || value === 'transparent' || /^#[\da-f]{3,8}$/i.test(value) || /^hsl\([\d.,% -]+\)$/.test(value))) return value;
  fail(id, field, `unsupported color ${value}`);
}

function authoredOrder(values) {
  return values.map((value, index) => ({value, index})).sort((a, b) =>
    (a.value.attrs?.zIndex ?? a.value.zIndex ?? 0) - (b.value.attrs?.zIndex ?? b.value.zIndex ?? 0) || a.index - b.index).map(entry => entry.value);
}

/** Converts the reference drawing for browser regression tests. Defaults are stored as literals. */
export function convertKuchinashiV1(records, resources = {}, {only = null, assetPrefix = '/artifacts/kuchinashi/assets/'} = {}) {
  if (!Array.isArray(records)) throw new Error('Expected a legacy record array');
  const subset = only === null ? null : new Set(only);
  const source = records.filter(record => !subset || subset.has(record.id));
  const colors = resources.colors ?? {};
  const images = resources.images ?? {};
  const document = {structure: [], appearance: {
    assets: Object.create(null), definitions: Object.create(null), layoutView: {scene: []},
    treeView: {direction: 'left-to-right', defaultNode: {definition: 'treeNode', size: {width: 112, height: 48}}, roots: [], nodes: []},
  }};
  const {appearance} = document;
  const urls = new Map();
  const sceneEntries = new Map();
  const occupied = new Set();
  const cellsById = new Set();
  const inputIds = new Set();
  const excludedConnections = new Set();
  const losses = [];
  const initial = [];
  const linksReport = [];
  const sourceById = new Map(source.map(record => [record.id, record]));
  if (sourceById.size !== source.length) throw new Error('Repeated legacy record ID');
  for (const record of source) {
    if (typeof record.id !== 'string' || !record.id) fail(record.id, 'id', 'nonempty ID required');
    inputIds.add(record.id);
  }
  function loss(id, field, reason) { losses.push({id, field, reason}); }
  function imageAsset(url, id, field) {
    if (typeof url !== 'string' || !Object.hasOwn(images, url)) fail(id, field, 'missing local image mapping');
    if (!urls.has(url)) {
      const asset = `image-${urls.size + 1}.svg`;
      urls.set(url, asset);
      appearance.assets[asset] = {source: assetPrefix + asset};
    }
    return urls.get(url);
  }
  for (const record of source) {
    if (record.type === 'relations') continue;
    if (!['grid', 'item'].includes(record.type)) fail(record.id, 'type', 'unsupported legacy record type');
    const {id, attrs = {}} = record;
    const item = record.type === 'grid' ? record.item : record;
    if (record.type === 'grid' && Object.entries(item.attrs ?? {}).some(([key,value]) =>
      ['x','y','angle','rotation'].includes(key) && value !== 0)) {
      fail(id,'item.attrs','per-cell template transforms require explicit conversion');
    }
    if (hasBlueprintScale(attrs)) loss(id,'attrs','placement scale omitted');
    if (record.type === 'grid' && hasBlueprintScale(item.attrs)) loss(id,'item.attrs','placement scale omitted');
    const upright = item.contentOrientation !== 'follow-item';
    if (![undefined, 'upright', 'follow-item'].includes(item.contentOrientation)) fail(id, 'contentOrientation', 'unsupported orientation');
    const placement = attrs.x === null && attrs.y === null ? null : {
      x: number(attrs.x ?? 0, id, 'attrs.x'), y: number(attrs.y ?? 0, id, 'attrs.y'), angle: number(blueprintRotation(attrs), id, 'attrs.angle'),
    };
    const bounds = {width: number(item.size?.width, id, 'size.width', Number.MIN_VALUE), height: number(item.size?.height, id, 'size.height', Number.MIN_VALUE)};
    const padding = spacing(item.padding, id, 'padding');
    const components = authoredOrder(item.components ?? []);
    const hasPanelBar = record.type === 'grid' && components.some(component => component.type === 'bar');
    let displacedId = 'bar';
    if (hasPanelBar) {
      // The panel workload addresses the operational bar by its canonical ID.
      const authoredIds = new Set();
      for (const [index, component] of components.entries()) {
        if (component.type === 'bar' && component.id === 'bar') continue;
        if (typeof component.id !== 'string' || !component.id) continue;
        if (authoredIds.has(component.id)) fail(id, `components.${index}.id`, 'DUPLICATE_ELEMENT');
        authoredIds.add(component.id);
      }
      for (let suffix = 2; authoredIds.has(displacedId); suffix++) displacedId = `bar-${suffix}`;
    }
    let hasBar = false;
    const templateAlpha = record.type === 'grid' ? number(item.attrs?.alpha ?? 1,id,'item.attrs.alpha',0) : 1;
    const elements = components.map((component, index) => {
      const field = `components.${index}`;
      const bar = component.type === 'bar';
      const elementId = hasPanelBar && bar ? 'bar' : component.id === 'bar' ? displacedId : component.id;
      const attrs = component.attrs ?? {};
      const placement = component.placement ?? (component.type === 'bar' ? 'bottom' : 'center');
      if (!Object.hasOwn(frameAnchors,placement)) fail(id, `${field}.placement`, 'unsupported anchor');
      const margin = spacing(component.margin, id, `${field}.margin`);
      const offsets = {x:number(attrs.x ?? 0, id, `${field}.attrs.x`), y:number(attrs.y ?? 0, id, `${field}.attrs.y`)};
      const fullSize = ['background','text'].includes(component.type);
      const frame = normalizeBlueprintFrame(blueprintFrame(component.type, placement, padding, margin, offsets, {
        width: fullSize ? '100%' : dimension(component.size?.width ?? {unit:'%',value:100}, id, `${field}.size.width`),
        height: fullSize ? '100%' : dimension(component.size?.height ?? {unit:'%',value:100}, id, `${field}.size.height`),
      }));
      if (blueprintRotation(attrs) !== 0 || hasBlueprintScale(attrs)) {
        fail(id, `${field}.attrs`, 'component rotation and scale require explicit conversion');
      }
      const ownerAlpha = multiplyConversionDecimals(number(record.attrs?.alpha ?? 1,id,'attrs.alpha',0), templateAlpha);
      const authoredAlpha = multiplyConversionDecimals(ownerAlpha,
        number(attrs.alpha ?? 1,id,`${field}.attrs.alpha`,0));
      if (compareConversionDecimals(authoredAlpha,1) > 0) fail(id,field,'alpha must be at most 1');
      const alpha = roundConversionNumber(authoredAlpha);
      const base = {id: elementId, frame, visible: component.show !== false,
        ...(upright && component.type !== 'background' ? {orientation:'readable'} : {})};
      if (component.type === 'icon') {
        const tint = blueprintImageTint(Object.hasOwn(colors, component.tint) ? colors[component.tint] : component.tint);
        if (component.tint != null && tint === undefined)
          loss(id,`${field}.tint`,'Unresolved image tint');
        return {...base, kind:'image',
          asset:imageAsset(component.source?.src,id,`${field}.source.src`),
          ...(tint !== undefined && tint !== '#ffffff' ? {tint} : {}),
          ...(alpha !== 1 ? {alpha} : {})};
      }
      if (component.type === 'text') {
        const style = component.style ?? {};
        const text = blueprintText(style);
        const textAlpha = roundConversionNumber(multiplyConversionDecimals(authoredAlpha,text.alpha));
        reportTextLosses(style, text.policy, (key, reason) => loss(id,`${field}.style.${key}`,reason));
        if (component.split) loss(id,`${field}.split`,'Alpha fixed-character split is not represented by the v1 wrap policy');
        return {...base,kind:'text',text:component.text ?? '',fill:cssColor(blueprintTextColor(component),colors,id,`${field}.style.fill`),
          ...(textAlpha !== 1 ? {alpha: textAlpha} : {}),
          ...text.policy,
          ...(frame.anchor && frame.anchor !== 'center' ? {align:frame.anchor === 'none' ? 'left-top' : frame.anchor} : {})};
      }
      if (!['background','bar'].includes(component.type) || ![undefined,'rect'].includes(component.source?.type)) fail(id,field,'unsupported legacy component');
      const source = component.source ?? {};
      const fill = cssColor(source.fill ?? '#ffffff',colors,id,`${field}.source.fill`);
      const tint = cssColor(component.tint ?? 0xffffff,colors,id,`${field}.tint`);
      const {alpha:rectAlpha} = blueprintRectangleOpacity(authoredAlpha,fill);
      const element = {...base,kind:'rect',...(rectAlpha !== 1 ? {alpha:rectAlpha} : {}),
        fill:blueprintRectangleFill(fill,tint),radius:number(source.radius ?? 0,id,`${field}.source.radius`,0)};
      if ((source.borderWidth ?? 0) > 0) {
        element.border = {width:number(source.borderWidth,id,`${field}.source.borderWidth`,0),
          color:cssColor(source.borderColor,colors,id,`${field}.source.borderColor`)};
      }
      if (bar) {
        if (hasBar) fail(id,field,'expected at most one operational bar per panel');
        hasBar = true;
        element.frame.heightFraction = 1;
      }
      return element;
    });
    appearance.definitions[id] = {elements};
    const attributes = structuredClone(attrs);
    for (const key of ['x','y','angle','rotation','scaleX','scaleY','zIndex','alpha']) delete attributes[key];
    delete attributes.label;
    const row = {kind:record.type === 'grid' ? 'grid':'object',id,...blueprintLabel(record),placement,...(Object.keys(attributes).length ? {attributes}: {})};
    function addCell(cellId) {
      if (occupied.has(cellId) || inputIds.has(cellId)) fail(id,'cells','duplicate generated ID');
      occupied.add(cellId); cellsById.add(cellId);
    }
    if (record.type === 'grid') {
      if (!Array.isArray(record.cells) || !record.cells.length) fail(id,'cells','nonempty rectangular grid required');
      const columns = Math.max(...record.cells.map(values=>values.length));
      if (!columns) fail(id,'cells','positive column count required');
      const emptyCells = [], filledCells = [], hiddenCells = [];
      for (let r = 0; r < record.cells.length; r++) {
        for (let c = 0; c < columns; c++) {
          const value = record.cells[r][c];
          if (![undefined,null,0,1].includes(value)) fail(id,`cells.${r}.${c}`,'legacy string cell data requires explicit service mapping');
          const present = value === 1 || (value === 0 && record.inactiveCellStrategy === 'hide');
          (present ? filledCells : emptyCells).push([r,c]);
          if (present) {
            addCell(`${id}.${r}.${c}`);
            if (value === 0) hiddenCells.push({cell:[r,c],visible:false});
          }
        }
      }
      Object.assign(row,{rows:record.cells.length,columns,cellBounds:bounds,gap:{x:number(record.gap?.x ?? 0,id,'gap.x'),y:number(record.gap?.y ?? 0,id,'gap.y')}});
      if (emptyCells.length) row[filledCells.length < emptyCells.length ? 'filledCells':'emptyCells'] = filledCells.length < emptyCells.length ? filledCells : emptyCells;
      document.structure.push(row);
      const entry = {ref:id,definition:id,visible:record.show !== false};
      if (hiddenCells.length) entry.cellOverrides = hiddenCells;
      sceneEntries.set(id,entry);
    } else {
      if (occupied.has(id)) fail(id,'id','duplicate object');
      occupied.add(id);
      document.structure.push({...row,bounds});
      sceneEntries.set(id,{ref:id,definition:id,visible:record.show !== false});
    }
  }
  const connectionParents = [];
  for (const record of source.filter(record=>record.type === 'relations')) {
    const {id,style = {}} = record;
    const {attributes, parent} = blueprintConnectionFields(record.attrs);
    const authoredLinks = blueprintLinks(record.links ?? []);
    if (isLegacySingletonString(authoredLinks, attributes, ref => cellsById.has(ref))) {
      excludedConnections.add(id);
      loss(id,'links','Removed the legacy single-panel self-connected string and its hierarchy reference; panel retained');
      continue;
    }
    const links = [];
    for (const [index,link] of authoredLinks.entries()) {
      if (!occupied.has(link.source) || !occupied.has(link.target)) {
        if (subset) continue;
        fail(id,`links.${index}`,'unknown endpoint');
      }
      links.push(link);
    }
    if (links.length === 0) {
      if (!subset) fail(id,'links','empty connection requires explicit service mapping');
      excludedConnections.add(id);
      loss(id,'links','No retained links in the selected sample');
      continue;
    }
    document.structure.push({kind:'connection',id,...blueprintLabel(record),links,
      ...(Object.keys(attributes).length ? {attributes} : {})});
    if (parent !== undefined) connectionParents.push([id,parent]);
    linksReport.push({id,total:authoredLinks.length,included:links.length,excluded:authoredLinks.length-links.length});
    const definition = {kind:'line',color:cssColor(style.color ?? '#808080',colors,id,'style.color'),
      width:number(style.width ?? 1,id,'style.width',Number.MIN_VALUE),
      cap:style.cap ?? 'butt',join:style.join ?? 'miter'};
    if (!['round','butt','square'].includes(definition.cap) || !['round','miter','bevel'].includes(definition.join)) fail(id,'style','unsupported cap/join');
    if (style.alpha !== undefined && style.opacity !== undefined) fail(id,'style','alpha and opacity conflict');
    const ownerAlpha = number(record.attrs?.alpha ?? 1,id,'attrs.alpha',0);
    const styleOpacity = style.opacity ?? style.alpha;
    const authoredAlpha = multiplyConversionDecimals(ownerAlpha,number(styleOpacity ?? 1,id,'style.opacity',0));
    if (ownerAlpha > 1 || (styleOpacity ?? 1) > 1) fail(id,'style.opacity','expected opacity at most 1');
    const alpha = roundConversionNumber(authoredAlpha);
    if (alpha !== 1 || styleOpacity !== undefined) definition.alpha = alpha;
    if (alpha < 1 && links.length > 1 && connectionStrokePaths(links).length > 1) {
      loss(id,'style.opacity','Separate translucent branches can composite darker where they overlap');
    }
    sceneEntries.set(id,{ref:id,...definition,visible:record.show !== false});
  }
  const allIds = new Set([...inputIds,...occupied]);
  const childIds = new Set();
  for (const [connectionId,parent] of connectionParents) {
    if (occupied.has(parent)) {
      const id = allocateHierarchyId(connectionId, allIds);
      childIds.add(connectionId);
      document.structure.push({kind:'hierarchy',id,source:parent,target:connectionId});
    } else if (!subset) {
      loss(connectionId,'attrs.metadata.parent',`Parent ${parent} is absent; connection retained as a root`);
    }
  }
  appearance.layoutView.scene = authoredOrder(source).flatMap(record=>sceneEntries.has(record.id) ? [sceneEntries.get(record.id)] : []);
  let treeDefinition = 'treeNode';
  while (Object.hasOwn(appearance.definitions, treeDefinition)) treeDefinition += ':tree';
  appearance.treeView.defaultNode.definition = treeDefinition;
  appearance.definitions[treeDefinition] = {elements:[
    {id:'body',kind:'rect',fill:'#e6edf5',radius:5},
    {id:'label',kind:'text',text:'Panel',fill:'#1f2937',font:{size:{min:8,max:32}},frame:{inset:5}},
  ]};
  const treeRefs = new Set();
  for (const row of document.structure.filter(row=>row.kind === 'hierarchy')) treeRefs.add(row.source);
  for (const row of document.structure.filter(row=>row.kind === 'connection')) if (!childIds.has(row.id)) treeRefs.add(row.id);
  appearance.treeView.roots = [...treeRefs];
  for (const ref of [...treeRefs,...document.structure.filter(row=>row.kind === 'connection').map(row=>row.id)]) {
    if (appearance.treeView.nodes.some(node=>node.ref === ref)) continue;
    appearance.treeView.nodes.push({ref,overrides:{elements:[{id:'label',text:sourceById.get(ref)?.label ?? ref}]}});
  }
  Object.assign(document,roundConversionNumbers(document));
  for (const view of ['layoutView','treeView']) createDocumentCore(document,view).dispose();
  return {document,initial:roundConversionNumbers(initial),resources:urls,losses,inventory:{
    grids:document.structure.filter(row=>row.kind === 'grid').length,objects:document.structure.filter(row=>row.kind === 'object').length,
    panels:cellsById.size,connections:document.structure.filter(row=>row.kind === 'connection').length,
    hierarchy:document.structure.filter(row=>row.kind === 'hierarchy').length,
    parents:new Set(document.structure.filter(row=>row.kind === 'hierarchy').map(row=>row.source)).size,
    links:linksReport.reduce((sum,row)=>sum+row.included,0),linksReport,
    removedConnections:[...excludedConnections],
  }};
}
