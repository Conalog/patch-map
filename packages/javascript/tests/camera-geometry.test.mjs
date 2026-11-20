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
