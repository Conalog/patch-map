import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {createOrderedBatches} from '../src/rect-batch.mjs';

test('selection toggles preserve the ordered instance data produced by a full rewrite', () => {
  const plane = new THREE.PlaneGeometry(1, 1);
  const material = new THREE.MeshBasicMaterial();
  material.userData.rectangle = {color: new THREE.Color('#ef6c00'), borderColor: new THREE.Color(),
    borderWidth: 0, radius: 0, opacity: 1, selectionStrokeCssPx: 3};
  function setup() {
    const batches = createOrderedBatches(plane);
    const group = new THREE.Group();
    group.position.set(40, 21, 0);
    group.rotation.z = Math.PI / 4;
    const make = (kind, visible) => {
      const mesh = new THREE.Mesh(plane, material);
      group.add(mesh);
      mesh.visible = visible;
      mesh.renderOrder = group.children.length;
      mesh.scale.set(-20, -12, 1);
      batches.track(mesh, kind);
      return mesh;
    };
    const lower = make('rect', false), divider = make('image', false), upper = make('rect', false);
    return {batches, group, lower, divider, upper};
  }
  const actual = setup(), reference = setup();
  function select(target, state) {
    actual.batches.setSelectionOutlineVisible(actual[target], state);
    reference[target].visible = state;
    reference.batches.invalidate(reference[target]);
  }
  function change(fn) { fn(actual); fn(reference); }
  function contents(batch) {
    batch.prepare(0, 1);
    return batch.scene.children.filter(mesh => mesh.visible && mesh.geometry.isInstancedBufferGeometry)
      .map(mesh => {
        const attr = mesh.geometry.getAttribute('rectBounds');
        return [mesh.renderOrder, [...attr.data.array.slice(0, mesh.geometry.instanceCount * attr.data.stride)]];
      });
  }
  function compare() { assert.deepEqual(contents(actual.batches), contents(reference.batches)); }
  try {
    select('lower', true); // Before the first run exists.
    compare();
    select('lower', false); select('upper', true); select('lower', true);
    compare();
    change(({group, batches, lower, upper}) => {
      group.visible = false;
      batches.invalidate(lower); batches.invalidate(upper);
    });
    select('upper', false); select('upper', true);
    compare();
    change(({group, batches, lower, upper, divider}) => {
      group.visible = true; lower.position.x = -17; lower.scale.set(14, 27, 1);
      batches.invalidate(lower); batches.invalidate(upper);
      divider.visible = true; batches.invalidate(divider); // Split a run around the image.
    });
    select('lower', false); select('upper', false);
    compare();
    select('upper', true); select('lower', true);
    compare();
    change(({batches, divider}) => { divider.visible = false; batches.invalidate(divider); });
    select('upper', false);
    compare();
  } finally { actual.batches.dispose(); reference.batches.dispose(); plane.dispose(); material.dispose(); }
});
