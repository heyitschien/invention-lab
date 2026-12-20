#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { access, cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLOUDFLARE_MAX_FILE_BYTES = 25 * 1024 * 1024;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.step': 'application/step',
};

const FORBIDDEN_PATTERNS = [
  /(^|\/)\.[^/]+/,
  /(^|\/)(node_modules|\.git|\.dispatch-context|evidence)(\/|$)/i,
  /(^|\/)wrangler\./i,
  /(^|\/)\.env/i,
  /\.(pem|key|p12|pfx|log|map)$/i,
  /(secret|token|credential|password)/i,
];

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));

function demand(condition, message) {
  if (!condition) throw new Error(message);
}

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function sha256File(filePath) {
  return sha256Buffer(await readFile(filePath));
}

function parseArgs(argv) {
  const opts = {
    out: resolve(repoRoot, 'dist/private-preview'),
    verify: false,
    serve: false,
    port: 4180,
    report: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out') {
      opts.out = resolve(argv[++i] ?? '');
    } else if (arg === '--verify') {
      opts.verify = true;
    } else if (arg === '--serve') {
      opts.serve = true;
    } else if (arg === '--port') {
      opts.port = Number(argv[++i]);
    } else if (arg === '--report') {
      opts.report = resolve(argv[++i] ?? '');
    } else if (arg === '--help' || arg === '-h') {
      console.log([
        'Usage: node scripts/package-private-preview.mjs [options]',
        '  --out <dir>     Output directory (default: dist/private-preview)',
        '  --verify        Serve clean copy and run desktop + mobile-emulation Playwright QA',
        '  --serve         Start local 127.0.0.1 preview server after packaging',
        '  --port <port>   Port for --serve (default: 4180)',
        '  --report <file> Write JSON summary outside the packaged static root',
      ].join('\n'));
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  const rel = relative(repoRoot, opts.out);
  demand(
    opts.out !== repoRoot && rel !== '' && rel !== 'dist' && !rel.startsWith('.git'),
    `Refusing unsafe output directory: ${opts.out}`,
  );
  return opts;
}

function runViteBuild(args) {
  const viteBin = resolve(repoRoot, 'node_modules/vite/bin/vite.js');
  const result = spawnSync(process.execPath, [viteBin, 'build', ...args], {
    cwd: repoRoot,
    env: { ...process.env, NO_COLOR: '1' },
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`Vite build failed (${args.join(' ')}):\n${result.stdout}\n${result.stderr}`);
  }
}

function hasLwLight001Source() {
  return existsSync(resolve(repoRoot, 'experiments/invention-lab/lw-light-001/vite.config.mjs'));
}

function renderPortalHtml({ includeLwLight001 = false } = {}) {
  const badgeText = includeLwLight001
    ? 'Private Preview · Invention Lab (v1.0 + M1 Optics)'
    : 'Private Preview · Frozen v1.0';
  const lwLightCard = includeLwLight001
    ? `
        <article class="card">
          <div>
            <div class="card-kicker">Route /lw-light-001/</div>
            <h2>LW-LIGHT-001 (Direct-Beam Optics)</h2>
            <p>Quantitative direct-sunlight study built on the frozen 51-part CAD window with solar elevation/azimuth controls, 3D &amp; cross-section ray overlays, aperture footprint map, and periodic vs. finite-CAD readouts.</p>
            <div class="meta">OCP / VTK / Three.js · 78 verified cases · Separate from LW-SHADE-002</div>
          </div>
          <div class="actions">
            <a class="btn btn-primary" href="./lw-light-001/" data-route="lw-light-001">Open LW-LIGHT-001</a>
          </div>
        </article>`
    : '';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="robots" content="noindex, nofollow" />
    <meta name="color-scheme" content="dark" />
    <meta name="theme-color" content="#070b14" />
    <link rel="icon" href="data:," />
    <title>Invention Lab v1.0 · Private Preview</title>
    <style>
      :root {
        --bg: #070b14;
        --surface: #0f1626;
        --surface-hover: #151f35;
        --border: rgba(164, 189, 232, 0.18);
        --border-strong: rgba(125, 211, 252, 0.45);
        --text: #edf2ff;
        --muted: #9eb0cf;
        --accent: #7dd3fc;
        --accent-soft: rgba(125, 211, 252, 0.14);
      }
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        min-height: 100%;
        background: radial-gradient(circle at 20% 0%, #121c36 0%, var(--bg) 58%);
        color: var(--text);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        -webkit-font-smoothing: antialiased;
      }
      main {
        width: 100%;
        max-width: 960px;
        margin: 0 auto;
        padding: max(24px, env(safe-area-inset-top)) max(18px, env(safe-area-inset-right))
                 max(32px, env(safe-area-inset-bottom)) max(18px, env(safe-area-inset-left));
      }
      header {
        margin-bottom: 24px;
      }
      .badge {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 6px 12px;
        border-radius: 999px;
        background: var(--accent-soft);
        border: 1px solid var(--border-strong);
        color: var(--accent);
        font-size: 12px;
        font-weight: 600;
        letter-spacing: 0.06em;
        text-transform: uppercase;
      }
      h1 {
        margin: 14px 0 8px;
        font-size: clamp(1.65rem, 4.8vw, 2.35rem);
        line-height: 1.15;
        letter-spacing: -0.02em;
      }
      .subtitle {
        margin: 0;
        color: var(--muted);
        font-size: 0.98rem;
        line-height: 1.5;
        max-width: 64ch;
      }
      nav {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
        gap: 16px;
        margin-top: 24px;
      }
      .card {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 14px;
        padding: 20px;
        border-radius: 16px;
        background: var(--surface);
        border: 1px solid var(--border);
        transition: border-color 140ms ease, background-color 140ms ease, transform 140ms ease;
      }
      .card:hover {
        border-color: var(--border-strong);
        background: var(--surface-hover);
      }
      .card-kicker {
        font-size: 12px;
        font-weight: 600;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--accent);
      }
      .card h2 {
        margin: 6px 0 8px;
        font-size: 1.25rem;
        line-height: 1.25;
      }
      .card p {
        margin: 0;
        color: var(--muted);
        font-size: 0.94rem;
        line-height: 1.5;
      }
      .meta {
        margin-top: 10px;
        font-size: 0.82rem;
        color: #b7c6e0;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        margin-top: 6px;
      }
      .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: 48px;
        padding: 0 18px;
        border-radius: 12px;
        font-size: 0.95rem;
        font-weight: 600;
        text-decoration: none;
        touch-action: manipulation;
      }
      .btn-primary {
        flex: 1 1 auto;
        background: var(--accent);
        color: #06101f;
      }
      .btn-primary:hover, .btn-primary:focus-visible {
        background: #bae6fd;
        outline: 2px solid #e0f2fe;
        outline-offset: 2px;
      }
      .btn-secondary {
        background: transparent;
        color: var(--text);
        border: 1px solid var(--border);
      }
      .btn-secondary:hover, .btn-secondary:focus-visible {
        border-color: var(--border-strong);
        outline: 2px solid var(--accent);
        outline-offset: 2px;
      }
      footer {
        margin-top: 28px;
        padding-top: 16px;
        border-top: 1px solid var(--border);
        color: var(--muted);
        font-size: 0.84rem;
        line-height: 1.55;
      }
    </style>
  </head>
  <body>
    <main>
      <header>
        <span class="badge">${badgeText}</span>
        <h1>Invention Lab Static Viewers</h1>
        <p class="subtitle">
          Owner-only interactive Three.js builds packaged directly from tracked CAD-derived assets.
          Each experiment has its own independent route and viewer — mechanical and scientific studies never replace each other.
        </p>
      </header>

      <nav aria-label="Invention Lab preview routes">
        <article class="card">
          <div>
            <div class="card-kicker">Route /octo/</div>
            <h2>OCTO Studio v1.0</h2>
            <p>Procedural robotic octopus with eight articulated limbs, orbit/touch camera, pause/resume motion, and view reset.</p>
            <div class="meta">Three.js WebGL · 100% procedural + optional Blender arm GLB</div>
          </div>
          <div class="actions">
            <a class="btn btn-primary" href="./octo/" data-route="octo">Open OCTO</a>
            <a class="btn btn-secondary" href="./octo/?tentacle=blender" data-route="octo-blender">Blender Arm</a>
          </div>
        </article>

        <article class="card">
          <div>
            <div class="card-kicker">Route /lw-shade-001/</div>
            <h2>LW-SHADE-001 (2-Slat Coupon)</h2>
            <p>Synchronized 2-slat linkage reference coupon (6 CAD parts) with continuous 0&deg;&ndash;60&deg; angle slider, explode/reassemble, autoplay, and orbit.</p>
            <div class="meta">CadQuery / Blender / Three.js · 6 parts · 0&deg;&ndash;60&deg;</div>
          </div>
          <div class="actions">
            <a class="btn btn-primary" href="./lw-shade-001/" data-route="lw-shade-001">Open LW-SHADE-001</a>
          </div>
        </article>

        <article class="card">
          <div>
            <div class="card-kicker">Route /lw-shade-002/</div>
            <h2>LW-SHADE-002 (Full Living Window)</h2>
            <p>Clean mechanical 13-slat synchronized shade assembly (51 CAD parts) with angle slider, camera presets, part inspector, explode/reassemble, and browser SHA-256 verification.</p>
            <div class="meta">CadQuery / Blender / Three.js · 51 parts · 13 slats · 0&deg;&ndash;60&deg;</div>
          </div>
          <div class="actions">
            <a class="btn btn-primary" href="./lw-shade-002/" data-route="lw-shade-002">Open LW-SHADE-002</a>
          </div>
        </article>${lwLightCard}
      </nav>

      <footer>
        Private Access-gated preview · Zero analytics or external network assets · Conceptual digital kinematic models only.
      </footer>
    </main>
  </body>
</html>
`;
}

function renderHeadersFile() {
  return [
    '/*',
    '  X-Robots-Tag: noindex, nofollow',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: no-referrer',
    '',
  ].join('\n');
}

async function listFiles(rootDir) {
  const files = [];
  async function walk(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        const info = await stat(fullPath);
        files.push({
          path: relative(rootDir, fullPath).split('\\').join('/'),
          fullPath,
          bytes: info.size,
        });
      } else {
        throw new Error(`Unexpected non-regular file in static package: ${fullPath}`);
      }
    }
  }
  await walk(rootDir);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

async function auditPackage(outDir, { includeLwLight001 = false } = {}) {
  const files = await listFiles(outDir);
  demand(files.length > 0, 'Packaged output directory is empty');

  // 1. Hygiene & Cloudflare 25 MiB per-file limit
  let totalBytes = 0;
  let largest = { path: null, bytes: 0 };
  for (const file of files) {
    if (file.path !== '_headers') {
      for (const pattern of FORBIDDEN_PATTERNS) {
        demand(!pattern.test(file.path), `Forbidden file in static preview package: ${file.path}`);
      }
    }
    demand(
      file.bytes < CLOUDFLARE_MAX_FILE_BYTES,
      `File exceeds Cloudflare 25 MiB limit: ${file.path} (${file.bytes} bytes)`,
    );
    totalBytes += file.bytes;
    if (file.bytes > largest.bytes) largest = { path: file.path, bytes: file.bytes };
  }

  // 2. HTML relative subpath check
  const htmlFiles = [
    'index.html',
    'octo/index.html',
    'lw-shade-001/index.html',
    'lw-shade-002/index.html',
    ...(includeLwLight001 ? ['lw-light-001/index.html'] : []),
  ];
  for (const htmlRel of htmlFiles) {
    const html = await readFile(join(outDir, htmlRel), 'utf8');
    demand(
      !/\b(?:src|href)=["']\/(?!\/)/i.test(html),
      `Root-absolute asset URL found in ${htmlRel}`,
    );
  }

  // 3. Exact CAD-derived byte & SHA-256 integrity verification
  const hashes = {};

  async function verifyShadeAssets(route, srcAssetsDir) {
    const srcManifestPath = join(srcAssetsDir, 'manifest.json');
    const pkgManifestPath = join(outDir, route, 'assets', 'manifest.json');
    const srcManifestBytes = await readFile(srcManifestPath);
    const pkgManifestBytes = await readFile(pkgManifestPath);
    const srcManifestSha = sha256Buffer(srcManifestBytes);
    const pkgManifestSha = sha256Buffer(pkgManifestBytes);
    demand(srcManifestSha === pkgManifestSha, `${route}: manifest.json byte mismatch`);

    const manifest = JSON.parse(srcManifestBytes.toString('utf8'));
    const verifiedFiles = {};
    for (const [name, expectedSha] of Object.entries(manifest.files)) {
      const srcSha = await sha256File(join(srcAssetsDir, name));
      const pkgSha = await sha256File(join(outDir, route, 'assets', name));
      demand(srcSha === expectedSha, `${route}: source ${name} differs from manifest.json`);
      demand(pkgSha === expectedSha, `${route}: packaged ${name} differs from source/manifest.json`);
      verifiedFiles[name] = pkgSha;
    }
    hashes[route] = {
      manifest_sha256: pkgManifestSha,
      verified_asset_count: Object.keys(verifiedFiles).length,
      files: verifiedFiles,
    };
  }

  await verifyShadeAssets(
    'lw-shade-001',
    resolve(repoRoot, 'experiments/invention-lab/lw-shade-001/public/assets'),
  );
  await verifyShadeAssets(
    'lw-shade-002',
    resolve(repoRoot, 'experiments/invention-lab/lw-shade-002/public/assets'),
  );

  if (includeLwLight001) {
    const srcDataDir = resolve(repoRoot, 'experiments/invention-lab/lw-light-001/public/data');
    const srcManifestBytes = await readFile(join(srcDataDir, 'manifest.json'));
    const pkgManifestBytes = await readFile(join(outDir, 'lw-light-001/data/manifest.json'));
    const srcManifestSha = sha256Buffer(srcManifestBytes);
    const pkgManifestSha = sha256Buffer(pkgManifestBytes);
    demand(srcManifestSha === pkgManifestSha, 'lw-light-001: data/manifest.json byte mismatch');
    const manifest = JSON.parse(srcManifestBytes.toString('utf8'));
    const verifiedData = {};
    for (const [name, expectedSha] of Object.entries(manifest.files)) {
      const srcSha = await sha256File(join(srcDataDir, name));
      const pkgSha = await sha256File(join(outDir, 'lw-light-001/data', name));
      demand(srcSha === expectedSha, `lw-light-001: source data/${name} differs from manifest.json`);
      demand(pkgSha === expectedSha, `lw-light-001: packaged data/${name} differs from manifest.json`);
      verifiedData[name] = pkgSha;
    }
    const frozenGlbSrc = resolve(repoRoot, 'experiments/invention-lab/lw-shade-002/public/assets/shade_full.glb');
    const frozenGlbPkg = join(outDir, 'lw-light-001/frozen/shade_full.glb');
    const frozenGlbSrcSha = await sha256File(frozenGlbSrc);
    const frozenGlbPkgSha = await sha256File(frozenGlbPkg);
    demand(
      frozenGlbSrcSha === frozenGlbPkgSha,
      'lw-light-001: frozen/shade_full.glb differs from frozen LW-SHADE-002 source GLB',
    );
    hashes['lw-light-001'] = {
      manifest_sha256: pkgManifestSha,
      verified_data_count: Object.keys(verifiedData).length,
      frozen_shade_full_glb_sha256: frozenGlbPkgSha,
      files: verifiedData,
    };
  }

  // Verify OCTO Blender GLB bytes match src/assets/blender-tentacle.glb
  const octoSrcGlb = resolve(repoRoot, 'src/assets/blender-tentacle.glb');
  const octoSrcSha = await sha256File(octoSrcGlb);
  const octoGlbEntry = files.find((f) => /^octo\/assets\/blender-tentacle-[^/]+\.glb$/.test(f.path));
  demand(octoGlbEntry, 'octo: packaged blender-tentacle-*.glb not found');
  const octoPkgSha = await sha256File(octoGlbEntry.fullPath);
  demand(octoPkgSha === octoSrcSha, 'octo: packaged blender-tentacle GLB byte mismatch');
  hashes.octo = {
    blender_tentacle_glb: basename(octoGlbEntry.path),
    sha256: octoPkgSha,
  };

  // Per-route size breakdown (relative paths only; no host paths)
  const routePrefixes = ['octo', 'lw-shade-001', 'lw-shade-002', ...(includeLwLight001 ? ['lw-light-001'] : [])];
  const routes = {};
  for (const prefix of routePrefixes) {
    const subset = files.filter((f) => f.path.startsWith(`${prefix}/`));
    const best = subset.reduce((acc, f) => (f.bytes > acc.bytes ? f : acc), { path: null, bytes: 0 });
    routes[`/${prefix}/`] = {
      file_count: subset.length,
      total_bytes: subset.reduce((sum, f) => sum + f.bytes, 0),
      max_file: { path: best.path, bytes: best.bytes },
    };
  }

  return {
    file_count: files.length,
    total_bytes: totalBytes,
    largest_file: largest,
    cloudflare_25mib_limit_ok: largest.bytes < CLOUDFLARE_MAX_FILE_BYTES,
    hygiene_ok: true,
    relative_subpaths_ok: true,
    lw_light_001_included: includeLwLight001,
    routes,
    asset_integrity: hashes,
  };
}

export async function resolveStaticResponse(rootDir, method, rawPathname) {
  const base = resolve(rootDir);
  if (method !== 'GET' && method !== 'HEAD') {
    return { status: 405, headers: {}, body: Buffer.from('Method Not Allowed') };
  }
  const pathname = decodeURIComponent(rawPathname);
  if (pathname === '/_headers') {
    return { status: 404, headers: {}, body: Buffer.from('Not found') };
  }

  // Mimic Cloudflare Workers Static Assets html_handling: "auto-trailing-slash"
  const bareRouteDirs = ['/octo', '/lw-shade-001', '/lw-shade-002', '/lw-light-001'];
  if (bareRouteDirs.includes(pathname) && existsSync(join(base, pathname.slice(1), 'index.html'))) {
    return {
      status: 307,
      headers: {
        Location: `${pathname}/`,
        'X-Robots-Tag': 'noindex, nofollow',
      },
      body: Buffer.alloc(0),
    };
  }

  const requested = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
  const file = resolve(base, `.${requested}`);
  if (!file.startsWith(`${base}/`)) {
    return { status: 404, headers: {}, body: Buffer.from('Not found') };
  }

  try {
    const body = await readFile(file);
    return {
      status: 200,
      headers: {
        'Content-Type': MIME_TYPES[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
      body: method === 'HEAD' ? Buffer.alloc(0) : body,
    };
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 404 : 500, headers: {}, body: Buffer.from('Not found') };
  }
}

export async function serveStaticPreview(rootDir, port = 0) {
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const reply = await resolveStaticResponse(rootDir, req.method, pathname);
    res.writeHead(reply.status, reply.headers);
    res.end(reply.body);
  });

  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', ok);
  });
  const addr = server.address();
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((ok) => server.close(ok)),
  };
}

async function performCanvasOrbit(page, canvasLocator, isMobile) {
  const box = await canvasLocator.boundingBox();
  demand(box && box.width > 40 && box.height > 40, 'Canvas bounding box unavailable');
  const x0 = box.x + box.width * 0.5;
  const y0 = box.y + box.height * 0.5;
  const x1 = box.x + box.width * 0.72;
  const y1 = box.y + box.height * 0.36;

  if (isMobile) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: Math.round(x0), y: Math.round(y0), id: 1 }],
    });
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{
          x: Math.round(x0 + ((x1 - x0) * i) / steps),
          y: Math.round(y0 + ((y1 - y0) * i) / steps),
          id: 1,
        }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await cdp.detach();
  } else {
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    await page.mouse.move(x1, y1, { steps: 8 });
    await page.mouse.up();
  }
}

async function verifyPackagedSite(outDir, { includeLwLight001 = false } = {}) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
  const { chromium } = await import('playwright');
  const cleanCopy = await mkdtemp(join(tmpdir(), 'invention-lab-preview-'));
  await cp(outDir, cleanCopy, { recursive: true });

  // Prefer real 127.0.0.1 HTTP loopback; fall back to Playwright virtual HTTPS origin
  // when running inside a sandbox that blocks loopback TCP connections.
  let server = null;
  let transport = 'http-loopback';
  let baseUrl = null;
  try {
    server = await serveStaticPreview(cleanCopy, 0);
    const probe = await fetch(`${server.url}/`, { redirect: 'manual' });
    demand(probe.status === 200, `Unexpected loopback status: ${probe.status}`);
    baseUrl = server.url;
  } catch (err) {
    if (server) {
      await server.close();
      server = null;
    }
    const code = err?.cause?.code ?? err?.code;
    if (code !== 'EPERM' && code !== 'EACCES') throw err;
    transport = 'playwright-route';
    baseUrl = 'https://preview.local';
  }

  let browser;
  try {
    // Verify trailing-slash redirects and _headers exclusion
    const redirectChecks = {};
    const bareRoutes = ['/octo', '/lw-shade-001', '/lw-shade-002', ...(includeLwLight001 ? ['/lw-light-001'] : [])];
    for (const bare of bareRoutes) {
      const reply = transport === 'http-loopback'
        ? await fetch(`${baseUrl}${bare}`, { redirect: 'manual' }).then((r) => ({
          status: r.status,
          location: r.headers.get('location'),
          robots: r.headers.get('x-robots-tag'),
        }))
        : await resolveStaticResponse(cleanCopy, 'GET', bare).then((r) => ({
          status: r.status,
          location: r.headers.Location,
          robots: r.headers['X-Robots-Tag'],
        }));
      demand(reply.status === 307 && reply.location === `${bare}/`, `Redirect check failed for ${bare}`);
      demand(reply.robots === 'noindex, nofollow', `Missing X-Robots-Tag on ${bare}`);
      redirectChecks[bare] = { status: reply.status, location: reply.location };
    }
    const headersStatus = transport === 'http-loopback'
      ? (await fetch(`${baseUrl}/_headers`)).status
      : (await resolveStaticResponse(cleanCopy, 'GET', '/_headers')).status;
    demand(headersStatus === 404, '_headers file must not be served publicly');

    browser = await chromium.launch({ channel: 'chromium', headless: true });
    const profiles = [
      { name: 'desktop', viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
      { name: 'mobile-emulation', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    ];
    const results = [];

    for (const profile of profiles) {
      const context = await browser.newContext({
        viewport: profile.viewport,
        isMobile: profile.isMobile,
        hasTouch: profile.hasTouch,
        ignoreHTTPSErrors: transport === 'playwright-route',
      });
      if (transport === 'playwright-route') {
        await context.route(`${baseUrl}/**`, async (route) => {
          const url = new URL(route.request().url());
          const reply = await resolveStaticResponse(cleanCopy, route.request().method(), url.pathname);
          await route.fulfill({
            status: reply.status,
            headers: reply.headers,
            body: reply.body,
          });
        });
      }
      const page = await context.newPage();
      const errors = [];
      const consoleErrors = [];
      const failedRequests = [];
      const httpErrors = [];

      page.on('pageerror', (err) => errors.push(err.message));
      page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
      page.on('requestfailed', (req) => failedRequests.push(req.url()));
      page.on('response', (res) => {
        if (res.status() >= 400) httpErrors.push({ url: res.url(), status: res.status() });
      });

      // 1. Root portal navigation + mobile layout checks
      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      const portalCheck = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
        const links = Array.from(document.querySelectorAll('a[data-route]')).map((el) => ({
          route: el.dataset.route,
          href: el.getAttribute('href'),
          height: Math.round(el.getBoundingClientRect().height),
        }));
        return { overflow, links };
      });
      const expectedLinkCount = includeLwLight001 ? 5 : 4;
      demand(!portalCheck.overflow, `${profile.name}: root portal has horizontal overflow`);
      demand(portalCheck.links.length === expectedLinkCount, `${profile.name}: expected ${expectedLinkCount} root portal links, got ${portalCheck.links.length}`);
      demand(portalCheck.links.every((l) => l.height >= 44), `${profile.name}: tap target below 44px`);

      // 2. OCTO via root portal navigation (+ bare-subpath redirect check on http-loopback)
      if (transport === 'http-loopback') {
        await page.goto(`${baseUrl}/octo`, { waitUntil: 'networkidle' });
        demand(page.url().endsWith('/octo/'), `${profile.name}: /octo did not redirect to /octo/`);
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      }
      await page.locator('a[data-route="octo"]').click();
      await page.waitForURL('**/octo/');
      await page.locator('#viewport canvas').waitFor({ timeout: 15_000 });
      await page.waitForFunction(() => Boolean(window.__OCTO_DEBUG__?.getState));
      const octoInit = await page.evaluate(() => window.__OCTO_DEBUG__.getState());
      demand(octoInit.armCount === 8, `${profile.name}: OCTO armCount mismatch`);
      await page.locator('#motion-toggle').click();
      demand((await page.locator('#motion-state').textContent()) === 'PAUSED', `${profile.name}: OCTO pause failed`);
      await page.locator('#motion-toggle').click();
      demand((await page.locator('#motion-state').textContent()) === 'ACTIVE', `${profile.name}: OCTO resume failed`);
      await performCanvasOrbit(page, page.locator('#viewport canvas'), profile.isMobile);
      await page.waitForFunction(() => window.__OCTO_DEBUG__.getState().viewOffset > 0.01, null, { timeout: 5_000 });
      await page.locator('#reset-view').click();
      await page.waitForFunction(() => window.__OCTO_DEBUG__.getState().viewOffset < 0.001, null, { timeout: 5_000 });

      await page.goto(`${baseUrl}/octo/?tentacle=blender`, { waitUntil: 'networkidle' });
      await page.waitForFunction(
        () => document.getElementById('construction')?.textContent === '7 PROCEDURAL + 1 GLB',
        null,
        { timeout: 15_000 },
      );

      // 3. LW-SHADE-001 via root portal navigation
      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await page.locator('a[data-route="lw-shade-001"]').click();
      await page.waitForURL('**/lw-shade-001/');
      await page.locator('#app[data-state="ready"]').waitFor({ timeout: 20_000 });
      demand(await page.locator('#app').getAttribute('data-components') === '6', `${profile.name}: LW-SHADE-001 component count`);
      await page.locator('#angle').evaluate((input) => {
        input.value = '31.5';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const shade1Motion = await page.evaluate(() => window.__LW_SHADE__.state());
      const want1 = (-31.5 * Math.PI) / 180;
      demand(
        Math.abs(shade1Motion.lowerRotationX - want1) < 1e-9 && Math.abs(shade1Motion.upperRotationX - want1) < 1e-9,
        `${profile.name}: LW-SHADE-001 slats not synchronized`,
      );
      await page.locator('#explode').click();
      demand((await page.evaluate(() => window.__LW_SHADE__.state())).exploded === true, `${profile.name}: LW-SHADE-001 explode failed`);
      await page.locator('#explode').click();
      demand((await page.evaluate(() => window.__LW_SHADE__.state())).exploded === false, `${profile.name}: LW-SHADE-001 reassemble failed`);
      const beforeCam1 = await page.locator('canvas').getAttribute('data-camera');
      await performCanvasOrbit(page, page.locator('canvas'), profile.isMobile);
      await page.waitForFunction((prev) => document.querySelector('canvas').dataset.camera !== prev, beforeCam1);
      await page.locator('#reset').click();
      demand((await page.evaluate(() => window.__LW_SHADE__.state())).angle === 25, `${profile.name}: LW-SHADE-001 reset failed`);

      // 4. LW-SHADE-002 via root portal navigation
      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await page.locator('a[data-route="lw-shade-002"]').click();
      await page.waitForURL('**/lw-shade-002/');
      await page.locator('#app[data-state="ready"]').waitFor({ timeout: 20_000 });
      demand(await page.locator('#app').getAttribute('data-components') === '51', `${profile.name}: LW-SHADE-002 component count`);
      await page.locator('#angle').evaluate((input) => {
        input.value = '42.5';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const shade2Motion = await page.evaluate(() => window.__LW_SHADE_002__.state());
      const want2 = (-42.5 * Math.PI) / 180;
      demand(
        shade2Motion.slatRotationsX.length === 13 &&
          shade2Motion.slatRotationsX.every((r) => Math.abs(r - want2) < 1e-9),
        `${profile.name}: LW-SHADE-002 13 slats not synchronized`,
      );
      await page.locator('#explode').click();
      demand((await page.evaluate(() => window.__LW_SHADE_002__.state())).exploded === true, `${profile.name}: LW-SHADE-002 explode failed`);
      await page.locator('#explode').click();
      demand((await page.evaluate(() => window.__LW_SHADE_002__.state())).exploded === false, `${profile.name}: LW-SHADE-002 reassemble failed`);
      await page.locator('button[data-view="closeup"]').click();
      demand((await page.evaluate(() => window.__LW_SHADE_002__.state())).activeView === 'closeup', `${profile.name}: LW-SHADE-002 closeup failed`);
      await page.locator('#part-select').selectOption('shade.coupler');
      demand((await page.evaluate(() => window.__LW_SHADE_002__.state())).selectedPartId === 'shade.coupler', `${profile.name}: LW-SHADE-002 part select failed`);
      await page.locator('button[data-view="hero"]').click();
      const beforeCam2 = await page.locator('canvas').getAttribute('data-camera');
      await performCanvasOrbit(page, page.locator('canvas'), profile.isMobile);
      await page.waitForFunction((prev) => document.querySelector('canvas').dataset.camera !== prev, beforeCam2);
      await page.locator('#reset').click();
      const reset2 = await page.evaluate(() => window.__LW_SHADE_002__.state());
      demand(reset2.angle === 25 && reset2.exploded === false && reset2.activeView === 'hero', `${profile.name}: LW-SHADE-002 reset failed`);

      // 5. LW-LIGHT-001 via root portal navigation (when present alongside LW-SHADE-002)
      let lwLightOk = null;
      if (includeLwLight001) {
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
        await page.locator('a[data-route="lw-light-001"]').click();
        await page.waitForURL('**/lw-light-001/');
        await page.locator('#app[data-state="ready"]').waitFor({ timeout: 20_000 });
        const initLight = await page.evaluate(() => window.__LW_LIGHT_001__.state());
        demand(initLight.components === 51 && initLight.syncMode === 'verified', `${profile.name}: LW-LIGHT-001 initial state failed`);
        await page.locator('[data-theta="0"]').click();
        await page.locator('[data-alpha="60"]').click();
        const bypassLight = await page.evaluate(() => window.__LW_LIGHT_001__.state());
        demand(
          bypassLight.syncMode === 'verified' &&
            bypassLight.periodicBlockedText === '100.00%' &&
            bypassLight.finiteSlatsBlockedText === '85.64%' &&
            bypassLight.finiteFullBlockedText === '91.76%',
          `${profile.name}: LW-LIGHT-001 t0/a60 bypass check failed`,
        );
        await page.locator('[data-theta="60"]').click();
        await page.locator('[data-alpha="45"]').click();
        await page.locator('[data-gamma="45"]').click();
        const obliqueLight = await page.evaluate(() => window.__LW_LIGHT_001__.state());
        demand(obliqueLight.syncMode === 'verified' && obliqueLight.gammaDeg === 45, `${profile.name}: LW-LIGHT-001 oblique check failed`);
        await page.locator('[data-edge="night"]').click();
        const nightLight = await page.evaluate(() => window.__LW_LIGHT_001__.state());
        demand(nightLight.syncMode === 'non-incident' && nightLight.periodicBlockedText === 'n/a', `${profile.name}: LW-LIGHT-001 night control failed`);
        await page.locator('#reset-btn').click();
        const resetLight = await page.evaluate(() => window.__LW_LIGHT_001__.state());
        demand(
          resetLight.syncMode === 'verified' &&
            resetLight.thetaDeg === 25 &&
            resetLight.alphaDeg === 45 &&
            resetLight.gammaDeg === 0,
          `${profile.name}: LW-LIGHT-001 reset failed`,
        );
        lwLightOk = true;
      }

      demand(
        errors.length === 0 && consoleErrors.length === 0 && failedRequests.length === 0 && httpErrors.length === 0,
        `${profile.name}: browser errors ${JSON.stringify({ errors, consoleErrors, failedRequests, httpErrors })}`,
      );

      results.push({
        profile: profile.name,
        touch_orbit_tested: profile.isMobile,
        portal_ok: true,
        octo_ok: true,
        octo_blender_glb_ok: true,
        lw_shade_001_ok: true,
        lw_shade_002_ok: true,
        ...(includeLwLight001 ? { lw_light_001_ok: lwLightOk } : {}),
        browser_errors: 0,
      });
      await context.close();
    }

    return {
      passed: true,
      transport,
      chromium: browser.version(),
      mobile_is_emulation: true,
      redirect_checks: redirectChecks,
      profiles: results,
    };
  } finally {
    try {
      await browser?.close();
    } finally {
      if (server) await server.close();
      await rm(cleanCopy, { recursive: true, force: true });
    }
  }
}

export async function packagePrivatePreview(outDir) {
  await access(resolve(repoRoot, 'node_modules/vite/bin/vite.js'));
  const includeLwLight001 = hasLwLight001Source();
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  runViteBuild(['--base=./', '--outDir', join(outDir, 'octo'), '--emptyOutDir']);
  runViteBuild([
    '--config', resolve(repoRoot, 'experiments/invention-lab/lw-shade-001/vite.config.mjs'),
    '--outDir', join(outDir, 'lw-shade-001'),
    '--emptyOutDir',
  ]);
  runViteBuild([
    '--config', resolve(repoRoot, 'experiments/invention-lab/lw-shade-002/vite.config.mjs'),
    '--outDir', join(outDir, 'lw-shade-002'),
    '--emptyOutDir',
  ]);
  if (includeLwLight001) {
    runViteBuild([
      '--config', resolve(repoRoot, 'experiments/invention-lab/lw-light-001/vite.config.mjs'),
      '--outDir', join(outDir, 'lw-light-001'),
      '--emptyOutDir',
    ]);
  }

  await writeFile(join(outDir, 'index.html'), renderPortalHtml({ includeLwLight001 }), 'utf8');
  await writeFile(join(outDir, '_headers'), renderHeadersFile(), 'utf8');
  // Provide a minimal valid 1x1 transparent ICO at root so routes without <link rel="icon"> never trigger /favicon.ico 404s
  const emptyIco = Buffer.from(
    '00000100010001010000010018003000000016000000280000000100000002000000010018000000000000000000000000000000000000000000000000000000000080000000',
    'hex',
  );
  await writeFile(join(outDir, 'favicon.ico'), emptyIco);

  return auditPackage(outDir, { includeLwLight001 });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseArgs(process.argv.slice(2));
  const audit = await packagePrivatePreview(opts.out);
  const summary = {
    schema: 1,
    output_dir: relative(repoRoot, opts.out) || opts.out,
    audit,
    browser_qa: opts.verify
      ? await verifyPackagedSite(opts.out, { includeLwLight001: audit.lw_light_001_included })
      : null,
  };

  if (opts.report) {
    demand(!resolve(opts.report).startsWith(resolve(opts.out) + '/'), 'Report path must be outside the static package directory');
    await writeFile(opts.report, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  }
  console.log(JSON.stringify(summary, null, 2));

  if (opts.serve) {
    const server = await serveStaticPreview(opts.out, opts.port);
    console.error(`Private preview static server running at ${server.url}/ (Ctrl+C to stop)`);
  }
}
