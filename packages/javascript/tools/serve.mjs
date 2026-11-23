import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {builtinImageAlias, builtinImageNames} from '../src/builtin-images.mjs';
import {builtinImageSource} from '../src/builtin-image-source.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const port = Number(process.env.PORT ?? 4319);
const sharedAssets = new Set(['/shared/assets/fonts/FiraCode-VF.woff2',
  ...builtinImageNames.map(name => builtinImageSource(builtinImageAlias(name)))]);
const contentTypes = {'.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2'};

http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname === '/__patchmap_test_identity') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({root: await fs.realpath(root)}));
      return;
    }
    if (pathname === '/') {
      res.writeHead(302, {Location: '/examples/index.html'});
      res.end();
      return;
    }
    if (sharedAssets.has(pathname)) {
      const asset = await fs.readFile(path.resolve(root, `../..${pathname}`));
      res.setHeader('Content-Type', contentTypes[path.extname(pathname)]);
      res.end(asset);
      return;
    }
    const file = path.resolve(root, `.${pathname}`);
    if (!file.startsWith(root + path.sep)) throw new Error();
    const data = await fs.readFile(file);
    res.setHeader('Content-Type', contentTypes[path.extname(file)] ?? 'text/javascript');
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`PatchMap local slice http://127.0.0.1:${port}`));
