import * as THREE from 'three';
import {rectangleLayer, textureLayer} from './three-backend.mjs';

const names = ['rectBounds', 'rectShape', 'rectFill', 'rectBorder', 'rectTiming'];
function place(source, frame) {
  const group = source.parent;
  const angle = group.rotation.z;
  const sine = angle ? Math.sin(angle) : 0;
  const cosine = angle ? Math.cos(angle) : 1;
  frame.x = group.position.x + source.position.x * cosine - source.position.y * sine;
  frame.y = group.position.y + source.position.x * sine + source.position.y * cosine;
  frame.angle = angle + source.rotation.z;
  frame.sine = frame.angle ? Math.sin(frame.angle) : 0;
  frame.cosine = frame.angle ? Math.cos(frame.angle) : 1;
  frame.width = source.scale.x;
  frame.height = -source.scale.y;
  return frame;
}

export function meshBounds(mesh) {
  const frame = place(mesh, {});
  const halfWidth = (Math.abs(frame.cosine) * frame.width + Math.abs(frame.sine) * frame.height) / 2;
  const halfHeight = (Math.abs(frame.sine) * frame.width + Math.abs(frame.cosine) * frame.height) / 2;
  return {left: frame.x - halfWidth, right: frame.x + halfWidth,
    top: frame.y - halfHeight, bottom: frame.y + halfHeight};
}

function makeRun(plane, material) {
  const mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), material);
  mesh.frustumCulled = false;
  let capacity = 0;
  let count = 0;
  let buffers = [];
  let firstChange = Infinity;
  let lastChange = -1;

  function write(index, frame, source) {
    const offset = index * 4;
    const uniforms = source.material.userData.rectangle;
    const fill = uniforms.color;
    const border = uniforms.borderColor;
    const motion = source.userData.heightMotion;
    const visible = source.visible && source.parent.visible && frame.width > 0 && (frame.height > 0 || motion?.height > 0);
    const bound = buffers[0].array;
    const shape = buffers[1].array;
    const color = buffers[2].array;
    const outline = buffers[3].array;
    const timing = buffers[4].array;
    bound[offset] = frame.x;
    bound[offset + 1] = frame.y;
    bound[offset + 2] = visible ? frame.width : 0;
    bound[offset + 3] = visible ? frame.height : 0;
    shape[offset] = frame.sine;
    shape[offset + 1] = frame.cosine;
    shape[offset + 2] = uniforms.radius;
    shape[offset + 3] = uniforms.stroke;
    color[offset] = fill.r;
    color[offset + 1] = fill.g;
    color[offset + 2] = fill.b;
    color[offset + 3] = uniforms.opacity;
    outline[offset] = border.r;
    outline[offset + 1] = border.g;
    outline[offset + 2] = border.b;
    outline[offset + 3] = uniforms.borderWidth;
    timing[offset] = visible && motion ? motion.height : bound[offset + 3];
    timing[offset + 1] = motion?.shiftY ?? 0;
    timing[offset + 2] = motion?.start ?? 0;
    timing[offset + 3] = motion?.end ?? 0;
    firstChange = Math.min(firstChange, index);
    lastChange = Math.max(lastChange, index);
  }

  return {
    mesh,
    begin(order) {
      count = 0;
      mesh.renderOrder = order;
      mesh.visible = true;
    },
    push(frame, source) {
      if (count === capacity) {
        capacity = Math.max(16, capacity * 2);
        const geometry = new THREE.InstancedBufferGeometry().copy(plane);
        buffers = names.map((name, index) => {
          const values = new Float32Array(capacity * 4);
          if (buffers[index]) values.set(buffers[index].array);
          const attribute = new THREE.InstancedBufferAttribute(values, 4).setUsage(THREE.DynamicDrawUsage);
          geometry.setAttribute(name, attribute);
          return attribute;
        });
        mesh.geometry.dispose();
        mesh.geometry = geometry;
      }
      const index = count++;
      write(index, frame, source);
      return index;
    },
    write,
    flush() {
      if (lastChange < firstChange) return;
      mesh.geometry.instanceCount = count;
      const offset = firstChange * 4;
      const length = (lastChange - firstChange + 1) * 4;
      for (const attribute of buffers) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(offset, length);
        attribute.needsUpdate = true;
      }
      firstChange = Infinity;
      lastChange = -1;
    },
  };
}

export function createOrderedBatches(plane) {
  const scene = new THREE.Scene();
  const {material, setTime} = rectangleLayer();
  const blocks = [];
  const entries = new WeakMap();
  const pendingBlocks = new Set();
  const frame = {};

  function track(source) {
    let block = blocks.at(-1);
    if (!block || block.entries.length === 512) {
      block = {entries: [], runs: [], changed: new Set(), rebuild: true};
      blocks.push(block);
      pendingBlocks.add(block);
    }
    const entry = {source, block, rectangle: Boolean(source.material.userData.rectangle), active: false, alias: null};
    block.entries.push(entry);
    entries.set(source, entry);
  }

  function invalidate(source) {
    const entry = entries.get(source);
    const block = entry.block;
    if (!entry.rectangle && entry.active !== isVisible(source)) block.rebuild = true;
    block.changed.add(entry);
    pendingBlocks.add(block);
  }

  function isVisible(source) {
    return source.visible && source.parent.visible && source.scale.x > 0 && source.scale.y < 0;
  }

  function placeAlias(entry) {
    const {alias, source} = entry;
    entry.texture.sync();
    place(source, frame);
    alias.position.set(frame.x, frame.y, 0);
    alias.rotation.z = frame.angle;
    alias.scale.copy(source.scale);
  }

  function rebuild(block) {
    let activeRun = null;
    let runIndex = 0;
    for (const run of block.runs) run.mesh.visible = false;
    for (const entry of block.entries) {
      const {source} = entry;
      if (entry.rectangle) {
        if (!activeRun) {
          activeRun = block.runs[runIndex];
          if (!activeRun) {
            activeRun = makeRun(plane, material);
            block.runs[runIndex] = activeRun;
            scene.add(activeRun.mesh);
          }
          runIndex++;
          activeRun.begin(source.renderOrder);
        }
        entry.run = activeRun;
        entry.index = activeRun.push(place(source, frame), source);
      } else {
        entry.active = isVisible(source);
        if (!entry.active) {
          if (entry.alias?.visible) {
            entry.alias.visible = false;
            // Release the draw material's reference when the source label drops its map.
            entry.texture.sync();
          }
          continue;
        }
        activeRun = null;
        if (!entry.alias) {
          entry.texture = textureLayer(source.material);
          entry.alias = new THREE.Mesh(plane, entry.texture.material);
          entry.alias.renderOrder = source.renderOrder;
          scene.add(entry.alias);
        }
        entry.alias.visible = true;
        placeAlias(entry);
      }
    }
    block.rebuild = false;
  }

  function prepare(now) {
    setTime(now);
    for (const block of pendingBlocks) {
      if (block.rebuild) {
        rebuild(block);
      } else {
        for (const entry of block.changed) {
          if (entry.rectangle) entry.run.write(entry.index, place(entry.source, frame), entry.source);
          else if (entry.active) placeAlias(entry);
        }
      }
      for (const run of block.runs) run.flush();
      block.changed.clear();
    }
    pendingBlocks.clear();
  }

  return {
    scene, prepare, track, invalidate,
    dispose() {
      for (const block of blocks) {
        for (const run of block.runs) run.mesh.geometry.dispose();
        for (const entry of block.entries) entry.texture?.material.dispose();
      }
      material.dispose();
      scene.clear();
      blocks.length = 0;
      pendingBlocks.clear();
    },
  };
}
