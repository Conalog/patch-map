import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {createOrderedBatches} from '../src/rect-batch.mjs';

test('late image and shared label material survive a partial block release', () => {
  const plane = new THREE.PlaneGeometry(1, 1);
  const batches = createOrderedBatches(plane);
  const group = new THREE.Group();
  const image = new THREE.Texture();
  const label = new THREE.Texture({width: 12, height: 12});
  const imageSource = new THREE.MeshBasicMaterial({map: image});
  const labelSource = new THREE.MeshBasicMaterial({map: label});
  const rect = new THREE.MeshBasicMaterial();
  rect.userData.rectangle = {color: rect.color, borderColor: rect.color, opacity: 1, borderWidth: 0};
  const images = [], labels = [];
  function add(kind, material) {
    const mesh = new THREE.Mesh(plane, material);
    mesh.renderOrder = group.children.length;
    group.add(mesh);
    if (kind === 'image') mesh.visible = false;
    batches.track(mesh, kind);
    batches.invalidate(mesh);
    return mesh;
  }
  const runs = () => batches.scene.children.filter(mesh => mesh.visible && mesh.geometry.isInstancedBufferGeometry);
  try {
    for (let block = 0; block < 2; block++) {
      images.push(add('image', imageSource), add('image', imageSource));
      labels.push(add('text', labelSource), add('text', labelSource));
      for (let i = 4; i < 512; i++) add('rect', rect);
    }
    batches.prepare(0, 1);
    const before = runs()[0].material;
    image.image = {width: 24, height: 24};
    for (const mesh of images) { mesh.visible = true; batches.invalidate(mesh); }
    batches.prepare(1, 1);
    const [a, b] = runs();
    const shared = a.material;
    assert.notEqual(shared, before);
    assert.equal(b.material, shared);
    let releases = 0;
    shared.addEventListener('dispose', () => releases++);
    for (let block = 0; block < 2; block++) {
      for (const mesh of labels.slice(block * 2, block * 2 + 2)) {
        mesh.visible = false;
        batches.invalidate(mesh);
      }
      batches.prepare(block + 2, 1);
      assert.equal(releases, block);
      if (block === 0) assert.equal(b.material, shared);
    }
    assert.equal(a.material, b.material);
    let imageOnlyReleases = 0;
    a.material.addEventListener('dispose', () => imageOnlyReleases++);
    batches.dispose();
    assert.equal(imageOnlyReleases, 1);
    assert.equal(releases, 1);
  } finally {
    batches.dispose();
    imageSource.dispose(); labelSource.dispose(); rect.dispose();
    image.dispose(); label.dispose(); plane.dispose();
  }
});

test('spare runs are reused before expiring and release only their own resources while idle', {timeout: 8000}, async () => {
  const plane = new THREE.PlaneGeometry(1, 1);
  const batches = createOrderedBatches(plane);
  const group = new THREE.Group();
  const texture = new THREE.Texture({width: 2, height: 2});
  const imageMaterial = new THREE.MeshBasicMaterial({map: texture});
  const paint = new THREE.MeshBasicMaterial();
  paint.userData.rectangle = {color: paint.color, borderColor: paint.color, borderWidth: 0};
  function add(kind, material) {
    const mesh = new THREE.Mesh(plane, material);
    mesh.renderOrder = group.children.length;
    group.add(mesh);
    batches.track(mesh, kind);
    batches.invalidate(mesh);
    return mesh;
  }
  const runs = () => batches.scene.children.filter(mesh => mesh.geometry.isInstancedBufferGeometry);
  try {
    add('rect', paint);
    const icon = add('image', imageMaterial);
    add('rect', paint);
    batches.prepare(0, 1);
    const [active, spare] = runs();
    let geometryReleases = 0;
    let materialReleases = 0;
    const retired = Promise.withResolvers();
    const spareGeometry = spare.geometry;
    spareGeometry.addEventListener('dispose', () => geometryReleases++);
    active.material.addEventListener('dispose', () => materialReleases++);
    spare.addEventListener('dispose', retired.resolve);
    function showIcon(visible) {
      icon.visible = visible;
      batches.invalidate(icon);
      batches.prepare(0, 1);
    }
    showIcon(false);
    assert.equal(spare.visible, false);
    showIcon(true);
    assert.equal(runs()[1], spare);
    assert.equal(spare.geometry, spareGeometry);
    assert.equal(spare.visible, true);
    assert.equal(geometryReleases, 0);
    showIcon(false);
    await retired.promise;
    assert.deepEqual(runs(), [active]);
    assert.equal(geometryReleases, 1);
    assert.equal(materialReleases, 0);
    showIcon(true);
    assert.equal(runs().length, 2);
    assert.notEqual(runs()[1], spare);
    showIcon(false);
    batches.dispose();
    assert.equal(batches.scene.children.length, 0);
    assert.equal(materialReleases, 1);
  } finally {
    batches.dispose();
    imageMaterial.dispose(); paint.dispose(); texture.dispose(); plane.dispose();
  }
});
