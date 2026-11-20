import {createDiagnosticViewer} from '../src/diagnostics.mjs';
import {createStructure} from '../src/structure.mjs';
import {decodeBenchmarkInputs, duplicateScene, prepareBenchmarkScene} from '../tools/benchmark-scene.mjs';

const byId = id => document.getElementById(id);
const settings = byId('settings');
const stage = byId('stage');
const status = byId('status');
const sceneInfo = byId('scene-info');
const applyButton = byId('apply');
const runButton = byId('run');
const runAllButton = byId('run-all');
const stopButton = byId('stop');
const fitButton = byId('fit');
const focusButton = byId('focus');
const selection = byId('selection');
const integer = new Intl.NumberFormat('ko-KR');
let source;
let scene;
let run;
let loading = false;

function refreshButtons() {
  applyButton.disabled = runButton.disabled = runAllButton.disabled = loading || Boolean(run);
  stopButton.disabled = !run;
  fitButton.disabled = focusButton.disabled = loading || !scene;
}

async function readJson(url, missingMessage) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(missingMessage);
  return response.json();
}

function setCamera(viewer, x, y, zoom) {
  viewer.camera.setState({center: [x, y], zoom, rotation: 0}, {animate: false});
}

function fitCamera(extent) {
  const {left, top, right, bottom} = extent;
  const zoom = Math.min(stage.clientWidth * .92 / (right - left), stage.clientHeight * .92 / (bottom - top));
  return {x: (left + right) / 2, y: (top + bottom) / 2, zoom};
}

function fitScene() {
  const {x, y, zoom} = fitCamera(scene.extent);
  setCamera(scene.viewer, x, y, zoom);
}

function p95(samples) {
  if (!samples.length) return '—';
  const sorted = [...samples].sort((a, b) => a - b);
  return `${sorted[Math.ceil(.95 * sorted.length) - 1].toFixed(1)} ms`;
}

function updateCounts(current) {
  byId('batches').textContent = integer.format(current.batches);
  byId('updates').textContent = integer.format(current.updates);
}

function finishRun(message) {
  if (!run) return;
  const current = run;
  run = undefined;
  current.worker.terminate();
  cancelAnimationFrame(current.raf);
  clearTimeout(current.timer);
  updateCounts(current);
  byId('interval').textContent = p95(current.intervals);
  byId('cpu').textContent = p95(current.cpu);
  byId('draws').textContent = current.draws === undefined ? '—' : integer.format(current.draws);
  status.textContent = message;
  refreshButtons();
}

function recordFrame(frame) {
  if (!run) return;
  run.pending = frame.pending;
  run.lastFrame = frame.submitted;
  if (frame.timestamp < run.start || frame.timestamp >= run.end) return;
  run.cpu.push(frame.prepareMs + frame.drawMs);
  run.draws = Math.max(run.draws ?? 0, frame.draws);
}

function startRun(workload, protocol, data) {
  const {viewer} = scene;
  const {panelIds} = data;
  const worker = new Worker(new URL('../tools/benchmark-input-worker.mjs', import.meta.url), {type: 'module'});
  const start = performance.now() + protocol.warmupMs;
  const current = {
    worker, start, end: start + protocol.scoreMs, batches: 0, updates: 0,
    intervals: [], cpu: [], pending: 0, lastFrame: 0,
  };
  run = current;
  updateCounts(current);
  status.textContent = '부하 실행 중';
  refreshButtons();
  function observe(now) {
    if (run !== current || now >= current.end) return;
    if (now >= start) {
      if (current.previous !== undefined) current.intervals.push(now - current.previous);
      current.previous = now;
    }
    current.raf = requestAnimationFrame(observe);
  }
  current.raf = requestAnimationFrame(observe);
  function awaitFinalFrame() {
    if (run !== current) return;
    const now = performance.now();
    if (scene.viewer.diagnostics.stats.disposed) finishRun('렌더러가 종료되었습니다.');
    else if (now >= current.end && !current.pending && now - current.lastFrame >= 50) {
      finishRun(scene.engine === 'alpha' ? '입력 전달 완료' : '부하 실행 완료');
    }
    else if (now >= current.drainEnd) finishRun('부하 종료 · 프레임 정리 시간 초과');
    else current.timer = setTimeout(awaitFinalFrame, 50);
  }
  current.timer = setTimeout(() => finishRun('입력 생성기가 응답하지 않습니다.'), protocol.warmupMs + protocol.scoreMs + protocol.drainMs);
  worker.onerror = event => {
    if (run === current) finishRun(`입력 생성 오류 · ${event.message}`);
  };
  worker.onmessage = ({data: input}) => {
    if (run !== current) return;
    try {
      if (input.done) {
        worker.terminate();
        clearTimeout(current.timer);
        current.drainEnd = Math.max(current.end, performance.now()) + protocol.drainMs;
        awaitFinalFrame();
        return;
      }
      const updates = decodeBenchmarkInputs(input.updates, data);
      viewer.objects.updateMany(updates);
      current.batches++;
      current.updates += updates.length;
      updateCounts(current);
    } catch (error) {
      finishRun(`부하 실행 오류 · ${error.message}`);
    }
  };
  worker.postMessage({...workload, seed: protocol.seed, count: panelIds.length,
    scoreMs: protocol.scoreMs, startAt: performance.timeOrigin + start});
}

async function mount(start, {allPanels = false} = {}) {
  if (loading || run) return;
  const form = new FormData(settings);
  const factor = Number(form.get('factor'));
  const engine = form.get('engine');
  const backend = form.get('backend');
  const mode = form.get('mode');
  const scenario = byId('scenario').selectedOptions[0].text;
  loading = true;
  refreshButtons();
  sceneInfo.textContent = '';
  status.textContent = '장면 불러오는 중…';
  selection.textContent = '선택 없음';
  byId('engine-note').textContent = '';
  for (const id of ['batches', 'updates', 'interval', 'cpu', 'draws']) byId(id).textContent = '—';
  let viewer;
  try {
    const previous = scene;
    scene = undefined;
    await previous?.viewer.dispose();
    source ??= await Promise.all([
      readJson(new URL('../artifacts/kuchinashi/full-v1.json', import.meta.url), 'Kuchinashi full-v1.json을 준비하세요.'),
      readJson(new URL('../artifacts/kuchinashi/full-v1-initial.json', import.meta.url), 'Kuchinashi full-v1-initial.json을 준비하세요.'),
      readJson(new URL('../tools/benchmark-protocol.json', import.meta.url), '벤치 실행표를 읽지 못했습니다.'),
    ]);
    const [document, initial, protocol] = source;
    const original = {document, initial};
    const fixture = factor === 2 ? duplicateScene(original) : structuredClone(original);
    const data = prepareBenchmarkScene(fixture, mode, {fitPanelLabels: true});
    const schedule = mode === 'full' ? protocol.full : protocol.normal;
    const workload = allPanels ? {...schedule, partialRatio: 1, fullTick: null} : schedule;
    const onClick = ({objectId}) => { selection.textContent = objectId ? `선택 · ${objectId}` : '선택 없음'; };
    const structure = createStructure(fixture.document);
    const extent = {left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity};
    let first;
    for (const id of data.panelIds) {
      const value = structure.get(id);
      const item = {...value.placement, ...value.bounds};
      first ??= item;
      extent.left = Math.min(extent.left, item.x);
      extent.top = Math.min(extent.top, item.y);
      extent.right = Math.max(extent.right, item.x + item.width);
      extent.bottom = Math.max(extent.bottom, item.y + item.height);
    }
    const camera = fitCamera(extent);
    if (engine === 'alpha') {
      const {createAlphaBenchmarkViewer} = await import('./benchmark-alpha.mjs');
      viewer = await createAlphaBenchmarkViewer(stage, {fixture, data, backend, protocol, camera});
    } else {
      viewer = createDiagnosticViewer(stage, {
        document: fixture.document, backend,
        pixelRatio: protocol.dpr, animationMs: protocol.animationMs, onFrame: recordFrame,
      });
      viewer.objects.updateMany(data.initial);
      setCamera(viewer, camera.x, camera.y, camera.zoom);
      await viewer.ready;
    }
    viewer.on('click', onClick);
    scene = {viewer, first, extent, engine};
    viewer.diagnostics.canvas.setAttribute('aria-label', 'Kuchinashi 실험 맵');
    const engineLabel = engine === 'alpha' ? 'PixiJS alpha.12' : 'Three.js';
    sceneInfo.textContent = `${engineLabel} · ×${factor} · ${integer.format(data.panelIds.length)}패널 · ${viewer.diagnostics.stats.backend === 'webgpu' ? 'WebGPU' : 'WebGL2'} · ${scenario}`;
    byId('engine-note').textContent = engine === 'alpha'
      ? 'alpha 기본 조작은 휠 버튼 드래그로 이동, 휠로 확대, 클릭으로 선택입니다. alpha 고유의 텍스트·보간을 사용하며 CPU 프레임과 draw 호출은 미계측입니다.'
      : '기본 조작은 드래그 이동, 휠 확대, 클릭 선택입니다.';
    const scope = workload.fullTick ? `${workload.partialRatio * 100}% · ${workload.fullTick}번째 전수` : '전체 패널';
    byId('protocol').textContent = `${workload.periodMs}ms마다 ${scope} · 준비 ${protocol.warmupMs / 1000}초 · 부하 ${protocol.scoreMs / 1000}초 · DPR ${protocol.dpr}`;
    if (start) startRun(workload, protocol, data);
    else status.textContent = '장면 준비 완료';
  } catch (error) {
    finishRun('부하 실행 오류');
    await viewer?.dispose();
    scene = undefined;
    status.textContent = `장면 열기 실패 · ${error.message}`;
  } finally {
    loading = false;
    refreshButtons();
  }
}

settings.addEventListener('submit', event => {
  event.preventDefault();
  void mount(true, {allPanels: event.submitter === runAllButton});
});
applyButton.addEventListener('click', () => void mount(false));
stopButton.addEventListener('click', () => finishRun('부하 수동 정지'));
fitButton.addEventListener('click', fitScene);
focusButton.addEventListener('click', () => {
  const {viewer, first} = scene;
  setCamera(viewer, first.x + first.width / 2, first.y + first.height / 2, 1);
});
window.addEventListener('pagehide', event => {
  finishRun('부하 정지');
  if (!event.persisted) scene?.viewer.dispose();
});
void mount(false);
