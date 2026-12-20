import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadVerifiedBundle } from './evidence.js';

const $ = (id) => document.getElementById(id);
const app = $('app');
const canvas = $('model');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 25);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxDistance = 8.0;
controls.minDistance = 0.25;

// Visual-only studio lights (explicitly distinct from VTK/CAD geometric optics)
scene.add(new THREE.HemisphereLight(0xd8eef5, 0x162430, 1.55));
const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
keyLight.position.set(1.8, 2.4, 2.6);
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x88d4e0, 0.9);
rimLight.position.set(-1.6, 1.3, -2.0);
scene.add(rimLight);

const grid = new THREE.GridHelper(3.0, 30, 0x264454, 0x14242f);
grid.position.set(0.6, -0.002, 0);
scene.add(grid);

const raysGroup = new THREE.Group();
scene.add(raysGroup);

const CAMERA_PRESETS = {
  hero: { pos: [2.25, 1.15, 2.28], target: [0.60, 0.75, 0.0] },
  side: { pos: [2.65, 0.75, 0.02], target: [0.60, 0.75, 0.02] },
  interior: { pos: [0.15, 0.95, -2.15], target: [0.60, 0.72, 0.0] },
  front: { pos: [0.60, 0.75, 2.85], target: [0.60, 0.75, 0.0] },
};

let shadeSpec = null;
let lightSpec = null;
let results = null;
let footprints = null;
const nodes = new Map();
const sweepIndex = new Map();

let thetaDeg = 25;
let alphaDeg = 45;
let gammaDeg = 0;
let activeEdge = null; // null | 'night' | 'behind' | 'grazing'
let activeView = 'hero';
let showRays3D = true;

const SLAT_ZS = [270, 350, 430, 510, 590, 670, 750, 830, 910, 990, 1070, 1150, 1230];
const PIVOT_Y = -98;
const CHORD = 60;
const THICK = 4;
const PITCH = 80;

function setCameraPreset(name) {
  const preset = CAMERA_PRESETS[name];
  if (!preset) return;
  activeView = name;
  controls.enableDamping = false;
  controls.update();
  camera.position.set(...preset.pos);
  controls.target.set(...preset.target);
  controls.update();
  controls.enableDamping = true;
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.view === name));
  });
  app.dataset.view = name;
}

function classifySun(alpha, gamma) {
  if (alpha < 0) {
    return { status: 'night', incident: false, reason: 'Solar elevation α < 0° (below horizon); excluded from incident-beam ratios.' };
  }
  if (Math.abs(gamma) > 90 + 1e-6) {
    return { status: 'behind_window', incident: false, reason: 'Relative azimuth |γ| > 90° (sun behind window plane); excluded from incident-beam ratios.' };
  }
  if (Math.abs(90 - alpha) <= 1e-6 || Math.abs(90 - Math.abs(gamma)) <= 1e-6) {
    return { status: 'grazing', incident: false, reason: 'Grazing singularity (cos α = 0 or cos γ = 0, zero normal flux); excluded from incident-beam ratios.' };
  }
  const a = alpha * Math.PI / 180;
  const g = gamma * Math.PI / 180;
  const ap = Math.atan2(Math.sin(a), Math.cos(a) * Math.cos(g));
  const sx = Math.cos(a) * Math.sin(g);
  const sy = -Math.cos(a) * Math.cos(g);
  const sz = Math.sin(a);
  return {
    status: 'incident',
    incident: true,
    profileRad: ap,
    profileDeg: ap * 180 / Math.PI,
    sunVec: [sx, sy, sz],
  };
}

function periodicAnalytic(alpha, theta, gamma) {
  const inc = classifySun(alpha, gamma);
  if (!inc.incident) return { ...inc, blocked: null, passing: null };
  const th = theta * Math.PI / 180;
  const ap = inc.profileRad;
  const num = CHORD * Math.abs(Math.sin(ap - th)) + THICK * Math.abs(Math.cos(ap - th));
  const blocked = Math.min(1, num / (PITCH * Math.cos(ap)));
  return { ...inc, blocked, passing: 1 - blocked };
}

function applyKinematics(theta) {
  if (!shadeSpec) return;
  const rad = THREE.MathUtils.degToRad(theta);
  const py = shadeSpec.motion.pivot_y_mm / 1000;
  const cr = shadeSpec.motion.crank_length_mm / 1000;
  const couplerY = -cr * Math.sin(rad);
  const couplerZ = -(py + cr * Math.cos(rad) - cr);
  for (const part of shadeSpec.parts) {
    const mesh = nodes.get(part.id);
    if (!mesh) continue;
    if (part.role === 'rotor' || part.role === 'washer') {
      mesh.position.set(0, part.axis_z_mm / 1000, -py);
      mesh.rotation.set(-rad, 0, 0);
    } else if (part.role === 'coupler' || part.role === 'handle') {
      mesh.position.set(0, couplerY, couplerZ);
      mesh.rotation.set(0, 0, 0);
    } else {
      mesh.position.set(0, 0, 0);
      mesh.rotation.set(0, 0, 0);
    }
  }
}

// Narrow 2D ray-vs-box/OBB intersection for the live Y-Z cross-section diagram
function rayHitsOBB2D(oy, oz, dy, dz, cy, cz, halfC, halfT, thetaRad) {
  const uy = Math.cos(thetaRad);
  const uz = -Math.sin(thetaRad);
  const ny = Math.sin(thetaRad);
  const nz = Math.cos(thetaRad);
  const ry = oy - cy;
  const rz = oz - cz;
  const ou = ry * uy + rz * uz;
  const on = ry * ny + rz * nz;
  const du = dy * uy + dz * uz;
  const dn = dy * ny + dz * nz;
  let tMin = 0;
  let tMax = 1e9;
  const clip = (o, d, half) => {
    if (Math.abs(d) < 1e-12) return Math.abs(o) <= half;
    let t1 = (-half - o) / d;
    let t2 = (half - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    return tMax >= tMin;
  };
  if (!clip(ou, du, halfC) || !clip(on, dn, halfT)) return null;
  return tMin >= 0 ? tMin : (tMax >= 0 ? tMax : null);
}

function rayHitsAABB2D(oy, oz, dy, dz, y0, y1, z0, z1) {
  let tMin = 0;
  let tMax = 1e9;
  const clip = (o, d, lo, hi) => {
    if (Math.abs(d) < 1e-12) return o >= lo && o <= hi;
    let t1 = (lo - o) / d;
    let t2 = (hi - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    return tMax >= tMin;
  };
  if (!clip(oy, dy, y0, y1) || !clip(oz, dz, z0, z1)) return null;
  return tMin >= 0 ? tMin : null;
}

function renderSectionSVG(alpha, theta, gamma) {
  const svg = $('section-svg');
  // Map CAD Y in [-175, +65] -> X in [26, 338], Z in [150, 1410] -> Y in [302, 16]
  const mapY = (y) => 26 + ((y + 175) / 240) * 312;
  const mapZ = (z) => 302 - ((z - 150) / 1260) * 286;

  const inc = classifySun(alpha, gamma);
  const thRad = theta * Math.PI / 180;
  const parts = [];

  // Subtle background & axis labels
  parts.push(`<line x1="${mapY(-12).toFixed(1)}" y1="14" x2="${mapY(-12).toFixed(1)}" y2="306" stroke="#234857" stroke-dasharray="3 3" />`);
  parts.push(`<text x="14" y="314" fill="#7c9aa8" font-size="9" font-family="ui-monospace,monospace">−Y Outdoor</text>`);
  parts.push(`<text x="278" y="314" fill="#7c9aa8" font-size="9" font-family="ui-monospace,monospace">+Y Indoor</text>`);

  // Frame head/sill rails & glazing envelope
  const rect = (y0, y1, z0, z1, fill, stroke, op = 1) => {
    const x = mapY(y0);
    const w = mapY(y1) - x;
    const y = mapZ(z1);
    const h = mapZ(z0) - y;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${fill}" stroke="${stroke}" fill-opacity="${op}" stroke-width="0.9" />`;
  };
  // Upper & lower rails + vent bands + upper canopy
  parts.push(rect(-50, 35, 1280, 1320, '#2a3d4a', '#6d8d9e'));
  parts.push(rect(-50, 35, 180, 220, '#2a3d4a', '#6d8d9e'));
  parts.push(rect(-50, 50, 1320, 1400, '#1c2c38', '#4d6b7c'));
  parts.push(rect(-75, -50, 1370, 1378, '#3d5666', '#88adc0')); // upper vent canopy
  // Glazing outer & inner panes
  parts.push(rect(-12, -6, 220, 1280, '#44b8cc', '#76e0f0', 0.35));
  parts.push(rect(6, 12, 220, 1280, '#44b8cc', '#76e0f0', 0.28));

  // Direct rays traced from outer glass plane Y=-12 toward sun direction in Y-Z plane
  if (inc.incident) {
    const ap = inc.profileRad;
    const ry = -Math.cos(ap); // toward sun (-Y)
    const rz = Math.sin(ap);  // toward sun (+Z)
    const nRays = 28;
    const staticBoxes = [
      [-50, 35, 1280, 1400],
      [-75, -50, 1370, 1378],
      [-50, 35, 160, 220],
    ];
    for (let i = 0; i < nRays; i++) {
      const z0 = 220 + ((i + 0.5) / nRays) * 1060;
      const y0 = -12;
      let hitSlatT = Infinity;
      for (const sz of SLAT_ZS) {
        const t = rayHitsOBB2D(y0, z0, ry, rz, PIVOT_Y, sz, CHORD / 2, THICK / 2, thRad);
        if (t !== null && t < hitSlatT) hitSlatT = t;
      }
      let hitFrameT = Infinity;
      for (const b of staticBoxes) {
        const t = rayHitsAABB2D(y0, z0, ry, rz, b[0], b[1], b[2], b[3]);
        if (t !== null && t < hitFrameT) hitFrameT = t;
      }
      const rayLen = 190;
      const yStart = y0 + ry * rayLen;
      const zStart = z0 + rz * rayLen;
      const hitT = Math.min(hitSlatT, hitFrameT);
      if (Number.isFinite(hitT)) {
        const yh = y0 + ry * hitT;
        const zh = z0 + rz * hitT;
        const col = hitSlatT <= hitFrameT ? '#f2a65a' : '#7f9bb0';
        parts.push(`<line x1="${mapY(yStart).toFixed(1)}" y1="${mapZ(zStart).toFixed(1)}" x2="${mapY(yh).toFixed(1)}" y2="${mapZ(zh).toFixed(1)}" stroke="${col}" stroke-width="1.1" stroke-opacity="0.72" />`);
        parts.push(`<circle cx="${mapY(yh).toFixed(1)}" cy="${mapZ(zh).toFixed(1)}" r="1.8" fill="${col}" />`);
      } else {
        // Passing ray reaches outer glass and continues into room
        const yIn = 52;
        const zIn = z0 - (yIn - y0) * Math.tan(ap);
        parts.push(`<line x1="${mapY(yStart).toFixed(1)}" y1="${mapZ(zStart).toFixed(1)}" x2="${mapY(yIn).toFixed(1)}" y2="${mapZ(zIn).toFixed(1)}" stroke="#66dfd0" stroke-width="1.2" stroke-opacity="0.78" />`);
      }
    }
  } else {
    parts.push(`<text x="48" y="160" fill="#b7c8ff" font-size="11.5" font-weight="600">${inc.status.toUpperCase()}: No incident direct beam</text>`);
  }

  // 13 rotated rectangular slats drawn on top of rays
  const uy = Math.cos(thRad);
  const uz = -Math.sin(thRad);
  const ny = Math.sin(thRad);
  const nz = Math.cos(thRad);
  for (const sz of SLAT_ZS) {
    const corners = [
      [-CHORD / 2, -THICK / 2],
      [CHORD / 2, -THICK / 2],
      [CHORD / 2, THICK / 2],
      [-CHORD / 2, THICK / 2],
    ].map(([u, n]) => {
      const py = PIVOT_Y + u * uy + n * ny;
      const pz = sz + u * uz + n * nz;
      return `${mapY(py).toFixed(1)},${mapZ(pz).toFixed(1)}`;
    }).join(' ');
    parts.push(`<polygon points="${corners}" fill="#e2944b" stroke="#ffd2a6" stroke-width="0.75" />`);
  }

  svg.innerHTML = parts.join('');
}

function renderChartSVG() {
  if (!results) return;
  const svg = $('chart-svg');
  const padL = 38;
  const padR = 14;
  const padT = 14;
  const padB = 28;
  const W = 420;
  const H = 230;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const mx = (a) => padL + (a / 85) * plotW;
  const my = (pct) => padT + (1 - pct / 100) * plotH;

  const normalRows = results.sweep_cases.filter((r) => r.sweep === 'normal');
  const colors = { 0: '#66dfd0', 25: '#f2a65a', 60: '#e87ea1' };
  const parts = [];

  // Grid lines
  for (const pct of [0, 25, 50, 75, 100]) {
    const y = my(pct);
    parts.push(`<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#1c303e" stroke-width="0.9" />`);
    parts.push(`<text x="${padL - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#829fae" font-size="9.5" font-family="ui-monospace,monospace">${pct}%</text>`);
  }
  for (const a of [0, 15, 30, 45, 60, 75, 85]) {
    const x = mx(a);
    parts.push(`<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${H - padB}" stroke="#172834" stroke-width="0.8" />`);
    parts.push(`<text x="${x.toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#829fae" font-size="9.5" font-family="ui-monospace,monospace">${a}°</text>`);
  }

  // No-slat window baseline (frame reveal + canopy)
  const baseRows = normalRows.filter((r) => r.theta_deg === 25);
  const basePts = baseRows.map((r) => `${mx(r.alpha_deg).toFixed(1)},${my(r.finite_window_slats_removed_blocked * 100).toFixed(1)}`).join(' ');
  parts.push(`<polyline fill="none" stroke="#7f9bb0" stroke-width="1.3" stroke-dasharray="2 3" points="${basePts}" />`);

  // Periodic (dashed) and Finite CAD Slats-Only (solid) curves for 0, 25, 60 deg
  for (const th of [0, 25, 60]) {
    const rows = normalRows.filter((r) => r.theta_deg === th);
    const col = colors[th];
    const perPts = rows.map((r) => `${mx(r.alpha_deg).toFixed(1)},${my(r.periodic_analytic_blocked * 100).toFixed(1)}`).join(' ');
    const finPts = rows.map((r) => `${mx(r.alpha_deg).toFixed(1)},${my(r.finite_slats_only_blocked * 100).toFixed(1)}`).join(' ');
    parts.push(`<polyline fill="none" stroke="${col}" stroke-width="1.3" stroke-dasharray="4 3" stroke-opacity="0.7" points="${perPts}" />`);
    parts.push(`<polyline fill="none" stroke="${col}" stroke-width="2.1" points="${finPts}" />`);
  }

  // Live crosshair if incident and normal azimuth (or profile angle projection)
  const inc = classifySun(alphaDeg, gammaDeg);
  if (inc.incident && inc.profileDeg <= 85) {
    const cx = mx(inc.profileDeg);
    parts.push(`<line x1="${cx.toFixed(1)}" y1="${padT}" x2="${cx.toFixed(1)}" y2="${H - padB}" stroke="#ffffff" stroke-opacity="0.35" stroke-dasharray="2 2" />`);
    const per = periodicAnalytic(alphaDeg, thetaDeg, gammaDeg);
    if (per.blocked !== null) {
      const cy = my(per.blocked * 100);
      parts.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.2" fill="#081017" stroke="#ffffff" stroke-width="1.8" />`);
    }
    const row = lookupSweepRow(thetaDeg, alphaDeg, gammaDeg);
    if (row && gammaDeg === 0) {
      const cyFin = my(row.finite_slats_only_blocked * 100);
      parts.push(`<circle cx="${mx(alphaDeg).toFixed(1)}" cy="${cyFin.toFixed(1)}" r="4.5" fill="${colors[thetaDeg] || '#66dfd0'}" stroke="#081017" stroke-width="1.4" />`);
    }
  }

  svg.innerHTML = parts.join('');
}

function renderFootprintCanvas(theta, alpha, gamma, inc) {
  const cnv = $('footprint-canvas');
  const ctx = cnv.getContext('2d');
  const staleEl = $('footprint-stale');
  const statusEl = $('footprint-status');

  ctx.fillStyle = '#0a131b';
  ctx.fillRect(0, 0, cnv.width, cnv.height);

  if (!inc.incident) {
    staleEl.hidden = false;
    staleEl.textContent = `${inc.status.toUpperCase()}: No incident direct beam on glazing aperture.`;
    statusEl.textContent = 'Non-incident';
    return null;
  }

  const key = `t${theta}_a${Math.round(alpha)}_g${Math.round(gamma)}`;
  const fp = footprints?.cases?.[key];
  if (!fp) {
    staleEl.hidden = false;
    staleEl.textContent = `Exact 2D CAD footprint precomputed at verified STEP poses (0°/25°/60°) and key sun angles (0°/15°/25°/45°/60°/75° normal, or 30°/45° oblique).`;
    statusEl.textContent = 'Precomputed footprint unavailable for this point';
    return null;
  }

  staleEl.hidden = true;
  statusEl.textContent = `Y=−12 mm · 54×53 CAD map · θ=${theta}° α=${alpha}° γ=${gamma}°`;
  const [nx, nz] = footprints.grid;
  const cw = cnv.width / nx;
  const ch = cnv.height / nz;
  const palette = {
    0: '#66dfd0', // passing
    1: '#f2a65a', // blocked by slat only
    2: '#5c7a8e', // blocked by frame/canopy only
    3: '#e76f51', // blocked by both
  };
  for (let row = 0; row < nz; row++) {
    const str = fp.rows[row];
    for (let col = 0; col < nx; col++) {
      ctx.fillStyle = palette[str[col]] || '#000';
      ctx.fillRect(col * cw, row * ch, Math.ceil(cw), Math.ceil(ch));
    }
  }
  return fp;
}

function updateRays3D(theta, alpha, gamma, inc, fp) {
  while (raysGroup.children.length > 0) {
    const obj = raysGroup.children.pop();
    obj.geometry?.dispose();
    obj.material?.dispose();
  }
  raysGroup.visible = showRays3D && inc.incident;
  if (!showRays3D || !inc.incident) return;

  const [sx, sy, sz] = inc.sunVec; // CAD vector toward sun
  // CAD [X,Y,Z] mm -> GLB [X, Z, -Y] / 1000 m
  const toGLB = (x, y, z) => new THREE.Vector3(x / 1000, z / 1000, -y / 1000);
  const sunDirGLB = new THREE.Vector3(sx, sz, -sy).normalize();

  const passPts = [];
  const blockPts = [];
  const nCols = 9;
  const nRows = 13;
  const thRad = theta * Math.PI / 180;
  const ap = inc.profileRad;

  for (let ic = 0; ic < nCols; ic++) {
    const fx = (ic + 0.5) / nCols;
    const xMm = 60 + fx * 1080;
    for (let ir = 0; ir < nRows; ir++) {
      const fz = (ir + 0.5) / nRows;
      const zMm = 220 + fz * 1060;
      const yMm = -12;

      let blocked = false;
      if (fp) {
        const [gnx, gnz] = footprints.grid;
        const col = Math.min(gnx - 1, Math.floor(fx * gnx));
        const row = Math.min(gnz - 1, gnz - 1 - Math.floor(fz * gnz));
        blocked = fp.rows[row][col] !== '0';
      } else {
        const ry = -Math.cos(ap);
        const rz = Math.sin(ap);
        for (const slz of SLAT_ZS) {
          if (rayHitsOBB2D(yMm, zMm, ry, rz, PIVOT_Y, slz, CHORD / 2, THICK / 2, thRad) !== null) {
            blocked = true;
            break;
          }
        }
      }

      const glassPt = toGLB(xMm, yMm, zMm);
      const startPt = glassPt.clone().addScaledVector(sunDirGLB, 0.72);
      if (blocked) {
        const stopPt = glassPt.clone().addScaledVector(sunDirGLB, 0.095);
        blockPts.push(startPt, stopPt);
      } else {
        const indoorPt = glassPt.clone().addScaledVector(sunDirGLB, -0.58);
        passPts.push(startPt, indoorPt);
      }
    }
  }

  if (passPts.length > 0) {
    const geom = new THREE.BufferGeometry().setFromPoints(passPts);
    const mat = new THREE.LineBasicMaterial({ color: 0x66dfd0, transparent: true, opacity: 0.72 });
    raysGroup.add(new THREE.LineSegments(geom, mat));
  }
  if (blockPts.length > 0) {
    const geom = new THREE.BufferGeometry().setFromPoints(blockPts);
    const mat = new THREE.LineBasicMaterial({ color: 0xf2a65a, transparent: true, opacity: 0.62 });
    raysGroup.add(new THREE.LineSegments(geom, mat));
  }
}

function lookupSweepRow(theta, alpha, gamma) {
  return sweepIndex.get(`${theta}|${alpha}|${gamma}`) || null;
}

const fmtPct = (v) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(2)}%`);

function renderAll() {
  if (!results) return;
  const effAlpha = activeEdge === 'night' ? -10 : activeEdge === 'grazing' ? 90 : alphaDeg;
  const effGamma = activeEdge === 'behind' ? 120 : gammaDeg;
  const inc = classifySun(effAlpha, effGamma);
  const per = periodicAnalytic(effAlpha, thetaDeg, effGamma);
  const row = inc.incident ? lookupSweepRow(thetaDeg, effAlpha, effGamma) : null;

  applyKinematics(thetaDeg);
  $('theta-slider').value = String(thetaDeg);
  $('theta-value').textContent = `${thetaDeg.toFixed(1)}° (−${thetaDeg.toFixed(1)}° about +X)`;
  $('alpha-slider').value = String(Math.max(0, Math.min(85, alphaDeg)));
  $('alpha-value').textContent = activeEdge ? `${effAlpha}° (${activeEdge})` : `${alphaDeg}°`;
  $('gamma-value').textContent = effGamma === 0 ? '0° Normal' : `${effGamma}° ${Math.abs(effGamma) > 90 ? 'Behind' : 'Oblique'}`;

  document.querySelectorAll('[data-theta]').forEach((b) =>
    b.setAttribute('aria-pressed', String(Number(b.dataset.theta) === thetaDeg)));
  document.querySelectorAll('[data-alpha]').forEach((b) =>
    b.setAttribute('aria-pressed', String(!activeEdge && Number(b.dataset.alpha) === alphaDeg)));
  document.querySelectorAll('[data-gamma]').forEach((b) =>
    b.setAttribute('aria-pressed', String(!activeEdge && Number(b.dataset.gamma) === gammaDeg)));
  document.querySelectorAll('[data-edge]').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.edge === activeEdge)));

  const pill = $('sync-pill');
  const nonIncBox = $('non-incident-banner');
  const metricTable = $('metric-table');

  if (!inc.incident) {
    pill.dataset.mode = 'non-incident';
    pill.textContent = `NON-INCIDENT · ${inc.status.toUpperCase()}`;
    $('profile-angle-tag').textContent = 'αp = n/a';
    nonIncBox.hidden = false;
    nonIncBox.textContent = inc.reason;
    metricTable.style.opacity = '0.45';
    for (const id of ['m-per-block', 'm-per-pass', 'm-slat-block', 'm-slat-pass', 'm-full-block', 'm-full-pass', 'm-noslat-block', 'm-noslat-pass', 'm-inc', 'm-edge-delta']) {
      $(id).textContent = 'n/a';
    }
    $('m-bypass-note').textContent = '';
    app.dataset.syncMode = 'non-incident';
  } else {
    nonIncBox.hidden = true;
    metricTable.style.opacity = '1';
    $('profile-angle-tag').textContent = `αp = ${inc.profileDeg.toFixed(1)}°`;
    $('m-per-block').textContent = fmtPct(per.blocked);
    $('m-per-pass').textContent = fmtPct(per.passing);

    if (row) {
      pill.dataset.mode = 'verified';
      pill.textContent = `VERIFIED CAD STEP + PERIODIC (θ=${thetaDeg}° α=${effAlpha}° γ=${effGamma}°)`;
      $('m-slat-block').textContent = fmtPct(row.finite_slats_only_blocked);
      $('m-slat-pass').textContent = fmtPct(row.finite_slats_only_passing);
      $('m-full-block').textContent = fmtPct(row.finite_full_window_blocked);
      $('m-full-pass').textContent = fmtPct(row.finite_full_window_passing);
      $('m-noslat-block').textContent = fmtPct(row.finite_window_slats_removed_blocked);
      $('m-noslat-pass').textContent = fmtPct(row.finite_window_slats_removed_passing);
      $('m-inc').textContent = `+${(row.incremental_slat_blocked_gross * 100).toFixed(2)} pp / ${(row.incremental_slat_blocked_conditional * 100).toFixed(2)}%`;
      const sign = row.finite_minus_periodic_slats_pp >= 0 ? '+' : '';
      $('m-edge-delta').textContent = `${sign}${row.finite_minus_periodic_slats_pp.toFixed(2)} pp`;
      $('m-bypass-note').textContent = row.top_slat_bypass_mm > 5 ? `(top bypass ${row.top_slat_bypass_mm} mm)` : '';
      app.dataset.syncMode = 'verified';
    } else {
      pill.dataset.mode = 'stale';
      pill.textContent = 'PERIODIC ANALYTIC LIVE · FINITE CAD STALE (snap to 0°/25°/60° STEP)';
      for (const id of ['m-slat-block', 'm-slat-pass', 'm-full-block', 'm-full-pass', 'm-noslat-block', 'm-noslat-pass', 'm-inc', 'm-edge-delta']) {
        $(id).textContent = 'stale';
      }
      $('m-bypass-note').textContent = '(run CLI for new pose)';
      app.dataset.syncMode = 'stale';
    }
  }

  app.dataset.theta = String(thetaDeg);
  app.dataset.alpha = String(effAlpha);
  app.dataset.gamma = String(effGamma);

  renderSectionSVG(effAlpha, thetaDeg, effGamma);
  renderChartSVG();
  const fp = renderFootprintCanvas(thetaDeg, effAlpha, effGamma, inc);
  updateRays3D(thetaDeg, effAlpha, effGamma, inc, fp);
}

function populateVerificationSummary() {
  const agg = results.agreement_summary;
  const conv = results.convergence;
  const neg = results.negative_and_edge_controls;
  const wrong25 = neg.wrong_sign_control.checks.find((c) => c.theta_deg === 25);
  const wrong60 = neg.wrong_sign_control.checks.find((c) => c.theta_deg === 60);
  const items = [
    `CAD STEP sign verified (−θ about +X): max matrix err ≤ ${results.cad_pose_sign_verification.poses['60'].max_step_matrix_error.toExponential(1)}`,
    `Periodic formula vs 2D rays: max ${agg.periodic_formula_vs_ray_2d_max_diff_pp} pp (tol ≤ ${agg.periodic_tolerance_pp} pp)`,
    `Interior CAD band vs periodic: max ${agg.interior_cad_band_vs_periodic_max_diff_pp} pp (${agg.interior_cad_band_cases_checked} cases, tol ≤ ${agg.interior_band_tolerance_pp} pp)`,
    `Finite CAD grid conv. [271×523 vs 541×1061]: ${conv.finite_3d_cad_grid.production_vs_finest_max_delta_pp} pp (tessellation Δ ${conv.tessellation_sensitivity.max_abs_delta_pp} pp)`,
    `Negative controls: no-slat ${neg.no_slat_control.blocked_pct}%, wrong-sign caught (+${wrong25.discrepancy_vs_cad_pp} / +${wrong60.discrepancy_vs_cad_pp} pp), ${neg.non_incident_edge_cases.length} non-incident cases excluded`,
  ];
  $('verif-list').innerHTML = items.map((s) => `<li>${s}</li>`).join('');
  $('denom-line').textContent = `Denominator: ${results.denominator.width_mm} × ${results.denominator.height_mm} mm (${results.denominator.gross_area_m2} m²) @ Y=${results.denominator.aperture_plane_y_mm} mm · ${results.denominator.sweep_rays_per_case.toLocaleString()} VTK rays`;
}

async function init() {
  try {
    const bundle = await loadVerifiedBundle();
    lightSpec = bundle.lightSpec;
    shadeSpec = bundle.shadeSpec;
    results = bundle.results;
    footprints = bundle.footprints;

    for (const row of results.sweep_cases) {
      sweepIndex.set(`${row.theta_deg}|${row.alpha_deg}|${row.gamma_deg}`, row);
    }

    const model = await new GLTFLoader().parseAsync(bundle.glbBytes, '');
    model.scene.traverse((entry) => {
      if (entry.isMesh) {
        const pid = entry.userData.part_id;
        if (entry.userData.role === 'glass') {
          entry.material = new THREE.MeshPhysicalMaterial({
            color: 0x80d6e4,
            transparent: true,
            opacity: 0.2,
            roughness: 0.1,
            depthWrite: false,
          });
        }
        nodes.set(pid, entry);
      }
    });
    if (nodes.size !== 51) throw new Error(`Expected 51 frozen CAD meshes, got ${nodes.size}`);
    scene.add(model.scene);

    ['theta-slider', 'alpha-slider', 'rays-3d-toggle', 'reset-btn'].forEach((id) => { $(id).disabled = false; });
    document.querySelectorAll('[data-theta],[data-alpha],[data-gamma],[data-edge]').forEach((b) => { b.disabled = false; });

    populateVerificationSummary();
    setCameraPreset('hero');
    renderAll();

    app.dataset.components = String(nodes.size);
    app.dataset.state = 'ready';
    $('status').textContent = `Verified LW-LIGHT-001 (${results.sweep_cases.length} CAD/VTK cases · 51 frozen CAD parts · manifest SHA-256 matched)`;
  } catch (error) {
    app.dataset.state = 'error';
    const pill = $('sync-pill');
    pill.dataset.mode = 'error';
    pill.textContent = 'VERIFICATION FAILED';
    $('status').textContent = `Load failed: ${error.message}`;
  }
}

$('theta-slider').addEventListener('input', (e) => { thetaDeg = Number(e.target.value); renderAll(); });
$('alpha-slider').addEventListener('input', (e) => { activeEdge = null; alphaDeg = Number(e.target.value); renderAll(); });
$('rays-3d-toggle').addEventListener('change', (e) => { showRays3D = e.target.checked; renderAll(); });
$('reset-btn').addEventListener('click', () => {
  thetaDeg = 25; alphaDeg = 45; gammaDeg = 0; activeEdge = null; showRays3D = true;
  $('rays-3d-toggle').checked = true;
  setCameraPreset('hero');
  renderAll();
});

document.querySelectorAll('[data-theta]').forEach((btn) =>
  btn.addEventListener('click', () => { thetaDeg = Number(btn.dataset.theta); renderAll(); }));
document.querySelectorAll('[data-alpha]').forEach((btn) =>
  btn.addEventListener('click', () => { activeEdge = null; alphaDeg = Number(btn.dataset.alpha); renderAll(); }));
document.querySelectorAll('[data-gamma]').forEach((btn) =>
  btn.addEventListener('click', () => {
    activeEdge = null;
    gammaDeg = Number(btn.dataset.gamma);
    if (gammaDeg !== 0 && ![15, 30, 45, 60].includes(alphaDeg)) alphaDeg = 30;
    renderAll();
  }));
document.querySelectorAll('[data-edge]').forEach((btn) =>
  btn.addEventListener('click', () => { activeEdge = btn.dataset.edge; renderAll(); }));
document.querySelectorAll('[data-view]').forEach((btn) =>
  btn.addEventListener('click', () => setCameraPreset(btn.dataset.view)));

let w = 0;
let h = 0;
renderer.setAnimationLoop(() => {
  if (canvas.clientWidth !== w || canvas.clientHeight !== h) {
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    if (w > 0 && h > 0) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
  }
  controls.update();
  renderer.render(scene, camera);
});

window.__LW_LIGHT_001__ = {
  setScenario: ({ theta, alpha, gamma = 0, edge = null }) => {
    if (theta !== undefined) thetaDeg = theta;
    if (alpha !== undefined) alphaDeg = alpha;
    gammaDeg = gamma;
    activeEdge = edge;
    renderAll();
  },
  setCamera: (preset) => setCameraPreset(preset),
  state: () => ({
    state: app.dataset.state,
    syncMode: app.dataset.syncMode,
    components: nodes.size,
    thetaDeg,
    alphaDeg,
    gammaDeg,
    activeEdge,
    activeView,
    periodicBlockedText: $('m-per-block').textContent,
    finiteSlatsBlockedText: $('m-slat-block').textContent,
    finiteFullBlockedText: $('m-full-block').textContent,
    noSlatBlockedText: $('m-noslat-block').textContent,
    edgeDeltaText: $('m-edge-delta').textContent,
  }),
};

init();
