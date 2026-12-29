import {artwork, authored, layoutOf, pointOrigin, scale} from './blueprint-layout.mjs';
import {validateGeoreference} from './spatial.mjs';

const pairs = (points,factor) => points.map(([x,y]) => [x*factor,y*factor]);
function check(value, code) { if (!value) throw new TypeError(code); }
function boxFor(layer, definitions) {
  if (!layer?.definition) return layer?.box;
  check(!layer.box,'MIXED_INLINE_APPEARANCE');
  const base = definitions?.[layer.definition]?.box;
  return layer.overrides?.box ? {...base,...layer.overrides.box} : base;
}
export function compileRow(input, layer, definitions) {
  const {kind,geometry:g,...rest} = input;
  if (kind === 'connection' || kind === 'hierarchy') return input;
  if (kind === 'grid') {
    check(g?.gap && g.cellBounds && !('kind' in g),'GRID_GEOMETRY_REQUIRED');
    const {gap,cellBounds,...placement} = g;
    check(!boxFor(layer,definitions),'UNEXPECTED_BOX');
    return {...rest,kind,placement:artwork(placement),gap:artwork(gap),cellBounds:artwork(cellBounds)};
  }
  check(kind === 'entity' || kind === 'annotation','INVALID_BLUEPRINT_KIND');
  check(kind !== 'annotation' || (g && !('attributes' in rest)),'INVALID_ANNOTATION');
  const row = {...rest,role:kind,kind:'object'};
  if (g === null) return {...row,placement:null};
  check(g && typeof g==='object','GEOMETRY_REQUIRED');
  const box = boxFor(layer,definitions);
  if (g.kind === 'point') {
    check(Object.keys(g).every(k=>['kind','x','y'].includes(k)),'INVALID_POINT');
    const {angle=0,anchor='center',...size} = box ?? {};
    const bounds = artwork(size);
    const placement = {...pointOrigin({x:g.x*scale,y:g.y*scale,angle},bounds,anchor),angle};
    check(Number.isFinite(g.x) && Number.isFinite(g.y),'INVALID_POINT');
    return {...row,placement,pointAnchor:anchor,...(Object.keys(bounds).length && {bounds})};
  }
  check(!box,'UNEXPECTED_BOX');
  if (g.kind === 'rect') {
    const {kind,width,height,...placement} = g;
    return {...row,placement:artwork(placement),bounds:artwork({width,height})};
  }
  check(g.kind==='path'||g.kind==='polygon','INVALID_GEOMETRY');
  const rings = g.kind==='polygon' ? g.rings : [g.points];
  check(Array.isArray(rings) && rings.length,'INVALID_RINGS');
  for (const points of rings) {
    check(Array.isArray(points) && points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)), 'INVALID_VERTICES');
    if (g.kind==='polygon') check(points.length>=4 && points[0].every((x,i)=>x===points.at(-1)[i]),'INVALID_RING');
  }
  return {...row,kind:'polyline',points:pairs(rings[0],scale),...(g.kind==='polygon'&&{rings:rings.map(r=>pairs(r,scale))})};
}

export function sourceRow(row) {
  if (!row) return;
  const {kind,role,placement,bounds,pointAnchor,rings,points,...rest} = row;
  if (kind==='connection'||kind==='hierarchy') return row;
  if (kind==='grid') {
    const {cellBounds,gap,...fields}=rest;
    return {...fields,kind,geometry:{...authored(placement),cellBounds:authored(cellBounds),gap:authored(gap)}};
  }
  if (kind==='polyline') return {...rest,kind:role,geometry:rings ?
    {kind:'polygon',rings:rings.map(r=>pairs(r,1/scale))}:{kind:'path',points:pairs(points,1/scale)}};
  const result = {...rest,kind:kind==='cell'?'cell':role??'entity',geometry:null};
  if (placement) {
    if (pointAnchor) {
      const {x,y}=layoutOf(row);
      result.geometry={kind:'point',x,y};
    } else result.geometry={kind:'rect',...authored(placement),...authored(bounds)};
  }
  return result;
}

export function compileLayer(layer,row,definitions) {
  if (!row?.rings) return artwork(layer);
  const paint = layer.definition ? {...definitions[layer.definition],...layer.overrides} : layer;
  check(paint.kind==='polygon' && (paint.fill || paint.border),'INVALID_POLYGON_PAINT');
  return {ref:layer.ref,kind:'line',rings:row.rings,polygonBorder:!!paint.border,
    ...(paint.fill && {polygonFill:paint.fill}),polygonAlpha:paint.alpha??1,alpha:paint.alpha??1,
    width:(paint.border?.width??0.025)*scale,color:paint.border?.color??'#000000',
    visible:layer.visible??paint.visible??true,interactive:layer.interactive??true};
}
export function compileBlueprint(input) {
  check(Array.isArray(input?.structure),'STRUCTURE_ARRAY_REQUIRED');
  validateGeoreference(input.georeference);
  const {appearance={},structure,metadata,georeference}=input;
  const {layoutView,definitions,treeView}=appearance;
  const bindings = new Map(layoutView?.scene.map(e=>[e.ref,e]));
  const rows = structure.map(r=>compileRow(r,bindings.get(r.id),definitions));
  const index = new Map(rows.map(r=>[r.id,r]));
  const visual = {...appearance};
  if (definitions) visual.definitions=Object.fromEntries(Object.entries(definitions).filter(([,v])=>v.kind!=='polygon').map(([k,v])=>[k,artwork(v)]));
  if (layoutView) visual.layoutView={...layoutView,scene:layoutView.scene.map(l=>compileLayer(l,index.get(l.ref),definitions))};
  if (treeView) visual.treeView={...treeView,defaultNode:artwork(treeView.defaultNode),...(treeView.nodes && {nodes:artwork(treeView.nodes)})};
  return {structure:rows,appearance:visual,...(metadata!==undefined&&{metadata}),registration:{value:georeference??null}};
}
