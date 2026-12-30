import {
  InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, LessDepth,
  Mesh, NoBlending, Scene,
} from 'three/webgpu';
import {float, instanceIndex, vec3} from 'three/tsl';

const renderers = new WeakMap();
const frontInstances = 96;

function drawCount(mesh) {
  if (mesh.userData.emptyBatch) return 0;
  return mesh.geometry.isInstancedBufferGeometry ? mesh.geometry.instanceCount : 1;
}

function depthGeometry(pair, source, first) {
  if (!first) {
    pair.slice?.geometry.dispose();
    pair.slice = undefined;
    return source;
  }
  const count = source.instanceCount - first;
  let slice = pair.slice;
  if (!slice || slice.source !== source || slice.first !== first || slice.geometry.instanceCount !== count) {
    slice?.geometry.dispose();
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(source.index.clone());
    let original, data;
    for (const [name, attr] of Object.entries(source.attributes)) {
      if (!attr.isInterleavedBufferAttribute || !attr.data.isInstancedInterleavedBuffer) {
        geometry.setAttribute(name, attr.clone());
        continue;
      }
      if (!data) {
        original = attr.data;
        const stride = original.stride;
        data = new InstancedInterleavedBuffer(original.array.subarray(first * stride, (first + count) * stride), stride)
          .setUsage(original.usage);
      }
      geometry.setAttribute(name, new InterleavedBufferAttribute(data, attr.itemSize, attr.offset, attr.normalized));
    }
    geometry.instanceCount = count;
    slice = pair.slice = {source, geometry, first, original, data, version: original.version};
  }
  if (slice.version !== slice.original.version) {
    slice.data.needsUpdate = true;
    slice.version = slice.original.version;
  }
  return slice.geometry;
}

function createDepthPass() {
  const scene = new Scene();
  const meshes = new WeakMap();
  const materials = new WeakMap();
  const occluders = new Set();

  function releaseOccluder(pair) {
    if (!pair.opaque) return;
    scene.remove(pair.opaque);
    pair.opaque = undefined;
    pair.slice?.geometry.dispose();
    pair.slice = undefined;
    occluders.delete(pair);
  }

  function passes(source) {
    let pair = materials.get(source);
    if (pair) return pair;
    const opaque = source.clone();
    const ordered = source.clone();
    if (source.positionNode) {
      const position = vec3(source.positionNode.xy, float(instanceIndex));
      opaque.positionNode = ordered.positionNode = position;
    }
    // Record actual opaque coverage, including sampled texture alpha. In the
    // ordered pass equal depth is rejected because that sample is already drawn.
    opaque.maskNode = source.colorNode.a.greaterThanEqual(1);
    opaque.transparent = false;
    opaque.blending = NoBlending;
    opaque.depthWrite = true;
    opaque.depthTest = ordered.depthTest = true;
    opaque.depthFunc = ordered.depthFunc = LessDepth;
    pair = {opaque, ordered};
    materials.set(source, pair);
    source.addEventListener('dispose', function dispose() {
      opaque.dispose();
      ordered.dispose();
      materials.delete(source);
      source.removeEventListener('dispose', dispose);
    });
    return pair;
  }

  function place(target, source, layer) {
    target.position.set(source.position.x, source.position.y, layer);
    target.rotation.copy(source.rotation);
    target.scale.copy(source.scale);
    target.visible = true;
  }

  function add(source, layer, count, frontStart) {
    let pair = meshes.get(source);
    const material = passes(source.material);
    if (!pair) {
      const ordered = new Mesh(source.geometry, material.ordered);
      ordered.frustumCulled = false;
      pair = {ordered};
      meshes.set(source, pair);
      source.addEventListener('removed', function remove() {
        scene.remove(ordered);
        releaseOccluder(pair);
        meshes.delete(source);
        source.removeEventListener('removed', remove);
      });
      scene.add(ordered);
    }
    const {ordered} = pair;
    ordered.geometry = source.geometry;
    ordered.material = material.ordered;
    place(ordered, source, layer);
    ordered.renderOrder = layer;
    if (layer + count <= frontStart) return;
    const first = Math.max(0, frontStart - layer);
    const geometry = depthGeometry(pair, source.geometry, first);
    if (!pair.opaque) {
      pair.opaque = new Mesh(geometry, material.opaque);
      pair.opaque.frustumCulled = false;
      scene.add(pair.opaque);
      occluders.add(pair);
    }
    pair.opaque.geometry = geometry;
    pair.opaque.material = material.opaque;
    place(pair.opaque, source, layer + first);
    pair.opaque.renderOrder = -layer;
  }

  return {
    scene,
    prepare(draws, count) {
      for (const mesh of scene.children) mesh.visible = false;
      draws.sort((a, b) => a.renderOrder - b.renderOrder);
      const frontStart = Math.max(0, count - frontInstances);
      let layer = 0;
      for (const mesh of draws) {
        const count = drawCount(mesh);
        add(mesh, layer, count, frontStart);
        layer += count;
      }
      for (const pair of occluders) if (!pair.opaque.visible) releaseOccluder(pair);
    },
  };
}

export function drawWithDepth(renderer, source, camera, view) {
  let count = 0, area = 0;
  for (const mesh of source.children) {
    if (!mesh.visible) continue;
    const instances = drawCount(mesh);
    if (!instances) continue;
    count += instances;
    area += mesh.userData.batchArea ?? Math.abs(mesh.scale.x * mesh.scale.y);
  }
  if (count < 256) return false;
  // An extra depth draw pays off in dense scenes. Use submitted area as a
  // cheap upper estimate of fragment work, keeping sparse scenes single-pass.
  if (area * view.zoom ** 2 < 2 * view.width * view.height) return false;
  let pass = renderers.get(renderer);
  if (!pass) renderers.set(renderer, pass = createDepthPass());
  const draws = source.children.filter(mesh => mesh.visible && drawCount(mesh) > 0);
  const near = camera.near;
  pass.prepare(draws, count);
  camera.near = -count - 1;
  camera.updateProjectionMatrix();
  try {
    renderer.render(pass.scene, camera);
    return true;
  } finally {
    camera.near = near;
    camera.updateProjectionMatrix();
  }
}
