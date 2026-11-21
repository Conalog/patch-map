import assert from 'node:assert/strict';
import test from 'node:test';
import {blueprintText} from '../src/blueprint-text.mjs';

test('alpha numeric fonts, complete automatic ranges and its default 16px have distinct v1 policies',()=>{
  for(const [style,size] of [
    [{fontSize:9},9],
    [{fontSize:22},22],
    [{fontSize:'auto',autoFont:{min:8,max:14}},{min:8,max:14}],
    [{fontSize:22,autoFont:{min:8,max:14}},{min:8,max:14}],
    [{},16],
    [{fontSize:'9'},16],
    [{fontSize:0},16],
    [{fontSize:12,autoFont:{min:8}},12],
  ]) {
    const before=structuredClone(style);
    const result=blueprintText(style);
    assert.deepEqual(result.policy,{font:{size},wrap:'none',overflow:'clip'});
    assert.deepEqual(style,before);
    assert.equal(Object.hasOwn(result.policy,'fontSize'),false);
    assert.equal(Object.hasOwn(result.policy,'fit'),false);
  }
});

test('actual service auto-font, automatic wrap width and overflow map without discarding supported policies',()=>{
  const {policy,losses}=blueprintText({fontFamily:'FiraCode',fontWeight:'600',fontSize:'auto',
    autoFont:{min:8,max:14},align:'center',wordWrap:true,breakWords:false,wordWrapWidth:'auto',overflow:'hidden'});
  assert.deepEqual(policy,{font:{size:{min:8,max:14}},wrap:'word',overflow:'clip'});
  assert.ok(!losses.some(row=>['fontSize','autoFont','wordWrapWidth','overflow'].includes(row.field)));
  assert.ok(losses.some(row=>row.field==='fontFamily'));
  assert.ok(losses.some(row=>row.field==='metrics'));
  assert.equal(blueprintText({fontSize:12,wordWrap:true,breakWords:true,overflow:'ellipsis'}).policy.wrap,'char');
  assert.equal(blueprintText({fontSize:12,wordWrap:true,breakWords:true,overflow:'ellipsis'}).policy.overflow,'ellipsis');
  assert.equal(blueprintText({fontSize:12,wordWrap:false,breakWords:true}).policy.wrap,'none');
  // The dashboard inverter and ESS styles omit wordWrap. Alpha ignores both
  // breakWords and its automatic width until wordWrap is explicitly true.
  for(const max of [14,16]) {
    const result=blueprintText({fontSize:'auto',autoFont:{min:8,max},breakWords:true,wordWrapWidth:'auto'});
    assert.deepEqual(result.policy,{font:{size:{min:8,max}},wrap:'none',overflow:'clip'});
    assert.ok(!result.losses.some(row=>row.field==='breakWords'||row.field==='wordWrapWidth'));
  }
});

test('unrepresented font, line, wrap-width and visible-overflow behavior is reported precisely',()=>{
  const {losses}=blueprintText({fontSize:12,autoFont:{min:9,max:4},wordWrap:true,breakWords:true,
    wordWrapWidth:100,overflow:'visible',lineHeight:15,letterSpacing:2,fontStyle:'italic'});
  assert.deepEqual(losses.map(row=>row.field),[
    'autoFont','overflow','wordWrapWidth','breakWords','fontStyle','lineHeight','letterSpacing','metrics',
  ]);
});

test('unsupported text style alpha reports zero and partial opacity without treating one as a loss',()=>{
  for(const alpha of [0,.5,1,undefined]) {
    const {policy,losses}=blueprintText({fontSize:12,overflow:'hidden',alpha});
    assert.equal(losses.filter(row=>row.field==='alpha').length,alpha!==undefined&&alpha!==1 ? 1 : 0);
    assert.equal(Object.hasOwn(policy,'alpha'),false);
    assert.equal(Object.hasOwn(policy,'opacity'),false);
  }
});

test('direct host text policy is validated, detached and restricted to supported fields',()=>{
  const override={font:{size:{min:6,max:18},family:'ignored'},wrap:'char',overflow:'ellipsis',fontSize:99};
  const result=blueprintText({},override);
  assert.deepEqual(result.policy,{font:{size:{min:6,max:18}},wrap:'char',overflow:'ellipsis'});
  override.font.size.max=24;
  assert.equal(result.policy.font.size.max,18);
  for(const invalid of [{font:{size:0}},{font:{size:{min:8,max:7}}},{wrap:'balance'},{overflow:'visible'}]) {
    assert.throws(()=>blueprintText({},invalid),/Invalid componentStyle/);
  }
});
