/**
 * Synchronized SVG T–s (Temperature–Entropy) Diagram Renderer
 *
 * Uses calculated saturation dome and calculated isobaric paths from
 * CoolProp HEOS::Water (via thermo.js). Clearly distinguishes:
 *   - Solid curves: calculated actual cycle & isobars
 *   - Dashed cyan overlay: ideal isentropic baseline (1->2s, 3->4s)
 *   - Sloped solid expansion/compression lines when η < 100% (irreversible)
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

const W = 460;
const H = 304;
const PAD = { top: 20, right: 20, bottom: 42, left: 50 };
const PLOT_W = W - PAD.left - PAD.right;
const PLOT_H = H - PAD.top - PAD.bottom;

const S_MIN = 0;
const S_MAX = 9.2;
const T_MIN = 0;
const T_MAX = 650;

function xOf(s) {
  return PAD.left + ((s - S_MIN) / (S_MAX - S_MIN)) * PLOT_W;
}

function yOf(tC) {
  return PAD.top + PLOT_H - ((tC - T_MIN) / (T_MAX - T_MIN)) * PLOT_H;
}

function ptsToPath(pts) {
  if (!pts || pts.length === 0) return '';
  return pts
    .map(([s, t], i) => `${i === 0 ? 'M' : 'L'}${xOf(s).toFixed(2)},${yOf(t).toFixed(2)}`)
    .join(' ');
}

function el(tag, attrs = {}, textContent = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  if (textContent !== null) node.textContent = textContent;
  return node;
}

export class TsDiagram {
  constructor(svgElement, captionElement, tables) {
    this.svg = svgElement;
    this.caption = captionElement;
    this.tables = tables;
    this.showIdealOverlay = true;
    this.activeStep = 'all';
    this.buildStaticLayers();
  }

  buildStaticLayers() {
    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.svg.innerHTML = '';

    this.titleNode = el('title', {}, 'Temperature–Entropy (T–s) diagram of the Rankine steam cycle');
    this.svg.appendChild(this.titleNode);

    // Subtle dome fill gradient
    const defs = el('defs');
    const grad = el('linearGradient', { id: 'domeGrad', x1: '0', y1: '0', x2: '0', y2: '1' });
    grad.appendChild(el('stop', { offset: '0%', 'stop-color': '#52b8e8', 'stop-opacity': '0.18' }));
    grad.appendChild(el('stop', { offset: '100%', 'stop-color': '#184b6b', 'stop-opacity': '0.07' }));
    defs.appendChild(grad);
    this.svg.appendChild(defs);

    // Plot background
    this.svg.appendChild(
      el('rect', {
        x: PAD.left,
        y: PAD.top,
        width: PLOT_W,
        height: PLOT_H,
        rx: 6,
        fill: '#08141e',
        stroke: '#1e3545',
        'stroke-width': 1,
      })
    );

    // Grid lines + ticks
    const gridGroup = el('g', { class: 'ts-grid' });
    for (let s = 1; s <= 9; s += 1) {
      const x = xOf(s);
      gridGroup.appendChild(
        el('line', { x1: x, y1: PAD.top, x2: x, y2: PAD.top + PLOT_H, stroke: '#152938', 'stroke-width': 1 })
      );
      if (s % 2 === 0 || s === 1 || s === 9) {
        gridGroup.appendChild(
          el('text', { x, y: PAD.top + PLOT_H + 15, 'text-anchor': 'middle', class: 'ts-tick' }, String(s))
        );
      }
    }
    gridGroup.appendChild(
      el('text', { x: xOf(0), y: PAD.top + PLOT_H + 15, 'text-anchor': 'middle', class: 'ts-tick' }, '0')
    );

    for (let t = 0; t <= 600; t += 100) {
      const y = yOf(t);
      gridGroup.appendChild(
        el('line', { x1: PAD.left, y1: y, x2: PAD.left + PLOT_W, y2: y, stroke: '#152938', 'stroke-width': 1 })
      );
      gridGroup.appendChild(
        el('text', { x: PAD.left - 8, y: y + 3.5, 'text-anchor': 'end', class: 'ts-tick' }, String(t))
      );
    }

    // Axis titles
    gridGroup.appendChild(
      el(
        'text',
        { x: PAD.left + PLOT_W / 2, y: H - 6, 'text-anchor': 'middle', class: 'ts-axis-label' },
        'Specific Entropy s  [kJ / (kg·K)]'
      )
    );
    gridGroup.appendChild(
      el(
        'text',
        {
          x: 15,
          y: PAD.top + PLOT_H / 2,
          'text-anchor': 'middle',
          transform: `rotate(-90 15 ${PAD.top + PLOT_H / 2})`,
          class: 'ts-axis-label',
        },
        'Temperature T  [°C]'
      )
    );
    this.svg.appendChild(gridGroup);

    // Saturation dome from CoolProp HEOS::Water
    const dome = this.tables.saturationDome;
    const liquidPts = dome.map((row) => [row[4], row[0]]);
    const vaporPts = [...dome].reverse().map((row) => [row[5], row[0]]);
    const domeLoop = [...liquidPts, ...vaporPts];

    const domeGroup = el('g', { class: 'ts-dome' });
    domeGroup.appendChild(
      el('path', {
        d: `${ptsToPath(domeLoop)} Z`,
        fill: 'url(#domeGrad)',
        stroke: '#589ec2',
        'stroke-width': 1.5,
        'stroke-linejoin': 'round',
      })
    );

    const cp = this.tables.metadata.criticalPoint;
    const cpx = xOf(cp.s_kJ_kgK);
    const cpy = yOf(cp.T_C);
    domeGroup.appendChild(el('circle', { cx: cpx, cy: cpy, r: 3, fill: '#9fd8f5' }));
    domeGroup.appendChild(
      el('text', { x: cpx, y: cpy - 8, 'text-anchor': 'middle', class: 'ts-annot' }, `CP ${cp.T_C.toFixed(0)}°C`)
    );
    domeGroup.appendChild(
      el('text', { x: xOf(4.45), y: yOf(145), 'text-anchor': 'middle', class: 'ts-region' }, 'Two-Phase Dome')
    );
    domeGroup.appendChild(
      el('text', { x: xOf(7.7), y: yOf(575), 'text-anchor': 'middle', class: 'ts-region' }, 'Superheated')
    );
    this.svg.appendChild(domeGroup);

    // Dynamic cycle layer
    this.dynamicLayer = el('g', { class: 'ts-dynamic' });
    this.svg.appendChild(this.dynamicLayer);
  }

  setShowIdealOverlay(show) {
    this.showIdealOverlay = Boolean(show);
  }

  setActiveStep(stepId) {
    this.activeStep = stepId || 'all';
  }

  render(comparison) {
    this.dynamicLayer.innerHTML = '';
    const { actual, ideal, paths, idealPaths } = comparison;
    const step = this.activeStep;

    const showIdeal = this.showIdealOverlay && !actual.isIdeal;

    // 1. Optional Ideal Baseline overlay (dashed cyan)
    if (showIdeal) {
      const idealGroup = el('g', { class: 'ts-ideal-overlay' });
      const drawIdeal = (pts) =>
        idealGroup.appendChild(
          el('path', {
            d: ptsToPath(pts),
            fill: 'none',
            stroke: '#6ad8c5',
            'stroke-width': 1.6,
            'stroke-dasharray': '5 4',
            opacity: 0.72,
          })
        );
      drawIdeal(idealPaths.pumpIdeal);
      drawIdeal(idealPaths.boilerIsobar);
      drawIdeal(idealPaths.turbineIdeal);
      drawIdeal(idealPaths.condenserIsobar);

      // Ideal state 4s marker
      const st4s = actual.states['4s'];
      const x4s = xOf(st4s.s);
      const y4s = yOf(st4s.T_C);
      idealGroup.appendChild(
        el('circle', { cx: x4s, cy: y4s, r: 4, fill: '#0b1822', stroke: '#6ad8c5', 'stroke-width': 1.8 })
      );
      idealGroup.appendChild(
        el('text', { x: x4s - 8, y: y4s + 15, 'text-anchor': 'middle', class: 'ts-ideal-tag' }, '4s')
      );
      this.dynamicLayer.appendChild(idealGroup);
    }

    // 2. Active cycle legs
    const legStyle = (legId, color, dashed = false) => {
      const isHighlighted = step === 'all' || step === legId;
      return {
        fill: 'none',
        stroke: color,
        'stroke-width': step === legId ? 3.8 : isHighlighted ? 2.5 : 1.5,
        opacity: isHighlighted ? 1 : 0.32,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        ...(dashed ? { 'stroke-dasharray': '3 3' } : {}),
      };
    };

    // 1 -> 2 Pump
    this.dynamicLayer.appendChild(
      el('path', { d: ptsToPath(paths.pumpActual), ...legStyle('1-2', '#a892ff') })
    );
    // 2 -> 3 Boiler calculated isobar
    this.dynamicLayer.appendChild(
      el('path', { d: ptsToPath(paths.boilerIsobar), ...legStyle('2-3', '#ff9642') })
    );
    // 3 -> 4 Turbine expansion (vertical if ideal, irreversible sloped if real)
    this.dynamicLayer.appendChild(
      el('path', {
        d: ptsToPath(paths.turbineActual),
        ...legStyle('3-4', '#ffd166', false),
      })
    );
    // 4 -> 1 Condenser calculated isobar
    this.dynamicLayer.appendChild(
      el('path', { d: ptsToPath(paths.condenserIsobar), ...legStyle('4-1', '#3cb7f5') })
    );

    // 3. State point badges (1, 2, 3, 4) with clean anti-collision offsets
    const st1 = actual.states['1'];
    const st2 = actual.states['2'];
    const st3 = actual.states['3'];
    const st4 = actual.states['4'];

    const markers = [
      { id: '1', s: st1.s, t: st1.T_C, color: '#3cb7f5', dx: -16, dy: 14 },
      { id: '2', s: st2.s, t: st2.T_C, color: '#a892ff', dx: -16, dy: -16 },
      { id: '3', s: st3.s, t: st3.T_C, color: '#ff9642', dx: 15, dy: -11 },
      { id: '4', s: st4.s, t: st4.T_C, color: '#ffd166', dx: 16, dy: 14 },
    ];

    for (const m of markers) {
      const cx = xOf(m.s);
      const cy = yOf(m.t);
      const lx = Math.max(PAD.left + 12, Math.min(PAD.left + PLOT_W - 12, cx + m.dx));
      const ly = Math.max(PAD.top + 12, Math.min(PAD.top + PLOT_H - 12, cy + m.dy));

      // Tiny leader line from dot to badge
      this.dynamicLayer.appendChild(
        el('line', { x1: cx, y1: cy, x2: lx, y2: ly, stroke: m.color, 'stroke-width': 1, opacity: 0.65 })
      );
      this.dynamicLayer.appendChild(
        el('circle', { cx, cy, r: 4.2, fill: m.color, stroke: '#07111a', 'stroke-width': 1.5 })
      );
      this.dynamicLayer.appendChild(
        el('circle', { cx: lx, cy: ly, r: 8.5, fill: '#0b1822', stroke: m.color, 'stroke-width': 1.6 })
      );
      this.dynamicLayer.appendChild(
        el('text', { x: lx, y: ly + 3.5, 'text-anchor': 'middle', class: 'ts-badge-num' }, m.id)
      );
    }

    // Update accessible title & figcaption
    const modeDesc = actual.isIdeal
      ? 'Ideal Rankine cycle'
      : `Real Rankine cycle (η_t=${(actual.inputs.etaTurbine * 100).toFixed(0)}%, η_p=${(actual.inputs.etaPump * 100).toFixed(0)}%) compared against dashed ideal baseline`;
    const x4Summary =
      st4.x !== null ? `two-phase exhaust quality x₄ = ${st4.x.toFixed(3)}` : `superheated exhaust at ${st4.T_C.toFixed(1)} °C`;
    const summary = `${modeDesc} at ${actual.inputs.pBoilerMPa.toFixed(1)} MPa / ${actual.inputs.tInletC.toFixed(0)} °C / ${actual.inputs.pCondKPa.toFixed(1)} kPa: thermal efficiency ${(actual.metrics.eta_th * 100).toFixed(2)}%, ${x4Summary}.`;
    this.titleNode.textContent = summary;
    if (this.caption) {
      this.caption.textContent =
        actual.isIdeal
          ? 'Saturation dome and boiler/condenser isobars are calculated from CoolProp HEOS::Water. Pump (1→2) and turbine (3→4) are vertical isentropic lines.'
          : 'Isobars and dome are CoolProp HEOS::Water property paths. Solid sloped 1→2 and 3→4 connect exact irreversible endpoints; dashed cyan shows ideal isentropic reference (2s, 4s).';
    }
  }
}
