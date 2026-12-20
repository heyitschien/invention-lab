const demand = (condition, message) => { if (!condition) throw new Error(message); };

const sha256 = async (bytes) => Array.from(
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  (b) => b.toString(16).padStart(2, '0'),
).join('');

async function fetchBytes(relPath) {
  const response = await fetch(new URL(relPath, document.baseURI));
  demand(response.ok, `${relPath}: HTTP ${response.status}`);
  return response.arrayBuffer();
}

const parseJson = (bytes) => JSON.parse(new TextDecoder().decode(bytes));

export async function loadVerifiedBundle() {
  demand(globalThis.crypto?.subtle, 'Evidence verification requires a secure browser context');

  const [
    lightManifestBytes,
    lightSpecBytes,
    resultsBytes,
    footprintsBytes,
    shadeManifestBytes,
    shadeSpecBytes,
    glbBytes,
  ] = await Promise.all([
    fetchBytes('./data/manifest.json'),
    fetchBytes('./data/spec.json'),
    fetchBytes('./data/results.json'),
    fetchBytes('./data/footprints.json'),
    fetchBytes('./frozen/manifest.json'),
    fetchBytes('./frozen/spec.json'),
    fetchBytes('./frozen/shade_full.glb'),
  ]);

  demand(await sha256(lightManifestBytes) === __LW_LIGHT_MANIFEST_SHA256__, 'LW-LIGHT-001 manifest hash mismatch');
  demand(await sha256(shadeManifestBytes) === __LW_SHADE_MANIFEST_SHA256__, 'Frozen LW-SHADE-002 manifest hash mismatch');

  const lightManifest = parseJson(lightManifestBytes);
  const shadeManifest = parseJson(shadeManifestBytes);
  demand(lightManifest.schema === 1 && lightManifest.id === 'LW-LIGHT-001' && lightManifest.passed === true,
    'Invalid LW-LIGHT-001 manifest');
  demand(shadeManifest.schema === 2 && shadeManifest.id === 'LW-SHADE-002' && shadeManifest.passed === true,
    'Invalid frozen LW-SHADE-002 manifest');

  const lightChecks = {
    'spec.json': lightSpecBytes,
    'results.json': resultsBytes,
    'footprints.json': footprintsBytes,
  };
  await Promise.all(Object.entries(lightChecks).map(async ([name, bytes]) => {
    demand(await sha256(bytes) === lightManifest.files?.[name], `data/${name} hash mismatch`);
  }));

  const shadeChecks = {
    'spec.json': shadeSpecBytes,
    'shade_full.glb': glbBytes,
  };
  await Promise.all(Object.entries(shadeChecks).map(async ([name, bytes]) => {
    demand(await sha256(bytes) === shadeManifest.files?.[name], `frozen/${name} hash mismatch`);
  }));

  const lightSpec = parseJson(lightSpecBytes);
  const results = parseJson(resultsBytes);
  const footprints = parseJson(footprintsBytes);
  const shadeSpec = parseJson(shadeSpecBytes);

  demand(results.passed === true && results.id === 'LW-LIGHT-001', 'Optical results did not pass');
  demand(results.source_provenance?.glb_sha256 === shadeManifest.files['shade_full.glb'],
    'Optical results GLB hash does not match frozen LW-SHADE-002 GLB');
  demand(results.claims?.geometric_direct_beam_only === true && results.claims?.lux_or_illuminance_claims === false,
    'Invalid non-claims metadata');

  return { lightSpec, lightManifest, results, footprints, shadeSpec, shadeManifest, glbBytes };
}
