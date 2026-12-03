import assert from 'node:assert/strict';
import {once} from 'node:events';
import {realpath} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';

const origin = process.env.PATCHMAP_TEST_URL ?? 'http://127.0.0.1:' + (process.env.PORT ?? 4319);
const identity = await (await fetch(new URL('/__patchmap_test_identity', origin))).json();
assert.equal(identity.root, await realpath(new URL('..', import.meta.url)));

const requests = new Map(), closed = new Set();
const server = createServer(async (request, response) => {
  const {pathname} = new URL(request.url, 'http://localhost');
  if (!/^\/(?:webgl2|webgpu)\//.test(pathname)) {
    // Serve the real modules on the image server's origin. The held image
    // bodies still use real HTTP/1 connections.
    try {
      const upstream = await fetch(new URL(origin).origin + pathname);
      response.writeHead(upstream.status, {'Content-Type':upstream.headers.get('Content-Type') ?? 'text/plain'});
      response.end(Buffer.from(await upstream.arrayBuffer()));
    } catch {
      response.writeHead(502).end();
    }
    return;
  }
  const count = (requests.get(pathname) ?? 0) + 1;
  requests.set(pathname, count);
  const color = pathname.endsWith('/latest.svg') ? 'lime'
    : pathname.endsWith('/initial.svg') && count > 1 ? 'blue' : undefined;
  response.setHeader('Cache-Control', 'no-store');
  if (color) {
    response.setHeader('Content-Type', 'image/svg+xml');
    response.end('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="' +
      color + '"/></svg>');
  } else response.once('close', () => closed.add(pathname));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const probeOrigin = 'http://127.0.0.1:' + server.address().port;

async function waitFor(check, description) {
  const deadline = performance.now() + 4000;
  while (!check()) {
    if (performance.now() > deadline) assert.fail(description);
    await new Promise(resolve => setTimeout(resolve, 15));
  }
}

const html = '<meta charset="utf-8"><style>*{margin:0}#host{width:180px;height:120px}</style>' +
  '<div id="host"></div><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js",' +
  '"three/webgpu":"/node_modules/three/build/three.webgpu.js","three/tsl":"/node_modules/three/build/three.tsl.js"}}</script>';

async function probePage(browser, run, setup) {
  const page = await browser.newPage({viewport:{width:180,height:120}, deviceScaleFactor:1});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route('**/__assets_backend_probe', route => route.fulfill({contentType:'text/html', body:html}));
    if (setup) await page.addInitScript(setup.script, setup.mode);
    await page.goto(new URL('/__assets_backend_probe', probeOrigin).href);
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyAssetsAndColors(browser, backend) {
  const base = probeOrigin + '/' + backend;
  const keys = path => '/' + backend + '/' + path + '.svg';
  await probePage(browser, async page => {
    await page.evaluate(async ({backend,base}) => {
      const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
      const structure = [
        ...['first','second'].map((id, index) => ({
          id,kind:'object',placement:{x:10 + 60 * index,y:5},bounds:{width:40,height:35},
        })),
        {id:'pair',kind:'polyline',points:[[10,56],[150,56]]},
        {id:'turn',kind:'polyline',points:[[10,85],[150,85],[150,100]]},
      ];
      const viewer = createDiagnosticViewer(document.querySelector('#host'), {
        backend,capture:true,pixelRatio:1,initialCamera:{pan:{x:0,y:0},zoom:1},
        structure,appearance:{assets:{initial:{source:base + '/initial.svg'}},layoutView:{scene:[
          ...['first','second'].map(ref => ({ref,elements:[{id:'icon',kind:'image',asset:'initial'}]})),
          {ref:'pair',kind:'line',color:'rgb(255 0 0)',width:5},
          {ref:'turn',kind:'line',color:'#00ff00',width:5},
        ]}},
      });
      const context = document.createElement('canvas').getContext('2d', {willReadFrequently:true});
      context.canvas.width = 180;
      context.canvas.height = 120;
      window.assetProbe = {
        viewer,
        pixel(x,y) {
          context.drawImage(viewer.diagnostics.frameCanvas,0,0);
          return Array.from(context.getImageData(x,y,1,1).data).slice(0,3);
        },
        replace(id, name) {
          viewer.objects.update(id,{elements:{update:[{id:'icon',asset:name && base + '/' + name + '.svg'}]}});
        },
      };
      await viewer.ready;
    }, {backend,base});
    const waitRequest = (path, count = 1) =>
      waitFor(() => (requests.get(keys(path)) ?? 0) >= count, backend + ' did not request ' + path);
    const replace = (id, name) => page.evaluate(([id,name]) => assetProbe.replace(id,name), [id,name]);
    await waitRequest('initial');
    await replace('first','discard-0');
    await waitRequest('discard-0');
    assert.equal(closed.has(keys('initial')),false,'second owner still needs the shared request');
    await replace('second','latest');
    for (let index = 1; index < 6; index++) {
      const name = 'discard-' + index;
      await replace('first',name);
      await waitRequest(name);
    }
    await replace('first','latest');
    await waitRequest('latest');
    for (const path of ['initial', ...Array.from({length:6}, (_, index) => 'discard-' + index)]) {
      await waitFor(() => closed.has(keys(path)), backend + ' retained an obsolete request for ' + path);
    }
    await page.waitForFunction(() => [20,80].every(x => assetProbe.pixel(x,20).join() === '0,255,0'));
    assert.equal(requests.get(keys('latest')),1);
    assert.deepEqual(await page.evaluate(() => [assetProbe.pixel(40,56),assetProbe.pixel(40,85)]),
      [[255,0,0],[0,255,0]]);
    await page.evaluate(() => assetProbe.viewer.objects.update('turn',{style:{color:'hsl(240 100% 50%)'}}));
    await page.waitForFunction(() => assetProbe.pixel(40,85).join() === '0,0,255');
    await page.evaluate(() => assetProbe.viewer.objects.update('turn',{style:{color:'color(srgb 1 0 0 / 0.2)'}}));
    await page.waitForFunction(() => assetProbe.pixel(40,85).join() === '255,0,0');
    await replace('first',null);
    await waitRequest('initial',2);
    await page.waitForFunction(() => assetProbe.pixel(20,20).join() === '0,0,255');
    assert.deepEqual(await page.evaluate(() => assetProbe.pixel(80,20)), [0,255,0]);
    await replace('first','dispose');
    await waitRequest('dispose');
    await page.evaluate(() => assetProbe.viewer.dispose());
    await waitFor(() => closed.has(keys('dispose')), backend + ' retained a request after disposal');
  });
}

async function verifyGpuFallback(browser, mode) {
  function failCanvas(mode) {
    const getContext = HTMLCanvasElement.prototype.getContext;
    const configure = GPUCanvasContext.prototype.configure;
    window.probeContexts = {webgpu:[],webgl2:[]};
    if (mode === 'configure') GPUCanvasContext.prototype.configure = function () {
      throw new Error('injected presentation failure');
    };
    HTMLCanvasElement.prototype.getContext = function (type, ...options) {
      probeContexts[type]?.push(this);
      if (mode === 'context' && type === 'webgpu') return null;
      return getContext.call(this,type,...options);
    };
    window.restoreContexts = () => {
      HTMLCanvasElement.prototype.getContext = getContext;
      GPUCanvasContext.prototype.configure = configure;
    };
  }
  await probePage(browser, async page => {
    const result = await page.evaluate(async () => {
      const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
      const available = Boolean(await navigator.gpu.requestAdapter());
      const result = {available};
      try {
        for (const backend of ['auto','webgpu']) {
          const viewer = createDiagnosticViewer(document.querySelector('#host'),{
            backend,structure:[],appearance:{layoutView:{scene:[]}},
          });
          try {
            await viewer.ready;
            result[backend] = viewer.diagnostics.stats.backend;
          } catch (error) {
            result[backend] = error.message;
          } finally {
            viewer.dispose();
          }
        }
        return {...result,gpu:probeContexts.webgpu.length,gl:probeContexts.webgl2.length,
          separate:probeContexts.webgl2.every(canvas => !probeContexts.webgpu.includes(canvas))};
      } finally {
        restoreContexts();
      }
    });
    assert.deepEqual(result, {
      available:true,auto:'webgl2',webgpu:'WEBGPU_CANVAS_UNAVAILABLE',gpu:2,gl:1,separate:true,
    }, JSON.stringify(result));
  }, {script:failCanvas,mode});
}

let browser;
try {
  browser = await chromium.launch({channel:'chrome',headless:true,args:['--use-gl=angle','--use-angle=metal']});
  for (const backend of ['webgl2','webgpu']) {
    await verifyAssetsAndColors(browser,backend);
    console.log(backend + ': obsolete image transport, shared ownership, reset and CSS line colors passed');
  }
  for (const mode of ['context','configure']) {
    await verifyGpuFallback(browser,mode);
    console.log('auto: clean WebGL2 fallback passed for WebGPU ' + mode + ' failure');
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
