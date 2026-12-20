import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_INPUTS,
  PRESETS,
  validateInputs,
  solveRankineCycle,
  solveRankineWithComparison,
} from './viewer/thermo.js';

const tablesPath = fileURLToPath(new URL('./public/assets/steam-tables.json', import.meta.url));
const reportPath = fileURLToPath(new URL('./public/assets/validation-report.json', import.meta.url));
const tables = JSON.parse(readFileSync(tablesPath, 'utf8'));
const report = JSON.parse(readFileSync(reportPath, 'utf8'));

test('validation report passes all CoolProp, IAPWS-IF97, published steam-table, and holdout checks', () => {
  assert.equal(report.overallPass, true);
  assert.equal(report.gridHoldoutInterpolation.pass, true);
  assert.ok(report.gridHoldoutInterpolation.sampleCount >= 80);
  assert.ok(report.gridHoldoutInterpolation.measured.h_kJ_kg.max < 0.05);
  assert.ok(report.gridHoldoutInterpolation.measured.T_C.max < 0.05);
  assert.ok(report.gridHoldoutInterpolation.measured.eta_pctPts.max < 0.01);
});

test('default ideal cycle matches CoolProp HEOS::Water reference within tight tolerances', () => {
  const res = solveRankineCycle(tables, DEFAULT_INPUTS);
  const ref = tables.referenceBenchmarks.default_ideal;

  assert.equal(res.isIdeal, true);
  for (const k of ['1', '2', '3', '4']) {
    assert.ok(Math.abs(res.states[k].T_C - ref.states[k].T_C) < 0.01, `State ${k} T_C mismatch`);
    assert.ok(Math.abs(res.states[k].h - ref.states[k].h) < 0.02, `State ${k} h mismatch`);
    assert.ok(Math.abs(res.states[k].s - ref.states[k].s) < 0.0001, `State ${k} s mismatch`);
  }
  assert.ok(Math.abs(res.states['4'].x - ref.states['4'].x) < 0.0001);
  assert.ok(Math.abs(res.metrics.eta_th - ref.metrics.eta_th) < 0.00005);
  assert.ok(Math.abs(res.metrics.W_net_kW - ref.metrics.W_net_kW) < 0.2);

  // First law energy conservation: q_in - q_out = w_net
  assert.ok(Math.abs((res.metrics.q_in - res.metrics.q_out) - res.metrics.w_net) < 1e-10);
});

test('all reference benchmarks match CoolProp HEOS::Water and preserve First Law closure', () => {
  for (const [name, ref] of Object.entries(tables.referenceBenchmarks)) {
    const res = solveRankineCycle(tables, ref.inputs);
    assert.ok(
      Math.abs((res.metrics.q_in - res.metrics.q_out) - res.metrics.w_net) < 1e-10,
      `${name}: energy conservation violated`
    );
    assert.ok(
      Math.abs(res.metrics.eta_th - ref.metrics.eta_th) < 0.0001,
      `${name}: efficiency mismatch (${res.metrics.eta_th} vs ${ref.metrics.eta_th})`
    );
    assert.ok(
      Math.abs(res.metrics.w_net - ref.metrics.w_net) < 0.05,
      `${name}: w_net mismatch`
    );
    for (const k of ['1', '2', '3', '4']) {
      assert.ok(Math.abs(res.states[k].h - ref.states[k].h) < 0.05, `${name} state ${k} h`);
      assert.ok(Math.abs(res.states[k].s - ref.states[k].s) < 0.0002, `${name} state ${k} s`);
    }
  }
});

test('efficiency bounds: 0 < eta_real < eta_ideal < eta_Carnot < 1', () => {
  const cmp = solveRankineWithComparison(tables, {
    ...DEFAULT_INPUTS,
    etaTurbine: 0.85,
    etaPump: 0.80,
  });

  assert.equal(cmp.actual.isIdeal, false);
  assert.equal(cmp.ideal.isIdeal, true);
  assert.ok(cmp.actual.metrics.eta_th > 0);
  assert.ok(cmp.actual.metrics.eta_th < cmp.ideal.metrics.eta_th);
  assert.ok(cmp.ideal.metrics.eta_th < cmp.ideal.metrics.eta_carnot);
  assert.ok(cmp.ideal.metrics.eta_carnot < 1);
  assert.ok(cmp.delta.eta_pctPts < 0);
  assert.ok(cmp.delta.W_net_kW < 0);
  // Real turbine irreversibility raises exhaust enthalpy and entropy
  assert.ok(cmp.actual.states['4'].h > cmp.ideal.states['4'].h);
  assert.ok(cmp.actual.states['4'].s > cmp.ideal.states['4'].s);
  assert.ok(cmp.actual.states['4'].x > cmp.ideal.states['4'].x);
  // Real pump irreversibility raises pump work and entropy
  assert.ok(cmp.actual.metrics.w_p > cmp.ideal.metrics.w_p);
  assert.ok(cmp.actual.states['2'].s > cmp.actual.states['1'].s);
});

test('vapor quality is reported strictly in the two-phase region and omitted elsewhere', () => {
  // Default case: State 4 is wet steam (two-phase)
  const wet = solveRankineCycle(tables, DEFAULT_INPUTS);
  assert.equal(wet.states['1'].x, null);
  assert.equal(wet.states['1'].phase, 'saturated-liquid');
  assert.equal(wet.states['2'].x, null);
  assert.equal(wet.states['3'].x, null);
  assert.equal(wet.states['4'].phase, 'two-phase');
  assert.ok(typeof wet.states['4'].x === 'number' && wet.states['4'].x > 0 && wet.states['4'].x < 1);

  // Superheated exhaust case: State 4 exits outside saturation dome
  const dry = solveRankineCycle(tables, {
    pBoilerMPa: 1.0,
    tInletC: 580.0,
    pCondKPa: 15.0,
    mDotKgS: 5.0,
    etaTurbine: 0.72,
    etaPump: 0.75,
  });
  assert.equal(dry.states['4'].phase, 'superheated-vapor');
  assert.equal(dry.states['4'].x, null);
  assert.ok(dry.states['4'].T_C > dry.states['1'].T_C + 50);
});

test('power and heat transfer rates scale strictly proportionally with mass flow rate', () => {
  const base = solveRankineCycle(tables, { ...DEFAULT_INPUTS, mDotKgS: 10.0, etaTurbine: 0.85, etaPump: 0.80 });
  const scaled = solveRankineCycle(tables, { ...DEFAULT_INPUTS, mDotKgS: 37.5, etaTurbine: 0.85, etaPump: 0.80 });
  const ratio = 37.5 / 10.0;

  // Intensive specific properties and efficiency must remain identical
  assert.equal(scaled.metrics.eta_th, base.metrics.eta_th);
  assert.equal(scaled.metrics.w_net, base.metrics.w_net);
  assert.equal(scaled.metrics.q_in, base.metrics.q_in);

  // Extensive rates scale linearly
  assert.ok(Math.abs(scaled.metrics.W_net_kW - base.metrics.W_net_kW * ratio) < 1e-9);
  assert.ok(Math.abs(scaled.metrics.W_t_kW - base.metrics.W_t_kW * ratio) < 1e-9);
  assert.ok(Math.abs(scaled.metrics.W_p_kW - base.metrics.W_p_kW * ratio) < 1e-9);
  assert.ok(Math.abs(scaled.metrics.Q_in_kW - base.metrics.Q_in_kW * ratio) < 1e-9);
  assert.ok(Math.abs(scaled.metrics.Q_out_kW - base.metrics.Q_out_kW * ratio) < 1e-9);
});

test('invalid pressure, temperature, efficiency, and out-of-domain combinations fail cleanly without clamping', () => {
  const badCases = [
    // T3 below saturation temperature at 8 MPa (T_sat ≈ 295.01 °C)
    { ...DEFAULT_INPUTS, tInletC: 280.0 },
    // T3 barely above saturation (< 10 °C superheat margin)
    { ...DEFAULT_INPUTS, tInletC: 300.0 },
    // Supercritical boiler pressure (> 20 MPa / > 22.064 MPa)
    { ...DEFAULT_INPUTS, pBoilerMPa: 25.0 },
    // Boiler pressure below domain minimum
    { ...DEFAULT_INPUTS, pBoilerMPa: 0.2 },
    // Condenser pressure >= boiler pressure
    { ...DEFAULT_INPUTS, pBoilerMPa: 0.05, pCondKPa: 80.0 },
    // Condenser pressure below domain minimum
    { ...DEFAULT_INPUTS, pCondKPa: 2.0 },
    // Turbine efficiency > 100% (Second Law violation)
    { ...DEFAULT_INPUTS, etaTurbine: 1.05 },
    // Pump efficiency <= 0
    { ...DEFAULT_INPUTS, etaPump: 0.0 },
    // Negative mass flow
    { ...DEFAULT_INPUTS, mDotKgS: -5.0 },
    // Temperature above validated max (620 °C)
    { ...DEFAULT_INPUTS, tInletC: 700.0 },
    // NaN input
    { ...DEFAULT_INPUTS, pBoilerMPa: Number.NaN },
  ];

  for (const bad of badCases) {
    const check = validateInputs(tables, bad);
    assert.equal(check.ok, false, `Expected invalid for ${JSON.stringify(bad)}`);
    assert.ok(check.errors.length > 0);
    assert.throws(() => solveRankineCycle(tables, bad), { code: 'INVALID_THERMO_INPUT' });
  }
});

test('all UI presets solve cleanly and produce valid calculated T–s paths', () => {
  for (const preset of PRESETS) {
    const cmp = solveRankineWithComparison(tables, preset.inputs);
    assert.ok(cmp.paths.boilerIsobar.length >= 35, `${preset.id}: boiler path too sparse`);
    assert.ok(cmp.paths.condenserIsobar.length >= 2, `${preset.id}: condenser path missing`);
    // Boiler isobar must monotonically increase in entropy from State 2 to State 3
    for (let i = 1; i < cmp.paths.boilerIsobar.length; i++) {
      assert.ok(
        cmp.paths.boilerIsobar[i][0] >= cmp.paths.boilerIsobar[i - 1][0] - 1e-4,
        `${preset.id}: boiler isobar entropy went backwards at index ${i}`
      );
    }
  }
});
