import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  EXPECTED_SAMPLES_PER_DAY,
  EXPECTED_SENSOR_COUNT,
  REQUIRED_EPHEMERIS_DATES,
  REQUIRED_SKY_CASES,
  REQUIRED_WINDOW_STATES,
  validateDatasetIntegrity,
  validateSolarEphemerisIntegrity,
} from './viewer/evidence.js';
import {
  compareFootprintToRadianceSensors,
  computeAnalyticalFootprint,
  computeDirectionalLightPosition,
  ROOM_CENTER_THREEJS,
  sunVectorFromAltAz,
  verifyDirectionalLightAlignment,
} from './viewer/sunlight-math.js';
import {
  feetToMeters,
  footCandlesToLux,
  formatFeetInches,
  formatIlluminance,
  formatLength,
  inchesToMm,
  LUX_PER_FOOTCANDLE,
  luxToFootCandles,
  METERS_PER_FOOT,
  metersToFeet,
  metersToFeetInches,
  MM_PER_INCH,
  mmToInches,
} from './viewer/units.js';
import { SEVEN_LESSONS } from './viewer/lessons.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const dataDir = resolve(here, 'public/data');
const shadeDir = resolve(here, '../lw-shade-002/public/assets');

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

test('committed LW-DAYLIGHT-001 dataset passes full cryptographic and cross-file validation (unchanged hashes)', () => {
  const manifest = readJson(resolve(dataDir, 'manifest.json'));
  const roomGeometry = readJson(resolve(dataDir, 'room_geometry.json'));
  const results = readJson(resolve(dataDir, 'illuminance_results.json'));
  const shadeManifest = readJson(resolve(shadeDir, 'manifest.json'));

  // Pin original M3.2/M3.3 Radiance manifest & results digests so M3.5 never alters scientific outputs
  assert.equal(manifest.bundle_id, 'lw-daylight-001-0d6c7a24871a1269');
  assert.equal(
    manifest.outputs['illuminance_results.json'].sha256,
    '5ec7304a9b2c04c94e655990fbf22606dfa352a3a251e1203acb9054d5644d3b',
  );

  for (const [fname, meta] of Object.entries(manifest.outputs)) {
    const fpath = resolve(dataDir, fname);
    assert.equal(sha256(fpath), meta.sha256, `SHA-256 mismatch on ${fname}`);
    assert.equal(readFileSync(fpath).byteLength, meta.bytes, `Byte size mismatch on ${fname}`);
  }

  validateDatasetIntegrity(manifest, roomGeometry, results, shadeManifest);
});

test('coordinate mapping [X, Z, -Y], GLB placement, and slats_removed simulation contract match', () => {
  const roomGeometry = readJson(resolve(dataDir, 'room_geometry.json'));
  assert.deepEqual(roomGeometry.window_mount.glb_position_threejs_m, [-0.6, 0.6, 0.0]);
  assert.deepEqual(roomGeometry.room_bounds_optical_m.dimensions_xyz_m, [4.0, 5.0, 2.7]);
  assert.deepEqual(roomGeometry.room_bounds_threejs_m.x, [-2.0, 2.0]);
  assert.deepEqual(roomGeometry.room_bounds_threejs_m.y, [0.0, 2.7]);
  assert.equal(roomGeometry.room_bounds_threejs_m.z[0], -5.0);
  assert.equal(roomGeometry.room_bounds_threejs_m.z[1] + 0, 0.0);

  const sensors = roomGeometry.sensor_grid.sensors;
  assert.equal(sensors.length, EXPECTED_SENSOR_COUNT);
  for (const s of sensors) {
    const [rx, ry, rz] = s.position_room_m;
    const [tx, ty, tz] = s.position_threejs_m;
    assert.equal(tx, rx);
    assert.equal(ty, rz);
    assert.equal(tz, -ry);
    assert.equal(rz, 0.8);
  }

  const contract = roomGeometry.simulation_component_contract;
  assert.equal(contract.total_cad_solids, 51);
  assert.equal(contract.slats_removed_hidden_part_ids.length, 13);
  assert.equal(contract.slats_removed_retained_opaque_count, 35);
  assert.ok(contract.slats_removed_hidden_part_ids.every((id) => id.startsWith('shade.slat_rotor_')));
});

test('validateDatasetIntegrity rejects mixed-version, incomplete, or GLB-mismatched bundles', () => {
  const manifest = readJson(resolve(dataDir, 'manifest.json'));
  const roomGeometry = readJson(resolve(dataDir, 'room_geometry.json'));
  const results = readJson(resolve(dataDir, 'illuminance_results.json'));
  const shadeManifest = readJson(resolve(shadeDir, 'manifest.json'));

  const mixedRoom = structuredClone(roomGeometry);
  mixedRoom.bundle_id = 'lw-daylight-001-stale00000000000';
  assert.throws(() => validateDatasetIntegrity(manifest, mixedRoom, results, shadeManifest), /bundle_id mismatch/);

  const mixedResults = structuredClone(results);
  mixedResults.scenario_sha256 = '0'.repeat(64);
  assert.throws(() => validateDatasetIntegrity(manifest, roomGeometry, mixedResults, shadeManifest), /scenario_sha256 mismatch/);

  const incompleteResults = structuredClone(results);
  delete incompleteResults.sky_cases[REQUIRED_SKY_CASES[0]].states[REQUIRED_WINDOW_STATES[3]];
  assert.throws(() => validateDatasetIntegrity(manifest, roomGeometry, incompleteResults, shadeManifest), /Incomplete dataset/);

  const shortResults = structuredClone(results);
  shortResults.sky_cases[REQUIRED_SKY_CASES[0]].states.nominal_025.standard_total.sensor_lux.pop();
  assert.throws(() => validateDatasetIntegrity(manifest, roomGeometry, shortResults, shadeManifest), /Incomplete sensor array/);

  const tamperedShade = structuredClone(shadeManifest);
  tamperedShade.files['shade_full.glb'] = 'f'.repeat(64);
  assert.throws(() => validateDatasetIntegrity(manifest, roomGeometry, results, tamperedShade), /GLB provenance mismatch/);
});

test('solar ephemeris manifest, cardinal vectors, horizon transitions, and noon parity pass validation', () => {
  const manifest = readJson(resolve(dataDir, 'manifest.json'));
  const results = readJson(resolve(dataDir, 'illuminance_results.json'));
  const ephemManifest = readJson(resolve(dataDir, 'solar_ephemeris_manifest.json'));
  const ephem = readJson(resolve(dataDir, 'solar_ephemeris.json'));

  const ephemPath = resolve(dataDir, 'solar_ephemeris.json');
  assert.equal(sha256(ephemPath), ephemManifest.outputs['solar_ephemeris.json'].sha256);
  assert.equal(readFileSync(ephemPath).byteLength, ephemManifest.outputs['solar_ephemeris.json'].bytes);

  validateSolarEphemerisIntegrity(ephemManifest, ephem, manifest, results);

  // Check cardinal mapping and directional alignment (< 1e-4 deg) across representative day samples
  const samplesToVerify = [
    ['mar21', 9 * 12, 'east_morning'],
    ['mar21', 12 * 12, 'equinox_noon'],
    ['mar21', 15 * 12, 'west_afternoon'],
    ['jun21', 6 * 12, 'summer_north_morning'],
    ['jun21', 12 * 12, 'summer_noon'],
    ['dec21', 7 * 12 + 6, 'winter_low_morning'],
    ['dec21', 12 * 12, 'winter_noon'],
    ['dec21', 22 * 12, 'winter_night'],
  ];

  for (const [dateId, idx, label] of samplesToVerify) {
    const s = ephem.dates[dateId].samples[idx];
    const lightPos = computeDirectionalLightPosition(ROOM_CENTER_THREEJS, s.sun_vector_toward_sun, 10.0);
    const markerPos = computeDirectionalLightPosition(ROOM_CENTER_THREEJS, s.sun_vector_toward_sun, 5.6);
    const lightAlign = verifyDirectionalLightAlignment(lightPos, ROOM_CENTER_THREEJS, s.sun_vector_toward_sun);
    const markerAlign = verifyDirectionalLightAlignment(markerPos, ROOM_CENTER_THREEJS, s.sun_vector_toward_sun);
    assert.ok(lightAlign.angularErrorDeg < 1e-4, `${label}: light align err=${lightAlign.angularErrorDeg}`);
    assert.ok(markerAlign.angularErrorDeg < 1e-4, `${label}: marker align err=${markerAlign.angularErrorDeg}`);

    if (label === 'east_morning') {
      assert.ok(markerAlign.actualThreejsUnit[0] > 0.3, 'Morning sun must be East (+X in Three.js)');
    } else if (label === 'west_afternoon') {
      assert.ok(markerAlign.actualThreejsUnit[0] < -0.3, 'Afternoon sun must be West (-X in Three.js)');
    } else if (label === 'summer_north_morning') {
      assert.equal(s.above_horizon, true);
      assert.equal(s.south_incident, false);
      assert.ok(markerAlign.actualThreejsUnit[2] < 0, 'Summer 06:00 PST sun must be North (-Z in Three.js)');
      const fp = computeAnalyticalFootprint({
        altitudeDeg: s.altitude_deg,
        azimuthDeg: s.azimuth_deg,
        sunVectorOptical: s.sun_vector_toward_sun,
      });
      assert.equal(fp.entersSouthAperture, false);
    } else if (label === 'winter_night') {
      assert.equal(s.above_horizon, false);
      assert.equal(s.south_incident, false);
      const fp = computeAnalyticalFootprint({
        altitudeDeg: s.altitude_deg,
        azimuthDeg: s.azimuth_deg,
        sunVectorOptical: s.sun_vector_toward_sun,
      });
      assert.equal(fp.entersSouthAperture, false);
    }
  }
});

test('validateSolarEphemerisIntegrity rejects mirrored vectors, shifted clocks, stale IDs, and bogus noon bindings', () => {
  const manifest = readJson(resolve(dataDir, 'manifest.json'));
  const results = readJson(resolve(dataDir, 'illuminance_results.json'));
  const ephemManifest = readJson(resolve(dataDir, 'solar_ephemeris_manifest.json'));
  const ephem = readJson(resolve(dataDir, 'solar_ephemeris.json'));

  // 1. Mirrored sun vector (flipped East/West sx sign at 09:00 PST) must fail closed
  const mirrored = structuredClone(ephem);
  mirrored.dates.mar21.samples[9 * 12].sun_vector_toward_sun[0] *= -1;
  assert.throws(
    () => validateSolarEphemerisIntegrity(ephemManifest, mirrored, manifest, results),
    /Mirrored or inconsistent sun vector/,
  );

  // 2. Shifted clock (+60 min DST shift) must fail closed
  const shifted = structuredClone(ephem);
  shifted.dates.mar21.samples[0].minute_pst = 60;
  assert.throws(
    () => validateSolarEphemerisIntegrity(ephemManifest, shifted, manifest, results),
    /Shifted or disordered clock/,
  );

  // 3. Stale ephemeris bundle_id mismatch must fail closed
  const stale = structuredClone(ephem);
  stale.ephemeris_bundle_id = 'lw-daylight-001-ephemeris-0000000000000000';
  assert.throws(
    () => validateSolarEphemerisIntegrity(ephemManifest, stale, manifest, results),
    /ephemeris_bundle_id mismatch/,
  );

  // 4. False Radiance binding on Summer noon (jun21 12:00 PST) must fail closed
  const bogusRadiance = structuredClone(ephem);
  bogusRadiance.dates.jun21.samples[144].verified_radiance_sky_id = 'la_equinox_noon_pst';
  assert.throws(
    () => validateSolarEphemerisIntegrity(ephemManifest, bogusRadiance, manifest, results),
    /Noon ephemeris drift|Expected exactly 2/,
  );
});

test('Three.js directional sunlight vector matches committed Ladybug optical vectors precisely', () => {
  const results = readJson(resolve(dataDir, 'illuminance_results.json'));
  for (const skyId of REQUIRED_SKY_CASES) {
    const sun = results.sky_cases[skyId].sun;
    const derived = sunVectorFromAltAz(sun.altitude_deg, sun.azimuth_deg);
    for (let i = 0; i < 3; i += 1) {
      assert.ok(
        Math.abs(derived[i] - sun.sun_vector_toward_sun[i]) < 1e-6,
        `${skyId}: sunVectorFromAltAz[${i}] mismatch (${derived[i]} vs ${sun.sun_vector_toward_sun[i]})`,
      );
    }

    const lightPos = computeDirectionalLightPosition(ROOM_CENTER_THREEJS, sun.sun_vector_toward_sun, 10.0);
    const alignment = verifyDirectionalLightAlignment(lightPos, ROOM_CENTER_THREEJS, sun.sun_vector_toward_sun);
    assert.ok(alignment.angularErrorDeg < 1e-4, `${skyId}: directional light error ${alignment.angularErrorDeg} deg`);
    assert.ok(alignment.actualThreejsUnit[1] > 0, `${skyId}: sun must be above horizon (+Y in Three.js)`);
    assert.ok(alignment.actualThreejsUnit[2] > 0, `${skyId}: south sun must be outdoors (+Z in Three.js)`);
  }
});

test('analytical aperture footprint matches floor, workplane, 3D azimuth, and north-wall clipping', () => {
  const roomGeometry = readJson(resolve(dataDir, 'room_geometry.json'));
  const results = readJson(resolve(dataDir, 'illuminance_results.json'));
  const aperture = roomGeometry.window_mount.glazing_aperture_optical_m;
  const roomBounds = roomGeometry.room_bounds_optical_m;

  const eqSun = results.sky_cases.la_equinox_noon_pst.sun;
  const eqFloor = computeAnalyticalFootprint({
    altitudeDeg: eqSun.altitude_deg,
    azimuthDeg: eqSun.azimuth_deg,
    sunVectorOptical: eqSun.sun_vector_toward_sun,
    aperture,
    roomBounds,
    planeZ_m: 0.0,
  });
  assert.equal(eqFloor.entersSouthAperture, true);
  assert.ok(Math.abs(eqFloor.nearY_m - 0.5425) < 0.001, `Equinox floor near=${eqFloor.nearY_m}`);
  assert.ok(Math.abs(eqFloor.farY_m - 1.2438) < 0.001, `Equinox floor far=${eqFloor.farY_m}`);
  assert.equal(eqFloor.hitsNorthWall, false);

  const eqWork = computeAnalyticalFootprint({
    altitudeDeg: eqSun.altitude_deg,
    azimuthDeg: eqSun.azimuth_deg,
    sunVectorOptical: eqSun.sun_vector_toward_sun,
    aperture,
    roomBounds,
    planeZ_m: 0.8,
  });
  assert.ok(Math.abs(eqWork.nearY_m - 0.0132) < 0.001, `Equinox workplane near=${eqWork.nearY_m}`);
  assert.ok(Math.abs(eqWork.farY_m - 0.7145) < 0.001, `Equinox workplane far=${eqWork.farY_m}`);

  const winSun = results.sky_cases.la_winter_noon_pst.sun;
  const winFloor = computeAnalyticalFootprint({
    altitudeDeg: winSun.altitude_deg,
    azimuthDeg: winSun.azimuth_deg,
    sunVectorOptical: winSun.sun_vector_toward_sun,
    aperture,
    roomBounds,
    planeZ_m: 0.0,
  });
  assert.ok(Math.abs(winFloor.nearY_m - 1.2860) < 0.001, `Winter floor near=${winFloor.nearY_m}`);
  assert.ok(Math.abs(winFloor.farY_m - 2.9484) < 0.001, `Winter floor far=${winFloor.farY_m}`);
  assert.ok(winFloor.xShiftFar_m > 0.11 && winFloor.xShiftFar_m < 0.13, `Winter eastward shift=${winFloor.xShiftFar_m}`);

  const lowSun = computeAnalyticalFootprint({
    altitudeDeg: 20.0,
    azimuthDeg: 180.0,
    aperture,
    roomBounds,
    planeZ_m: 0.0,
  });
  assert.equal(lowSun.hitsNorthWall, true);
  assert.ok(lowSun.farY_m > 5.1, `20 deg unclipped reach should exceed 5 m, got ${lowSun.farY_m}`);
  assert.ok(lowSun.clippedFarY_m <= 5.0001, 'Clipped footprint must stay within 5.0 m room depth');
  assert.ok(lowSun.northWallHeadHitZ_m > 0.05 && lowSun.northWallHeadHitZ_m < 0.10);

  const behind = computeAnalyticalFootprint({
    altitudeDeg: 35.0,
    azimuthDeg: 45.0,
    aperture,
    roomBounds,
    planeZ_m: 0.0,
  });
  assert.equal(behind.entersSouthAperture, false);
});

test('analytical 3D ray projection matches committed Radiance direct-only (-ab 0) sensors 285/285', () => {
  const roomGeometry = readJson(resolve(dataDir, 'room_geometry.json'));
  const results = readJson(resolve(dataDir, 'illuminance_results.json'));
  const aperture = roomGeometry.window_mount.glazing_aperture_optical_m;
  const sensors = roomGeometry.sensor_grid.sensors;

  const expectedLit = {
    la_equinox_noon_pst: 10,
    la_winter_noon_pst: 27,
  };

  for (const skyId of REQUIRED_SKY_CASES) {
    const sky = results.sky_cases[skyId];
    const sunVec = sky.sun.sun_vector_toward_sun;

    const baseCmp = compareFootprintToRadianceSensors({
      sunVectorOptical: sunVec,
      aperture,
      sensors,
      directLuxArray: sky.states.slats_removed.direct_only.sensor_lux,
    });
    assert.equal(baseCmp.analyticalLitCount, expectedLit[skyId], `${skyId}: ideal lit count`);
    assert.equal(baseCmp.radianceLitCount, expectedLit[skyId], `${skyId}: radiance slats_removed lit count`);
    assert.equal(baseCmp.exactMatch, true, `${skyId}: expected exact 285/285 sensor agreement`);

    for (const stateId of REQUIRED_WINDOW_STATES) {
      const cmp = compareFootprintToRadianceSensors({
        sunVectorOptical: sunVec,
        aperture,
        sensors,
        directLuxArray: sky.states[stateId].direct_only.sensor_lux,
      });
      assert.equal(
        cmp.radianceOutsideAnalyticalCount,
        0,
        `${skyId}/${stateId}: direct-sun leak outside analytical aperture`,
      );
    }
  }
});

test('Metric / US customary unit conversions are exact and round-trip invariant', () => {
  assert.equal(METERS_PER_FOOT, 0.3048);
  assert.equal(MM_PER_INCH, 25.4);
  assert.equal(LUX_PER_FOOTCANDLE, 10.7639104167);

  assert.ok(Math.abs(metersToFeet(0.3048) - 1.0) < 1e-12);
  assert.ok(Math.abs(metersToFeet(4.0) - 13.123359580052494) < 1e-9);
  assert.ok(Math.abs(mmToInches(25.4) - 1.0) < 1e-12);
  assert.ok(Math.abs(luxToFootCandles(10.7639104167) - 1.0) < 1e-12);
  assert.ok(Math.abs(luxToFootCandles(300) - 27.870912029) < 1e-6);

  for (const m of [0, 0.25, 0.8, 1.2438, 2.7, 5.0]) {
    assert.ok(Math.abs(feetToMeters(metersToFeet(m)) - m) < 1e-12);
  }
  for (const mm of [4, 26, 51, 60, 76, 80]) {
    assert.ok(Math.abs(inchesToMm(mmToInches(mm)) - mm) < 1e-12);
  }
  for (const lx of [0, 150, 300, 1021.66, 2775.08, 41900.34]) {
    assert.ok(Math.abs(footCandlesToLux(luxToFootCandles(lx)) - lx) < 1e-9);
  }

  assert.deepEqual(metersToFeetInches(0.3047, 0), { sign: 1, feet: 1, inches: 0 });
  assert.equal(formatFeetInches(0.3047, 0), "1' 0\"");
  assert.equal(formatLength(1.2438, 'metric'), '1.24 m');
  assert.equal(formatLength(1.2438, 'us'), '4.08 ft');
  assert.equal(formatIlluminance(1021.66, 'metric'), '1,022 lux');
  assert.equal(formatIlluminance(1021.66, 'us'), '94.9 fc');
});

test('walkthrough defines 7 core lessons plus Observatory mini-lesson with valid viewer actions', () => {
  assert.equal(SEVEN_LESSONS.length, 8);
  SEVEN_LESSONS.forEach((lesson, idx) => {
    assert.equal(lesson.number, idx + 1);
    assert.ok(lesson.title.length > 5);
    assert.ok(lesson.summary.length > 40);
    assert.ok(lesson.takeaway.length > 20);
    if (lesson.action.sky) assert.ok(REQUIRED_SKY_CASES.includes(lesson.action.sky));
    if (lesson.action.dateId) assert.ok(REQUIRED_EPHEMERIS_DATES.includes(lesson.action.dateId));
    if (lesson.action.windowState) assert.ok(REQUIRED_WINDOW_STATES.includes(lesson.action.windowState));
  });
});

import {
  jumpTargets,
  parseSoftViewParams,
  serializeViewState,
  shortcutAction,
  verifiedMinutesForDay,
} from './viewer/ux-state.js';

test('M3.6 data-aware time: verified minutes and jump targets come from the committed ephemeris', () => {
  const ephem = JSON.parse(readFileSync(resolve(here, 'public/data/solar_ephemeris.json'), 'utf8'));
  assert.deepEqual(verifiedMinutesForDay(ephem.dates.mar21), [720]);
  assert.deepEqual(verifiedMinutesForDay(ephem.dates.dec21), [720]);
  assert.deepEqual(verifiedMinutesForDay(ephem.dates.jun21), []);
  assert.deepEqual(jumpTargets(ephem.dates, 'mar21', 780), [{ dateId: 'mar21', minutePst: 720 }]);
  const jun = jumpTargets(ephem.dates, 'jun21', 600);
  assert.deepEqual(jun.map((t) => `${t.dateId}@${t.minutePst}`).sort(), ['dec21@720', 'mar21@720']);
});

test('M3.6 URL state: defaults omitted, soft params validated, invalid values reported', () => {
  const defaults = { mode: 'architectural', dateId: 'mar21', minutePst: 720, windowState: 'nominal_025', unitSystem: 'metric', layer: 'standard_total' };
  assert.equal(serializeViewState({ ...defaults, camera: 'living' }, defaults), '');
  assert.equal(
    serializeViewState({ ...defaults, mode: 'scientific', dateId: 'dec21', minutePst: 780, windowState: 'pose_060', camera: 'observatory', layer: 'direct_only' }, defaults),
    'mode=scientific&date=dec21&minute=780&state=pose_060&cam=observatory&layer=direct_only',
  );
  assert.equal(serializeViewState({ ...defaults, mode: 'scientific', camera: 'plan' }, defaults), 'mode=scientific');
  const ok = parseSoftViewParams(new URLSearchParams('cam=plan&layer=diffuse_reflected'));
  assert.deepEqual(ok, { camera: 'plan', layer: 'diffuse_reflected', ignored: [] });
  const bad = parseSoftViewParams(new URLSearchParams('cam=roof&layer=bogus'));
  assert.deepEqual(bad, { camera: null, layer: null, ignored: ['cam=roof', 'layer=bogus'] });
});

test('M3.6 shortcuts: mapped keys, ignored while typing, on tabs, or with modifiers', () => {
  const ev = (key, target = { tagName: 'BODY' }, extra = {}) => ({ key, target, ...extra });
  assert.deepEqual(shortcutAction(ev('3')), { type: 'mode', value: 'scientific' });
  assert.deepEqual(shortcutAction(ev('ArrowRight')), { type: 'time', value: 60 });
  assert.deepEqual(shortcutAction(ev(' ')), { type: 'play' });
  assert.equal(shortcutAction(ev(' ', { tagName: 'BUTTON' })), null);
  assert.equal(shortcutAction(ev('1', { tagName: 'INPUT' })), null);
  assert.equal(shortcutAction(ev('ArrowLeft', { tagName: 'BUTTON', getAttribute: () => 'tab' })), null);
  assert.equal(shortcutAction(ev('1', { tagName: 'BODY' }, { metaKey: true })), null);
});

test('M3.7 hourly pilot dataset: hashes, gates, coverage and shape are intact', () => {
  const dir = resolve(here, 'public/data/hourly');
  const manifest = JSON.parse(readFileSync(resolve(dir, 'hourly_manifest.json'), 'utf8'));
  for (const [name, sha] of Object.entries(manifest.files)) {
    assert.equal(createHash('sha256').update(readFileSync(resolve(dir, name))).digest('hex'), sha, `${name} hash`);
  }
  const results = JSON.parse(readFileSync(resolve(dir, 'hourly_results.json'), 'utf8'));
  for (const g of ['noon_parity_vs_committed', 'sun_vs_committed_ephemeris', 'convergence_spot_checks']) {
    assert.equal(results.gates[g].passed, true, g);
    assert.ok(results.gates[g].checks.every((c) => c.passed !== false), `${g} checks`);
  }
  const [start, end] = results.window_hours_pst;
  const step = results.step_minutes ?? 60;
  for (const dateId of REQUIRED_EPHEMERIS_DATES) {
    const mins = Object.values(results.cases).filter((c) => c.date_id === dateId).map((c) => c.minute_pst).sort((a, b) => a - b);
    assert.deepEqual(mins, Array.from({ length: ((end - start) * 60) / step + 1 }, (_, i) => start * 60 + i * step), `${dateId} times`);
  }
  for (const c of Object.values(results.cases)) {
    for (const sid of REQUIRED_WINDOW_STATES) {
      assert.equal(c.states[sid].standard_total.sensor_lux.length, EXPECTED_SENSOR_COUNT);
      assert.equal(c.states[sid].direct_only.sensor_lux.length, EXPECTED_SENSOR_COUNT);
    }
  }
});

import { nextVerified, snapToVerified } from './viewer/ux-state.js';

test('M3.7 time-bar snapping picks the nearest / next verified hour and never invents one', () => {
  const day = { samples: Array.from({ length: 288 }, (_, i) => ({ verified_radiance_sky_id: i * 5 >= 480 && i * 5 <= 960 && (i * 5) % 60 === 0 ? `h${i}` : null })) };
  assert.equal(snapToVerified(day, 800), 780);
  assert.equal(snapToVerified(day, 815), 840);
  assert.equal(snapToVerified(day, 300), 480);
  assert.equal(snapToVerified(day, 1200), 960);
  assert.equal(nextVerified(day, 780), 840);
  assert.equal(nextVerified(day, 960), null);
  assert.equal(snapToVerified({ samples: [] }, 720), null);
});
