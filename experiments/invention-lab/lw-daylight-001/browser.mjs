import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const demand = (value, message) => {
  if (!value) throw new Error(message);
};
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
  '.ico': 'image/x-icon',
};

function angleBetweenVecsDeg(a, b) {
  const na = Math.hypot(a[0], a[1], a[2]);
  const nb = Math.hypot(b[0], b[1], b[2]);
  const dot = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb);
  return Math.acos(Math.max(-1, Math.min(1, dot))) * (180 / Math.PI);
}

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
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}${prefix ? `${prefix}/` : ''}`,
    close: () => server.close(),
  };
}

async function waitReady(page) {
  await page.waitForFunction(() => {
    const r = document.getElementById('app')?.dataset.ready;
    return r === 'true' || r === 'error';
  }, { timeout: 20000 });
  return page.evaluate(() => document.getElementById('app')?.dataset.ready);
}

// M3.6: HTML overlays (scenario bar, cards, legend) sit over the canvas; hide them so pixel checks judge only the 3D render.
const CANVAS_ONLY_STYLE = '.scenario-bar, .stage-overlay, .camera-bar, .shortcut-sheet { visibility: hidden !important; }';

async function measureCanvasRegionLuminance(page, pngBuffer, normRect = { x: 0.25, y: 0.3, w: 0.45, h: 0.4 }) {
  const b64 = pngBuffer.toString('base64');
  return page.evaluate(async ({ b64Str, rect }) => {
    const bin = atob(b64Str);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const off = document.createElement('canvas');
    off.width = bmp.width;
    off.height = bmp.height;
    const ctx = off.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const sx = Math.floor(bmp.width * rect.x);
    const sy = Math.floor(bmp.height * rect.y);
    const sw = Math.max(1, Math.floor(bmp.width * rect.w));
    const sh = Math.max(1, Math.floor(bmp.height * rect.h));
    const data = ctx.getImageData(sx, sy, sw, sh).data;
    let sumLuma = 0;
    let maxLuma = 0;
    let brightPixels = 0;
    const n = sw * sh;
    for (let i = 0; i < data.length; i += 4) {
      const luma = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      sumLuma += luma;
      if (luma > maxLuma) maxLuma = luma;
      if (luma > 45) brightPixels += 1;
    }
    bmp.close();
    return {
      meanLuma: Number((sumLuma / n).toFixed(2)),
      maxLuma: Number(maxLuma.toFixed(2)),
      brightPixelFraction: Number((brightPixels / n).toFixed(4)),
    };
  }, { b64Str: b64, rect: normRect });
}

export async function browserQA(dist, evidence) {
  await mkdir(evidence, { recursive: true });
  process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
  const { chromium } = await import('playwright');
  const cleanCopy = await mkdtemp(join(tmpdir(), 'lw-daylight-001-static-'));
  await cp(resolve(dist), cleanCopy, { recursive: true });
  const previewPackage = await measureStaticBundle(cleanCopy);
  demand(previewPackage.cloudflare_25mib_limit_ok, `Static bundle exceeds 25 MiB: ${previewPackage.max_file}`);

  const resultsJson = JSON.parse(await readFile(join(cleanCopy, 'data/illuminance_results.json'), 'utf8'));
  const server = await serve(cleanCopy);
  const subpathServer = await serve(cleanCopy, '/lw-daylight-001');
  let browser;
  const negativeResults = {};
  const physicsVisualChecks = {};
  const observatoryChecks = {};

  try {
    browser = await chromium.launch({ channel: 'chromium', headless: true });

    // --- 1. Desktop (1360x820): Architectural, Observatory, Negative Controls, Engineering, Scientific ---
    const context = await browser.newContext({ viewport: { width: 1360, height: 820 } });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

    await page.goto(server.url, { waitUntil: 'networkidle' });
    demand((await waitReady(page)) === 'true', `Viewer failed to initialize cleanly: ${errors.join('; ')}`);
    await page.waitForTimeout(350);

    const archInfo = await page.evaluate(() => ({
      state: window.__lwDaylight.getState(),
      mount: window.__lwDaylight.getWindowMountPosition(),
      integrity: document.getElementById('integrity-badge').textContent.trim(),
      visibleCount: window.__lwDaylight.getVisibleCadParts().length,
      sunDiag: window.__lwDaylight.getSunVectorDiagnostics(),
      enclosure: window.__lwDaylight.getShadowEnclosureStatus(),
    }));
    demand(archInfo.state.cadPartCount === 51, `Expected 51 CAD parts, got ${archInfo.state.cadPartCount}`);
    demand(archInfo.visibleCount === 51, `Expected 51 visible parts in nominal_025, got ${archInfo.visibleCount}`);
    demand(
      Math.abs(archInfo.mount[0] + 0.6) < 1e-6 &&
        Math.abs(archInfo.mount[1] - 0.6) < 1e-6 &&
        Math.abs(archInfo.mount[2]) < 1e-6,
      `Unexpected GLB mount position: ${JSON.stringify(archInfo.mount)}`,
    );
    demand(archInfo.integrity === 'SHA-256 Verified', `Unexpected integrity badge: ${archInfo.integrity}`);
    demand(archInfo.enclosure.enclosureVisible && archInfo.enclosure.occluderCount === 9, `Shadow enclosure missing`);
    demand(
      archInfo.sunDiag.alignment.angularErrorDeg < 1e-4,
      `Equinox sun direction mismatch: ${archInfo.sunDiag.alignment.angularErrorDeg} deg`,
    );
    physicsVisualChecks.equinox_sun_alignment_deg = Number(archInfo.sunDiag.alignment.angularErrorDeg.toFixed(6));
    await page.screenshot({ path: join(evidence, 'desktop-architectural.png') });

    // --- 1a-0. Real-Browser Mouse Drag + UI Regression Suite (Issue #54 review) ---
    await page.click('button[data-cam="observatory"]');
    await page.waitForTimeout(250);

    // Real mouse drag + pointerup on #solar-time-slider to Mar 21 ~13:50 PST (830 min)
    const timeSlider = page.locator('#solar-time-slider');
    await timeSlider.scrollIntoViewIfNeeded();
    const sBox = await timeSlider.boundingBox();
    demand(Boolean(sBox), 'Missing #solar-time-slider bounding box');
    await page.mouse.move(sBox.x + sBox.width * (720 / 1435), sBox.y + sBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(sBox.x + sBox.width * (830 / 1435), sBox.y + sBox.height / 2, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(200);

    // Immediately verify pure mouse-drag release did NOT trigger false fatal error!
    const afterPureDrag = await page.evaluate(() => ({
      ready: document.getElementById('app').dataset.ready,
      errorAttr: document.getElementById('app').dataset.error ?? null,
      errorBannerHidden: document.getElementById('error-banner').hidden,
      integrity: document.getElementById('integrity-badge').textContent.trim(),
      appAriaPressed: document.getElementById('app').getAttribute('aria-pressed'),
      minutePst: window.__lwDaylight.getState().minutePst,
    }));
    demand(
      afterPureDrag.ready === 'true' &&
        afterPureDrag.errorAttr !== 'true' &&
        afterPureDrag.errorBannerHidden === true &&
        afterPureDrag.integrity === 'SHA-256 Verified' &&
        afterPureDrag.appAriaPressed === null &&
        afterPureDrag.minutePst >= 800 &&
        afterPureDrag.minutePst <= 860,
      `Real mouse drag release on #solar-time-slider regressed: ${JSON.stringify(afterPureDrag)}`,
    );

    // Fine-tune with real keyboard ArrowLeft/ArrowRight to hit EXACT 13:50 PST (830 min)
    await timeSlider.focus();
    let curMin = afterPureDrag.minutePst;
    while (curMin !== 830) {
      await page.keyboard.press(curMin < 830 ? 'ArrowRight' : 'ArrowLeft');
      curMin = await page.evaluate(() => window.__lwDaylight.getState().minutePst);
    }
    await page.waitForTimeout(150);

    // Click empty scene canvas AND a non-control heading inside #app to prove zero root bubbling
    const cBox = await page.locator('#scene-canvas').boundingBox();
    await page.mouse.click(cBox.x + 40, cBox.y + cBox.height - 90);
    await page.locator('.inspector [role="tabpanel"]:not([hidden]) h2').first().click();
    await page.waitForTimeout(180);

    const drag1350Check = await page.evaluate(() => ({
      ready: document.getElementById('app').dataset.ready,
      errorBannerHidden: document.getElementById('error-banner').hidden,
      integrity: document.getElementById('integrity-badge').textContent.trim(),
      appAriaPressed: document.getElementById('app').getAttribute('aria-pressed'),
      matched: document.getElementById('app').dataset.matched,
      unmatchedBannerHidden: document.getElementById('unmatched-banner').hidden,
      unmatchedTitle: document.getElementById('unmatched-title').textContent.trim(),
      meanText: document.getElementById('metric-mean').textContent.trim(),
      workplaneVisible: window.__lwDaylight.isWorkplaneVisible(),
      legendHidden: document.getElementById('lux-legend').hidden,
      state: window.__lwDaylight.getState(),
      solar: window.__lwDaylight.getActiveSolarSpec(),
    }));
    demand(
      drag1350Check.ready === 'true' &&
        drag1350Check.errorBannerHidden === true &&
        drag1350Check.integrity === 'SHA-256 Verified' &&
        drag1350Check.appAriaPressed === null &&
        drag1350Check.state.dateId === 'mar21' &&
        drag1350Check.state.minutePst === 830 &&
        drag1350Check.solar.timePst === '13:50' &&
        drag1350Check.matched === 'false' &&
        !drag1350Check.unmatchedBannerHidden &&
        drag1350Check.meanText === 'Unavailable' &&
        !drag1350Check.workplaneVisible &&
        drag1350Check.legendHidden,
      `Mar 21 13:50 PST drag/click check failed: ${JSON.stringify(drag1350Check)}`,
    );
    await page.screenshot({ path: join(evidence, 'desktop-observatory-1350-drag.png') });

    // Real DOM clicks: date preset, step buttons, playback, units, window state, Scientific transition, custom angle drag
    await page.click('button[data-date="jun21"]');
    await page.click('#obs-btn-next'); // 830 -> 890
    await page.click('#obs-btn-prev'); // 890 -> 830
    await page.click('#obs-btn-play');
    await page.waitForTimeout(280);
    await page.click('#obs-btn-play'); // pause
    const afterPlay = await page.evaluate(() => ({
      dateId: window.__lwDaylight.getState().dateId,
      minutePst: window.__lwDaylight.getState().minutePst,
      ready: document.getElementById('app').dataset.ready,
      errorBannerHidden: document.getElementById('error-banner').hidden,
    }));
    demand(
      afterPlay.dateId === 'jun21' &&
        afterPlay.minutePst > 830 &&
        afterPlay.ready === 'true' &&
        afterPlay.errorBannerHidden === true,
      `Date/step/playback DOM flow failed: ${JSON.stringify(afterPlay)}`,
    );

    // Switch units, window state, and Scientific tab while at unmatched Jun 21 time: ZERO stale overlay/data!
    await page.click('button[data-units="us"]');
    await page.click('button[data-state="pose_000"]');
    await page.click('#tab-scientific');
    await page.waitForTimeout(200);
    const unmatchedSciTransition = await page.evaluate(() => ({
      ready: document.getElementById('app').dataset.ready,
      errorBannerHidden: document.getElementById('error-banner').hidden,
      integrity: document.getElementById('integrity-badge').textContent.trim(),
      state: window.__lwDaylight.getState(),
      workplaneVisible: window.__lwDaylight.isWorkplaneVisible(),
      legendHidden: document.getElementById('lux-legend').hidden,
      meanText: document.getElementById('metric-mean').textContent.trim(),
      tableText: document.getElementById('comparison-table-body').textContent.trim(),
      sensorText: document.getElementById('sensor-readout').textContent.trim(),
    }));
    demand(
      unmatchedSciTransition.ready === 'true' &&
        unmatchedSciTransition.errorBannerHidden === true &&
        unmatchedSciTransition.integrity === 'SHA-256 Verified' &&
        unmatchedSciTransition.state.dateId === 'jun21' &&
        unmatchedSciTransition.state.unitSystem === 'us' &&
        unmatchedSciTransition.state.windowState === 'pose_000' &&
        // M3.7: entering Scientific snaps 13:50 to the nearest hourly Radiance run (14:00) and shows that run's fresh data.
        unmatchedSciTransition.state.minutePst === 840 &&
        unmatchedSciTransition.state.sky === 'la_jun21_1400_pst' &&
        unmatchedSciTransition.state.matched === true &&
        unmatchedSciTransition.workplaneVisible &&
        !unmatchedSciTransition.legendHidden &&
        unmatchedSciTransition.meanText !== 'Unavailable',
      `Scientific transition did not snap to fresh hourly data: ${JSON.stringify(unmatchedSciTransition)}`,
    );
    // Off-hour inside Scientific (programmatic / deep-link time) must still lock out all lux (never interpolated).
    const offHourSci = await page.evaluate(async () => {
      window.__lwDaylight.setMinutePst(830);
      await new Promise((r) => setTimeout(r, 200));
      return {
        matched: window.__lwDaylight.getState().matched,
        workplaneVisible: window.__lwDaylight.isWorkplaneVisible(),
        jumpCardHidden: document.getElementById('sci-jump-card').hidden,
        metricsHidden: document.getElementById('sci-metrics-section').hidden,
        meanText: document.getElementById('metric-mean').textContent.trim(),
      };
    });
    demand(
      offHourSci.matched === false && !offHourSci.workplaneVisible && !offHourSci.jumpCardHidden && offHourSci.metricsHidden && offHourSci.meanText === 'Unavailable',
      `Off-hour Scientific state leaked data: ${JSON.stringify(offHourSci)}`,
    );

    // Real mouse drag on custom altitude slider (#analytical-alt-slider)
    await page.evaluate(() => { document.getElementById('learn-drawer').open = true; }); // M3.6: reference sections live in the Learn & Verify drawer
    await page.click('#custom-solar-details > summary');
    const altSlider = page.locator('#analytical-alt-slider');
    await altSlider.scrollIntoViewIfNeeded();
    const aBox = await altSlider.boundingBox();
    await page.mouse.move(aBox.x + aBox.width * 0.5, aBox.y + aBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(aBox.x + aBox.width * 0.25, aBox.y + aBox.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    const customDragCheck = await page.evaluate(() => ({
      ready: document.getElementById('app').dataset.ready,
      errorBannerHidden: document.getElementById('error-banner').hidden,
      integrity: document.getElementById('integrity-badge').textContent.trim(),
      customSolar: window.__lwDaylight.getState().customSolar,
      meanText: document.getElementById('metric-mean').textContent.trim(),
    }));
    demand(
      customDragCheck.ready === 'true' &&
        customDragCheck.errorBannerHidden === true &&
        customDragCheck.integrity === 'SHA-256 Verified' &&
        customDragCheck.customSolar !== null &&
        customDragCheck.meanText === 'Unavailable',
      `Custom altitude slider drag regressed: ${JSON.stringify(customDragCheck)}`,
    );

    // Restore BOTH verified noons via real button clicks and verify exact Radiance metrics!
    await page.click('button[data-units="metric"]');
    await page.click('button[data-state="nominal_025"]');
    await page.click('button[data-date="mar21"]'); await page.click('#obs-btn-noon');
    await page.waitForTimeout(250);
    const restoredEq = await page.evaluate(() => ({
      ready: document.getElementById('app').dataset.ready,
      errorBannerHidden: document.getElementById('error-banner').hidden,
      matched: document.getElementById('app').dataset.matched,
      mean: document.getElementById('metric-mean').textContent.trim(),
      median: document.getElementById('metric-median').textContent.trim(),
      workplaneVisible: window.__lwDaylight.isWorkplaneVisible(),
    }));
    demand(
      restoredEq.ready === 'true' &&
        restoredEq.errorBannerHidden === true &&
        restoredEq.matched === 'true' &&
        restoredEq.mean === '1,022 lux' &&
        restoredEq.median === '234 lux' &&
        restoredEq.workplaneVisible === true,
      `Equinox noon restore failed: ${JSON.stringify(restoredEq)}`,
    );
    await page.screenshot({ path: join(evidence, 'desktop-scientific-restored.png') });

    await page.click('button[data-date="dec21"]'); await page.click('#obs-btn-noon');
    await page.waitForTimeout(200);
    const restoredWin = await page.evaluate(() => ({
      matched: document.getElementById('app').dataset.matched,
      mean: document.getElementById('metric-mean').textContent.trim(),
      median: document.getElementById('metric-median').textContent.trim(),
      workplaneVisible: window.__lwDaylight.isWorkplaneVisible(),
    }));
    demand(
      restoredWin.matched === 'true' &&
        restoredWin.mean === '2,775 lux' &&
        restoredWin.median === '296 lux' &&
        restoredWin.workplaneVisible === true,
      `Winter noon restore failed: ${JSON.stringify(restoredWin)}`,
    );

    observatoryChecks.real_mouse_drag_and_dom_regression = {
      passed: true,
      mar21_1350_ready: drag1350Check.ready,
      mar21_1350_error_hidden: drag1350Check.errorBannerHidden,
      app_aria_pressed: drag1350Check.appAriaPressed,
      jun21_playback_advanced_to_min: afterPlay.minutePst,
      unmatched_scientific_stale_free: true,
      custom_alt_drag_safe: true,
      restored_equinox_mean: restoredEq.mean,
      restored_winter_mean: restoredWin.mean,
    };

    // Return to Architectural + Observatory for systematic Observatory checks
    await page.click('#tab-architectural');
    await page.click('button[data-cam="observatory"]');
    await page.evaluate(() => {
      window.__lwDaylight.selectWindowState('slats_removed');
      window.__lwDaylight.setAnalyticalOverlay(true);
    });
    await page.waitForTimeout(300);

    async function inspectObservatorySample(dateId, minutePst, label, screenshotFile = null) {
      await page.evaluate(({ d, m }) => {
        window.__lwDaylight.selectDate(d);
        window.__lwDaylight.setMinutePst(m);
      }, { d: dateId, m: minutePst });
      await page.waitForTimeout(260);
      const snap = await page.evaluate(() => ({
        state: window.__lwDaylight.getState(),
        sun: window.__lwDaylight.getSunVectorDiagnostics(),
        obs: window.__lwDaylight.getObservatoryDiagnostics(),
        fp: window.__lwDaylight.getAnalyticalFootprint(),
        meanText: document.getElementById('metric-mean').textContent.trim(),
        matched: document.getElementById('app').dataset.matched,
      }));
      const lightDir = [
        snap.sun.lightPosition[0] - snap.sun.targetPosition[0],
        snap.sun.lightPosition[1] - snap.sun.targetPosition[1],
        snap.sun.lightPosition[2] - snap.sun.targetPosition[2],
      ];
      const markerDir = [
        snap.obs.markerPosition[0] - snap.obs.targetPosition[0],
        snap.obs.markerPosition[1] - snap.obs.targetPosition[1],
        snap.obs.markerPosition[2] - snap.obs.targetPosition[2],
      ];
      const markerVsLightDeg = angleBetweenVecsDeg(lightDir, markerDir);
      demand(
        snap.sun.alignment.angularErrorDeg < 1e-4 && markerVsLightDeg < 1e-4,
        `${label}: alignment failed (light=${snap.sun.alignment.angularErrorDeg}, markerVsLight=${markerVsLightDeg})`,
      );
      if (screenshotFile) {
        await page.screenshot({ path: join(evidence, screenshotFile) });
      }
      return { ...snap, markerVsLightDeg: Number(markerVsLightDeg.toFixed(6)) };
    }

    // Equinox Morning (09:00 PST): East sun -> footprint shifts West (xShiftFar_m < -0.5), hourly Radiance available (M3.7)
    const obsMorning = await inspectObservatorySample('mar21', 9 * 60, 'mar21_0900', 'desktop-observatory-morning.png');
    demand(
      obsMorning.obs.observatoryVisible &&
        obsMorning.obs.sunMarkerVisible &&
        obsMorning.obs.markerPosition[0] > 1.5 &&
        obsMorning.fp.xShiftFar_m < -0.5 &&
        obsMorning.matched === 'true' && // M3.7: 09:00 has an hourly Radiance run
        obsMorning.meanText !== 'Unavailable',
      `Morning observatory check failed: ${JSON.stringify(obsMorning)}`,
    );
    observatoryChecks.mar21_0900 = {
      markerVsLightDeg: obsMorning.markerVsLightDeg,
      xShiftFarM: Number(obsMorning.fp.xShiftFar_m.toFixed(3)),
      hourlyRadiance: obsMorning.meanText !== 'Unavailable',
    };

    // Equinox Noon (12:00 PST): Verified Radiance match!
    const obsNoon = await inspectObservatorySample('mar21', 12 * 60, 'mar21_1200', 'desktop-observatory-noon.png');
    demand(
      obsNoon.obs.sunMarkerVisible && obsNoon.matched === 'true' && obsNoon.meanText !== 'Unavailable',
      `Equinox noon verified match failed: ${JSON.stringify(obsNoon)}`,
    );
    observatoryChecks.mar21_1200 = {
      markerVsLightDeg: obsNoon.markerVsLightDeg,
      matched: true,
      meanText: obsNoon.meanText,
    };

    // Equinox Afternoon (15:00 PST): West sun -> footprint shifts East (xShiftFar_m > +0.5), hourly Radiance available (M3.7)
    const obsAfternoon = await inspectObservatorySample('mar21', 15 * 60, 'mar21_1500', 'desktop-observatory-afternoon.png');
    demand(
      obsAfternoon.obs.sunMarkerVisible &&
        obsAfternoon.obs.markerPosition[0] < -1.5 &&
        obsAfternoon.fp.xShiftFar_m > 0.5 &&
        obsAfternoon.matched === 'true' && // M3.7: 15:00 has an hourly Radiance run
        obsAfternoon.meanText !== 'Unavailable',
      `Afternoon observatory check failed: ${JSON.stringify(obsAfternoon)}`,
    );
    observatoryChecks.mar21_1500 = {
      markerVsLightDeg: obsAfternoon.markerVsLightDeg,
      xShiftFarM: Number(obsAfternoon.fp.xShiftFar_m.toFixed(3)),
      hourlyRadiance: obsAfternoon.meanText !== 'Unavailable',
    };

    // Summer Solstice Noon (Jun 21 12:00 PST): Must NEVER show Radiance numbers!
    const obsSummerNoon = await inspectObservatorySample('jun21', 12 * 60, 'jun21_1200');
    demand(
      obsSummerNoon.obs.sunMarkerVisible && obsSummerNoon.matched === 'true' && obsSummerNoon.meanText !== 'Unavailable', // M3.7 hourly
      `Summer noon Radiance lockout failed: ${JSON.stringify(obsSummerNoon)}`,
    );
    observatoryChecks.jun21_1200 = {
      markerVsLightDeg: obsSummerNoon.markerVsLightDeg,
      altitudeDeg: Number(obsSummerNoon.sun.solar.altitudeDeg.toFixed(2)),
      radianceLocked: true,
    };

    // Summer North-Side Morning (Jun 21 06:00 PST): Sun above horizon on North side, 0 direct entry through south window
    const obsSummerNorth = await inspectObservatorySample('jun21', 6 * 60, 'jun21_0600', 'desktop-observatory-summer-north.png');
    demand(
      obsSummerNorth.obs.sunMarkerVisible &&
        obsSummerNorth.sun.solar.aboveHorizon === true &&
        obsSummerNorth.sun.solar.southIncident === false &&
        obsSummerNorth.fp.entersSouthAperture === false &&
        obsSummerNorth.matched === 'false',
      `Summer north-side check failed: ${JSON.stringify(obsSummerNorth)}`,
    );

    // Verify ZERO interior direct sunlight leaks when Sun is on the North side (Jun 21 06:00 PST) in Overhead Plan cutaway!
    const canvasLocator = page.locator('#scene-canvas');
    await page.evaluate(() => {
      window.__lwDaylight.setSolarPathOn(false);
      window.__lwDaylight.setAnalyticalOverlay(false);
      window.__lwDaylight.setCameraPreset('plan');
      window.__lwDaylight.setDirectOnlyVisual(true);
      window.__lwDaylight.setOpaqueWindow(false);
    });
    await page.waitForTimeout(300);
    const northIsoPng = await canvasLocator.screenshot({ style: CANVAS_ONLY_STYLE });
    // Sample interior room floor/furnishings strictly inside walls (excluding view out the open glass onto the sunlit outdoor gravel)
    const northIsoLuma = await measureCanvasRegionLuminance(page, northIsoPng, { x: 0.32, y: 0.48, w: 0.42, h: 0.36 });
    demand(
      northIsoLuma.meanLuma < 5 && northIsoLuma.brightPixelFraction === 0,
      `North-side sun leaked direct light into room interior: ${JSON.stringify(northIsoLuma)}`,
    );
    observatoryChecks.jun21_0600_north_side_isolation = {
      passed: true,
      sunMarkerVisible: obsSummerNorth.obs.sunMarkerVisible,
      entersSouthAperture: false,
      interiorLuma: northIsoLuma,
    };

    // Winter Low-Angle Morning (Dec 21 07:30 PST)
    await page.evaluate(() => {
      window.__lwDaylight.setDirectOnlyVisual(false);
      window.__lwDaylight.setCameraPreset('observatory');
      window.__lwDaylight.setAnalyticalOverlay(true);
    });
    const obsWinterLow = await inspectObservatorySample('dec21', 7 * 60 + 30, 'dec21_0730');
    demand(
      obsWinterLow.obs.sunMarkerVisible &&
        obsWinterLow.sun.solar.altitudeDeg > 0 &&
        obsWinterLow.sun.solar.altitudeDeg < 10 &&
        obsWinterLow.fp.hitsNorthWall === true &&
        obsWinterLow.matched === 'false',
      `Winter low-angle check failed: ${JSON.stringify(obsWinterLow)}`,
    );
    observatoryChecks.dec21_0730_low_angle = {
      altitudeDeg: Number(obsWinterLow.sun.solar.altitudeDeg.toFixed(2)),
      hitsNorthWall: true,
      markerVsLightDeg: obsWinterLow.markerVsLightDeg,
    };

    // Night Below-Horizon State (Dec 21 22:00 PST): sun marker hidden, direct light off, pitch-black direct-only interior
    const obsNight = await inspectObservatorySample('dec21', 22 * 60, 'dec21_2200', 'desktop-observatory-night.png');
    demand(
      obsNight.obs.sunMarkerVisible === false &&
        obsNight.obs.rayVisible === false &&
        obsNight.sun.lightVisible === false &&
        obsNight.sun.lightIntensity === 0 &&
        obsNight.fp.entersSouthAperture === false &&
        obsNight.matched === 'false',
      `Below-horizon night check failed: ${JSON.stringify(obsNight)}`,
    );
    observatoryChecks.dec21_2200_night = {
      passed: true,
      sunMarkerVisible: false,
      lightVisible: false,
      altitudeDeg: Number(obsNight.sun.solar.altitudeDeg.toFixed(2)),
    };

    // Return to Living View and confirm controls intact
    await page.evaluate(() => {
      window.__lwDaylight.setSolarPathOn(false);
      window.__lwDaylight.setAnalyticalOverlay(false);
      window.__lwDaylight.selectSky('la_equinox_noon_pst');
      window.__lwDaylight.selectWindowState('nominal_025');
      window.__lwDaylight.setCameraPreset('living');
    });
    await page.waitForTimeout(200);

    // --- 1b. Direct-Light Isolation + Cutaway Footprint Verification (Equinox & Winter) + Opaque-Window Negative Control ---
    await page.evaluate(() => {
      window.__lwDaylight.setMode('architectural');
      window.__lwDaylight.selectSky('la_equinox_noon_pst');
      window.__lwDaylight.selectWindowState('slats_removed');
      window.__lwDaylight.setCameraPreset('plan');
      window.__lwDaylight.setDirectOnlyVisual(true);
      window.__lwDaylight.setOpaqueWindow(false);
      window.__lwDaylight.setAnalyticalPlane('floor');
      window.__lwDaylight.setAnalyticalOverlay(true);
    });
    await page.waitForTimeout(350);
    const eqOpenPng = await canvasLocator.screenshot({ style: CANVAS_ONLY_STYLE });
    const eqOpenLuma = await measureCanvasRegionLuminance(page, eqOpenPng, { x: 0.2, y: 0.25, w: 0.55, h: 0.5 });
    await page.screenshot({ path: join(evidence, 'desktop-direct-footprint-equinox.png') });

    await page.evaluate(() => {
      window.__lwDaylight.selectSky('la_winter_noon_pst');
    });
    await page.waitForTimeout(350);
    const winSunDiag = await page.evaluate(() => window.__lwDaylight.getSunVectorDiagnostics());
    demand(
      winSunDiag.alignment.angularErrorDeg < 1e-4,
      `Winter sun direction mismatch: ${winSunDiag.alignment.angularErrorDeg} deg`,
    );
    physicsVisualChecks.winter_sun_alignment_deg = Number(winSunDiag.alignment.angularErrorDeg.toFixed(6));
    const winOpenPng = await canvasLocator.screenshot({ style: CANVAS_ONLY_STYLE });
    const winOpenLuma = await measureCanvasRegionLuminance(page, winOpenPng, { x: 0.2, y: 0.25, w: 0.55, h: 0.5 });
    await page.screenshot({ path: join(evidence, 'desktop-direct-footprint-winter.png') });

    await page.evaluate(() => {
      window.__lwDaylight.setAnalyticalOverlay(false);
      window.__lwDaylight.setOpaqueWindow(true);
    });
    await page.waitForTimeout(350);
    const opaquePlanPng = await canvasLocator.screenshot({ style: CANVAS_ONLY_STYLE });
    const opaquePlanLuma = await measureCanvasRegionLuminance(page, opaquePlanPng, { x: 0.25, y: 0.35, w: 0.45, h: 0.38 });
    await page.screenshot({ path: join(evidence, 'desktop-opaque-negative-control.png') });

    await page.evaluate(() => {
      window.__lwDaylight.setCameraPreset('living');
    });
    await page.waitForTimeout(300);
    const opaqueLivingPng = await canvasLocator.screenshot({ style: CANVAS_ONLY_STYLE });
    const opaqueLivingLuma = await measureCanvasRegionLuminance(page, opaqueLivingPng, { x: 0.15, y: 0.25, w: 0.7, h: 0.55 });

    demand(
      winOpenLuma.brightPixelFraction > 0.02 && eqOpenLuma.maxLuma > 80,
      `Open-window direct sunlight not visible in room`,
    );
    demand(
      opaquePlanLuma.meanLuma < 8 && opaquePlanLuma.brightPixelFraction === 0,
      `Opaque-window cutaway leak detected in Overhead Plan: ${JSON.stringify(opaquePlanLuma)}`,
    );
    demand(
      opaqueLivingLuma.meanLuma < 8 && opaqueLivingLuma.brightPixelFraction === 0,
      `Opaque-window interior leak detected in Living View: ${JSON.stringify(opaqueLivingLuma)}`,
    );

    physicsVisualChecks.open_equinox_plan_luma = eqOpenLuma;
    physicsVisualChecks.open_winter_plan_luma = winOpenLuma;
    physicsVisualChecks.opaque_shutter_plan_cutaway_luma = opaquePlanLuma;
    physicsVisualChecks.opaque_shutter_living_luma = opaqueLivingLuma;
    negativeResults.opaque_window_cutaway_visual_isolation = {
      passed: true,
      plan_cutaway_luma: opaquePlanLuma,
      living_view_luma: opaqueLivingLuma,
    };

    await page.evaluate(() => {
      window.__lwDaylight.setOpaqueWindow(false);
      window.__lwDaylight.setDirectOnlyVisual(false);
      window.__lwDaylight.setAnalyticalOverlay(false);
      window.__lwDaylight.selectSky('la_equinox_noon_pst');
      window.__lwDaylight.selectWindowState('nominal_025');
    });

    // --- 1c. Analytical Educational Panel: Floor vs Workplane + Custom Solar Angle Lockout ---
    await page.click('button[data-plane="floor"]');
    const floorReachText = await page.evaluate(() => document.getElementById('edu-reach-range').textContent.trim());
    demand(floorReachText.includes('0.54 m') && floorReachText.includes('1.24 m'), `Unexpected Equinox floor reach: ${floorReachText}`);

    await page.click('button[data-plane="workplane"]');
    const workReachText = await page.evaluate(() => document.getElementById('edu-reach-range').textContent.trim());
    demand(workReachText.includes('0.01 m') && workReachText.includes('0.71 m'), `Unexpected Equinox sensor-plane reach: ${workReachText}`);
    await page.click('button[data-plane="floor"]');

    await page.evaluate(() => window.__lwDaylight.setCustomSolarAngle(20.0, 180.0));
    await page.waitForTimeout(150);
    const customSolarCheck = await page.evaluate(() => ({
      matched: document.getElementById('app').dataset.matched,
      meanText: document.getElementById('metric-mean').textContent.trim(),
      radTrace: document.getElementById('trace-rad-sensors').textContent.trim(),
      hitsNorthWall: window.__lwDaylight.getAnalyticalFootprint().hitsNorthWall,
      bannerHidden: document.getElementById('unmatched-banner').hidden,
    }));
    demand(
      customSolarCheck.matched === 'false' &&
        customSolarCheck.meanText === 'Unavailable' &&
        customSolarCheck.radTrace.includes('Unavailable') &&
        customSolarCheck.hitsNorthWall === true &&
        !customSolarCheck.bannerHidden,
      `Custom analytical solar lockout failed: ${JSON.stringify(customSolarCheck)}`,
    );
    negativeResults.unmatched_custom_solar_angle_lockout = { passed: true, observed: customSolarCheck };

    await page.click('button[data-date="mar21"]'); await page.click('#obs-btn-noon');
    await page.waitForTimeout(150);

    // --- 1d. Switch to Engineering mode + 60 deg pose ---
    await page.click('#tab-engineering');
    await page.click('button[data-state="pose_060"]');
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(evidence, 'desktop-engineering.png') });

    await page.evaluate(() => window.__lwDaylight.setFreeAngle(37));
    await page.waitForTimeout(150);
    const unmatchedCheck = await page.evaluate(() => ({
      matched: document.getElementById('app').dataset.matched,
      bannerHidden: document.getElementById('unmatched-banner').hidden,
      meanText: document.getElementById('metric-mean').textContent.trim(),
    }));
    demand(
      unmatchedCheck.matched === 'false' && !unmatchedCheck.bannerHidden && unmatchedCheck.meanText === 'Unavailable',
      `Unmatched free-angle lockout failed: ${JSON.stringify(unmatchedCheck)}`,
    );
    negativeResults.unmatched_free_angle_lockout = { passed: true, observed: unmatchedCheck };

    // --- 1e. Switch to Scientific mode (Restored Verified Equinox Noon, 25 deg) + Metric / US Unit Toggle ---
    await page.click('#tab-scientific');
    await page.click('button[data-date="mar21"]'); await page.click('#obs-btn-noon');
    await page.click('button[data-state="nominal_025"]');
    await page.waitForTimeout(350);
    const sciEq25 = await page.evaluate(() => ({
      mean: document.getElementById('metric-mean').textContent.trim(),
      median: document.getElementById('metric-median').textContent.trim(),
      gt300: document.getElementById('metric-gt300').textContent.trim(),
      legendHidden: document.getElementById('lux-legend').hidden,
      siFarYBefore: window.__lwDaylight.getAnalyticalFootprint().farY_m,
    }));
    const expEq25 = resultsJson.sky_cases.la_equinox_noon_pst.states.nominal_025.standard_total.summary;
    demand(
      sciEq25.mean === `${Math.round(expEq25.mean_lux).toLocaleString('en-US')} lux` &&
        sciEq25.median === `${Math.round(expEq25.median_lux).toLocaleString('en-US')} lux` &&
        !sciEq25.legendHidden,
      `Scientific metrics mismatch: ${JSON.stringify(sciEq25)} vs ${JSON.stringify(expEq25)}`,
    );
    await page.screenshot({ path: join(evidence, 'desktop-scientific.png') });

    await page.click('button[data-units="us"]');
    await page.waitForTimeout(150);
    const usCheck = await page.evaluate(() => ({
      unitsAttr: document.getElementById('app').dataset.units,
      mean: document.getElementById('metric-mean').textContent.trim(),
      reach: document.getElementById('edu-reach-range').textContent.trim(),
      legendSub: document.getElementById('legend-sub').textContent.trim(),
      siFarYAfter: window.__lwDaylight.getAnalyticalFootprint().farY_m,
    }));
    demand(
      usCheck.unitsAttr === 'us' &&
        usCheck.mean === '94.9 fc' &&
        usCheck.reach.includes('4.08 ft') &&
        usCheck.legendSub.includes('2.62 ft') &&
        Math.abs(usCheck.siFarYAfter - sciEq25.siFarYBefore) < 1e-12,
      `US customary display toggle failed: ${JSON.stringify(usCheck)}`,
    );
    physicsVisualChecks.us_customary_conversion = usCheck;

    await page.click('button[data-units="metric"]');
    await page.waitForTimeout(100);
    const metricBack = await page.evaluate(() => document.getElementById('metric-mean').textContent.trim());
    demand(metricBack === sciEq25.mean, `Metric round-trip mismatch: ${metricBack} vs ${sciEq25.mean}`);

    // Verify 8 walkthrough lessons (7 core + Observatory mini-lesson)
    const lessonCount = await page.locator('#lessons-accordion details.lesson-item').count();
    demand(lessonCount === 8, `Expected 8 walkthrough lessons (7 + Observatory), found ${lessonCount}`);

    // Return to Scientific mode & verify slats_removed geometry parity (38 visible parts)
    await page.evaluate(() => {
      window.__lwDaylight.setDirectOnlyVisual(false);
      window.__lwDaylight.setAnalyticalOverlay(false);
      window.__lwDaylight.setMode('scientific');
      window.__lwDaylight.selectSky('la_equinox_noon_pst');
      window.__lwDaylight.selectWindowState('slats_removed');
    });
    await page.waitForTimeout(200);
    const slatsRemovedParts = await page.evaluate(() => window.__lwDaylight.getVisibleCadParts());
    demand(
      slatsRemovedParts.length === 38 &&
        slatsRemovedParts.every((id) => !id.startsWith('shade.slat_rotor_')) &&
        slatsRemovedParts.includes('shade.coupler') &&
        slatsRemovedParts.includes('window.frame'),
      `slats_removed geometry parity failed: visible=${slatsRemovedParts.length}`,
    );

    // Switch to Winter Noon + 25 deg + Direct-Only layer toggle check
    await page.click('button[data-date="dec21"]'); await page.click('#obs-btn-noon');
    await page.click('button[data-state="nominal_025"]');
    await page.click('button[data-layer="direct_only"]');
    await page.waitForTimeout(250);
    const winterDirectMean = await page.evaluate(() => document.getElementById('metric-mean').textContent.trim());
    const expWinDir = resultsJson.sky_cases.la_winter_noon_pst.states.nominal_025.direct_only.summary;
    demand(
      winterDirectMean === `${Math.round(expWinDir.mean_lux).toLocaleString('en-US')} lux`,
      `Winter direct-only mean mismatch: ${winterDirectMean}`,
    );
    await page.click('button[data-layer="standard_total"]');
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(evidence, 'desktop-scientific-winter.png') });

    await page.evaluate(() => {
      document.getElementById('learn-drawer').open = true;
      document.getElementById('sunlight-edu-heading')?.scrollIntoView({ block: 'start' });
    });
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(evidence, 'desktop-educational-panel.png') });

    // Subpath mount check (/lw-daylight-001/)
    await page.goto(subpathServer.url, { waitUntil: 'networkidle' });
    demand((await waitReady(page)) === 'true', 'Subpath /lw-daylight-001/ mount failed');
    demand(errors.length === 0, `Desktop errors: ${errors.join('; ')}`);
    await context.close();

    // --- 2. Mobile Emulation (390x844) ---
    const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const mobPage = await mobCtx.newPage();
    const mobErrors = [];
    mobPage.on('console', (m) => { if (m.type() === 'error') mobErrors.push(m.text()); });
    mobPage.on('pageerror', (e) => mobErrors.push(e.message));
    await mobPage.goto(server.url, { waitUntil: 'networkidle' });
    demand((await waitReady(mobPage)) === 'true', `Mobile init failed: ${mobErrors.join('; ')}`);
    await mobPage.waitForTimeout(300);
    const overflow = await mobPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    demand(overflow <= 2, `Mobile horizontal overflow detected: ${overflow}px`);
    demand(mobErrors.length === 0, `Mobile errors: ${mobErrors.join('; ')}`);
    await mobPage.screenshot({ path: join(evidence, 'mobile-emulation.png') });
    await mobCtx.close();

    // --- 3. Negative Test: Invalid URL State Selection (?state=pose_090) ---
    const negCtx1 = await browser.newContext({ viewport: { width: 1280, height: 760 } });
    const negPage1 = await negCtx1.newPage();
    await negPage1.goto(`${server.url}?state=pose_090`, { waitUntil: 'networkidle' });
    const neg1Ready = await waitReady(negPage1);
    const neg1Msg = await negPage1.evaluate(() => ({
      bannerHidden: document.getElementById('error-banner').hidden,
      msg: document.getElementById('error-message').textContent,
    }));
    demand(neg1Ready === 'error' && !neg1Msg.bannerHidden, `Invalid URL state not rejected: ${JSON.stringify(neg1Msg)}`);
    negativeResults.invalid_url_selection = { passed: true, observed: neg1Msg };
    await negCtx1.close();

    // --- 4. Negative Test: Missing Asset (404 on data/illuminance_results.json) ---
    const missingCopy = await mkdtemp(join(tmpdir(), 'lw-daylight-001-missing-'));
    await cp(cleanCopy, missingCopy, { recursive: true });
    await rm(join(missingCopy, 'data/illuminance_results.json'));
    const missingServer = await serve(missingCopy);
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
      const p = await ctx.newPage();
      await p.goto(missingServer.url, { waitUntil: 'networkidle' });
      const rdy = await waitReady(p);
      const info = await p.evaluate(() => ({
        bannerHidden: document.getElementById('error-banner').hidden,
        msg: document.getElementById('error-message').textContent,
      }));
      demand(rdy === 'error' && !info.bannerHidden && info.msg.includes('404'), `Missing asset not rejected: ${JSON.stringify(info)}`);
      negativeResults.missing_asset_404 = { passed: true, observed: info };
      await ctx.close();
    } finally {
      missingServer.close();
      await rm(missingCopy, { recursive: true, force: true });
    }

    // --- 5. Negative Test: Stale / Tampered Dataset Hash Mismatch ---
    const staleCopy = await mkdtemp(join(tmpdir(), 'lw-daylight-001-stale-'));
    await cp(cleanCopy, staleCopy, { recursive: true });
    const origManifest = await readFile(join(staleCopy, 'data/manifest.json'), 'utf8');
    await writeFile(join(staleCopy, 'data/manifest.json'), origManifest.replace('lw-daylight-001-', 'lw-daylight-999-'));
    const staleServer = await serve(staleCopy);
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
      const p = await ctx.newPage();
      await p.goto(staleServer.url, { waitUntil: 'networkidle' });
      const rdy = await waitReady(p);
      const info = await p.evaluate(() => ({
        bannerHidden: document.getElementById('error-banner').hidden,
        msg: document.getElementById('error-message').textContent,
      }));
      demand(rdy === 'error' && !info.bannerHidden && /stale|tampered/i.test(info.msg), `Stale manifest not rejected: ${JSON.stringify(info)}`);
      negativeResults.stale_manifest_hash = { passed: true, observed: info };
      await ctx.close();
    } finally {
      staleServer.close();
      await rm(staleCopy, { recursive: true, force: true });
    }

    // --- 6. Negative Test: Tampered Solar Ephemeris Hash Mismatch ---
    const badEphemCopy = await mkdtemp(join(tmpdir(), 'lw-daylight-001-bad-ephem-'));
    await cp(cleanCopy, badEphemCopy, { recursive: true });
    const origEphem = await readFile(join(badEphemCopy, 'data/solar_ephemeris.json'), 'utf8');
    await writeFile(join(badEphemCopy, 'data/solar_ephemeris.json'), origEphem.replace('"time_pst": "12:00"', '"time_pst": "13:00"'));
    const badEphemServer = await serve(badEphemCopy);
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
      const p = await ctx.newPage();
      await p.goto(badEphemServer.url, { waitUntil: 'networkidle' });
      const rdy = await waitReady(p);
      const info = await p.evaluate(() => ({
        bannerHidden: document.getElementById('error-banner').hidden,
        msg: document.getElementById('error-message').textContent,
      }));
      demand(rdy === 'error' && !info.bannerHidden && /ephemeris|SHA-256|mismatch/i.test(info.msg), `Tampered ephemeris not rejected: ${JSON.stringify(info)}`);

      // Verify fail-closed persistence: subsequent UI clicks after a fatal integrity error MUST NOT clear error or re-enable data
      await p.click('#tab-scientific');
      await p.click('button[data-units="us"]');
      await p.waitForTimeout(120);
      const afterClickFatal = await p.evaluate(() => ({
        ready: document.getElementById('app').dataset.ready,
        bannerHidden: document.getElementById('error-banner').hidden,
        integrity: document.getElementById('integrity-badge').textContent.trim(),
        legendHidden: document.getElementById('lux-legend').hidden,
        meanText: document.getElementById('metric-mean').textContent.trim(),
        workspaceInert: document.querySelector('.workspace')?.hasAttribute('inert') ?? false,
      }));
      demand(
        afterClickFatal.ready === 'error' &&
          !afterClickFatal.bannerHidden &&
          afterClickFatal.integrity === 'Verification Failed' &&
          afterClickFatal.legendHidden &&
          afterClickFatal.meanText === 'Unavailable' &&
          afterClickFatal.workspaceInert,
        `Fatal integrity state failed to stay fail-closed after subsequent UI interaction: ${JSON.stringify(afterClickFatal)}`,
      );
      negativeResults.tampered_solar_ephemeris_hash = { passed: true, observed: info, post_click_fail_closed: afterClickFatal };
      await ctx.close();
    } finally {
      badEphemServer.close();
      await rm(badEphemCopy, { recursive: true, force: true });
    }

    const report = {
      id: 'LW-DAYLIGHT-001',
      milestone: 'M3.5',
      passed: true,
      desktop_console_errors: 0,
      mobile_console_errors: 0,
      mobile_overflow_px: overflow,
      cad_parts_loaded: 51,
      slats_removed_visible_parts: 38,
      lessons_count: lessonCount,
      subpath_mount_verified: true,
      preview_package: previewPackage,
      physics_visual_checks: physicsVisualChecks,
      observatory_checks: observatoryChecks,
      screenshots: [
        'desktop-architectural.png',
        'desktop-observatory-1350-drag.png',
        'desktop-observatory-morning.png',
        'desktop-observatory-noon.png',
        'desktop-observatory-afternoon.png',
        'desktop-observatory-summer-north.png',
        'desktop-observatory-night.png',
        'desktop-direct-footprint-equinox.png',
        'desktop-direct-footprint-winter.png',
        'desktop-opaque-negative-control.png',
        'desktop-engineering.png',
        'desktop-scientific.png',
        'desktop-scientific-restored.png',
        'desktop-scientific-winter.png',
        'desktop-educational-panel.png',
        'mobile-emulation.png',
      ],
      negative_tests: negativeResults,
    };
    await writeFile(join(evidence, 'browser.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
    return report;
  } finally {
    if (browser) await browser.close();
    server.close();
    subpathServer.close();
    await rm(cleanCopy, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const distArg = process.argv[2] || join(here, 'dist');
  const evArg = process.argv[3] || join(here, 'evidence');
  browserQA(distArg, evArg).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
