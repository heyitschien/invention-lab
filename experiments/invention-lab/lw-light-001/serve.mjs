import { createServer } from 'node:http';
import { access, readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const distDir = resolve(process.argv[2] || join(here, 'dist'));
const port = Number(process.env.PORT || process.argv[3] || 4182);

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

try {
  await access(join(distDir, 'index.html'));
} catch {
  console.error(`Static viewer dist not found at ${distDir}. Run: npm run lw-light-001:build`);
  process.exit(1);
}

const server = createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const requested = pathname === '/' ? '/index.html' : pathname;
  const file = resolve(distDir, '.' + requested);
  if (!file.startsWith(distDir + '/') || req.method !== 'GET') {
    return res.writeHead(404).end('Not found');
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    }).end(body);
  } catch (err) {
    res.writeHead(err.code === 'ENOENT' ? 404 : 500).end('Not found');
  }
});

server.listen(port, '127.0.0.1', () => {
  const addr = server.address();
  console.log(`LW-LIGHT-001 interactive direct-beam optics viewer running at http://127.0.0.1:${addr.port}/`);
  console.log('Press Ctrl+C to stop.');
});
