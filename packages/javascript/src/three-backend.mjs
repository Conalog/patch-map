import {
  Color, DoubleSide, LinearSRGBColorSpace, MeshBasicNodeMaterial, UnsignedByteType, WebGPURenderer,
} from 'three/webgpu';
import {
  abs, attribute, dFdx, dFdy, float, fwidth, length, max, min, mix, positionGeometry, smoothstep,
  sRGBTransferOETF, step, texture, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import {minimumGpuHeightDuration} from './height-motion.mjs';
import {drawWithDepth} from './depth-occlusion.mjs';

const orderedLayer = {
  side: DoubleSide, transparent: true, depthTest: false, depthWrite: false,
  forceSinglePass: true, toneMapped: false,
};

function loseContext(gl) {
  if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
}

async function releaseRenderer(renderer, suppliedContext) {
  const backend = renderer.backend;
  const gl = suppliedContext ?? (backend.isWebGLBackend ? backend.getContext() : null);
  const device = backend.device;
  // Reading WebGPUBackend.getContext() would configure an unused canvas during cleanup.
  const gpuCanvas = backend.isWebGPUBackend ? backend.get(renderer.getCanvasTarget()).context : null;
  renderer.onDeviceLost = renderer.onError = () => {};
  if (device) device.onuncapturederror = null;
  if (backend._onContextLost) renderer.domElement.removeEventListener('webglcontextlost', backend._onContextLost);
  try {
    await renderer.dispose();
  } catch (error) {
    // Three awaits its own rejected init promise before it reaches backend.dispose().
    device?.destroy();
    throw error;
  } finally {
    gpuCanvas?.unconfigure();
    // Three 0.187 leaves a caller-supplied canvas's WebGL context to its owner.
    loseContext(gl);
  }
}

async function configureGpuCanvas(backend) {
  backend.device.pushErrorScope('validation');
  try {
    backend.getContext();
  } finally {
    const error = await backend.device.popErrorScope();
    if (error) throw new Error(error.message);
  }
}

export async function openBackend(requested, capture, pixelRatio, onRuntimeFailure, signal) {
  // Multiple synchronous mount/dispose pairs must not consume live context slots.
  await Promise.resolve();
  signal?.throwIfAborted();
  const canvas = document.createElement('canvas');
  const useWebGL = requested === 'webgl2' || (requested === 'auto' && !navigator.gpu);
  if (requested === 'webgpu' && !navigator.gpu) throw new Error('WEBGPU_UNAVAILABLE');
  let context;
  if (useWebGL) {
    context = canvas.getContext('webgl2', {alpha: false, depth: true, antialias: true, preserveDrawingBuffer: capture});
    if (!context) throw new Error('WEBGL2_UNAVAILABLE');
  }
  let renderer;
  try {
    renderer = new WebGPURenderer({
      canvas, alpha: false, depth: true, antialias: true, forceWebGL: useWebGL, context,
      outputBufferType: UnsignedByteType,
    });
  } catch (error) {
    loseContext(context);
    throw error;
  }
  const firstBackend = renderer.backend;
  let released;
  function release() {
    return released ??= releaseRenderer(renderer, context);
  }
  let initialized = false;
  let initializationFailure;
  let retryWebGL = false;
  function fail(code, info) {
    const error = new Error(info?.message ? `${code}: ${info.message}` : code);
    if (initialized) onRuntimeFailure(error);
    else initializationFailure ??= error;
  }
  renderer.onDeviceLost = info => fail('RENDERER_DEVICE_LOST', info);
  renderer.onError = info => fail('RENDERER_GPU_ERROR', info);
  try {
    try {
      await renderer.init();
    } catch (cause) {
      throw new Error('RENDERER_INIT_FAILED', {cause});
    } finally {
      // Three may replace a partially initialized WebGPU backend with WebGL2.
      if (firstBackend !== renderer.backend && firstBackend.device) {
        firstBackend.device.onuncapturederror = null;
        firstBackend.device.destroy();
      }
    }
    signal?.throwIfAborted();
    if (initializationFailure) throw initializationFailure;
    const actual = renderer.backend.isWebGPUBackend ? 'webgpu'
      : renderer.backend.isWebGLBackend ? 'webgl2' : undefined;
    if (!actual || (requested !== 'auto' && requested !== actual)) throw new Error(`BACKEND_UNAVAILABLE:${requested}`);
    if (actual === 'webgpu') {
      try {
        // Three creates and configures the presentation context lazily.
        await configureGpuCanvas(renderer.backend);
        if (initializationFailure) throw initializationFailure;
      } catch (cause) {
        retryWebGL = requested === 'auto';
        throw new Error('WEBGPU_CANVAS_UNAVAILABLE', {cause});
      }
      signal?.throwIfAborted();
    }
    // Pack encoded sRGB so both backends composite transparent layers like the WebGL2 reference.
    renderer.outputColorSpace = LinearSRGBColorSpace;
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(new Color('#fafafa').convertLinearToSRGB());
    initialized = true;
    return {renderer, actual, release};
  } catch (error) {
    await release().catch(() => {});
    signal?.throwIfAborted();
    if (retryWebGL) return openBackend('webgl2', capture, pixelRatio, onRuntimeFailure, signal);
    throw error;
  }
}

export function drawBackend(renderer, scene, camera, view) {
  try {
    if (!view || !drawWithDepth(renderer, scene, camera, view)) renderer.render(scene, camera);
    return renderer.info.render.drawCalls;
  } finally {
    // Three 0.187 starts an internal loop during render. The viewer owns scheduling.
    renderer._animation.stop();
  }
}

export function uploadAtlasTexture(renderer, texture) {
  const {device} = renderer.backend;
  if (!device) {
    const gl = renderer.backend.getContext();
    renderer.initTexture(texture);
    return !gl.isContextLost() && gl.getError() === gl.NO_ERROR;
  }
  device.pushErrorScope('internal');
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('validation');
  let submitted = true;
  try {
    renderer.initTexture(texture);
  } catch {
    submitted = false;
  }
  return Promise.all([device.popErrorScope(), device.popErrorScope(), device.popErrorScope()])
    .then(errors => submitted && errors.every(error => error === null));
}

export function rectangleLayer(labelMap = null, {
  time = uniform(0), zoom = uniform(1), dimMultiplier = uniform(1), strokeQuads = false, rectStyles = false,
} = {}, imageMaps = []) {
  const material = new MeshBasicNodeMaterial(orderedLayer);
  const bounds = attribute('rectBounds', 'vec4');
  const shape = attribute('rectShape', 'vec4');
  const timing = attribute('rectTiming', 'vec4');
  const fraction = time.sub(timing.z).div(max(timing.w.sub(timing.z), minimumGpuHeightDuration)).clamp(0, 1).toVar();
  const progress = fraction.mul(float(2).sub(fraction)).toVar();
  const height = mix(bounds.w, timing.x, progress);
  const x = positionGeometry.x.mul(bounds.z);
  const y = positionGeometry.y.mul(height).negate().add(timing.y.mul(progress));
  const rectanglePosition = bounds.xy.add(vec2(
    x.mul(shape.y).sub(y.mul(shape.x)),
    x.mul(shape.x).add(y.mul(shape.y)),
  ));
  let position = rectanglePosition;
  if (strokeQuads) {
    const u = positionGeometry.x.add(.5);
    const v = positionGeometry.y.add(.5);
    const strokePosition = mix(mix(timing.xy, shape.xy, u), mix(bounds.xy, bounds.zw, u), v);
    position = shape.z.lessThan(0).select(strokePosition, rectanglePosition);
  }
  material.positionNode = vec3(position, 0);

  // Positive widths mark selection outlines. Measure their edge distance in CSS pixels.
  // Filled rectangles (0), labels (-1), and palette slots (-2 and below) retain their tags.
  const units = shape.w.greaterThan(0).select(zoom, 1);
  const size = varying(abs(vec2(bounds.z, height)).mul(units));
  const strokeWidth = min(shape.w, max(2, shape.w.mul(zoom)));
  const shapeStyle = varying(vec2(shape.z, strokeWidth));
  const fill = varying(attribute('rectFill', 'vec4'));
  const alpha = fill.a.mul(varying(mix(1, dimMultiplier, attribute('dimBackground', 'float'))));
  const border = varying(attribute('rectBorder', 'vec4'));
  let corner = shapeStyle.x;
  if (rectStyles) {
    const corners = varying(attribute('rectCorners', 'vec4'));
    const top = uv().y.greaterThanEqual(.5);
    corner = uv().x.lessThan(.5).select(top.select(corners.x, corners.w), top.select(corners.y, corners.z));
  }
  const radius = min(corner, min(size.x, size.y).mul(.5));
  const q = abs(uv().sub(.5).mul(size)).sub(size.mul(.5).sub(radius));
  const distance = length(max(q, vec2(0))).add(min(max(q.x, q.y), 0)).sub(radius);
  const aa = max(fwidth(distance), .01);
  const coverage = float(1).sub(smoothstep(aa.negate(), aa, distance));
  const stroke = mix(float(1), smoothstep(shapeStyle.y.negate().sub(aa), aa.sub(shapeStyle.y), distance),
    step(.0001, shapeStyle.y));
  const outline = smoothstep(border.a.negate().sub(aa), aa.sub(border.a), distance).mul(step(.0001, border.a));
  const fillCoverage = strokeQuads ? shapeStyle.x.lessThan(0).select(1, coverage) : coverage;
  let color = mix(fill.rgb, border.rgb, outline);
  let opacity = alpha.mul(fillCoverage).mul(stroke);
  if (rectStyles) {
    const fillOpacity = shapeStyle.x.lessThan(0).select(1, shapeStyle.x);
    const inside = float(1).sub(outline).mul(fillOpacity);
    const painted = inside.add(outline);
    color = fill.rgb.mul(inside).add(border.rgb.mul(outline)).div(max(painted, .000001));
    opacity = opacity.mul(painted);
  }
  const rectangle = vec4(sRGBTransferOETF(color), opacity);
  const labelUV = uv().mul(border.zw).add(border.xy);
  let label = labelMap ? texture(labelMap, labelUV) : null;
  if (labelMap?.userData.glyphAtlas) {
    // Eight padded texels per glyph protect samples through the third mip.
    const footprint = max(length(dFdx(labelUV)), length(dFdy(labelUV))).mul(labelMap.image.width);
    label = label.level(max(footprint, 1).log2().min(3));
  }
  // Labels use the whole texture and encode their kind in the unused stroke width.
  // Keep the plain rectangle pipeline free of texture sampling.
  material.colorNode = label
    ? mix(vec4(sRGBTransferOETF(label.rgb.mul(fill.rgb)), label.a.mul(alpha)), rectangle, step(0, shapeStyle.y))
    : rectangle;
  let sampledRasterAlpha = labelMap?.userData.rasterLabel ? label.a : undefined;
  const images = imageMaps.map((map, index) => {
    const image = texture(map, labelUV);
    let sample = image;
    if (map.userData.imageAtlas) {
      const size = map.image.width;
      const footprint = max(length(dFdx(labelUV)), length(dFdy(labelUV))).mul(size);
      const level = max(footprint, 1).log2().min(4).toVar();
      const lower = level.floor();
      const atLevel = mip => {
        const inset = vec2(float(2).pow(mip).mul(.5 / size)).min(border.zw.mul(.5));
        const inside = labelUV.clamp(border.xy.add(inset), border.xy.add(border.zw).sub(inset));
        return texture(map, inside).level(mip);
      };
      sample = mix(atLevel(lower), atLevel(lower.add(1).min(4)), level.fract());
    }
    const color = vec4(sRGBTransferOETF(sample.rgb.mul(fill.rgb)), sample.a.mul(alpha));
    // Arithmetic selection keeps implicit texture derivatives out of divergent
    // control flow. Only ready maps enter this palette; the plain shader above
    // has no image sampling when this block has no repeated image assets.
    const usesSlot = float(shapeStyle.y.equal(-2 - index));
    material.colorNode = mix(material.colorNode, color, usesSlot);
    if (map.userData.rasterLabel) sampledRasterAlpha = mix(sampledRasterAlpha ?? 0, sample.a, usesSlot);
    return image;
  });
  if (sampledRasterAlpha) {
    const repeated = shapeStyle.y.lessThan(0).and(shapeStyle.x.greaterThan(0));
    const opacity = sampledRasterAlpha.mul(alpha).toVar();
    // One opaque sample already replaces the destination. Empty samples never
    // change it. Blend fractional coverage exactly as in an ordinary draw.
    material.maskNode = repeated.not().or(opacity.greaterThan(0).and(opacity.lessThan(1)));
  }
  return {material, time, zoom, dimMultiplier, label, images, strokeQuads, rectStyles};
}

export function textureLayer(source, dimMultiplier) {
  const material = new MeshBasicNodeMaterial(orderedLayer);
  const image = texture(source.map, uv());
  const tint = uniform(source.color);
  const opacity = uniform(source.opacity);
  const dimsWithBackground = uniform(0);
  material.colorNode = vec4(sRGBTransferOETF(image.rgb.mul(tint)),
    image.a.mul(opacity).mul(mix(1, dimMultiplier, dimsWithBackground)));
  return {material, sync(map, dimmed = false) {
    image.value = map;
    opacity.value = source.opacity;
    dimsWithBackground.value = Number(dimmed);
  }};
}
