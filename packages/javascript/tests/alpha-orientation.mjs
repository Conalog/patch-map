// Optional differential check; requires the local js-v1.0.0-alpha.12 Git tag.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {transform} from 'esbuild';
import {projectElement} from '../src/element-geometry.mjs';

const tag = 'js-v1.0.0-alpha.12';
const source = execFileSync('git', ['show', tag + ':packages/javascript/src/semantic/geometry.ts'], {encoding:'utf8'});
const {code} = await transform(source, {loader:'ts', format:'esm'});
const alpha = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const result = {tag, cases:0, maximumError:0};

for (const angle of [45,135]) for (const scaleX of [-1,1]) for (const scaleY of [-1,1]) {
  const object = {x:240,y:180,angle,scaleX,scaleY,width:80,height:100};
  const affine = alpha.createPatchMapAffine(object.x,object.y,angle,scaleX,scaleY);
  const radians = angle * Math.PI / 180;
  for (const kind of ['text','image','bar']) {
    // Put text off center in both axes so a mistaken owner-centered flip is detectable.
    const rect = kind === 'bar' ? {x:8,y:50,width:64,height:42} : {x:6,y:9,width:42,height:30};
    const anchor = kind === 'bar' ? alpha.applyPatchMapAffine(affine,[40,50]) : undefined;
    const center = alpha.applyPatchMapAffine(affine,[rect.x+rect.width/2,rect.y+rect.height/2]);
    const expected = {center:[0,0],basis:[0,0,0,0],width:0,height:0};
    alpha.writePatchMapReadableRect(expected, {
      affine,localBounds:[rect.x,rect.y,rect.width,rect.height],visibleCenter:center,
    },1,0,0,1,1,anchor);
    const definition = {orientation:'readable', kind:kind==='bar'?'rect':kind};
    if (kind==='bar') definition.frame={anchor:'bottom',heightFraction:{input:'output'}};
    const actual = projectElement(object,definition,rect);
    const x = object.x+actual.x*Math.cos(radians)-actual.y*Math.sin(radians);
    const y = object.y+actual.x*Math.sin(radians)+actual.y*Math.cos(radians);
    const theta = radians+actual.angle;
    const projected = [x,y,Math.cos(theta),Math.sin(theta),-Math.sin(theta),Math.cos(theta),actual.width,actual.height];
    const reference = [...expected.center,...expected.basis,expected.width,expected.height];
    const error = Math.max(...projected.map((value,i)=>Math.abs(value-reference[i])));
    assert.ok(error<1e-9,JSON.stringify({angle,scaleX,scaleY,kind,error}));
    result.cases++;
    result.maximumError=Math.max(result.maximumError,error);
  }
}
console.log(JSON.stringify(result));
