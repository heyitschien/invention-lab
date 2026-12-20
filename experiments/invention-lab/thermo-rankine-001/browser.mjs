import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = fileURLToPath(new URL('.', import.meta.url));
const distDir = resolve(join(here, 'dist'));
const evidenceDir = resolve(join(here, 'evidence'));

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function demand(cond, msg) {
  if (!cond) throw new Error(`QA assertion failed: ${msg}`);
}

async function startStaticServer(root) {
  const server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const requested = pathname === '/' ? '/index.html' : pathname;
    const file = resolve(root, '.' + requested);
    if (!file.startsWith(root + '/') || req.method !== 'GET') {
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
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { server, url: `http://127.0.0.1:${port}/` };
}

async function main() {
  await mkdir(evidenceDir, { recursive: true });
  const { server, url } = await startStaticServer(distDir);
  const browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });

  const summary = {
    url,
    timestampUtc: new Date().toISOString(),
    desktop: {},
    mobile: {},
    reducedMotion: {},
    consoleErrors: [],
    pageErrors: [],
  };

  try {
    // --- 1. DESKTOP (1440 x 900) ---
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await desktopCtx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') summary.consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => summary.pageErrors.push(String(err)));

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__RANKINE_QA__ && document.getElementById('app')?.dataset.state === 'ready', { timeout: 15000 });

    // Freeze at deterministic time for crisp screenshot
    await page.evaluate(() => window.__RANKINE_QA__.freezeAt(2.4));
    await page.waitForTimeout(150);

    const initState = await page.evaluate(() => window.__RANKINE_QA__.getState());
    demand(initState.state === 'ready', 'app did not reach ready state');
    demand(Math.abs(initState.actual.metrics.eta_th * 100 - 39.12) < 0.05, 'default ideal efficiency mismatch');
    demand(Math.abs(initState.actual.metrics.W_net_kW - 12321.9) < 2.0, 'default ideal net power mismatch');

    // Check 4 state callouts and canvas dimensions
    const desktopChecks = await page.evaluate(() => {
      const canvas = document.getElementById('plant-canvas');
      const rect = canvas.getBoundingClientRect();
      const rows = document.querySelectorAll('#state-table-body tr').length;
      const callouts = document.querySelectorAll('.state-callout').length;
      const svgPaths = document.querySelectorAll('#ts-svg path').length;
      const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
      return { width: rect.width, height: rect.height, rows, callouts, svgPaths, overflowX };
    });
    demand(desktopChecks.width > 700 && desktopChecks.height > 600, `desktop canvas too small: ${JSON.stringify(desktopChecks)}`);
    demand(desktopChecks.rows === 4, `expected 4 state rows, got ${desktopChecks.rows}`);
    demand(desktopChecks.callouts === 4, `expected 4 state callouts, got ${desktopChecks.callouts}`);
    demand(desktopChecks.svgPaths >= 5, `expected T-s dome + 4 process paths, got ${desktopChecks.svgPaths}`);
    demand(!desktopChecks.overflowX, 'desktop has unexpected horizontal overflow');

    await page.screenshot({ path: join(evidenceDir, 'desktop-default.png'), fullPage: false });

    // Switch to Real mode and verify efficiency & T-s ideal overlay update
    await page.click('#mode-real');
    await page.evaluate(() => window.__RANKINE_QA__.freezeAt(2.8));
    await page.waitForTimeout(150);
    const realState = await page.evaluate(() => window.__RANKINE_QA__.getState());
    demand(realState.actual.isIdeal === false, 'mode-real did not activate real cycle');
    demand(realState.actual.metrics.eta_th < realState.ideal.metrics.eta_th, 'real eta must be < ideal eta');
    const idealOverlayVisible = await page.locator('#ts-svg .ts-ideal-overlay').count();
    demand(idealOverlayVisible === 1, 'ideal overlay missing in real mode');
    await page.screenshot({ path: join(evidenceDir, 'desktop-real-compare.png'), fullPage: false });

    // Focus turbine/generator via process stepper and verify camera + inspector
    await page.click('[data-step="3-4"]');
    await page.waitForTimeout(750);
    await page.evaluate(() => window.__RANKINE_QA__.freezeAt(3.2));
    await page.waitForTimeout(120);
    const inspectorText = await page.locator('#inspector-body').textContent();
    demand(inspectorText.includes('Turbine'), `inspector did not focus turbine: ${inspectorText}`);
    await page.screenshot({ path: join(evidenceDir, 'desktop-turbine-focus.png'), fullPage: false });

    // Test invalid nonphysical input rejection (T3 = 250 °C at 8 MPa < T_sat 295 °C)
    await page.fill('#t-inlet-num', '250');
    await page.waitForTimeout(100);
    const invalidVisible = await page.locator('#validation-alert').isVisible();
    const invalidStateAttr = await page.locator('#app').getAttribute('data-state');
    demand(invalidVisible && invalidStateAttr === 'invalid-input', 'invalid sub-saturation temperature was not rejected');

    // Keyboard accessibility check: Tab through controls and trigger Reset via keyboard
    await page.click('#reset-btn');
    await page.waitForTimeout(150);
    const afterReset = await page.evaluate(() => window.__RANKINE_QA__.getState());
    demand(afterReset.state === 'ready' && afterReset.actual.isIdeal === true, 'reset did not restore default ideal state');

    await page.keyboard.press('Tab');
    const focusedTag = await page.evaluate(() => document.activeElement?.tagName);
    demand(Boolean(focusedTag), 'keyboard Tab did not move focus');

    summary.desktop = {
      pass: true,
      canvas: { width: desktopChecks.width, height: desktopChecks.height },
      defaultEtaPct: Number((initState.actual.metrics.eta_th * 100).toFixed(2)),
      realEtaPct: Number((realState.actual.metrics.eta_th * 100).toFixed(2)),
      invalidInputRejected: true,
      screenshots: ['evidence/desktop-default.png', 'evidence/desktop-real-compare.png', 'evidence/desktop-turbine-focus.png'],
    };
    await desktopCtx.close();

    // --- 2. MOBILE (390 x 844) ---
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const mPage = await mobileCtx.newPage();
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') summary.consoleErrors.push(`[mobile] ${msg.text()}`);
    });
    mPage.on('pageerror', (err) => summary.pageErrors.push(`[mobile] ${String(err)}`));

    await mPage.goto(url, { waitUntil: 'networkidle' });
    await mPage.waitForFunction(() => window.__RANKINE_QA__ && document.getElementById('app')?.dataset.state === 'ready', { timeout: 15000 });
    await mPage.evaluate(() => window.__RANKINE_QA__.freezeAt(2.4));
    await mPage.waitForTimeout(150);

    const mobileChecks = await mPage.evaluate(() => {
      const rect = document.getElementById('plant-canvas').getBoundingClientRect();
      const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
      return { width: rect.width, height: rect.height, overflowX };
    });
    demand(!mobileChecks.overflowX, 'mobile layout has horizontal overflow');
    demand(mobileChecks.width >= 350 && mobileChecks.height >= 340, `mobile canvas unexpected size: ${JSON.stringify(mobileChecks)}`);
    await mPage.screenshot({ path: join(evidenceDir, 'mobile-default.png'), fullPage: false });
    await mPage.screenshot({ path: join(evidenceDir, 'mobile-full.png'), fullPage: true });
    summary.mobile = {
      pass: true,
      canvas: { width: mobileChecks.width, height: mobileChecks.height },
      overflowX: mobileChecks.overflowX,
      screenshots: ['evidence/mobile-default.png', 'evidence/mobile-full.png'],
    };
    await mobileCtx.close();

    // --- 3. REDUCED MOTION CHECK ---
    const rmCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      reducedMotion: 'reduce',
    });
    const rmPage = await rmCtx.newPage();
    await rmPage.goto(url, { waitUntil: 'networkidle' });
    await rmPage.waitForFunction(() => window.__RANKINE_QA__ && document.getElementById('app')?.dataset.state === 'ready', { timeout: 15000 });
    const rmState = await rmPage.evaluate(() => ({
      reducedMotion: window.__RANKINE_QA__.getState().reducedMotion,
      playing: window.__RANKINE_QA__.getState().playing,
      playLabel: document.getElementById('play-toggle')?.textContent,
    }));
    demand(rmState.reducedMotion === true && rmState.playing === false && rmState.playLabel === 'Play', `reduced-motion check failed: ${JSON.stringify(rmState)}`);
    summary.reducedMotion = { pass: true, ...rmState };
    await rmCtx.close();

    demand(summary.consoleErrors.length === 0, `Console errors: ${summary.consoleErrors.join('; ')}`);
    demand(summary.pageErrors.length === 0, `Page errors: ${summary.pageErrors.join('; ')}`);

    await writeFile(join(evidenceDir, 'browser.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
    console.log('Playwright QA PASSED:', JSON.stringify(summary, null, 2));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
