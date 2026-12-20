import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const here = fileURLToPath(new URL('.', import.meta.url));
const repo = resolve(here, '../../..');
const sha256 = async (path) => createHash('sha256').update(await readFile(path)).digest('hex');

const spec = JSON.parse(await readFile(new URL('./spec.json', import.meta.url), 'utf8'));
const manifest = JSON.parse(await readFile(new URL('./public/data/manifest.json', import.meta.url), 'utf8'));
const results = JSON.parse(await readFile(new URL('./public/data/results.json', import.meta.url), 'utf8'));
const csvText = await readFile(new URL('./public/data/results.csv', import.meta.url), 'utf8');

function jsPeriodicBlocked(alphaDeg, thetaDeg, gammaDeg = 0, c = 60, t = 4, p = 80) {
  const a = alphaDeg * Math.PI / 180;
  const g = gammaDeg * Math.PI / 180;
  const ap = Math.atan2(Math.sin(a), Math.cos(a) * Math.cos(g));
  const th = thetaDeg * Math.PI / 180;
  const num = c * Math.abs(Math.sin(ap - th)) + t * Math.abs(Math.cos(ap - th));
  return Math.min(1, num / (p * Math.cos(ap)));
}

test('LW-LIGHT-001 manifest hashes and frozen LW-SHADE-002 source bytes match exactly', async () => {
  assert.equal(spec.id, 'LW-LIGHT-001');
  assert.equal(manifest.id, 'LW-LIGHT-001');
  assert.equal(manifest.passed, true);

  for (const [file, wantHash] of Object.entries(manifest.files)) {
    const actual = await sha256(resolve(here, 'public/data', file));
    assert.equal(actual, wantHash, `SHA-256 mismatch for public/data/${file}`);
  }

  const prov = spec.source_provenance;
  assert.equal(await sha256(resolve(repo, 'experiments/invention-lab/lw-shade-002/public/assets/manifest.json')), prov.cad_manifest_sha256);
  assert.equal(await sha256(resolve(repo, 'experiments/invention-lab/lw-shade-002/spec.json')), prov.cad_spec_sha256);
  assert.equal(await sha256(resolve(repo, 'experiments/invention-lab/lw-shade-002/public/assets/cad.json')), prov.cad_json_sha256);
  assert.equal(await sha256(resolve(repo, 'experiments/invention-lab/lw-shade-002/public/assets/shade_full.glb')), prov.glb_sha256);
  for (const entry of Object.values(prov.step_poses)) {
    assert.equal(await sha256(resolve(repo, entry.file)), entry.sha256, `Frozen STEP changed: ${entry.file}`);
  }
});

test('independent JS periodic oracle matches all 78 Python sweep rows and CSV row count', () => {
  assert.equal(results.passed, true);
  assert.equal(results.sweep_cases.length, 78);
  const csvLines = csvText.trim().split('\n');
  assert.equal(csvLines.length, 79, 'CSV must have 1 header + 78 data rows');

  for (const row of results.sweep_cases) {
    const want = jsPeriodicBlocked(row.alpha_deg, row.theta_deg, row.gamma_deg);
    assert.ok(
      Math.abs(want - row.periodic_analytic_blocked) < 1e-5,
      `JS vs Python periodic mismatch at t=${row.theta_deg} a=${row.alpha_deg} g=${row.gamma_deg}`,
    );
    assert.ok(row.periodic_diff_pp <= spec.acceptance.periodic_formula_vs_ray_max_pp);
    assert.ok(row.finite_full_window_blocked + 1e-6 >= row.finite_slats_only_blocked);
    assert.ok(row.finite_full_window_blocked + 1e-6 >= row.finite_window_slats_removed_blocked);
  }
});

test('convergence, negative controls, edge handling, denominator, and non-claims are verified', () => {
  assert.equal(results.denominator.width_mm, 1080);
  assert.equal(results.denominator.height_mm, 1060);
  assert.equal(results.denominator.aperture_plane_y_mm, -12);
  assert.ok(results.agreement_summary.periodic_formula_vs_ray_2d_max_diff_pp <= 1.0);
  assert.ok(results.agreement_summary.interior_cad_band_vs_periodic_max_diff_pp <= 1.0);
  assert.ok(results.convergence.finite_3d_cad_grid.production_vs_finest_max_delta_pp <= 0.5);
  assert.equal(results.negative_and_edge_controls.no_slat_control.blocked_pct, 0);
  assert.equal(results.negative_and_edge_controls.wrong_sign_control.passed, true);
  assert.ok(results.negative_and_edge_controls.wrong_sign_control.checks.every((c) => c.discrepancy_vs_cad_pp > 50));
  assert.ok(results.negative_and_edge_controls.non_incident_edge_cases.length >= 7);
  assert.ok(results.negative_and_edge_controls.non_incident_edge_cases.every((e) => e.incident === false && e.blocked_fraction === null));
  assert.equal(results.claims.geometric_direct_beam_only, true);
  assert.equal(results.claims.lux_or_illuminance_claims, false);
  assert.equal(results.claims.diffuse_sky_or_interreflection_claims, false);
  assert.equal(results.claims.thermal_shgc_or_energy_claims, false);
  assert.equal(results.claims.airflow_or_cfd_claims, false);
  assert.equal(results.claims.physical_measurement_validation, false);
});
