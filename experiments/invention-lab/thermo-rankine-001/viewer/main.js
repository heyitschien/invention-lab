import {
  DEFAULT_INPUTS,
  PRESETS,
  validateInputs,
  solveRankineWithComparison,
} from './thermo.js';
import { RankinePlant3D, COMPONENT_INFO } from './plant3d.js';
import { TsDiagram } from './tsPlot.js';

const STEPS = ['all', '1-2', '2-3', '3-4', '4-1'];
const STEP_TO_VIEW = {
  all: 'overview',
  '1-2': 'pump',
  '2-3': 'boiler',
  '3-4': 'turbine',
  '4-1': 'condenser',
};
const STEP_TO_COMPONENT = {
  all: null,
  '1-2': 'pump',
  '2-3': 'boiler',
  '3-4': 'turbine',
  '4-1': 'condenser',
};

const app = document.getElementById('app');
const canvas = document.getElementById('plant-canvas');
const calloutLayer = document.getElementById('callout-layer');
const tsSvg = document.getElementById('ts-svg');
const tsCaption = document.getElementById('ts-caption');
const alertBox = document.getElementById('validation-alert');
const statusLine = document.getElementById('status-line');

const playBtn = document.getElementById('play-toggle');
const stepPrevBtn = document.getElementById('step-prev');
const stepNextBtn = document.getElementById('step-next');
const speedSelect = document.getElementById('speed-select');
const labelsBtn = document.getElementById('labels-toggle');
const resetBtn = document.getElementById('reset-btn');
const idealOverlayToggle = document.getElementById('ideal-overlay-toggle');
const modeIdealBtn = document.getElementById('mode-ideal');
const modeRealBtn = document.getElementById('mode-real');
const presetSelect = document.getElementById('preset-select');

const kpiEta = document.getElementById('kpi-eta');
const kpiEtaDelta = document.getElementById('kpi-eta-delta');
const kpiWnet = document.getElementById('kpi-wnet');
const kpiWnetDelta = document.getElementById('kpi-wnet-delta');
const kpiQin = document.getElementById('kpi-qin');
const kpiQinSpec = document.getElementById('kpi-qin-spec');
const kpiQout = document.getElementById('kpi-qout');
const kpiQoutSpec = document.getElementById('kpi-qout-spec');
const stateTableBody = document.getElementById('state-table-body');
const energySummary = document.getElementById('energy-summary');
const comparisonBanner = document.getElementById('comparison-banner');
const inspectorBody = document.getElementById('inspector-body');

const controls = {
  pBoilerMPa: { range: document.getElementById('p-boiler-range'), num: document.getElementById('p-boiler-num'), scale: 1, unit: 'MPa', decimals: 1 },
  tInletC: { range: document.getElementById('t-inlet-range'), num: document.getElementById('t-inlet-num'), scale: 1, unit: '°C', decimals: 0 },
  pCondKPa: { range: document.getElementById('p-cond-range'), num: document.getElementById('p-cond-num'), scale: 1, unit: 'kPa', decimals: 1 },
  mDotKgS: { range: document.getElementById('mdot-range'), num: document.getElementById('mdot-num'), scale: 1, unit: 'kg/s', decimals: 1 },
  etaTurbine: { range: document.getElementById('eta-t-range'), num: document.getElementById('eta-t-num'), scale: 100, unit: '%', decimals: 0 },
  etaPump: { range: document.getElementById('eta-p-range'), num: document.getElementById('eta-p-num'), scale: 100, unit: '%', decimals: 0 },
};

const pBoilerHint = document.getElementById('p-boiler-hint');
const tInletHint = document.getElementById('t-inlet-hint');
const pCondHint = document.getElementById('p-cond-hint');

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let tables = null;
let plant = null;
let tsPlot = null;
let currentInputs = { ...DEFAULT_INPUTS };
let lastValidComparison = null;
let activeStep = 'all';
let selectedComponent = null;
let playing = !reducedMotion;

function syncRangeCss(rangeEl, valueText) {
  rangeEl.style.setProperty('--attr-min', rangeEl.min || '0');
  rangeEl.style.setProperty('--attr-max', rangeEl.max || '100');
  rangeEl.style.setProperty('--control-value', rangeEl.value);
  rangeEl.setAttribute('aria-valuetext', valueText);
}

function syncControlsFromInputs(inp) {
  for (const [key, cfg] of Object.entries(controls)) {
    const displayVal = inp[key] * cfg.scale;
    const rounded = Number(displayVal.toFixed(cfg.decimals));
    cfg.num.value = String(rounded);
    const clampedRange = Math.max(Number(cfg.range.min), Math.min(Number(cfg.range.max), rounded));
    cfg.range.value = String(clampedRange);
    syncRangeCss(cfg.range, `${rounded} ${cfg.unit}`);
  }
}

function fmtPower(kw) {
  return Math.abs(kw) >= 1000 ? `${(kw / 1000).toFixed(2)} MW` : `${kw.toFixed(1)} kW`;
}

function fmtPressure(pKPa) {
  return pKPa >= 1000 ? `${(pKPa / 1000).toFixed(2)} MPa` : `${pKPa.toFixed(1)} kPa`;
}

function renderInspector() {
  const compId = selectedComponent || STEP_TO_COMPONENT[activeStep];
  if (!compId) {
    inspectorBody.innerHTML = `
      <h3>Complete Closed-Loop Rankine Cycle</h3>
      <p>Water circulates continuously through four steady-flow processes: adiabatic compression (1→2), isobaric heat addition (2→3), adiabatic expansion (3→4), and isobaric heat rejection (4→1). Click any component in the 3D scene or use the step buttons above to focus.</p>
      <code>η_th = w_net / q_in = (w_t − w_p) / (h₃ − h₂)</code>
    `;
    return;
  }
  const info = COMPONENT_INFO[compId];
  let liveMetric = '';
  if (lastValidComparison) {
    const m = lastValidComparison.actual.metrics;
    const s = lastValidComparison.actual.states;
    if (compId === 'pump') {
      liveMetric = `Live: w_p = ${m.w_p.toFixed(2)} kJ/kg (${fmtPower(m.W_p_kW)}) · ΔT = +${(s['2'].T_C - s['1'].T_C).toFixed(2)} °C`;
    } else if (compId === 'boiler') {
      liveMetric = `Live: q_in = ${m.q_in.toFixed(1)} kJ/kg (${fmtPower(m.Q_in_kW)}) · T_sat = ${lastValidComparison.actual.saturation.boiler.T_sat.toFixed(1)} °C`;
    } else if (compId === 'turbine') {
      const qTxt = s['4'].x !== null ? `x₄ = ${(s['4'].x * 100).toFixed(1)}%` : `Superheated (${s['4'].T_C.toFixed(1)} °C)`;
      liveMetric = `Live: w_t = ${m.w_t.toFixed(1)} kJ/kg (${fmtPower(m.W_t_kW)}) · Exit: ${qTxt}`;
    } else if (compId === 'generator') {
      liveMetric = `Live: Net shaft Ẇ_net = ${fmtPower(m.W_net_kW)} · Back-Work Ratio = ${(m.bwr * 100).toFixed(2)}%`;
    } else if (compId === 'condenser') {
      liveMetric = `Live: q_out = ${m.q_out.toFixed(1)} kJ/kg (${fmtPower(m.Q_out_kW)}) · T_cond = ${s['1'].T_C.toFixed(2)} °C`;
    }
  }
  inspectorBody.innerHTML = `
    <h3>${info.name} (${info.process})</h3>
    <p>${info.role}</p>
    ${liveMetric ? `<p style="color:var(--text);font-variant-numeric:tabular-nums;">${liveMetric}</p>` : ''}
    <code>${info.equation}</code>
  `;
}

function renderTelemetry(comparison) {
  const { actual, ideal, delta } = comparison;
  const m = actual.metrics;

  // KPI cards
  kpiEta.textContent = `${(m.eta_th * 100).toFixed(2)}%`;
  kpiWnet.textContent = fmtPower(m.W_net_kW);
  kpiQin.textContent = fmtPower(m.Q_in_kW);
  kpiQinSpec.textContent = `${m.q_in.toFixed(1)} kJ/kg`;
  kpiQout.textContent = fmtPower(m.Q_out_kW);
  kpiQoutSpec.textContent = `${m.q_out.toFixed(1)} kJ/kg`;

  if (actual.isIdeal) {
    kpiEtaDelta.textContent = `Ideal cycle · Carnot ${(m.eta_carnot * 100).toFixed(1)}%`;
    kpiEtaDelta.classList.remove('negative');
    kpiWnetDelta.textContent = `${m.w_net.toFixed(1)} kJ/kg shaft work`;
    kpiWnetDelta.classList.remove('negative');
  } else {
    kpiEtaDelta.textContent = `${delta.eta_pctPts.toFixed(2)} pts vs ideal (${(ideal.metrics.eta_th * 100).toFixed(2)}%)`;
    kpiEtaDelta.classList.add('negative');
    kpiWnetDelta.textContent = `${fmtPower(delta.W_net_kW)} vs ideal`;
    kpiWnetDelta.classList.add('negative');
  }

  // Hints
  const tSatB = actual.saturation.boiler.T_sat;
  const minT3 = tSatB + tables.metadata.domain.minSuperheatC;
  pBoilerHint.textContent = `T_sat = ${tSatB.toFixed(1)} °C (subcritical domain 0.5–20 MPa)`;
  tInletHint.textContent = `Superheat = +${(actual.inputs.tInletC - tSatB).toFixed(1)} °C (min ${minT3.toFixed(1)} °C, max 620 °C)`;
  pCondHint.textContent = `T_sat = ${actual.saturation.condenser.T_sat.toFixed(2)} °C (vacuum domain 5–100 kPa)`;

  // Mode buttons
  modeIdealBtn.setAttribute('aria-pressed', String(actual.isIdeal));
  modeRealBtn.setAttribute('aria-pressed', String(!actual.isIdeal));

  // State table (quality x strictly only in two-phase region)
  stateTableBody.innerHTML = '';
  for (const id of ['1', '2', '3', '4']) {
    const st = actual.states[id];
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <th scope="row">State ${id}<span class="state-phase">${st.phaseLabel}</span></th>
      <td>${fmtPressure(st.P_kPa)}</td>
      <td>${st.T_C.toFixed(2)}</td>
      <td>${st.h.toFixed(2)}</td>
      <td>${st.s.toFixed(4)}</td>
      <td>${st.x !== null ? st.x.toFixed(4) : '—'}</td>
    `;
    stateTableBody.appendChild(tr);
  }

  // Energy breakdown (kJ/kg and kW)
  const rows = [
    { label: 'Turbine Work w_t', main: `${m.w_t.toFixed(2)} kJ/kg`, sub: `${fmtPower(m.W_t_kW)} out` },
    { label: 'Pump Work w_p', main: `${m.w_p.toFixed(2)} kJ/kg`, sub: `${fmtPower(m.W_p_kW)} in · BWR ${(m.bwr * 100).toFixed(2)}%` },
    { label: 'Net Shaft Work w_net', main: `${m.w_net.toFixed(2)} kJ/kg`, sub: `${fmtPower(m.W_net_kW)} (q_in − q_out)` },
    { label: 'Carnot Ceiling η_Carnot', main: `${(m.eta_carnot * 100).toFixed(2)}%`, sub: `1 − T₁/T₃ (K) · First Law res. ${Math.abs(m.energyBalanceResidual).toExponential(1)}` },
  ];
  energySummary.innerHTML = rows
    .map(
      (r) =>
        `<div class="energy-row"><div class="e-label">${r.label}</div><div class="e-main">${r.main}</div><div class="e-sub">${r.sub}</div></div>`
    )
    .join('');

  if (actual.isIdeal) {
    comparisonBanner.innerHTML = `<strong>Ideal Rankine Baseline Active:</strong> Pump (1→2) and turbine (3→4) are reversible and adiabatic (Δs = 0). Switch to <strong>Real (85% / 80%)</strong> or lower η<sub>t</sub>/η<sub>p</sub> to observe entropy generation, efficiency drop, and wetter/dryer exhaust shifts.`;
  } else {
    const xNote =
      delta.x4 !== null
        ? `Turbine irreversibility raises exhaust quality by <strong>+${(delta.x4 * 100).toFixed(2)} percentage points</strong> (x₄ = ${(actual.states['4'].x * 100).toFixed(2)}% vs ${(ideal.states['4'].x * 100).toFixed(2)}% ideal).`
        : `Exhaust exits superheated at <strong>${actual.states['4'].T_C.toFixed(1)} °C</strong> (outside the two-phase dome).`;
    comparisonBanner.innerHTML = `<strong>Real vs. Ideal Penalty:</strong> Irreversibilities cut thermal efficiency by <strong>${Math.abs(delta.eta_pctPts).toFixed(2)} pct pts</strong> (${(ideal.metrics.eta_th * 100).toFixed(2)}% → ${(actual.metrics.eta_th * 100).toFixed(2)}%) and reduce net shaft power by <strong>${fmtPower(Math.abs(delta.W_net_kW))}</strong>. ${xNote}`;
  }

  tsPlot.render(comparison);
  plant.setCycleData(comparison);
  renderInspector();
}

function clearInvalidMarkers() {
  for (const cfg of Object.values(controls)) {
    cfg.num.removeAttribute('aria-invalid');
  }
}

function evaluateAndRender() {
  clearInvalidMarkers();
  const check = validateInputs(tables, currentInputs);
  if (!check.ok) {
    alertBox.hidden = false;
    alertBox.innerHTML = `<strong>Unsupported / Nonphysical Operating Point (not clamped):</strong> ${check.errors.join(' ')}`;
    app.dataset.state = 'invalid-input';
    statusLine.textContent = 'Invalid operating point — fix highlighted input(s) to recalculate.';
    if (check.tSatBoilerC !== null) {
      pBoilerHint.textContent = `T_sat = ${check.tSatBoilerC.toFixed(1)} °C (min T₃ = ${check.minAllowedT3C.toFixed(1)} °C)`;
      if (currentInputs.tInletC < check.minAllowedT3C || currentInputs.tInletC > tables.metadata.domain.tInletMaxC) {
        controls.tInletC.num.setAttribute('aria-invalid', 'true');
      }
    }
    if (currentInputs.pBoilerMPa < 0.5 || currentInputs.pBoilerMPa > 20 || currentInputs.pBoilerMPa * 1000 <= currentInputs.pCondKPa) {
      controls.pBoilerMPa.num.setAttribute('aria-invalid', 'true');
    }
    if (currentInputs.pCondKPa < 5 || currentInputs.pCondKPa > 100) {
      controls.pCondKPa.num.setAttribute('aria-invalid', 'true');
    }
    if (currentInputs.etaTurbine < 0.5 || currentInputs.etaTurbine > 1) {
      controls.etaTurbine.num.setAttribute('aria-invalid', 'true');
    }
    if (currentInputs.etaPump < 0.5 || currentInputs.etaPump > 1) {
      controls.etaPump.num.setAttribute('aria-invalid', 'true');
    }
    if (currentInputs.mDotKgS < 1 || currentInputs.mDotKgS > 100) {
      controls.mDotKgS.num.setAttribute('aria-invalid', 'true');
    }
    return false;
  }

  alertBox.hidden = true;
  alertBox.textContent = '';
  const comparison = solveRankineWithComparison(tables, currentInputs);
  lastValidComparison = comparison;
  app.dataset.state = 'ready';
  statusLine.textContent = `Solved via CoolProp ${tables.metadata.coolpropVersion} (${tables.metadata.primaryBackend}) · cross-checked vs IAPWS-IF97.`;
  renderTelemetry(comparison);
  return true;
}

function setActiveView(viewName) {
  plant.setView(viewName);
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.view === viewName));
  });
}

function setActiveStep(stepId, moveCamera = true) {
  activeStep = stepId;
  selectedComponent = STEP_TO_COMPONENT[stepId];
  document.querySelectorAll('[data-step]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.step === stepId));
  });
  tsPlot.setActiveStep(stepId);
  if (lastValidComparison) tsPlot.render(lastValidComparison);
  plant.setHighlight(selectedComponent, stepId);
  if (moveCamera) setActiveView(STEP_TO_VIEW[stepId] || 'overview');
  renderInspector();
}

function setPlaying(nextPlaying) {
  playing = Boolean(nextPlaying);
  plant.setPlaying(playing);
  // Per Modern Web Guidance motion accessibility: change label cleanly without conflicting aria-pressed
  playBtn.textContent = playing ? 'Pause' : 'Play';
}

function applyPreset(presetId) {
  const preset = PRESETS.find((p) => p.id === presetId);
  if (!preset) return;
  currentInputs = { ...preset.inputs };
  presetSelect.value = preset.id;
  syncControlsFromInputs(currentInputs);
  evaluateAndRender();
}

function bindUI() {
  // Populate presets
  presetSelect.innerHTML = '';
  for (const p of PRESETS) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    presetSelect.appendChild(opt);
  }
  const customOpt = document.createElement('option');
  customOpt.value = 'custom';
  customOpt.textContent = 'Custom parameters';
  presetSelect.appendChild(customOpt);

  presetSelect.addEventListener('change', () => {
    if (presetSelect.value !== 'custom') applyPreset(presetSelect.value);
  });

  // Slider & numeric input bindings (no silent clamping!)
  for (const [key, cfg] of Object.entries(controls)) {
    cfg.range.addEventListener('input', () => {
      const val = Number(cfg.range.value);
      cfg.num.value = String(val);
      syncRangeCss(cfg.range, `${val} ${cfg.unit}`);
      currentInputs[key] = val / cfg.scale;
      presetSelect.value = 'custom';
      evaluateAndRender();
    });

    cfg.num.addEventListener('input', () => {
      const val = Number(cfg.num.value);
      currentInputs[key] = val / cfg.scale;
      if (Number.isFinite(val)) {
        const clampedRange = Math.max(Number(cfg.range.min), Math.min(Number(cfg.range.max), val));
        cfg.range.value = String(clampedRange);
        syncRangeCss(cfg.range, `${val} ${cfg.unit}`);
      }
      presetSelect.value = 'custom';
      evaluateAndRender();
    });
  }

  modeIdealBtn.addEventListener('click', () => {
    currentInputs.etaTurbine = 1.0;
    currentInputs.etaPump = 1.0;
    syncControlsFromInputs(currentInputs);
    presetSelect.value = 'custom';
    evaluateAndRender();
  });

  modeRealBtn.addEventListener('click', () => {
    currentInputs.etaTurbine = 0.85;
    currentInputs.etaPump = 0.80;
    syncControlsFromInputs(currentInputs);
    presetSelect.value = 'custom';
    evaluateAndRender();
  });

  idealOverlayToggle.addEventListener('change', () => {
    tsPlot.setShowIdealOverlay(idealOverlayToggle.checked);
    if (lastValidComparison) tsPlot.render(lastValidComparison);
  });

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveView(btn.dataset.view));
  });

  document.querySelectorAll('[data-step]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveStep(btn.dataset.step, true));
  });

  playBtn.addEventListener('click', () => setPlaying(!playing));

  stepNextBtn.addEventListener('click', () => {
    const idx = STEPS.indexOf(activeStep);
    setActiveStep(STEPS[(idx + 1) % STEPS.length], true);
  });

  stepPrevBtn.addEventListener('click', () => {
    const idx = STEPS.indexOf(activeStep);
    setActiveStep(STEPS[(idx - 1 + STEPS.length) % STEPS.length], true);
  });

  speedSelect.addEventListener('change', () => {
    plant.setSpeed(Number(speedSelect.value));
  });

  labelsBtn.addEventListener('click', () => {
    const next = labelsBtn.getAttribute('aria-pressed') !== 'true';
    labelsBtn.setAttribute('aria-pressed', String(next));
    labelsBtn.textContent = next ? 'Labels: On' : 'Labels: Off';
    plant.setShowLabels(next);
  });

  resetBtn.addEventListener('click', () => {
    applyPreset('default-ideal');
    setActiveStep('all', true);
    speedSelect.value = '1';
    plant.setSpeed(1);
    setPlaying(!reducedMotion);
  });
}

async function init() {
  try {
    const resp = await fetch('./assets/steam-tables.json');
    if (!resp.ok) throw new Error(`HTTP ${resp.status} loading steam-tables.json`);
    tables = await resp.json();

    tsPlot = new TsDiagram(tsSvg, tsCaption, tables);
    plant = new RankinePlant3D(canvas, calloutLayer, {
      reducedMotion,
      onSelectComponent: (compId) => {
        selectedComponent = compId;
        const info = COMPONENT_INFO[compId];
        activeStep = info?.stepId || 'all';
        document.querySelectorAll('[data-step]').forEach((btn) => {
          btn.setAttribute('aria-pressed', String(btn.dataset.step === activeStep));
        });
        tsPlot.setActiveStep(activeStep);
        if (lastValidComparison) tsPlot.render(lastValidComparison);
        plant.setHighlight(compId, activeStep);
        renderInspector();
      },
    });

    bindUI();
    syncControlsFromInputs(currentInputs);
    playBtn.textContent = playing ? 'Pause' : 'Play';
    evaluateAndRender();
    plant.startLoop();

    // Deterministic QA inspection surface for Playwright smoke & visual tests
    window.__RANKINE_QA__ = {
      getState: () => ({
        state: app.dataset.state,
        inputs: { ...currentInputs },
        actual: lastValidComparison?.actual ?? null,
        ideal: lastValidComparison?.ideal ?? null,
        delta: lastValidComparison?.delta ?? null,
        playing,
        reducedMotion,
        activeStep,
        selectedComponent,
        currentView: plant.currentView,
        callouts: plant.getProjectedCalloutCoords(),
      }),
      setPreset: (id) => applyPreset(id),
      setInputs: (partial) => {
        currentInputs = { ...currentInputs, ...partial };
        syncControlsFromInputs(currentInputs);
        return evaluateAndRender();
      },
      setView: (view) => setActiveView(view),
      setStep: (step) => setActiveStep(step, true),
      freezeAt: (t) => {
        playing = false;
        playBtn.textContent = 'Play';
        plant.freezeAt(t);
      },
    };
  } catch (err) {
    app.dataset.state = 'error';
    alertBox.hidden = false;
    alertBox.textContent = `Failed to initialize THERMO-RANKINE-001: ${err.message}`;
    statusLine.textContent = 'Initialization error.';
    console.error(err);
  }
}

init();
