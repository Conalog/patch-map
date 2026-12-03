import test from 'node:test';
import assert from 'node:assert/strict';
import {intersectsLabelWindow, labelWindow, screenToWorld} from '../src/camera-geometry.mjs';

test('clockwise camera inverse recovers the drawn world point under pan and zoom', () => {
  const view = {angle:90,cos:0,sin:1,width:300,height:200,x:150,y:100,zoom:2};
  assert.deepEqual(screenToWorld(view, 166, 124), {x:12, y:-8});
  assert.deepEqual(screenToWorld({...view,angle:0,cos:1,sin:0}, 166, 124), {x:8, y:12});
});

test('label culling rejects the empty corners of the rotated viewport envelope', () => {
  const view = {angle:45,cos:Math.SQRT1_2,sin:Math.SQRT1_2,width:200,height:40,x:100,y:20,zoom:1};
  const window = labelWindow(view);
  const rect = (x,y,r = 1) => ({left:x-r,right:x+r,top:y-r,bottom:y+r});
  assert.ok(window.right > 66 && window.bottom > 66);
  assert.equal(intersectsLabelWindow(rect(65,65),window),false);
  assert.equal(intersectsLabelWindow(rect(65,-65),window),true);
  // A label crossing the view still contributes even if its center lies outside.
  assert.equal(intersectsLabelWindow(rect(18,18,5),window),true);
  assert.equal(intersectsLabelWindow(rect(0,0),null),false);
});

test('label culling requires positive viewport coverage rather than boundary contact', () => {
  const window = labelWindow({angle:0,cos:1,sin:0,width:100,height:80,x:0,y:0,zoom:1});
  for (const box of [
    {left:-10,right:0,top:10,bottom:20},
    {left:100,right:110,top:10,bottom:20},
    {left:10,right:20,top:-10,bottom:0},
    {left:10,right:20,top:80,bottom:90},
    {left:10,right:10,top:10,bottom:20},
    {left:10,right:20,top:10,bottom:10},
  ]) assert.equal(intersectsLabelWindow(box,window),false);
  assert.equal(intersectsLabelWindow({left:99,right:110,top:10,bottom:20},window),true);

  const rotated = {...window,center:{x:50,y:40},halfWidth:50,halfHeight:40,cos:1,sin:0,ac:1,as:0,
    left:-100,right:200,top:-100,bottom:200};
  assert.equal(intersectsLabelWindow({left:100,right:110,top:10,bottom:20},rotated),false);
});
