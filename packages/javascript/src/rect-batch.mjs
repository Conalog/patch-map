import * as THREE from 'three';
import {rectangleLayer, textureLayer} from './three-backend.mjs';

const names = ['rectBounds', 'rectShape', 'rectFill', 'rectBorder', 'rectTiming'];
const stride = names.length * 4;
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
  let buffer;
  let firstChange = Infinity;
  let lastChange = -1;

  function write(index, frame, source) {
    const bounds = index * stride;
    const shape = bounds + 4;
    const color = shape + 4;
    const outline = color + 4;
    const timing = outline + 4;
    const uniforms = source.material.userData.rectangle;
    const fill = uniforms ? uniforms.color : source.material.color;
    const motion = source.userData.heightMotion;
    const visible = source.visible && source.parent.visible && frame.width > 0 && (frame.height > 0 || motion?.height > 0);
    const values = buffer.array;
    values[bounds] = frame.x;
    values[bounds + 1] = frame.y;
    values[bounds + 2] = visible ? frame.width : 0;
    values[bounds + 3] = visible ? frame.height : 0;
    values[shape] = frame.sine;
    values[shape + 1] = frame.cosine;
    values[shape + 2] = uniforms?.radius ?? 0;
    values[shape + 3] = uniforms?.stroke ?? -1;
    values[color] = fill.r;
    values[color + 1] = fill.g;
    values[color + 2] = fill.b;
    values[color + 3] = uniforms?.opacity ?? 1;
    values[outline] = uniforms?.borderColor.r ?? 0;
    values[outline + 1] = uniforms?.borderColor.g ?? 0;
    values[outline + 2] = uniforms?.borderColor.b ?? 0;
    values[outline + 3] = uniforms?.borderWidth ?? 0;
    values[timing] = visible && motion ? motion.height : values[bounds + 3];
    values[timing + 1] = motion?.shiftY ?? 0;
    values[timing + 2] = motion?.start ?? 0;
    values[timing + 3] = motion?.end ?? 0;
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
        const values = new Float32Array(capacity * stride);
        if (buffer) values.set(buffer.array);
        buffer = new THREE.InstancedInterleavedBuffer(values, stride).setUsage(THREE.DynamicDrawUsage);
        for (const [index, name] of names.entries()) {
          geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, index * 4));
        }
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
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(firstChange * stride, (lastChange - firstChange + 1) * stride);
      buffer.needsUpdate = true;
      firstChange = Infinity;
      lastChange = -1;
    },
  };
}

export function createOrderedBatches(plane) {
  const scene = new THREE.Scene();
  const rectangles = rectangleLayer();
  const blocks = [];
  const entries = new WeakMap();
  const pendingBlocks = new Set();
  const mixedLayers = new Map();
  const frame = {};

  function track(source, kind) {
    let block = blocks.at(-1);
    if (!block || block.entries.length === 512) {
      block = {entries: [], runs: [], changed: new Set(), rebuild: true,
        maps: new Map(), visibleLabels: 0, checkMaps: false, separateLabels: false,
        labelSlots: false, mixed: null};
      blocks.push(block);
      pendingBlocks.add(block);
    }
    const entry = {source, kind, block, map: null, active: false, alias: null, run: null};
    block.entries.push(entry);
    entries.set(source, entry);
  }

  function invalidate(source) {
    const entry = entries.get(source);
    const block = entry.block;
    if (entry.kind === 'text') {
      const map = isVisible(source) ? source.material.map : null;
      if (map !== entry.map) {
        if (entry.map) {
          block.visibleLabels--;
          const count = block.maps.get(entry.map) - 1;
          if (count) block.maps.set(entry.map, count);
          else block.maps.delete(entry.map);
        }
        if (map) {
          block.visibleLabels++;
          block.maps.set(map, (block.maps.get(map) ?? 0) + 1);
        }
        entry.map = map;
        block.checkMaps = true;
      }
    } else if (entry.kind === 'image' && entry.active !== isVisible(source)) {
      block.rebuild = true;
    }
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

  function dominantMap(block, previous) {
    const minimum = Math.max(2, Math.floor(block.visibleLabels / 2) + 1);
    // Even if every duplicate belongs to one map, it cannot reach a majority.
    if (block.visibleLabels - block.maps.size + 1 < minimum) return null;
    if (block.maps.get(previous) >= minimum) return previous;
    for (const [map, count] of block.maps) if (count >= minimum) return map;
    return null;
  }

  function updateLabelMaterial(block) {
    block.checkMaps = false;
    const previous = block.mixed?.label.value ?? null;
    const map = dominantMap(block, previous);
    const separate = block.maps.size > (map ? 1 : 0);
    // Reserve positions only in blocks that actually use the mixed draw. Keep
    // those slots through zoom-out; a diverse visible block uses the plain runs.
    const slots = map !== null || (!block.visibleLabels && block.labelSlots);
    if (slots !== block.labelSlots) block.rebuild = true;
    block.labelSlots = slots;
    if (block.separateLabels || separate) {
      if (map !== previous) block.rebuild = true;
      else for (const entry of block.changed) {
        if (entry.kind === 'text' && Boolean(entry.map && entry.map !== map) !== entry.active) {
          block.rebuild = true;
          break;
        }
      }
    }
    block.separateLabels = separate;
    if (map === previous) return;
    if (block.mixed && --block.mixed.blocks === 0) {
      mixedLayers.delete(previous);
      block.mixed.label.value = null;
      block.mixed.material.dispose();
    }
    block.mixed = mixedLayers.get(map) ?? null;
    if (map) {
      if (!block.mixed) {
        block.mixed = rectangleLayer(map, rectangles.time);
        block.mixed.blocks = 0;
        mixedLayers.set(map, block.mixed);
      }
      block.mixed.blocks++;
    }
    for (const run of block.runs) run.mesh.material = block.mixed?.material ?? rectangles.material;
  }

  function rebuild(block) {
    let activeRun = null;
    let runIndex = 0;
    for (const run of block.runs) run.mesh.visible = false;
    for (const entry of block.entries) {
      const {source} = entry;
      const labelSlot = entry.kind === 'text' && block.labelSlots && (!entry.map || entry.map === block.mixed?.label.value);
      if (entry.kind === 'rect' || labelSlot) {
        entry.active = false;
        if (entry.alias?.visible) {
          entry.alias.visible = false;
          entry.texture.sync(null);
        }
        if (!activeRun) {
          activeRun = block.runs[runIndex];
          if (!activeRun) {
            const material = block.mixed?.material ?? rectangles.material;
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
        entry.run = null;
        entry.active = isVisible(source);
        if (!entry.active) {
          if (entry.alias?.visible) {
            entry.alias.visible = false;
            // Release the draw material's reference when the source label drops its map.
            entry.texture.sync(null);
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
    rectangles.time.value = now;
    for (const block of pendingBlocks) {
      if (block.checkMaps) updateLabelMaterial(block);
      if (block.rebuild) {
        rebuild(block);
      } else {
        for (const entry of block.changed) {
          if (entry.run) entry.run.write(entry.index, place(entry.source, frame), entry.source);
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
      for (const layer of mixedLayers.values()) layer.material.dispose();
      mixedLayers.clear();
      rectangles.material.dispose();
      scene.clear();
      blocks.length = 0;
      pendingBlocks.clear();
    },
  };
}
