/**
 * Cryptographic dataset, solar-ephemeris, & frozen-CAD bundle verifier for LW-DAYLIGHT-001.
 *
 * Rejects fail-closed on:
 * - Missing assets (HTTP != 200)
 * - Stale or tampered manifest / JSON / GLB / ephemeris SHA-256 digests
 * - Incomplete or mixed-version bundles (mismatched bundle_id or scenario_sha256)
 * - Failed scientific gates (M1 cross-check, convergence audit, negative controls)
 * - Missing sky cases, window states, or sensor arrays (must be exact 285 finite >= 0 lux)
 * - Invalid, mirrored, shifted-clock, or noon-mismatched Ladybug solar ephemeris samples
 */

const demand = (condition, message) => {
  if (!condition) throw new Error(message);
};

export const REQUIRED_SKY_CASES = ['la_equinox_noon_pst', 'la_winter_noon_pst'];
export const REQUIRED_WINDOW_STATES = ['slats_removed', 'pose_000', 'nominal_025', 'pose_060'];
export const REQUIRED_EPHEMERIS_DATES = ['mar21', 'jun21', 'dec21'];
export const EXPECTED_SENSOR_COUNT = 285;
export const EXPECTED_EPHEMERIS_CADENCE_MIN = 5;
export const EXPECTED_SAMPLES_PER_DAY = 288;

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function fetchBytes(relPath) {
  const response = await fetch(new URL(relPath, document.baseURI), { cache: 'no-store' });
  demand(response.ok, `${relPath}: HTTP ${response.status}`);
  return response.arrayBuffer();
}

const parseJson = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

export function validateDatasetIntegrity(manifest, roomGeometry, results, shadeManifest) {
  demand(
    manifest?.schema_version === 1 && manifest?.id === 'LW-DAYLIGHT-001' && manifest?.status === 'PASS',
    'Invalid or failed LW-DAYLIGHT-001 manifest',
  );
  demand(
    shadeManifest?.schema === 2 && shadeManifest?.id === 'LW-SHADE-002' && shadeManifest?.passed === true,
    'Invalid frozen LW-SHADE-002 manifest',
  );
  demand(
    typeof manifest.bundle_id === 'string' && manifest.bundle_id.startsWith('lw-daylight-001-'),
    'Missing content-addressed bundle_id in manifest',
  );
  demand(
    roomGeometry?.bundle_id === manifest.bundle_id && results?.bundle_id === manifest.bundle_id,
    'Mixed-version dataset detected: bundle_id mismatch across manifest, room_geometry, and illuminance_results',
  );
  demand(
    roomGeometry?.scenario_sha256 === manifest.scenario_sha256 &&
      results?.scenario_sha256 === manifest.scenario_sha256,
    'Mixed-version dataset detected: scenario_sha256 mismatch across bundle files',
  );

  const frozenGlbSha = shadeManifest.files?.['shade_full.glb'];
  demand(Boolean(frozenGlbSha), 'Missing shade_full.glb hash in frozen manifest');
  demand(
    roomGeometry?.window_mount?.glb_sha256 === frozenGlbSha &&
      manifest?.verified_cad_source_hashes?.['experiments/invention-lab/lw-shade-002/public/assets/shade_full.glb'] ===
        frozenGlbSha,
    'GLB provenance mismatch between LW-DAYLIGHT-001 bundle and frozen LW-SHADE-002',
  );

  demand(results?.status === 'PASS', 'Scientific illuminance results did not pass all gates');
  demand(results?.m1_direct_crosscheck?.passed === true, 'M1 direct-beam cross-check did not pass');
  demand(results?.convergence_audit?.passed === true, 'Radiance convergence audit did not pass');
  demand(results?.negative_controls?.passed === true, 'Negative controls did not pass');

  const sensors = roomGeometry?.sensor_grid?.sensors;
  demand(
    Array.isArray(sensors) && sensors.length === EXPECTED_SENSOR_COUNT,
    `Expected ${EXPECTED_SENSOR_COUNT} workplane sensors, found ${sensors?.length}`,
  );

  const compContract = roomGeometry?.simulation_component_contract;
  demand(
    Array.isArray(compContract?.slats_removed_hidden_part_ids) &&
      compContract.slats_removed_hidden_part_ids.length === 13 &&
      compContract.slats_removed_retained_opaque_count === 35,
    'Invalid simulation component contract in room_geometry.json',
  );

  for (const skyId of REQUIRED_SKY_CASES) {
    const sky = results?.sky_cases?.[skyId];
    demand(Boolean(sky), `Incomplete dataset: missing sky case ${skyId}`);
    demand(sky.single_sun_verification?.source_sun_count === 1, `${skyId}: single-sun invariant failed`);
    for (const stateId of REQUIRED_WINDOW_STATES) {
      const st = sky?.states?.[stateId];
      demand(Boolean(st), `Incomplete dataset: missing ${skyId}/${stateId}`);
      for (const layer of ['direct_only', 'standard_total']) {
        const arr = st?.[layer]?.sensor_lux;
        demand(
          Array.isArray(arr) && arr.length === EXPECTED_SENSOR_COUNT,
          `Incomplete sensor array in ${skyId}/${stateId}/${layer}`,
        );
        for (let i = 0; i < arr.length; i += 1) {
          demand(
            typeof arr[i] === 'number' && Number.isFinite(arr[i]) && arr[i] >= 0,
            `Invalid lux reading at ${skyId}/${stateId}/${layer}[${i}]`,
          );
        }
      }
    }
  }
}

export function validateSolarEphemerisIntegrity(ephemManifest, ephemData, daylightManifest, results) {
  demand(
    ephemManifest?.schema_version === 1 &&
      ephemManifest?.id === 'LW-DAYLIGHT-001-EPHEMERIS' &&
      ephemManifest?.status === 'PASS',
    'Invalid or failed solar_ephemeris_manifest.json',
  );
  demand(
    ephemData?.schema_version === 1 &&
      ephemData?.id === 'LW-DAYLIGHT-001-EPHEMERIS' &&
      ephemData?.ephemeris_bundle_id === ephemManifest.ephemeris_bundle_id,
    'Mixed-version solar ephemeris: ephemeris_bundle_id mismatch',
  );
  demand(
    ephemManifest.scenario_sha256 === daylightManifest.scenario_sha256 &&
      ephemData.scenario_sha256 === daylightManifest.scenario_sha256,
    'Solar ephemeris scenario_sha256 does not match LW-DAYLIGHT-001 manifest',
  );
  demand(
    ephemManifest.reference_results_sha256 === daylightManifest.outputs?.['illuminance_results.json']?.sha256 &&
      ephemData.reference_results_bundle_id === daylightManifest.bundle_id,
    'Solar ephemeris reference_results provenance mismatch',
  );
  demand(ephemManifest.noon_crosscheck_passed === true, 'Solar ephemeris noon cross-check did not pass');
  demand(
    ephemData?.sampling?.cadence_minutes === EXPECTED_EPHEMERIS_CADENCE_MIN &&
      ephemData?.sampling?.samples_per_day === EXPECTED_SAMPLES_PER_DAY,
    'Unexpected solar ephemeris sampling cadence',
  );

  const DEG_TO_RAD = Math.PI / 180;
  let verifiedRadianceNodeCount = 0;

  for (const dateId of REQUIRED_EPHEMERIS_DATES) {
    const dayObj = ephemData?.dates?.[dateId];
    demand(Boolean(dayObj), `Incomplete solar ephemeris: missing date ${dateId}`);
    const samples = dayObj.samples;
    demand(
      Array.isArray(samples) && samples.length === EXPECTED_SAMPLES_PER_DAY,
      `Incomplete solar ephemeris samples for ${dateId}: expected ${EXPECTED_SAMPLES_PER_DAY}`,
    );

    for (let i = 0; i < samples.length; i += 1) {
      const s = samples[i];
      const expectedMinute = i * EXPECTED_EPHEMERIS_CADENCE_MIN;
      demand(
        s?.minute_pst === expectedMinute,
        `Shifted or disordered clock sample in ${dateId}[${i}]: expected minute_pst=${expectedMinute}, got ${s?.minute_pst}`,
      );
      const vec = s.sun_vector_toward_sun;
      demand(
        Array.isArray(vec) && vec.length === 3 && vec.every((n) => typeof n === 'number' && Number.isFinite(n)),
        `Invalid sun vector in ${dateId}[${i}]`,
      );
      const [sx, sy, sz] = vec;
      const norm = Math.hypot(sx, sy, sz);
      demand(Math.abs(norm - 1.0) < 1e-4, `Non-unit sun vector in ${dateId}[${i}] (norm=${norm})`);

      const altRad = s.altitude_deg * DEG_TO_RAD;
      const azRad = s.azimuth_deg * DEG_TO_RAD;
      const expX = Math.cos(altRad) * Math.sin(azRad);
      const expY = Math.cos(altRad) * Math.cos(azRad);
      const expZ = Math.sin(altRad);
      demand(
        Math.abs(sx - expX) < 1e-4 && Math.abs(sy - expY) < 1e-4 && Math.abs(sz - expZ) < 1e-4,
        `Mirrored or inconsistent sun vector in ${dateId} ${s.time_pst}: [${sx}, ${sy}, ${sz}] vs expected [${expX.toFixed(6)}, ${expY.toFixed(6)}, ${expZ.toFixed(6)}]`,
      );
      demand(s.above_horizon === (s.altitude_deg > 0), `Inconsistent above_horizon flag in ${dateId} ${s.time_pst}`);
      demand(
        s.south_incident === (s.above_horizon && sy < -1e-6),
        `Inconsistent south_incident flag in ${dateId} ${s.time_pst}`,
      );

      if (s.verified_radiance_sky_id !== null) {
        verifiedRadianceNodeCount += 1;
        demand(
          s.minute_pst === 720 && REQUIRED_SKY_CASES.includes(s.verified_radiance_sky_id),
          `Invalid verified_radiance_sky_id binding at ${dateId} ${s.time_pst}`,
        );
        const committedVec = results.sky_cases[s.verified_radiance_sky_id].sun.sun_vector_toward_sun;
        const dot = Math.max(-1, Math.min(1, sx * committedVec[0] + sy * committedVec[1] + sz * committedVec[2]));
        const errDeg = Math.acos(dot) * (180 / Math.PI);
        demand(
          errDeg < 1e-3,
          `Noon ephemeris drift at ${dateId} ${s.time_pst}: ${errDeg.toFixed(6)} deg vs committed Radiance sun`,
        );
      }
    }
  }

  demand(
    verifiedRadianceNodeCount === 2,
    `Expected exactly 2 verified Radiance noon nodes in solar ephemeris, found ${verifiedRadianceNodeCount}`,
  );
}

export async function loadVerifiedBundle({
  expectedDaylightManifestSha = __LW_DAYLIGHT_MANIFEST_SHA256__,
  expectedEphemerisManifestSha = __LW_SOLAR_EPHEMERIS_MANIFEST_SHA256__,
  expectedShadeManifestSha = __LW_SHADE_MANIFEST_SHA256__,
} = {}) {
  demand(globalThis.crypto?.subtle, 'Cryptographic verification requires a secure browser context (127.0.0.1 / HTTPS)');

  const [
    daylightManifestBytes,
    roomGeomBytes,
    resultsBytes,
    ephemManifestBytes,
    ephemBytes,
    shadeManifestBytes,
    shadeSpecBytes,
    glbBytes,
  ] = await Promise.all([
    fetchBytes('./data/manifest.json'),
    fetchBytes('./data/room_geometry.json'),
    fetchBytes('./data/illuminance_results.json'),
    fetchBytes('./data/solar_ephemeris_manifest.json'),
    fetchBytes('./data/solar_ephemeris.json'),
    fetchBytes('./frozen/manifest.json'),
    fetchBytes('./frozen/spec.json'),
    fetchBytes('./frozen/shade_full.glb'),
  ]);

  const actualDaylightManifestSha = await sha256Hex(daylightManifestBytes);
  demand(
    actualDaylightManifestSha === expectedDaylightManifestSha,
    `Stale or tampered data/manifest.json (expected ${expectedDaylightManifestSha.slice(0, 12)}, got ${actualDaylightManifestSha.slice(0, 12)})`,
  );

  const actualEphemerisManifestSha = await sha256Hex(ephemManifestBytes);
  demand(
    actualEphemerisManifestSha === expectedEphemerisManifestSha,
    `Stale or tampered data/solar_ephemeris_manifest.json (expected ${expectedEphemerisManifestSha.slice(0, 12)}, got ${actualEphemerisManifestSha.slice(0, 12)})`,
  );

  const actualShadeManifestSha = await sha256Hex(shadeManifestBytes);
  demand(
    actualShadeManifestSha === expectedShadeManifestSha,
    `Stale or tampered frozen/manifest.json (expected ${expectedShadeManifestSha.slice(0, 12)}, got ${actualShadeManifestSha.slice(0, 12)})`,
  );

  const manifest = parseJson(daylightManifestBytes);
  const ephemManifest = parseJson(ephemManifestBytes);
  const shadeManifest = parseJson(shadeManifestBytes);

  const daylightFiles = [
    ['room_geometry.json', roomGeomBytes],
    ['illuminance_results.json', resultsBytes],
  ];
  for (const [name, bytes] of daylightFiles) {
    const meta = manifest.outputs?.[name];
    demand(meta?.sha256 && meta?.bytes === bytes.byteLength, `data/${name} size/manifest metadata mismatch`);
    const actual = await sha256Hex(bytes);
    demand(actual === meta.sha256, `data/${name} SHA-256 mismatch (stale or incomplete dataset)`);
  }

  const ephemMeta = ephemManifest.outputs?.['solar_ephemeris.json'];
  demand(
    ephemMeta?.sha256 && ephemMeta?.bytes === ephemBytes.byteLength,
    'data/solar_ephemeris.json size/manifest metadata mismatch',
  );
  const actualEphemSha = await sha256Hex(ephemBytes);
  demand(actualEphemSha === ephemMeta.sha256, 'data/solar_ephemeris.json SHA-256 mismatch (stale or tampered ephemeris)');

  const shadeFiles = [
    ['spec.json', shadeSpecBytes],
    ['shade_full.glb', glbBytes],
  ];
  for (const [name, bytes] of shadeFiles) {
    const expected = shadeManifest.files?.[name];
    demand(Boolean(expected), `frozen/manifest.json missing ${name}`);
    const actual = await sha256Hex(bytes);
    demand(actual === expected, `frozen/${name} SHA-256 mismatch`);
  }

  const roomGeometry = parseJson(roomGeomBytes);
  const results = parseJson(resultsBytes);
  const ephemeris = parseJson(ephemBytes);
  const shadeSpec = parseJson(shadeSpecBytes);

  validateDatasetIntegrity(manifest, roomGeometry, results, shadeManifest);
  validateSolarEphemerisIntegrity(ephemManifest, ephemeris, manifest, results);

  return {
    manifest,
    roomGeometry,
    results,
    ephemManifest,
    ephemeris,
    shadeManifest,
    shadeSpec,
    glbBytes,
    verifiedHashes: {
      daylightManifest: actualDaylightManifestSha,
      ephemerisManifest: actualEphemerisManifestSha,
      ephemerisData: actualEphemSha,
      shadeManifest: actualShadeManifestSha,
      glb: shadeManifest.files['shade_full.glb'],
    },
  };
}


/**
 * M3.7 hourly Radiance pilot (issue #67). Optional layer: returns null when absent.
 * Fail-closed per layer: a hash or shape mismatch throws, and the caller keeps noon-only data.
 */
export async function loadHourlyBundle({ expectedManifestSha = __LW_HOURLY_MANIFEST_SHA256__, sensorCount = EXPECTED_SENSOR_COUNT } = {}) {
  if (!expectedManifestSha) return null;
  const manifestBytes = await fetchBytes('./data/hourly/hourly_manifest.json');
  demand((await sha256Hex(manifestBytes)) === expectedManifestSha, 'Hourly manifest SHA-256 mismatch');
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  const resultsBytes = await fetchBytes('./data/hourly/hourly_results.json');
  demand((await sha256Hex(resultsBytes)) === manifest.files['hourly_results.json'], 'Hourly results SHA-256 mismatch');
  const results = JSON.parse(new TextDecoder().decode(resultsBytes));
  const gates = results.gates ?? {};
  demand(['noon_parity_vs_committed', 'sun_vs_committed_ephemeris', 'convergence_spot_checks'].every((g) => gates[g]?.passed === true), 'Hourly verification gates not all passed');
  demand(JSON.stringify(Object.keys(results.cases).sort()) === JSON.stringify([...manifest.case_ids].sort()), 'Hourly case list mismatch');
  for (const [id, c] of Object.entries(results.cases)) {
    for (const sid of REQUIRED_WINDOW_STATES) {
      const st = c.states?.[sid];
      demand(st?.direct_only?.sensor_lux?.length === sensorCount && st?.standard_total?.sensor_lux?.length === sensorCount, `Hourly case ${id}/${sid} incomplete`);
    }
  }
  return results;
}
