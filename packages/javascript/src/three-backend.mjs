import {
  Color, DoubleSide, LinearSRGBColorSpace, MeshBasicNodeMaterial, UnsignedByteType, WebGPURenderer,
} from 'three/webgpu';
import {
  abs, attribute, float, fwidth, length, max, min, mix, positionGeometry, smoothstep,
  sRGBTransferOETF, step, texture, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';

const orderedLayer = {
  side: DoubleSide, transparent: true, depthTest: false, depthWrite: false,
  forceSinglePass: true, toneMapped: false,
};

export async function openBackend(requested, capture, pixelRatio, onRuntimeFailure) {
  const canvas = document.createElement('canvas');
  const useWebGL = requested === 'webgl2' || (requested === 'auto' && !navigator.gpu);
  if (requested === 'webgpu' && !navigator.gpu) throw new Error('WEBGPU_UNAVAILABLE');
  let context;
  if (useWebGL) {
    context = canvas.getContext('webgl2', {alpha: false, depth: false, antialias: true, preserveDrawingBuffer: capture});
    if (!context) throw new Error('WEBGL2_UNAVAILABLE');
  }
  const renderer = new WebGPURenderer({
    canvas, alpha: false, depth: false, antialias: true, forceWebGL: useWebGL, context,
    outputBufferType: UnsignedByteType,
  });
  let initialized = false;
  let initializationFailure;
  function fail(code, info) {
    const error = new Error(info?.message ? `${code}: ${info.message}` : code);
    if (initialized) onRuntimeFailure(error);
    else initializationFailure ??= error;
  }
  renderer.onDeviceLost = info => fail('RENDERER_DEVICE_LOST', info);
  renderer.onError = info => fail('RENDERER_GPU_ERROR', info);
  try {
    await renderer.init();
  } catch (cause) {
    canvas.remove();
    // Common Renderer.dispose awaits the rejected initialization promise.
    await renderer.dispose().catch(() => {});
    throw new Error('RENDERER_INIT_FAILED', {cause});
  }

  if (initializationFailure) {
    await renderer.dispose();
    throw initializationFailure;
  }

  const actual = renderer.backend.isWebGPUBackend ? 'webgpu'
    : renderer.backend.isWebGLBackend ? 'webgl2' : undefined;
  if (!actual || (requested !== 'auto' && requested !== actual)) {
    await renderer.dispose();
    throw new Error(`BACKEND_UNAVAILABLE:${requested}`);
  }

  // Pack encoded sRGB so both backends composite transparent layers like the WebGL2 reference.
  renderer.outputColorSpace = LinearSRGBColorSpace;
  renderer.setPixelRatio(pixelRatio);
  renderer.setClearColor(new Color('#edf1f7').convertLinearToSRGB());
  initialized = true;
  return {renderer, actual};
}

export function drawBackend(renderer, scene, camera) {
  try {
    renderer.render(scene, camera);
    return renderer.info.render.drawCalls;
  } finally {
    // Three 0.187 starts an internal loop during render. The viewer owns scheduling.
    renderer._animation.stop();
  }
}

export function rectangleLayer() {
  const material = new MeshBasicNodeMaterial(orderedLayer);
  const time = uniform(0);
  const bounds = attribute('rectBounds', 'vec4');
  const shape = attribute('rectShape', 'vec4');
  const timing = attribute('rectTiming', 'vec4');
  const progress = time.sub(timing.z).div(max(timing.w.sub(timing.z), .001)).clamp(0, 1);
  const height = mix(bounds.w, timing.x, progress);
  const x = positionGeometry.x.mul(bounds.z);
  const y = positionGeometry.y.mul(height).negate().add(timing.y.mul(progress));
  material.positionNode = vec3(bounds.xy.add(vec2(
    x.mul(shape.y).sub(y.mul(shape.x)),
    x.mul(shape.x).add(y.mul(shape.y)),
  )), 0);

  const size = varying(vec2(bounds.z, height));
  const shapeStyle = varying(shape.zw);
  const fill = varying(attribute('rectFill', 'vec4'));
  const border = varying(attribute('rectBorder', 'vec4'));
  const radius = min(shapeStyle.x, min(size.x, size.y).mul(.5));
  const q = abs(uv().sub(.5).mul(size)).sub(size.mul(.5).sub(radius));
  const distance = length(max(q, vec2(0))).add(min(max(q.x, q.y), 0)).sub(radius);
  const aa = max(fwidth(distance), .01);
  const coverage = float(1).sub(smoothstep(aa.negate(), aa, distance));
  const stroke = mix(float(1), smoothstep(shapeStyle.y.negate().sub(aa), aa.sub(shapeStyle.y), distance),
    step(.0001, shapeStyle.y));
  const outline = smoothstep(border.a.negate().sub(aa), aa.sub(border.a), distance).mul(step(.0001, border.a));
  material.colorNode = vec4(sRGBTransferOETF(mix(fill.rgb, border.rgb, outline)), fill.a.mul(coverage).mul(stroke));

  return {material, setTime(now) { time.value = now; }};
}

export function textureLayer(source) {
  const material = new MeshBasicNodeMaterial(orderedLayer);
  const image = texture(source.map, uv());
  const tint = uniform(source.color);
  material.colorNode = vec4(sRGBTransferOETF(image.rgb.mul(tint)), image.a);
  return {material, sync() { image.value = source.map; }};
}
