import {compileBlueprint,sourceRow} from './blueprint.mjs';
import {authored,layoutOf} from './blueprint-layout.mjs';
import {createReader as layoutReader} from './layout-reader.mjs';
import {createFragments} from './editor-fragment.mjs';
import {createSpatial} from './spatial.mjs';

export function readAppearance(value,row) {
  if (!value) return;
  const style = authored(value);
  if (row?.pointAnchor) {
    const {x,y,...box}=layoutOf(row);
    style.box=box;
  }
  return style;
}
export function createReader(input) {
  const projected=compileBlueprint(input);
  const reader=layoutReader(projected);
  const rows=new Map(input.structure.map(row=>[row.id,row]));
  const get=id=>structuredClone(rows.get(id) ?? sourceRow(reader.structure.get(id)));
  const structure=Object.freeze({...reader.structure,get});
  const appearance=Object.freeze({get:id=>readAppearance(reader.appearance.get(id),reader.structure.get(id))});
  return Object.freeze({structure,appearance,
    spatial:createSpatial(()=>input,id=>rows.get(id)),
    fragments:createFragments(()=>input,id=>rows.get(id)),
    objects:Object.freeze({get(id) {
      const row=reader.structure.get(id);
      return row && {structure:get(id),appearance:readAppearance(reader.appearance.get(id),row),layout:layoutOf(row)};
    }})});
}
