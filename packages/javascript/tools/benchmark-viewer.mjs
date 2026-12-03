import {createHash} from 'node:crypto';
import {mkdir, readFile, realpath, writeFile} from 'node:fs/promises';
import {arch, cpus, platform, release, totalmem} from 'node:os';
import {parseArgs} from 'node:util';
import {chromium} from 'playwright-core';
import {duplicateScene} from './benchmark-scene.mjs';
import {heightAnimationMs} from '../src/height-motion.mjs';

const {values: args} = parseArgs({options: {
  protocol: {type: 'string', default: new URL('./benchmark-protocol.json', import.meta.url).pathname},
  input: {type: 'string'}, backend: {type: 'string', default: 'webgl2'},
  case: {type: 'string'}, factor: {type: 'string'}, diagnostic: {type: 'boolean'},
  initial: {type: 'string'},
}});
if (args.input && !args.initial) throw new Error('A custom --input requires --initial FILE with matching external updates');
args.input ??= new URL('../artifacts/kuchinashi/full-v1.json', import.meta.url).pathname;
args.initial ??= new URL('../artifacts/kuchinashi/full-v1-initial.json', import.meta.url).pathname;
if (!args.protocol || !args.input || (args.case && !['bar', 'text', 'mixed', 'full'].includes(args.case)) ||
    (args.factor && !['1', '2'].includes(args.factor)) || !['webgl2', 'webgpu'].includes(args.backend)) {
  throw new Error('Usage: [--protocol FILE] [--input V1_FILE --initial UPDATES_FILE] [--backend webgl2|webgpu] [--case bar|text|mixed|full] [--factor 1|2]');
}

const protocolBytes = await readFile(args.protocol);
const inputBytes = await readFile(args.input);
const protocol = JSON.parse(protocolBytes);
const parsedInput = JSON.parse(inputBytes);
const initialBytes = await readFile(args.initial);
const initial = JSON.parse(initialBytes);
if (!Array.isArray(parsedInput?.structure) || !Array.isArray(initial)) {
  throw new Error('Benchmark requires a storage v1 document and --initial FILE with an external update array');
}
const input = {document: parsedInput, initial};
const base = process.env.PATCHMAP_TEST_URL ?? `http://127.0.0.1:${process.env.PORT ?? 4319}`;
const identity = await (await fetch(new URL('/__patchmap_test_identity', base))).json();
if (identity.root !== await realpath(new URL('..', import.meta.url))) throw new Error('Wrong worktree server');

async function measure(page, fixture, mode) {
  const running = page.evaluate(async ({fixture, mode, protocol, requestedBackend, diagnostic}) => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const {initializeBenchmarkScene, prepareBenchmarkScene} = await import('/tools/benchmark-scene.mjs');
    const data = prepareBenchmarkScene(fixture, mode);
    const {panelIds, usesBar, usesText} = data;
    const workload = mode === 'full' ? protocol.full : protocol.normal;
    const host = document.createElement('div');
    host.style.cssText = `position:absolute;left:0;top:0;width:${protocol.width}px;height:${protocol.height}px`;
    document.body.append(host);
    const expected = new Uint16Array(panelIds.length).fill(500);
    const pending = new Map();
    const frames = [];
    const lag = [];
    const longFrames = [];
    const statuses = {superseded: 0, exited: 0, logicalOnly: 0, completed: 0};
    let view;
    let remaining = 0;
    let epoch = Infinity;
    let intervals = 0;
    let delivered = 0;
    let apiMs = 0;
    let apiBuildMs = 0, apiAcceptMs = 0;
    const batchTimings = [];
    let prior;
    let lastSubmission = 0;
    let scoreEnd = Infinity;
    let peakDraws = 0;
    let peakQueue = 0;
    let contextLost = false;
    let probe;
    let probePixel;
    let selected;

    const observer = diagnostic && PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')
      ? new PerformanceObserver(list => {
        for (const entry of list.getEntries()) longFrames.push({duration: entry.duration,
          scripts: entry.scripts.map(script => ({source: script.sourceURL, duration: script.duration, forcedLayout: script.forcedStyleAndLayoutDuration}))});
      }) : null;
    observer?.observe({type: 'long-animation-frame'});

    function visible(geometry) {
      if (!view || !geometry) return false;
      const {x, y, zoom, width, height} = view;
      return (usesBar || zoom >= .4) &&
        geometry.x * zoom + x < width && (geometry.x + geometry.width) * zoom + x > 0 &&
        geometry.y * zoom + y < height && (geometry.y + geometry.height) * zoom + y > 0;
    }

    function finishUpdate(id, revision, submitted) {
      const entry = pending.get(id);
      if (!entry || entry.revision !== revision) return;
      pending.delete(id);
      if (!entry.visible) statuses.logicalOnly++;
      else if (!visible(entry.geometry)) statuses.exited++;
      else {
        statuses.completed++;
        lag.push(performance.timeOrigin + submitted - entry.scheduled);
      }
    }

    const viewer = createDiagnosticViewer(host, {
      ...fixture.document, backend: requestedBackend, pixelRatio: protocol.dpr,
      // The protocol supplies an absolute camera sample for each scheduled frame.
      camera: {animate: false},
      onFrame(frame) {
        view = frame.view;
        remaining = frame.pending;
        lastSubmission = frame.submitted;
        if (frame.timestamp >= epoch && frame.timestamp < scoreEnd) {
          if (prior !== undefined) frames.push({interval: frame.timestamp - prior, prepare: frame.prepareMs, draw: frame.drawMs,
            camera: frame.cameraMs, values: frame.valuesMs, refresh: frame.refreshMs, batch: frame.batchMs});
          prior = frame.timestamp;
          peakDraws = Math.max(peakDraws, frame.draws);
          peakQueue = Math.max(peakQueue, remaining);
        }
        if (probe && !probePixel) {
          const readback = document.createElement('canvas');
          readback.width = readback.height = 1;
          const context = readback.getContext('2d');
          context.drawImage(viewer.diagnostics.canvas, probe.x, probe.y, 1, 1, 0, 0, 1, 1);
          probePixel = [...context.getImageData(0, 0, 1, 1).data];
        }
        for (const [id, revision, deferred] of frame.applied) {
          const entry = pending.get(id);
          if (entry?.visible && visible(entry.geometry) && deferred.includes('bar') && !(usesText && view.zoom >= .4)) continue;
          finishUpdate(id, revision, frame.submitted);
        }
        for (const [id, revision, key] of frame.effects) if (key === 'bar') finishUpdate(id, revision, frame.submitted);
        for (const [id, revision] of frame.logical) {
          if (pending.get(id)?.revision !== revision) continue;
          pending.delete(id);
          statuses.logicalOnly++;
        }
      },
    });
    viewer.on('click', event => { selected = event.objectId; });
    const bounds = panelIds.map(id => viewer.diagnostics.core.object(id));
    const left = Math.min(...bounds.map(o => o.x));
    const top = Math.min(...bounds.map(o => o.y));
    const width = Math.max(...bounds.map(o => o.x + o.width)) - left;
    const height = Math.max(...bounds.map(o => o.y + o.height)) - top;
    const fit = Math.min((protocol.width - 96) / width, (protocol.height - 96) / height);
    function setCamera(zoom, centerX, centerY, dx = 0) {
      viewer.diagnostics.setCamera({zoom, pan: {x: protocol.width / 2 - centerX * zoom + dx, y: protocol.height / 2 - centerY * zoom}});
    }
    function cameraAt(elapsed) {
      const progress = elapsed / protocol.scoreMs;
      const middleX = left + width / 2;
      const middleY = top + height / 2;
      if (mode === 'full') setCamera(fit, middleX, middleY, 30 * Math.sin(progress * Math.PI * 2));
      else if (progress < 1 / 3) setCamera(fit, middleX, middleY, 22 * Math.sin(progress * Math.PI * 3));
      else {
        const focus = bounds[0];
        const slice = (progress - 1 / 3) * 1.5;
        setCamera(progress < 2 / 3 ? .68 : .48 + .25 * Math.cos(slice * Math.PI * 4),
          focus.x + 170 + 290 * slice, focus.y + 120);
      }
    }

    function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
    initializeBenchmarkScene(viewer, fixture, data);
    cameraAt(0);
    await viewer.ready;
    viewer.diagnostics.canvas.addEventListener('webglcontextlost', () => { contextLost = true; }, {once: true});
    const deadline = performance.now() + 15000;
    while (!view || remaining || !viewer.diagnostics.snapshot().assets.every(asset => asset.ready)) {
      if (performance.now() >= deadline) throw new Error('Benchmark assets or first frame unavailable');
      await delay(30);
    }
    if (viewer.diagnostics.stats.backend !== requestedBackend || panelIds.length < 9336) throw new Error('Benchmark backend or inventory mismatch');

    const firstPanel = bounds[0];
    const {Color} = await import('three');
    const bar = viewer.diagnostics.core.binding(firstPanel.id).elements.find(element => element.id === 'bar');
    const probeColor = new Color(usesBar ? bar.fill ?? '#ffffff' : '#ffffff').getHexString();
    const expectedProbe = [...probeColor.matchAll(/../g)].map(([byte]) => Number.parseInt(byte, 16)).concat(255);
    probe = {x: 130, y: 130};
    viewer.diagnostics.setCamera({zoom: 2, pan: {
      x: probe.x - (firstPanel.x + firstPanel.width * .27) * 2,
      y: probe.y - (firstPanel.y + firstPanel.height * .77) * 2,
    }});
    while (!probePixel) {
      if (performance.now() >= deadline) throw new Error('Benchmark probe frame unavailable');
      await delay(15);
    }
    if (!probePixel.every((channel, index) => Math.abs(channel - expectedProbe[index]) <= 2)) {
      throw new Error('Benchmark probe pixel mismatch: ' + JSON.stringify({actual: probePixel, expected: expectedProbe}));
    }
    window.benchmarkProbeReady = true;
    while (selected === undefined) {
      if (performance.now() >= deadline) throw new Error('Benchmark pointer probe timed out');
      await delay(15);
    }
    if (selected !== firstPanel.id) throw new Error('Benchmark pointer probe mismatch: ' + selected);
    const paintProbe = {pixel: probePixel, selected};
    probe = null;

    let fullVisible = 0;
    let firstVisibleText = false;
    const checkpoints = [];
    for (const fraction of [0, .48, .73, .94]) {
      const first = viewer.diagnostics.stats.frames;
      cameraAt(protocol.scoreMs * fraction);
      while (first === viewer.diagnostics.stats.frames) await delay(15);
      const visibleBounds = bounds.filter(o => o.x * view.zoom + view.x < view.width &&
        (o.x + o.width) * view.zoom + view.x > 0 && o.y * view.zoom + view.y < view.height &&
        (o.y + o.height) * view.zoom + view.y > 0);
      const visibleIds = new Set(visibleBounds.map(object => object.id));
      const geometryVisible = visibleBounds.length;
      fullVisible = Math.max(fullVisible, geometryVisible);
      const projected = viewer.diagnostics.snapshot().objects.filter(o => visibleIds.has(o.id));
      const text = projected.filter(o => o.elements.some(element => element.id === 'benchmark-text' && element.visible && element.text === '500 W')).length;
      const activeBars = projected.filter(o => o.elements[1]?.visible).length;
      if (activeBars !== (usesBar ? geometryVisible : 0)) {
        throw new Error('Benchmark visible bar count mismatch: ' + JSON.stringify({activeBars, geometryVisible, usesBar}));
      }
      firstVisibleText ||= Boolean(text && geometryVisible);
      checkpoints.push({fraction, visiblePanels: geometryVisible,
        activeBars, text,
        firstIds: projected.slice(0, 4).map(o => o.id)});
    }
    if (mode === 'full' && checkpoints.some(c => c.visiblePanels !== panelIds.length)) throw new Error('Full workload did not keep all panels in view');
    if (usesText && !firstVisibleText) throw new Error('Text workload never displayed text');

    cameraAt(0);
    await delay(protocol.warmupMs);
    const worker = new Worker('/tools/benchmark-input-worker.mjs', {type: 'module'});
    epoch = performance.now() + 200;
    scoreEnd = epoch + protocol.scoreMs;
    let driver;
    function cameraFrame(now) {
      if (now >= scoreEnd) return;
      cameraAt(Math.max(0, now - epoch));
      driver = requestAnimationFrame(cameraFrame);
    }
    driver = requestAnimationFrame(cameraFrame);
    try {
      await new Promise((resolve, reject) => {
        worker.onerror = event => reject(new Error(event.message));
        worker.onmessage = ({data}) => {
          if (data.done) { resolve(); return; }
          try {
            intervals++;
            const start = performance.now();
            const next = viewer.diagnostics.core.revision + 1;
            const updates = [];
            for (let offset = 0; offset < data.updates.length; offset += 2) {
              const index = data.updates[offset];
              const value = data.updates[offset + 1];
              const id = panelIds[index];
              const geometry = bounds[index];
              const previous = pending.get(id);
              if (previous) statuses[previous.visible ? 'superseded' : 'logicalOnly']++;
              pending.set(id, {revision: next, scheduled: data.scheduled, geometry, visible: visible(geometry)});
              expected[index] = value;
              updates.push({objectId: id, elements: {update: [
                ...(usesBar ? [{id: 'bar', frame: {heightFraction: value / 1000}}] : []),
                ...(usesText ? [{id: 'benchmark-text', text: `${value} W`}] : []),
              ]}});
            }
            const builtAt = performance.now();
            viewer.objects.updateMany(updates);
            const acceptedAt = performance.now();
            delivered += updates.length;
            apiBuildMs += builtAt - start;
            apiAcceptMs += acceptedAt - builtAt;
            apiMs += acceptedAt - start;
            batchTimings.push({rows: updates.length, buildMs: builtAt - start, acceptMs: acceptedAt - builtAt});
          } catch (error) { reject(error); }
        };
        worker.postMessage({...workload, seed: protocol.seed, count: panelIds.length,
          scoreMs: protocol.scoreMs, startAt: performance.timeOrigin + epoch});
      });
      await delay(Math.max(0, scoreEnd - performance.now()));
    } finally {
      cancelAnimationFrame(driver);
      worker.terminate();
    }

    const drainStart = performance.now();
    const drainDeadline = drainStart + protocol.drainMs;
    while ((remaining || pending.size || performance.now() - lastSubmission < 30) &&
           performance.now() < drainDeadline) await delay(25);

    function percentile(values, quantile) {
      const ordered = [...values].sort((a, b) => a - b);
      return ordered.length ? ordered[Math.ceil(ordered.length * quantile) - 1] : null;
    }

    const snapshot = viewer.diagnostics.snapshot();
    const final = new Map(snapshot.objects.map(object => [object.id, object.display]));
    let mismatches = 0;
    for (const [index, id] of panelIds.entries()) {
      const value = expected[index];
      const drawn = final.get(id);
      const logic = viewer.diagnostics.core.elementValues(id);
      if (usesBar && (logic.bar.frame.heightFraction !== value / 1000 || drawn.bar.frame.heightFraction !== value / 1000) ||
          usesText && (logic['benchmark-text'].text !== `${value} W` || drawn['benchmark-text'].text !== `${value} W`)) mismatches++;
    }
    const unfinished = [...pending.values()].filter(entry => entry.visible).length;
    const unfinishedFraction = unfinished / Math.max(1, unfinished + statuses.completed + statuses.superseded + statuses.exited);
    const expectedBatches = Math.ceil(protocol.scoreMs / workload.periodMs);
    const part = Math.ceil(panelIds.length * workload.partialRatio);
    const expectedDelivered = expectedBatches * part + (workload.fullTick <= expectedBatches && workload.fullTick !== null ? panelIds.length - part : 0);
    const metrics = {
      callbackP95: percentile(frames.map(frame => frame.interval), .95),
      callbackP99: percentile(frames.map(frame => frame.interval), .99),
      prepareP95: percentile(frames.map(frame => frame.prepare), .95),
      drawP95: percentile(frames.map(frame => frame.draw), .95),
      cameraP95: percentile(frames.map(frame => frame.camera), .95),
      valuesP95: percentile(frames.map(frame => frame.values), .95),
      refreshP95: percentile(frames.map(frame => frame.refresh), .95),
      batchP95: percentile(frames.map(frame => frame.batch), .95),
      visibleSubmitP95: percentile(lag, .95),
      unfinishedFraction,
      peakDraws, peakQueue, apiMs, apiBuildMs, apiAcceptMs, fullVisible,
    };
    const correctness = !contextLost && intervals === expectedBatches && delivered === expectedDelivered && mismatches === 0 && remaining === 0;
    const withinBudget = metrics.callbackP95 !== null && metrics.callbackP95 <= protocol.p95CallbackLimitMs &&
      metrics.visibleSubmitP95 !== null && metrics.visibleSubmitP95 <= protocol.p95VisibleSubmitLimitMs &&
      unfinishedFraction <= protocol.visibleUnfinishedLimit;
    observer?.disconnect();
    viewer.dispose();
    host.remove();
    return {backend: snapshot.stats.backend, panels: panelIds.length, paintProbe, checkpoints, correctness, withinBudget, intervals,
      expectedBatches, delivered, expectedDelivered, mismatches, remaining, unfinished, statuses, metrics, longFrames,
      contextLost, batchTimings, frameSamples: frames, resources: snapshot.renderer, usedJSHeapSize: performance.memory?.usedJSHeapSize,
      disposed: viewer.diagnostics.stats.disposed};
  }, {fixture, mode, protocol, requestedBackend: args.backend, diagnostic: args.diagnostic === true});
  await Promise.race([page.waitForFunction(() => window.benchmarkProbeReady, undefined, {timeout: 20000}), running]);
  await page.mouse.click(130, 130);
  return running;
}

const resultDir = new URL('../artifacts/benchmark/', import.meta.url);
await mkdir(resultDir, {recursive: true});
const id = new Date().toISOString().replaceAll(':', '-');
const record = {
  id, backend: args.backend, protocol, heightAnimationMs, runs: [],
  machine: {arch: arch(), platform: platform(), release: release(), cpu: cpus()[0]?.model, ram: totalmem()},
  hashes: {
    protocol: createHash('sha256').update(protocolBytes).digest('hex'),
    scene: createHash('sha256').update(inputBytes).digest('hex'),
    initial: createHash('sha256').update(initialBytes).digest('hex'),
  },
};
for (const file of ['core.mjs', 'element-patch.mjs', 'structure.mjs', 'stored-appearance.mjs', 'tree-view.mjs', 'view-bounds.mjs', 'element-geometry.mjs', 'geometry-reader.mjs',
  'selection-model.mjs', 'selection-region.mjs', 'selection-picking.mjs', 'selection-pointer.mjs',
  'selection-preview.mjs', 'pointer-observation.mjs', 'camera-geometry.mjs', 'viewport.mjs', 'viewer-signal.mjs', 'diagnostics.mjs', 'three-viewer.mjs', 'line-stroke.mjs', 'rect-batch.mjs', 'three-backend.mjs', 'glyph-atlas.mjs', 'text-layout.mjs',
  'default-font.mjs', 'default-font-source.mjs', 'height-motion.mjs']) {
  record.hashes[file] = createHash('sha256').update(await readFile(new URL(`../src/${file}`, import.meta.url))).digest('hex');
}
const font = new URL('../../../shared/assets/fonts/FiraCode-VF.woff2', import.meta.url);
record.hashes['FiraCode-VF.woff2'] = createHash('sha256').update(await readFile(font)).digest('hex');
const output = new URL(`${id}.json`, resultDir);
const browser = await chromium.launch({channel: 'chrome', headless: true, args: ['--use-gl=angle', '--use-angle=metal']});
try {
  record.browser = browser.version();
  for (const factor of args.factor ? [Number(args.factor)] : [2, 1]) {
    const fixture = factor === 2 ? duplicateScene(input) : input;
    for (const mode of args.case ? [args.case] : ['mixed', 'bar', 'text', 'full']) {
      for (let repeat = 0; repeat < protocol.repeats; repeat++) {
        const page = await browser.newPage({viewport: {width: protocol.width, height: protocol.height}, deviceScaleFactor: protocol.dpr});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        try {
          // Start from a plain same-origin document so the viewer owns all GPU work.
          await page.goto(new URL('/__patchmap_test_identity', base).href);
          await page.setContent(`<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/webgpu":"/node_modules/three/build/three.webgpu.js","three/tsl":"/node_modules/three/build/three.tsl.js"}}</script>`);
          let profiler;
          if (args.diagnostic) {
            profiler = await page.context().newCDPSession(page);
            await profiler.send('Profiler.enable');
            await profiler.send('Profiler.start');
          }
          const run = await measure(page, fixture, mode);
          if (profiler) {
            const {profile} = await profiler.send('Profiler.stop');
            await writeFile(new URL(`${id}-${factor}-${mode}-${repeat}.cpuprofile`, resultDir), JSON.stringify(profile));
            await profiler.detach();
          }
          record.runs.push({factor, mode, repeat, ...run, errors});
          await writeFile(output, JSON.stringify(record));
          console.log(JSON.stringify({factor, mode, repeat, correctness: run.correctness, withinBudget: run.withinBudget,
            mismatches: run.mismatches, metrics: run.metrics, artifact: output.pathname}));
          if (!run.correctness || errors.length || !run.disposed) process.exitCode = 1;
        } catch (error) {
          record.runs.push({factor, mode, repeat, error: String(error), errors});
          await writeFile(output, JSON.stringify(record));
          throw error;
        } finally {
          await page.close();
        }
        if (process.exitCode) break;
      }
      if (process.exitCode) break;
    }
    if (process.exitCode) break;
  }
} finally {
  await browser.close();
}
if (record.runs.some(run => !run.withinBudget)) process.exitCode = 1;
