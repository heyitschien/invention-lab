import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const demand = (value, message) => { if (!value) throw new Error(message); };
const here = fileURLToPath(new URL('.', import.meta.url));
const CLOUDFLARE_MAX_FILE_BYTES = 25 * 1024 * 1024;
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

async function measureStaticBundle(root) {
  const files = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        const info = await stat(full);
        files.push({ path: relative(root, full), bytes: info.size });
      }
    }
  }
  await walk(root);
  files.sort((a, b) => b.bytes - a.bytes);
  const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0);
  const largest = files[0] ?? { path: null, bytes: 0 };
  return {
    file_count: files.length,
    total_bytes: totalBytes,
    max_file: largest.path,
    max_file_bytes: largest.bytes,
    cloudflare_25mib_limit_ok: largest.bytes < CLOUDFLARE_MAX_FILE_BYTES,
  };
}

export async function serve(root, mountPrefix = '') {
  const base = resolve(root);
  const prefix = mountPrefix ? '/' + mountPrefix.replace(/^\/+|\/+$/g, '') : '';
  const server = createServer(async (request, response) => {
    let pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
    if (prefix) {
      if (pathname === prefix) return response.writeHead(302, { Location: `${prefix}/` }).end();
      if (!pathname.startsWith(`${prefix}/`)) return response.writeHead(404).end('Not found');
      pathname = pathname.slice(prefix.length);
    }
    const requested = pathname === '/' ? '/index.html' : pathname;
    const file = resolve(base, '.' + requested);
    if (!file.startsWith(base + '/') || request.method !== 'GET') return response.writeHead(404).end('Not found');
    try {
      const body = await readFile(file);
      response.writeHead(200, {
        'Content-Type': types[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      }).end(body);
    } catch (error) {
      response.writeHead(error.code === 'ENOENT' ? 404 : 500).end('Not found');
    }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  return {
    url: `http://127.0.0.1:${server.address().port}${prefix ? `${prefix}/` : ''}`,
    close: () => server.close(),
  };
}

export async function browserQA(dist, evidence) {
  await mkdir(evidence, { recursive: true });
  process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
  const { chromium } = await import('playwright');
  const cleanCopy = await mkdtemp(join(tmpdir(), 'lw-light-001-static-'));
  await cp(resolve(dist), cleanCopy, { recursive: true });
  const previewPackage = await measureStaticBundle(cleanCopy);
  demand(previewPackage.cloudflare_25mib_limit_ok, `Static bundle exceeds 25 MiB limit: ${previewPackage.max_file}`);
  const server = await serve(cleanCopy);
  const subpathServer = await serve(cleanCopy, '/lw-light-001');
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chromium', headless: true });
    const cases = [];

    for (const profile of [
      { name: 'desktop', viewport: { width: 1440, height: 900 } },
      { name: 'mobile-emulation', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    ]) {
      const page = await browser.newPage(profile);
      const errors = [];
      const failed = [];
      const consoleErrors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('requestfailed', (r) => failed.push(r.url()));
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

      await page.goto(server.url);
      await page.locator('#app[data-state="ready"]').waitFor({ timeout: 20_000 });
      const initState = await page.evaluate(() => window.__LW_LIGHT_001__.state());
      demand(initState.components === 51 && initState.syncMode === 'verified',
        `${profile.name}: unexpected initial state ${JSON.stringify(initState)}`);

      if (profile.name === 'desktop') {
        await page.waitForTimeout(150);
        await page.screenshot({ path: join(evidence, 'desktop-default.png'), fullPage: false });
      }

      // 1. Test theta=0, alpha=60 (upper bypass finite-edge showcase: periodic 100%, finite slats 85.64%)
      await page.locator('[data-theta="0"]').click();
      await page.locator('[data-alpha="60"]').click();
      const sBypass = await page.evaluate(() => window.__LW_LIGHT_001__.state());
      demand(sBypass.syncMode === 'verified' && sBypass.periodicBlockedText === '100.00%'
        && sBypass.finiteSlatsBlockedText === '85.64%' && sBypass.finiteFullBlockedText === '91.76%',
      `${profile.name}: unexpected t0/a60 metrics ${JSON.stringify(sBypass)}`);
      if (profile.name === 'desktop') {
        await page.locator('[data-view="side"]').click();
        await page.waitForTimeout(120);
        await page.screenshot({ path: join(evidence, 'desktop-t0-a60-bypass.png'), fullPage: false });
        await page.locator('[data-view="hero"]').click();
      }

      // 2. Test slat-aligned minimum at theta=25, alpha=25 (periodic 5.52%, finite slats 5.16%)
      await page.locator('[data-theta="25"]').click();
      await page.locator('[data-alpha="25"]').click();
      const sMin = await page.evaluate(() => window.__LW_LIGHT_001__.state());
      demand(sMin.periodicBlockedText === '5.52%' && sMin.finiteSlatsBlockedText === '5.16%',
        `${profile.name}: unexpected t25/a25 metrics ${JSON.stringify(sMin)}`);

      // 3. Test oblique azimuth (gamma=45, alpha=45, theta=60)
      await page.locator('[data-theta="60"]').click();
      await page.locator('[data-alpha="45"]').click();
      await page.locator('[data-gamma="45"]').click();
      const sOblique = await page.evaluate(() => window.__LW_LIGHT_001__.state());
      demand(sOblique.syncMode === 'verified' && sOblique.gammaDeg === 45,
        `${profile.name}: oblique mode failed ${JSON.stringify(sOblique)}`);
      if (profile.name === 'desktop') {
        await page.waitForTimeout(120);
        await page.screenshot({ path: join(evidence, 'desktop-oblique.png'), fullPage: false });
      }

      // 4. Test off-pose continuous slider -> must explicitly mark finite CAD stale while periodic stays live
      await page.locator('[data-gamma="0"]').click();
      await page.locator('#theta-slider').evaluate((el) => {
        el.value = '40';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const sStale = await page.evaluate(() => window.__LW_LIGHT_001__.state());
      demand(sStale.syncMode === 'stale' && sStale.finiteSlatsBlockedText === 'stale'
        && sStale.periodicBlockedText.endsWith('%'),
      `${profile.name}: stale finite CAD indicator failed ${JSON.stringify(sStale)}`);

      // 5. Test Night, Behind, and Grazing non-incident controls
      for (const edge of ['night', 'behind', 'grazing']) {
        await page.locator(`[data-edge="${edge}"]`).click();
        const sEdge = await page.evaluate(() => window.__LW_LIGHT_001__.state());
        demand(sEdge.syncMode === 'non-incident' && sEdge.periodicBlockedText === 'n/a'
          && sEdge.finiteSlatsBlockedText === 'n/a',
        `${profile.name}: edge ${edge} not handled cleanly ${JSON.stringify(sEdge)}`);
      }

      // 6. Reset restores verified default (theta=25, alpha=45, gamma=0)
      await page.locator('#reset-btn').click();
      const sReset = await page.evaluate(() => window.__LW_LIGHT_001__.state());
      demand(sReset.syncMode === 'verified' && sReset.thetaDeg === 25 && sReset.alphaDeg === 45 && sReset.gammaDeg === 0,
        `${profile.name}: reset failed ${JSON.stringify(sReset)}`);

      if (profile.name !== 'desktop') {
        await page.waitForTimeout(120);
        await page.screenshot({ path: join(evidence, `${profile.name}.png`), fullPage: true });
      }

      demand(errors.length === 0 && failed.length === 0 && consoleErrors.length === 0,
        `${profile.name}: browser errors ${JSON.stringify({ errors, failed, consoleErrors })}`);

      cases.push({
        profile: profile.name,
        passed: true,
        components: 51,
        verified_step_poses_checked: [0, 25, 60],
        oblique_azimuth_checked: true,
        stale_pose_indicator_checked: true,
        non_incident_controls_checked: ['night', 'behind', 'grazing'],
        browser_errors: 0,
      });
      await page.close();
    }

    // Subpath mount verification (/lw-light-001/)
    const subPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const subErrors = [];
    const subHttp = [];
    subPage.on('pageerror', (e) => subErrors.push(e.message));
    subPage.on('response', (r) => { if (r.status() >= 400) subHttp.push({ url: r.url(), status: r.status() }); });
    await subPage.goto(subpathServer.url);
    await subPage.locator('#app[data-state="ready"]').waitFor({ timeout: 20_000 });
    demand(subErrors.length === 0 && subHttp.length === 0, `Subpath errors: ${JSON.stringify({ subErrors, subHttp })}`);
    await subPage.close();

    // Negative controls: tampered optical results, tampered manifest, tampered frozen GLB
    async function expectRejected(name, urlGlob, body, pattern) {
      const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
      try {
        await page.route(urlGlob, (route) => route.fulfill({ status: 200, body }));
        await page.goto(server.url);
        await page.locator('#app[data-state="error"]').waitFor({ timeout: 15_000 });
        const txt = await page.locator('#status').textContent();
        const disabled = !(await page.locator('#theta-slider').isEnabled());
        demand(pattern.test(txt) && disabled, `${name}: expected rejection matching ${pattern}, got "${txt}"`);
        return { name, passed: true };
      } finally {
        await page.close();
      }
    }

    const resJson = JSON.parse(await readFile(join(cleanCopy, 'data/results.json'), 'utf8'));
    resJson.sweep_cases[0].periodic_analytic_blocked = 0.9999;
    const negResults = await expectRejected(
      'tampered data/results.json',
      '**/data/results.json',
      JSON.stringify(resJson),
      /data\/results\.json hash mismatch/,
    );
    const manText = await readFile(join(cleanCopy, 'data/manifest.json'), 'utf8');
    const negManifest = await expectRejected(
      'tampered data/manifest.json',
      '**/data/manifest.json',
      manText.trimEnd(),
      /LW-LIGHT-001 manifest hash mismatch/,
    );
    const glbBuf = await readFile(join(cleanCopy, 'frozen/shade_full.glb'));
    glbBuf[glbBuf.length - 1] ^= 1;
    const negGlb = await expectRejected(
      'tampered frozen/shade_full.glb',
      '**/frozen/shade_full.glb',
      glbBuf,
      /frozen\/shade_full\.glb hash mismatch/,
    );

    const receipt = {
      schema: 1,
      id: 'LW-LIGHT-001',
      passed: true,
      chromium: browser.version(),
      cases,
      preview_package: { ...previewPackage, clean_dir_served: true, subpath_mount_verified: '/lw-light-001/' },
      negative_controls: [negResults, negManifest, negGlb],
      mobile_is_emulation: true,
    };
    await writeFile(join(evidence, 'browser.json'), JSON.stringify(receipt, null, 2) + '\n');
    return receipt;
  } finally {
    try { await browser?.close(); } finally {
      server.close();
      subpathServer.close();
      await rm(cleanCopy, { recursive: true, force: true });
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dist = process.argv[2] || join(here, 'dist');
  const evidence = process.argv[3] || join(here, 'evidence');
  browserQA(dist, evidence).then((value) => console.log(JSON.stringify(value, null, 2)), (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
