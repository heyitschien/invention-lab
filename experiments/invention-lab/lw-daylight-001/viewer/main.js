import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  loadVerifiedBundle,
  loadHourlyBundle,
  REQUIRED_EPHEMERIS_DATES,
  REQUIRED_SKY_CASES,
  REQUIRED_WINDOW_STATES,
} from './evidence.js';
import {
  buildJapandiLivingRoom,
  buildPhysicalShadowEnclosure,
  buildScientificBareRoom,
} from './japandi.js';
import {
  computeAnalyticalFootprint,
  compareFootprintToRadianceSensors,
  computeDirectionalLightPosition,
  DEFAULT_APERTURE_OPTICAL,
  DEFAULT_ROOM_BOUNDS_OPTICAL,
  ROOM_CENTER_THREEJS,
  sunVectorFromAltAz,
  verifyDirectionalLightAlignment,
} from './sunlight-math.js';
import {
  formatIlluminance,
  formatLength,
  formatRoomDimensions,
  formatSmallLength,
  illuminanceUnitLabel,
  LUX_PER_FOOTCANDLE,
  UNIT_SYSTEMS,
} from './units.js';
import { renderSunlightDiagram } from './sunlight-panel.js';
import { createSolarObservatory } from './solar-observatory.js';
import { SEVEN_LESSONS } from './lessons.js';
import { nextVerified, snapToVerified, jumpTargets, formatMinute, parseSoftViewParams, serializeViewState, shortcutAction, verifiedMinutesForDay } from './ux-state.js';

const $ = (id) => document.getElementById(id);
const app = $('app');
const canvas = $('scene-canvas');

// Scoped control selectors: NEVER match #app diagnostic data-* attributes
const SEL = Object.freeze({
  modeTabs: '.mode-tabs button[role="tab"]',
  camBtns: '.camera-bar button.cam-btn',
  unitBtns: 'button[data-units]',
  skyBtns: 'button[data-sky]',
  dateBtns: 'button[data-date]',
  stateBtns: 'button[data-state]',
  layerBtns: 'button[data-layer]',
  planeBtns: 'button[data-plane]',
  sunPresetBtns: 'button[data-sun-preset]',
  gapLabels: '.choice-meta[data-gap-mm]',
});

const SKY_TO_DATE_MINUTE = {
  la_equinox_noon_pst: { dateId: 'mar21', minutePst: 12 * 60 },
  la_winter_noon_pst: { dateId: 'dec21', minutePst: 12 * 60 },
};

// --- Color ramp for perceptually clear lux mapping (0 -> 2000+ lux, log-compressed) ---
const LUX_STOPS = [
  [0.0, new THREE.Color('#1a2d42')],
  [0.25, new THREE.Color('#246a73')],
  [0.5, new THREE.Color('#73a968')],
  [0.76, new THREE.Color('#e6b85c')],
  [1.0, new THREE.Color('#fff3c4')],
];

function luxToColor(lux) {
  const clamped = Math.max(0, Number(lux) || 0);
  const t = Math.min(1, Math.log1p(clamped / 45) / Math.log1p(2500 / 45));
  for (let i = 0; i < LUX_STOPS.length - 1; i += 1) {
    const [t0, c0] = LUX_STOPS[i];
    const [t1, c1] = LUX_STOPS[i + 1];
    if (t <= t1) {
      const f = (t - t0) / Math.max(1e-6, t1 - t0);
      return c0.clone().lerp(c1, f);
    }
  }
  return LUX_STOPS[LUX_STOPS.length - 1][1].clone();
}

// --- Three.js Renderer, Scene & Camera ---
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#e6dfd5');

const camera = new THREE.PerspectiveCamera(48, 1, 0.05, 100);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxDistance = 24;
controls.minDistance = 0.35;

// --- Architectural & Engineering Lighting (Visual-Only, Direction Grounded to Ladybug Vector) ---
const hemiLight = new THREE.HemisphereLight(0xf8f3eb, 0x7c6e5c, 1.02);
scene.add(hemiLight);

const SUN_LIGHT_DISTANCE_M = 10.0;
const sunLight = new THREE.DirectionalLight(0xfff1d6, 3.6);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 2.0;
sunLight.shadow.camera.far = 20.0;
sunLight.shadow.camera.left = -4.4;
sunLight.shadow.camera.right = 4.4;
sunLight.shadow.camera.top = 4.4;
sunLight.shadow.camera.bottom = -4.4;
sunLight.shadow.bias = -0.0003;
sunLight.shadow.normalBias = 0.008;
sunLight.target.position.set(...ROOM_CENTER_THREEJS);
scene.add(sunLight);
scene.add(sunLight.target);

const bounceFill = new THREE.DirectionalLight(0xf3e8d8, 0.48);
bounceFill.position.set(-2.5, 2.2, -3.5);
scene.add(bounceFill);

// --- Build Japandi Room + Bare Scientific Room ---
const japandi = buildJapandiLivingRoom();
scene.add(japandi.archShell);
scene.add(japandi.furnishings);

const sciRoom = buildScientificBareRoom();
sciRoom.group.visible = false;
scene.add(sciRoom.group);

// Watertight cutaway-independent shadow enclosure + opaque shutter (populated from room_geometry.json)
let shadowEnclosure = null;
let opaqueShutter = null;

// Visible 3D Solar Observatory instrument (populated from verified solar_ephemeris.json)
let solarObservatory = null;

// Engineering coordinate axes helper (Three.js [X, Z_up, -Y_in])
const engAxes = new THREE.AxesHelper(0.95);
engAxes.position.set(-0.6, 0.6, 0.0);
engAxes.visible = false;
scene.add(engAxes);

// --- Frozen 51-part CAD Window Mount Container ---
const windowMount = new THREE.Group();
windowMount.name = 'cad_living_window_mount';
scene.add(windowMount);

// --- Workplane 285-Sensor Heatmap & Clickable Nodes Group ---
const workplaneGroup = new THREE.Group();
workplaneGroup.name = 'scientific_workplane_overlay';
workplaneGroup.visible = false;
scene.add(workplaneGroup);

// --- 3D Analytical Aperture Footprint & Ray Paths Group ---
const analyticalGroup = new THREE.Group();
analyticalGroup.name = 'analytical_footprint_overlay';
analyticalGroup.visible = false;
scene.add(analyticalGroup);

const CAMERA_PRESETS = {
  living: { pos: [1.62, 1.56, -4.55], target: [-0.22, 0.88, -1.65] },
  window: { pos: [1.35, 1.46, 2.08], target: [0.0, 1.35, 0.0] },
  exterior: { pos: [2.55, 1.65, 3.25], target: [0.0, 1.22, -0.2] },
  plan: { pos: [2.75, 3.45, -5.45], target: [0.0, 0.92, -1.85] },
  observatory: { pos: [8.9, 7.3, 8.7], target: [0.0, 2.25, -2.0] },
};

// --- Application State (canonical SI + single canonical solar state) ---
let bundle = null;
let cadNodes = new Map();
let originalCadMaterials = new Map();
let heatmapMesh = null;
let sensorPointsMesh = null;
let sensorMetaList = [];
let slatsRemovedHiddenSet = new Set();
let lastInspectedSensorIdx = null;
let lastFootprint = null;
let lastSunAlignment = null;
let playbackTimerId = null;
let fatalErrorActive = false;

const state = {
  mode: 'architectural',
  dateId: 'mar21', // 'mar21' | 'jun21' | 'dec21'
  minutePst: 12 * 60, // discrete 5-minute Ladybug sample in [0..1435]
  sky: 'la_equinox_noon_pst', // mirrors verified noon sky when matched, else last verified sky for reference
  windowState: 'nominal_025',
  layer: 'standard_total',
  camera: 'living',
  unitSystem: 'metric', // 'metric' | 'us' (display-only; SI canonical)
  planeMode: 'floor', // 'floor' (0.00 m) | 'workplane' (0.80 m)
  solarPathOn: false,
  lampOn: true,
  sunShadowsOn: true,
  directOnlyVisual: false,
  opaqueWindowOn: false,
  analyticalOverlayOn: false,
  archOverlayOn: false,
  exploded: false,
  axesOn: true,
  freeAngleDeg: null, // non-null when Engineering slider moves off verified poses
  customSolar: null, // null when ephemeris active; { altitudeDeg, azimuthDeg } during manual exploration
};
const DEFAULT_VIEW = { ...state };

// Neutral diffuse materials matching Radiance simulation assumptions for Scientific mode
const SCI_MAT_FRAME = new THREE.MeshStandardMaterial({ color: 0x7b7b7b, roughness: 1.0, metalness: 0.0 });
const SCI_MAT_SLAT = new THREE.MeshStandardMaterial({ color: 0xbcbcbc, roughness: 1.0, metalness: 0.0 });
const SCI_MAT_GLASS = new THREE.MeshStandardMaterial({
  color: 0xdbe9ef,
  transparent: true,
  opacity: 0.24,
  roughness: 0.15,
  metalness: 0.0,
});

function getRoomBoundsOptical() {
  return bundle?.roomGeometry?.room_bounds_optical_m ?? DEFAULT_ROOM_BOUNDS_OPTICAL;
}

function getApertureOptical() {
  return bundle?.roomGeometry?.window_mount?.glazing_aperture_optical_m ?? DEFAULT_APERTURE_OPTICAL;
}

function getWorkplaneZM() {
  return bundle?.roomGeometry?.sensor_grid?.z_optical_m ?? 0.8;
}

function getActivePlaneZM() {
  return state.planeMode === 'workplane' ? getWorkplaneZM() : 0.0;
}

function snapMinutePst(rawMin) {
  const clamped = Math.max(0, Math.min(1435, Math.round(Number(rawMin) / 5) * 5));
  return clamped;
}

function getActiveEphemerisDay() {
  return bundle?.ephemeris?.dates?.[state.dateId] ?? null;
}

function getActiveEphemerisSample() {
  const day = getActiveEphemerisDay();
  if (!day) return null;
  const idx = Math.floor(snapMinutePst(state.minutePst) / 5);
  return day.samples[idx] ?? null;
}

/**
 * Single authoritative solar state consumed identically by:
 * - Visible 3D sun marker & solar path observatory
 * - Three.js directional sunlight & shadow map
 * - 1:1 analytical SVG diagram & 3D footprint overlay
 * - Radiance scientific matching & telemetry lockout
 */
function getActiveSolarSpec() {
  if (state.customSolar) {
    const { altitudeDeg, azimuthDeg } = state.customSolar;
    const vec = sunVectorFromAltAz(altitudeDeg, azimuthDeg);
    const aboveHorizon = altitudeDeg > 0;
    const southIncident = aboveHorizon && vec[1] < -1e-6;
    return {
      source: 'custom',
      isVerifiedRadiance: false,
      verifiedRadianceSkyId: null,
      dateId: state.dateId,
      dateLabel: 'Custom Idealized Angle',
      minutePst: null,
      timePst: 'Custom',
      altitudeDeg,
      azimuthDeg,
      sunVectorOptical: vec,
      aboveHorizon,
      southIncident,
    };
  }

  const day = getActiveEphemerisDay();
  const sample = getActiveEphemerisSample();
  if (day && sample) {
    const verifiedSkyId = sample.verified_radiance_sky_id ?? null;
    // Use exact committed Radiance sun vector on verified noon nodes (0.000000 deg match)
    const committedSun = verifiedSkyId ? bundle.results.sky_cases[verifiedSkyId].sun : null;
    return {
      source: 'ephemeris',
      isVerifiedRadiance: verifiedSkyId !== null,
      verifiedRadianceSkyId: verifiedSkyId,
      dateId: day.date_id,
      dateLabel: day.label,
      minutePst: sample.minute_pst,
      timePst: sample.time_pst,
      altitudeDeg: committedSun ? committedSun.altitude_deg : sample.altitude_deg,
      azimuthDeg: committedSun ? committedSun.azimuth_deg : sample.azimuth_deg,
      sunVectorOptical: committedSun ? committedSun.sun_vector_toward_sun : sample.sun_vector_toward_sun,
      aboveHorizon: sample.above_horizon,
      southIncident: sample.south_incident,
    };
  }

  const fallbackVec = sunVectorFromAltAz(56.5119, 180.0165);
  return {
    source: 'fallback',
    isVerifiedRadiance: false,
    verifiedRadianceSkyId: null,
    dateId: 'mar21',
    dateLabel: 'Vernal Equinox (Mar 21)',
    minutePst: 720,
    timePst: '12:00',
    altitudeDeg: 56.5119,
    azimuthDeg: 180.0165,
    sunVectorOptical: fallbackVec,
    aboveHorizon: true,
    southIncident: true,
  };
}

function showFatalError(title, message) {
  fatalErrorActive = true;
  stopPlayback();
  $('error-title').textContent = title;
  $('error-message').textContent = message;
  $('error-banner').hidden = false;
  $('integrity-badge').textContent = 'Verification Failed';
  $('integrity-badge').className = 'pill pill-error';
  app.dataset.error = 'true';
  app.dataset.ready = 'error';
  app.dataset.matched = 'false';
  workplaneGroup.visible = false;
  analyticalGroup.visible = false;
  $('lux-legend').hidden = true;
  $('unmatched-banner').hidden = true;
  lastInspectedSensorIdx = null;
  $('metric-mean').textContent = 'Unavailable';
  $('metric-median').textContent = 'Unavailable';
  $('metric-max').textContent = 'Unavailable';
  $('metric-gt300').textContent = 'Unavailable';
  $('cmp-base-mean').textContent = '—';
  $('cmp-ratio').textContent = 'Verification failed';
  $('cmp-delta').textContent = '—';
  $('cmp-direct-share').textContent = '—';
  $('comparison-table-body').innerHTML = '<tr><td colspan="4">Unavailable — integrity verification failed.</td></tr>';
  $('sensor-readout').textContent = 'Unavailable — dataset or CAD verification failed.';
  const workspace = document.querySelector('.workspace');
  if (workspace) workspace.setAttribute('inert', '');
}

function stopPlayback() {
  if (playbackTimerId !== null) {
    clearInterval(playbackTimerId);
    playbackTimerId = null;
  }
  const btn = $('obs-btn-play');
  if (btn) {
    btn.setAttribute('aria-pressed', 'false');
    btn.textContent = '▶ Play';
  }
}

function togglePlayback() {
  if (fatalErrorActive) return;
  if (playbackTimerId !== null) {
    stopPlayback();
    return;
  }
  const day = getActiveEphemerisDay();
  if (!day) return;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const stepMin = reducedMotion ? 30 : 10;
  const intervalMs = reducedMotion ? 450 : 110;
  const startMin = Math.max(0, (day.first_above_horizon_minute_pst ?? 360) - 15);
  const endMin = Math.min(1435, (day.last_above_horizon_minute_pst ?? 1080) + 15);

  if (state.customSolar !== null || state.minutePst < startMin || state.minutePst >= endMin) {
    state.customSolar = null;
    state.minutePst = startMin;
  }

  const btn = $('obs-btn-play');
  if (btn) {
    btn.setAttribute('aria-pressed', 'true');
    btn.textContent = '❚❚ Pause';
  }
  if (isDataSnapActive()) {
    const first = snapToVerified(day, 0);
    if (state.minutePst >= (verifiedMinutesForDay(day).at(-1) ?? 0)) setMinutePst(first, { fromPlayback: true });
    playbackTimerId = setInterval(() => {
      const nextData = nextVerified(getActiveEphemerisDay(), state.minutePst);
      if (nextData === null) {
        stopPlayback();
        return;
      }
      setMinutePst(nextData, { fromPlayback: true });
    }, reducedMotion ? 1600 : 900);
    return;
  }
  playbackTimerId = setInterval(() => {
    const next = state.minutePst + stepMin;
    if (next > endMin) {
      stopPlayback();
      return;
    }
    setMinutePst(next, { fromPlayback: true });
  }, intervalMs);
}

function setCameraPreset(name) {
  if (fatalErrorActive) return;
  const preset = CAMERA_PRESETS[name];
  if (!preset) return;
  state.camera = name;
  controls.enableDamping = false;
  controls.update();
  camera.position.set(...preset.pos);
  controls.target.set(...preset.target);
  controls.update();
  controls.enableDamping = true;
  camera.updateMatrixWorld();

  // Hide visible ceilings in overhead plan view so room interior and sensor grid are clearly visible.
  // NOTE: shadowEnclosure remains active independently so physical occlusion is preserved in cutaway!
  const isPlan = name === 'plan';
  japandi.archCeiling.visible = !isPlan;
  japandi.archBeams.visible = !isPlan;
  japandi.archExtBack.visible = !isPlan;
  sciRoom.sciCeiling.visible = !isPlan;

  // Switching to Observatory camera automatically surfaces the 3D Solar Path instrument
  if (name === 'observatory' && !state.solarPathOn) {
    state.solarPathOn = true;
    syncDiagnosticToggleButtons();
    updateVisualSunlight();
  }

  document.querySelectorAll(SEL.camBtns).forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.cam === name));
  });
  app.dataset.cam = name;
  scheduleUrlWrite();
}

function isMatchedScientificConfig() {
  if (fatalErrorActive || !bundle) return false;
  if (state.freeAngleDeg !== null) return false;
  if (state.customSolar !== null) return false;
  if (state.opaqueWindowOn) return false;
  const solar = getActiveSolarSpec();
  if (!solar.isVerifiedRadiance || !solar.verifiedRadianceSkyId) return false;
  if (!REQUIRED_WINDOW_STATES.includes(state.windowState)) return false;
  return Boolean(bundle.results.sky_cases?.[solar.verifiedRadianceSkyId]?.states?.[state.windowState]);
}

function activeAngleForWindowState(winState) {
  if (winState === 'pose_000' || winState === 'slats_removed') return 0;
  if (winState === 'nominal_025') return 25;
  if (winState === 'pose_060') return 60;
  return null;
}

function applyCadWindowState() {
  if (!bundle || cadNodes.size === 0) return;
  const spec = bundle.shadeSpec;
  const hideSlats = state.freeAngleDeg === null && state.windowState === 'slats_removed';
  const thetaDeg = state.freeAngleDeg !== null ? state.freeAngleDeg : activeAngleForWindowState(state.windowState) ?? 25;
  const rad = THREE.MathUtils.degToRad(thetaDeg);
  const py = spec.motion.pivot_y_mm / 1000;
  const cr = spec.motion.crank_length_mm / 1000;
  const couplerY = -cr * Math.sin(rad);
  const couplerZ = -(py + cr * Math.cos(rad) - cr);
  const exploded = state.mode === 'engineering' && state.exploded;
  const isScientific = state.mode === 'scientific';

  for (const part of spec.parts) {
    const mesh = cadNodes.get(part.id);
    if (!mesh) continue;

    mesh.visible = !(hideSlats && slatsRemovedHiddenSet.has(part.id));

    if (isScientific) {
      if (part.role === 'glass' || part.role === 'gasket') mesh.material = SCI_MAT_GLASS;
      else if (part.role === 'rotor') mesh.material = SCI_MAT_SLAT;
      else mesh.material = SCI_MAT_FRAME;
    } else {
      const orig = originalCadMaterials.get(part.id);
      if (orig) mesh.material = orig;
    }

    if (part.role === 'rotor' || part.role === 'washer') {
      let x = 0;
      let y = part.axis_z_mm / 1000;
      let z = -py;
      if (exploded) {
        z += 0.14;
        if (part.role === 'washer') x += 0.18;
      }
      mesh.position.set(x, y, z);
      mesh.rotation.set(-rad, 0, 0);
    } else if (part.role === 'coupler' || part.role === 'handle') {
      let x = 0;
      let y = couplerY;
      let z = couplerZ;
      if (exploded) {
        z += 0.14;
        x += part.role === 'coupler' ? 0.1 : 0.24;
      }
      mesh.position.set(x, y, z);
      mesh.rotation.set(0, 0, 0);
    } else {
      let x = 0;
      let y = 0;
      let z = 0;
      if (exploded) {
        if (part.role === 'timber') z = -0.18;
        else if (part.role === 'glass' || part.role === 'gasket') z = -0.09;
        else if (part.role === 'vent') {
          z = -0.04;
          y = part.id.includes('lower') ? -0.1 : 0.1;
        } else if (part.id === 'shade.support_left') {
          x = -0.12;
          z = 0.07;
        } else if (part.id === 'shade.support_right') {
          x = 0.05;
          z = 0.07;
        } else if (part.role === 'stop') {
          x = 0.08;
          z = 0.07;
        } else if (part.role === 'mount') {
          x = part.side === 'left' ? -0.12 : 0.05;
          z = 0.17;
        }
      }
      mesh.position.set(x, y, z);
      mesh.rotation.set(0, 0, 0);
    }
  }
}

function updateVisualSunlight() {
  if (!bundle) return;
  const solar = getActiveSolarSpec();
  const targetArr = sunLight.target.position.toArray();
  const lightPos = computeDirectionalLightPosition(targetArr, solar.sunVectorOptical, SUN_LIGHT_DISTANCE_M);
  sunLight.position.set(lightPos[0], lightPos[1], lightPos[2]);
  sunLight.target.updateMatrixWorld();
  sunLight.updateMatrixWorld();

  lastSunAlignment = verifyDirectionalLightAlignment(
    sunLight.position.toArray(),
    sunLight.target.position.toArray(),
    solar.sunVectorOptical,
  );
  const srcLabel = solar.isVerifiedRadiance ? 'Ladybug ✓' : solar.source === 'ephemeris' ? 'Ladybug' : 'Custom';
  $('prov-sun-err').textContent = `${lastSunAlignment.angularErrorDeg.toFixed(4)}° (${srcLabel})`;

  const isArch = state.mode === 'architectural';
  const isSci = state.mode === 'scientific';
  const isEng = state.mode === 'engineering';

  if (shadowEnclosure) {
    shadowEnclosure.visible = !isEng;
  }
  if (opaqueShutter) {
    opaqueShutter.visible = !isEng && state.opaqueWindowOn;
  }

  // Update visible 3D Solar Observatory from the exact same solar state
  if (solarObservatory) {
    solarObservatory.update({
      visible: state.solarPathOn && !isEng,
      dateId: state.dateId,
      solarSpec: solar,
      isCustomSolar: state.customSolar !== null,
    });
  }

  // Below-horizon sun strictly disables direct sunlight everywhere (zero night sunlight leaks)
  const directSunEnabled = solar.aboveHorizon;
  const directIso = state.directOnlyVisual && !isEng;
  if (directIso) {
    sunLight.visible = directSunEnabled;
    sunLight.castShadow = true;
    sunLight.intensity = directSunEnabled ? 4.2 : 0.0;
    hemiLight.visible = false;
    bounceFill.visible = false;
    japandi.lampLight.visible = false;
    japandi.washiMat.emissiveIntensity = 0.0;
    scene.background = new THREE.Color('#1a1816');
  } else {
    hemiLight.visible = true;
    bounceFill.visible = true;
    sunLight.visible = directSunEnabled;
    sunLight.castShadow = isArch ? state.sunShadowsOn : true;
    sunLight.intensity = directSunEnabled ? (isSci ? 1.85 : 3.6) : 0.0;
    // Decorative fill dims subtly at night while remaining clearly visual-only
    hemiLight.intensity = !directSunEnabled && isArch ? 0.32 : isSci ? 1.35 : 1.02;
    bounceFill.intensity = !directSunEnabled && isArch ? 0.12 : isSci ? 0.32 : 0.48;
    const lampActive = isArch && state.lampOn;
    japandi.lampLight.visible = lampActive;
    japandi.washiMat.emissiveIntensity = lampActive ? 0.58 : 0.0;
    scene.background = new THREE.Color(
      !directSunEnabled && isArch ? '#262b36' : isArch ? '#e6dfd5' : isEng ? '#ebe8e2' : '#dfe4e8',
    );
  }

  app.dataset.directOnly = String(directIso);
  app.dataset.opaqueWindow = String(state.opaqueWindowOn);
  app.dataset.customSolar = String(state.customSolar !== null);
  app.dataset.aboveHorizon = String(solar.aboveHorizon);
  app.dataset.southIncident = String(solar.southIncident);
  app.dataset.solarPath = String(state.solarPathOn);
}

function updateObservatoryControlsUI() {
  if (fatalErrorActive || !bundle) return;
  const solar = getActiveSolarSpec();
  const day = getActiveEphemerisDay();

  document.querySelectorAll(SEL.dateBtns).forEach((btn) => {
    const active = state.customSolar === null && btn.dataset.date === state.dateId;
    btn.setAttribute('aria-pressed', String(active));
  });

  $('solar-time-slider').value = String(state.minutePst);
  $('solar-time-output').textContent = state.customSolar ? 'Custom' : `${solar.timePst} PST`;
  app.dataset.date = state.customSolar ? 'custom' : state.dateId;
  app.dataset.minutePst = state.customSolar ? 'custom' : String(state.minutePst);

  if (day) {
    $('obs-day-bounds').textContent =
      `Sunrise ${day.sunrise_pst} · Solar Noon ${day.solar_noon_pst} · Sunset ${day.sunset_pst} PST (no DST)`;
  }

  const box = $('obs-status-box');
  if (state.customSolar !== null) {
    box.dataset.kind = 'astronomy';
    box.textContent = `Custom Idealized Angle · α=${solar.altitudeDeg.toFixed(1)}°, ψ=${solar.azimuthDeg.toFixed(1)}° (Radiance Unavailable)`;
  } else if (!solar.aboveHorizon) {
    box.dataset.kind = 'night';
    box.textContent = `Night (Below Horizon) · ${day.short_label} ${solar.timePst} PST (α=${solar.altitudeDeg.toFixed(1)}°) — Astronomy Verified · Radiance Unavailable`;
  } else if (!solar.southIncident) {
    box.dataset.kind = 'north';
    box.textContent = `North-Side Sun · ${day.short_label} ${solar.timePst} PST (α=${solar.altitudeDeg.toFixed(1)}°, ψ=${solar.azimuthDeg.toFixed(1)}°) — 0 direct south-window entry · Radiance Unavailable`;
  } else if (solar.isVerifiedRadiance) {
    box.dataset.kind = 'verified';
    box.textContent = `${isHourlySky(solar.verifiedRadianceSkyId) ? 'Radiance · Hourly Pilot' : 'Verified Radiance Noon'} · ${day.short_label} ${solar.timePst} PST (α=${solar.altitudeDeg.toFixed(1)}°, ψ=${solar.azimuthDeg.toFixed(1)}°)`;
  } else {
    box.dataset.kind = 'astronomy';
    box.textContent = `Astronomy Verified · Radiance Unavailable · ${day.short_label} ${solar.timePst} PST (α=${solar.altitudeDeg.toFixed(1)}°, ψ=${solar.azimuthDeg.toFixed(1)}°)`;
  }
}

function rebuildAnalytical3DOverlay(footprint) {
  while (analyticalGroup.children.length > 0) {
    const child = analyticalGroup.children.pop();
    if (child.geometry) child.geometry.dispose();
    if (child.material) child.material.dispose();
  }

  const show3D = state.analyticalOverlayOn && state.mode !== 'engineering' && !state.opaqueWindowOn;
  analyticalGroup.visible = show3D;
  if (!show3D || !footprint || !footprint.entersSouthAperture) return;

  const yLift = 0.015;
  const corners = footprint.clippedCornersThreejs;
  if (corners.length >= 3) {
    const shapePts = [];
    for (let i = 1; i < corners.length - 1; i += 1) {
      shapePts.push(
        corners[0][0], corners[0][1] + yLift, corners[0][2],
        corners[i][0], corners[i][1] + yLift, corners[i][2],
        corners[i + 1][0], corners[i + 1][1] + yLift, corners[i + 1][2],
      );
    }
    const fillGeom = new THREE.BufferGeometry();
    fillGeom.setAttribute('position', new THREE.Float32BufferAttribute(shapePts, 3));
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0xe69f24,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fillMesh = new THREE.Mesh(fillGeom, fillMat);
    fillMesh.name = 'analytical_footprint_fill';
    analyticalGroup.add(fillMesh);

    const loopPts = corners.map(([x, y, z]) => new THREE.Vector3(x, y + yLift + 0.004, z));
    const outlineGeom = new THREE.BufferGeometry().setFromPoints(loopPts);
    const outlineMat = new THREE.LineBasicMaterial({ color: 0xb85d00 });
    const outline = new THREE.LineLoop(outlineGeom, outlineMat);
    outline.name = 'analytical_footprint_outline';
    analyticalGroup.add(outline);
  }

  const rayVerts = [];
  for (const seg of footprint.raySegmentsThreejs) {
    rayVerts.push(...seg.startThreejs, ...seg.endThreejs);
  }
  if (rayVerts.length) {
    const rayGeom = new THREE.BufferGeometry();
    rayGeom.setAttribute('position', new THREE.Float32BufferAttribute(rayVerts, 3));
    const rayMat = new THREE.LineBasicMaterial({
      color: 0xd4861e,
      transparent: true,
      opacity: 0.72,
    });
    const rayLines = new THREE.LineSegments(rayGeom, rayMat);
    rayLines.name = 'analytical_ray_guides';
    analyticalGroup.add(rayLines);
  }
}

function buildWorkplaneOverlay(roomGeometry) {
  const grid = roomGeometry.sensor_grid;
  const nx = grid.x_count;
  const ny = grid.y_count;
  sensorMetaList = grid.sensors;

  const positions = new Float32Array(nx * ny * 3);
  const colors = new Float32Array(nx * ny * 3);
  for (let i = 0; i < sensorMetaList.length; i += 1) {
    const [tx, ty, tz] = sensorMetaList[i].position_threejs_m;
    positions[i * 3] = tx;
    positions[i * 3 + 1] = ty;
    positions[i * 3 + 2] = tz;
  }

  const indices = [];
  for (let iy = 0; iy < ny - 1; iy += 1) {
    for (let ix = 0; ix < nx - 1; ix += 1) {
      const a = iy * nx + ix;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  heatmapMesh = new THREE.Mesh(
    geom,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    }),
  );
  heatmapMesh.name = 'workplane_heatmap_mesh';
  workplaneGroup.add(heatmapMesh);

  const discGeom = new THREE.CylinderGeometry(0.028, 0.028, 0.008, 12);
  const discMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  sensorPointsMesh = new THREE.InstancedMesh(discGeom, discMat, sensorMetaList.length);
  sensorPointsMesh.name = 'workplane_sensor_nodes';
  const dummy = new THREE.Object3D();
  for (let i = 0; i < sensorMetaList.length; i += 1) {
    const [tx, ty, tz] = sensorMetaList[i].position_threejs_m;
    dummy.position.set(tx, ty + 0.008, tz);
    dummy.updateMatrix();
    sensorPointsMesh.setMatrixAt(i, dummy.matrix);
  }
  sensorPointsMesh.instanceMatrix.needsUpdate = true;
  workplaneGroup.add(sensorPointsMesh);
}

function getActiveLuxArray() {
  if (!isMatchedScientificConfig()) return null;
  const skyId = getActiveSolarSpec().verifiedRadianceSkyId;
  const st = bundle.results.sky_cases[skyId].states[state.windowState];
  if (state.layer === 'direct_only') return st.direct_only.sensor_lux;
  if (state.layer === 'standard_total') return st.standard_total.sensor_lux;
  const tot = st.standard_total.sensor_lux;
  const dir = st.direct_only.sensor_lux;
  return tot.map((v, idx) => Math.max(0, v - dir[idx]));
}

function updateSensorReadoutText(idx) {
  const unit = state.unitSystem;
  if (idx === null || !isMatchedScientificConfig() || !sensorMetaList[idx]) {
    $('sensor-readout').textContent = `Click or hover any workplane sensor to inspect exact ${illuminanceUnitLabel(unit)}.`;
    return;
  }
  const skyId = getActiveSolarSpec().verifiedRadianceSkyId;
  const meta = sensorMetaList[idx];
  const st = bundle.results.sky_cases[skyId].states[state.windowState];
  const tot = st.standard_total.sensor_lux[idx];
  const dir = st.direct_only.sensor_lux[idx];
  const diff = Math.max(0, tot - dir);
  const [rx, ry, rz] = meta.position_room_m;
  $('sensor-readout').textContent =
    `${meta.sensor_id} (X=${formatLength(rx, unit, { decimals: 2 })}, Y=${formatLength(ry, unit, { decimals: 2 })}, Z=${formatLength(rz, unit, { decimals: 2 })}): ` +
    `Total ${formatIlluminance(tot, unit)} · Direct ${formatIlluminance(dir, unit)} · Diff+Refl ${formatIlluminance(diff, unit)}`;
}

function updateUnitSensitiveStaticLabels() {
  const u = state.unitSystem;
  const rb = getRoomBoundsOptical();
  const ap = getApertureOptical();
  const wpZ = getWorkplaneZM();

  document.querySelectorAll(SEL.gapLabels).forEach((el) => {
    const mm = Number(el.dataset.gapMm);
    el.textContent = `${formatSmallLength(mm, u)} clear gap`;
  });

  $('plane-floor-meta').textContent = `Z = ${formatLength(0, u, { decimals: 2 })}`;
  $('plane-work-meta').textContent = `Z = ${formatLength(wpZ, u, { decimals: 2 })}`;
  $('trace-plane-z').textContent = formatLength(wpZ, u, { decimals: 2 });
  $('trace-tolerance').textContent = `±${formatLength(0.125, u, { decimals: 3 })} (${formatLength(0.25, u, { decimals: 2 })} pitch)`;

  $('legend-sub').textContent = `Workplane Z = ${formatLength(wpZ, u, { decimals: 2 })} · 285 sensors`;
  const tickLux = [0, 150, 300, 750, 2000];
  const tickSpans = $('legend-ticks').querySelectorAll('span');
  tickLux.forEach((lx, i) => {
    if (!tickSpans[i]) return;
    if (u === 'us') {
      const fc = lx / LUX_PER_FOOTCANDLE;
      tickSpans[i].textContent = lx === 0 ? '0' : `${Math.round(fc)}${lx === 2000 ? '+' : ''}`;
    } else {
      tickSpans[i].textContent = lx === 2000 ? '2,000+' : lx.toLocaleString('en-US');
    }
  });

  $('sci-unit-note').textContent = u === 'us' ? 'US · fc (1 fc = 10.764 lux)' : 'SI · lux';
  $('metric-gt300-label').textContent = u === 'us' ? '≥ 27.9 fc (300 lux)' : '≥ 300 lux';
  $('cmp-delta-label').textContent = `Delta (${illuminanceUnitLabel(u)})`;
  $('comparison-table-caption').textContent = `All 4 verified states (current sky, converged total, ${illuminanceUnitLabel(u)})`;
  $('th-mean').textContent = `Mean (${illuminanceUnitLabel(u)})`;
  $('th-median').textContent = `Median (${illuminanceUnitLabel(u)})`;

  $('eng-spec-mount').textContent = `Bottom Z = ${formatLength(0.6, u, { showFeetInches: true })} (centered Y = 0)`;
  $('eng-spec-aperture').textContent =
    `${formatLength(ap.width_m, u)} × ${formatLength(ap.height_m, u)} (Z ${formatLength(ap.z_range_m[0], u)}–${formatLength(ap.z_range_m[1], u)})`;
  $('eng-spec-slats').textContent =
    `13 × (${formatSmallLength(60, u)} × ${formatSmallLength(4, u)}), ${formatSmallLength(80, u)} pitch`;

  const roomDimStr = formatRoomDimensions(
    rb.x[1] - rb.x[0],
    rb.y[1] - rb.y[0],
    rb.z[1] - rb.z[0],
    u,
  );
  $('sci-disclaimer').innerHTML =
    `<strong>Modeling assumptions:</strong> Bare ${roomDimStr} room; assumed matte reflectances ` +
    '0.80 / 0.50 / 0.20 / 0.20 / 0.50; glazing T<sub>vis</sub> = 0.70. Point-in-time CIE clear-sky ' +
    'illuminance only — does not evaluate DGP glare, thermal gain, or annual metrics.';
}

function updateEducationalSunlightPanel() {
  if (!bundle) return;
  const u = state.unitSystem;
  const solar = getActiveSolarSpec();
  const aperture = getApertureOptical();
  const roomBounds = getRoomBoundsOptical();
  const planeZ = getActivePlaneZM();

  const fp = computeAnalyticalFootprint({
    altitudeDeg: solar.altitudeDeg,
    azimuthDeg: solar.azimuthDeg,
    sunVectorOptical: solar.sunVectorOptical,
    aperture,
    roomBounds,
    planeZ_m: planeZ,
  });
  lastFootprint = fp;

  renderSunlightDiagram($('sunlight-diagram-svg'), {
    footprint: fp,
    aperture,
    roomBounds,
    unitSystem: u,
    opaqueWindowOn: state.opaqueWindowOn,
    isVerifiedSky: solar.isVerifiedRadiance,
  });

  rebuildAnalytical3DOverlay(fp);

  const depthStr = formatLength(roomBounds.y[1] - roomBounds.y[0], u, { decimals: 1 });
  const heightStr = formatLength(roomBounds.z[1] - roomBounds.z[0], u, { decimals: 1 });
  $('diagram-caption').textContent =
    `1:1 room section (${depthStr} deep × ${heightStr} tall). ` +
    (solar.isVerifiedRadiance
      ? 'Solid rays = verified Ladybug noon vector (idealized no-slat geometry).'
      : solar.source === 'ephemeris'
        ? `Dashed rays = Ladybug ${solar.timePst} PST astronomy (idealized geometry, no Radiance run).`
        : 'Dashed rays = custom idealized angle (no Radiance dataset).');

  $('edu-model-badge').textContent = solar.isVerifiedRadiance
    ? 'Idealized Geometry · Verified Noon'
    : solar.source === 'ephemeris'
      ? `Ladybug ${solar.timePst} PST · Idealized`
      : 'Idealized Model Only';
  $('sky-source-pill').textContent = solar.isVerifiedRadiance
    ? isHourlySky(solar.verifiedRadianceSkyId) ? 'Radiance · hourly pilot' : 'Radiance Verified'
    : solar.source === 'ephemeris'
      ? `Astronomy Verified · No Radiance`
      : 'Custom Angle · No Radiance';
  $('sky-source-pill').className = solar.isVerifiedRadiance ? 'mini-tag tag-science' : 'mini-tag tag-analytical';

  $('analytical-alt-slider').value = String(Math.min(80, Math.max(10, Number(solar.altitudeDeg.toFixed(1)))));
  $('analytical-alt-output').textContent = `${solar.altitudeDeg.toFixed(1)}°`;
  $('analytical-az-slider').value = String(Math.min(255, Math.max(105, Math.round(solar.azimuthDeg))));
  $('analytical-az-output').textContent = `${solar.azimuthDeg.toFixed(1)}°`;

  const nearDueSouth = Math.abs(solar.azimuthDeg - 180) < 0.25;
  if (state.opaqueWindowOn) {
    $('edu-eq-formula').textContent = 'Opaque Shutter Closed → Direct Beam = 0';
    $('edu-eq-sub').textContent = 'All direct rays blocked at Y = 0; Radiance negative control verified ≤ 0.002 lux.';
  } else if (!solar.aboveHorizon) {
    $('edu-eq-formula').textContent = 'Sun Below Horizon (α ≤ 0°) → Direct Beam = 0';
    $('edu-eq-sub').textContent = `${solar.timePst} PST: α = ${solar.altitudeDeg.toFixed(2)}° (nighttime; direct sunlight disabled).`;
  } else if (!fp.entersSouthAperture) {
    $('edu-eq-formula').textContent = 'No Direct Entry (Sun North of South Wall)';
    $('edu-eq-sub').textContent = `ψ = ${solar.azimuthDeg.toFixed(1)}° → −cos(ψ) = ${fp.southCosine.toFixed(3)} ≤ 0 (behind south facade).`;
  } else {
    const zSillDisp = formatLength(fp.zBottom_m, u, { decimals: 2 });
    const zHeadDisp = formatLength(fp.zHead_m, u, { decimals: 2 });
    const zPlaneDisp = formatLength(planeZ, u, { decimals: 2 });
    const nearDisp = formatLength(fp.nearY_m, u, { decimals: 2 });
    const farDisp = formatLength(fp.farY_m, u, { decimals: 2 });
    if (nearDueSouth) {
      $('edu-eq-formula').textContent = 'y = (z − z_p) / tan(α)   [due South]';
      $('edu-eq-sub').textContent =
        `Near: (${zSillDisp} − ${zPlaneDisp}) / tan(${solar.altitudeDeg.toFixed(1)}°) = ${nearDisp} · ` +
        `Far: (${zHeadDisp} − ${zPlaneDisp}) / tan(${solar.altitudeDeg.toFixed(1)}°) = ${farDisp}`;
    } else {
      $('edu-eq-formula').textContent = 'y = (z − z_p)·(−cos ψ) / tan(α),  Δx = −(z − z_p)·(sin ψ) / tan(α)';
      $('edu-eq-sub').textContent =
        `−cos(${solar.azimuthDeg.toFixed(1)}°) = ${fp.southCosine.toFixed(3)} · ` +
        `Near = ${nearDisp} · Far = ${farDisp}`;
    }
  }

  $('edu-solar-angles').textContent = `α = ${solar.altitudeDeg.toFixed(2)}° · ψ = ${solar.azimuthDeg.toFixed(2)}°`;
  $('edu-aperture-dims').textContent =
    `${formatLength(aperture.width_m, u)} × ${formatLength(aperture.height_m, u)} ` +
    `(Z ${formatLength(aperture.z_range_m[0], u)}–${formatLength(aperture.z_range_m[1], u)})`;

  if (state.opaqueWindowOn) {
    $('edu-reach-range').textContent = 'Blocked (shutter closed)';
    $('edu-reach-span').textContent = formatLength(0, u);
    $('edu-x-shift').textContent = '—';
    $('edu-wall-status').textContent = 'Negative control active';
  } else if (!solar.aboveHorizon) {
    $('edu-reach-range').textContent = 'None (below horizon)';
    $('edu-reach-span').textContent = formatLength(0, u);
    $('edu-x-shift').textContent = '—';
    $('edu-wall-status').textContent = 'Night (PST)';
  } else if (!fp.entersSouthAperture) {
    $('edu-reach-range').textContent = 'No direct beam';
    $('edu-reach-span').textContent = formatLength(0, u);
    $('edu-x-shift').textContent = '—';
    $('edu-wall-status').textContent = 'Sun north of south wall';
  } else {
    $('edu-reach-range').textContent =
      `${formatLength(fp.nearY_m, u, { showFeetInches: u === 'us' })} → ${formatLength(fp.farY_m, u, { showFeetInches: u === 'us' })}`;
    $('edu-reach-span').textContent = formatLength(fp.depthSpan_m, u, { showFeetInches: u === 'us' });
    $('edu-x-shift').textContent =
      `${formatLength(fp.xShiftNear_m, u, { signed: true })} → ${formatLength(fp.xShiftFar_m, u, { signed: true })}`;
    if (fp.hitsNorthWall) {
      $('edu-wall-status').textContent =
        `Hits North wall up to Z = ${formatLength(fp.northWallHeadHitZ_m, u)}`;
    } else if (fp.hitsSideWall) {
      $('edu-wall-status').textContent = 'Partially clips East/West wall';
    } else {
      $('edu-wall-status').textContent = 'Fully inside room bounds';
    }
  }

  const sensors = bundle.roomGeometry.sensor_grid.sensors;
  const matched = isMatchedScientificConfig();
  if (state.opaqueWindowOn) {
    const shutterMax = bundle.results.negative_controls.opaque_shuttered_aperture.max_lux;
    $('trace-ideal-sensors').textContent = '0 / 285 (shuttered)';
    $('trace-rad-sensors').textContent = `0 / 285 (max ${shutterMax.toFixed(4)} lux)`;
    $('trace-note').textContent = 'Verified Radiance shutter control passes (≤ 0.2 lux).';
  } else if (!matched) {
    const idealCmp = compareFootprintToRadianceSensors({
      sunVectorOptical: solar.sunVectorOptical,
      aperture,
      sensors,
      directLuxArray: new Array(sensors.length).fill(0),
    });
    $('trace-ideal-sensors').textContent = !solar.aboveHorizon
      ? '0 / 285 (below horizon)'
      : `${idealCmp.analyticalLitCount} / ${idealCmp.totalSensors} (ideal no-slat)`;
    $('trace-rad-sensors').textContent = 'Unavailable (unmatched)';
    $('trace-note').textContent =
      state.customSolar
        ? 'Custom sun angle has no Radiance run (never interpolated).'
        : state.freeAngleDeg !== null
          ? 'Free CAD angle has no Radiance run (never interpolated).'
          : `${solar.dateLabel} ${solar.timePst} PST has no precomputed Radiance run (${radianceCoverageText()}).`;
  } else {
    const stData = bundle.results.sky_cases[solar.verifiedRadianceSkyId].states[state.windowState];
    const cmp = compareFootprintToRadianceSensors({
      sunVectorOptical: solar.sunVectorOptical,
      aperture,
      sensors,
      directLuxArray: stData.direct_only.sensor_lux,
    });
    const ySpanStr = cmp.radianceYRangeM
      ? `Y ${formatLength(cmp.radianceYRangeM[0], u)}–${formatLength(cmp.radianceYRangeM[1], u)}`
      : '0 direct hits';
    $('trace-ideal-sensors').textContent = `${cmp.analyticalLitCount} / ${cmp.totalSensors} (no-slat)`;
    $('trace-rad-sensors').textContent = `${cmp.radianceLitCount} / ${cmp.totalSensors} (${ySpanStr})`;
    if (state.windowState === 'slats_removed' && cmp.exactMatch) {
      $('trace-note').textContent = 'Exact 285/285 agreement with ideal aperture (0 leaks outside beam).';
    } else if (cmp.radianceOutsideAnalyticalCount === 0) {
      $('trace-note').textContent =
        `${cmp.analyticalOnlyCount} ideal-beam sensor(s) shaded by CAD slats; 0 leaks outside aperture.`;
    } else {
      $('trace-note').textContent = `${cmp.radianceOutsideAnalyticalCount} residual sensor(s) at edge.`;
    }
  }
}

function updateScientificOverlayAndReadouts() {
  if (fatalErrorActive) return;
  const matched = isMatchedScientificConfig();
  const solar = getActiveSolarSpec();
  const showOverlay = matched && (state.mode === 'scientific' || (state.mode === 'architectural' && state.archOverlayOn));
  const u = state.unitSystem;
  workplaneGroup.visible = showOverlay;
  $('lux-legend').hidden = !showOverlay;
  $('unmatched-banner').hidden = matched;
  app.dataset.matched = String(matched);

  if (!matched) {
    lastInspectedSensorIdx = null;
    $('metric-mean').textContent = 'Unavailable';
    $('metric-median').textContent = 'Unavailable';
    $('metric-max').textContent = 'Unavailable';
    $('metric-gt300').textContent = 'Unavailable';
    $('cmp-base-mean').textContent = '—';
    $('cmp-ratio').textContent = state.opaqueWindowOn ? 'Shutter closed' : 'Unmatched config';
    $('cmp-delta').textContent = '—';
    $('cmp-direct-share').textContent = '—';
    $('sensor-readout').textContent = 'Radiance workplane sensor readings unavailable for current configuration.';

    const tbody = $('comparison-table-body');
    tbody.innerHTML = `<tr><td colspan="4">Unavailable — calculated Radiance states exist for ${radianceCoverageText()}.</td></tr>`;

    if (state.opaqueWindowOn) {
      const shutterMax = bundle?.results?.negative_controls?.opaque_shuttered_aperture?.max_lux ?? 0.0017;
      $('unmatched-title').textContent = 'Opaque Window Shutter Active (Negative Control)';
      $('unmatched-reason').textContent =
        `Direct sun blocked at glazing plane. Verified Radiance shutter negative control: max ${shutterMax.toFixed(4)} lux (≤ 0.2 lux gate PASS). Open-window 285-sensor grid hidden.`;
    } else if (state.customSolar !== null) {
      $('unmatched-title').textContent = 'Idealized Analytical Sun Angle — Radiance Data Unavailable';
      $('unmatched-reason').textContent =
        `Custom solar angle (α=${state.customSolar.altitudeDeg.toFixed(1)}°, ψ=${state.customSolar.azimuthDeg.toFixed(1)}°) is an idealized geometric model with no precomputed Radiance dataset (never interpolated). Click Equinox Noon or Winter Noon to return to verified data.`;
    } else if (state.freeAngleDeg !== null) {
      $('unmatched-title').textContent = 'Unmatched CAD Pose — Scientific Data Unavailable';
      $('unmatched-reason').textContent =
        `Free CAD inspection at ${state.freeAngleDeg.toFixed(1)}° has no precomputed Radiance dataset. Select Slats Removed, 0°, 25°, or 60° for calculated ${illuminanceUnitLabel(u)} (never interpolated).`;
    } else {
      $('unmatched-title').textContent = `Astronomy Verified (${solar.timePst} PST) — Radiance Unavailable`;
      $('unmatched-reason').textContent =
        `${solar.dateLabel} at ${solar.timePst} PST uses verified Ladybug astronomy for visual shadows and analytical footprint only. Precomputed Radiance lux exists for ${radianceCoverageText()} (never interpolated).`;
    }
    return;
  }

  const skyId = solar.verifiedRadianceSkyId;
  const luxArr = getActiveLuxArray();
  const colorAttr = heatmapMesh.geometry.getAttribute('color');
  for (let i = 0; i < luxArr.length; i += 1) {
    const c = luxToColor(luxArr[i]);
    colorAttr.setXYZ(i, c.r, c.g, c.b);
    sensorPointsMesh.setColorAt(i, c);
  }
  colorAttr.needsUpdate = true;
  if (sensorPointsMesh.instanceColor) sensorPointsMesh.instanceColor.needsUpdate = true;

  const skyData = bundle.results.sky_cases[skyId];
  const stData = skyData.states[state.windowState];
  const baseData = skyData.states.slats_removed;

  const summary =
    state.layer === 'direct_only'
      ? stData.direct_only.summary
      : state.layer === 'diffuse_reflected'
        ? stData.diffuse_plus_reflected_component.summary
        : stData.standard_total.summary;

  const unitLbl = illuminanceUnitLabel(u);
  const layerLabel =
    state.layer === 'direct_only'
      ? `Direct-Only Illuminance (-ab 0, ${unitLbl})`
      : state.layer === 'diffuse_reflected'
        ? `Diffuse + Reflected Illuminance (${unitLbl})`
        : `Converged Total Illuminance (-ab 7, ${unitLbl})`;
  $('legend-title').textContent = layerLabel;

  $('metric-mean').textContent = formatIlluminance(summary.mean_lux, u);
  $('metric-median').textContent = formatIlluminance(summary.median_lux, u);
  $('metric-max').textContent = formatIlluminance(summary.max_lux, u);
  $('metric-gt300').textContent = `${summary.sensors_gt_300lux} / ${summary.sensor_count}`;

  const baseSummary =
    state.layer === 'direct_only'
      ? baseData.direct_only.summary
      : state.layer === 'diffuse_reflected'
        ? baseData.diffuse_plus_reflected_component.summary
        : baseData.standard_total.summary;

  const ratio = baseSummary.mean_lux > 0 ? summary.mean_lux / baseSummary.mean_lux : 0;
  const delta = summary.mean_lux - baseSummary.mean_lux;
  const directShare =
    stData.standard_total.summary.mean_lux > 0
      ? (stData.direct_only.summary.mean_lux / stData.standard_total.summary.mean_lux) * 100
      : 0;

  $('cmp-base-mean').textContent = formatIlluminance(baseSummary.mean_lux, u);
  $('cmp-ratio').textContent = `${(ratio * 100).toFixed(1)}% of baseline`;
  $('cmp-delta').textContent = formatIlluminance(delta, u, { signed: true });
  $('cmp-direct-share').textContent = `${directShare.toFixed(1)}% direct`;

  const tbody = $('comparison-table-body');
  tbody.innerHTML = '';
  const labels = {
    slats_removed: 'Slats Removed',
    pose_000: '0° Horizontal',
    nominal_025: '25° Nominal',
    pose_060: '60° Steep',
  };
  for (const sid of REQUIRED_WINDOW_STATES) {
    const rowData = skyData.states[sid];
    const tr = document.createElement('tr');
    if (sid === state.windowState) tr.className = 'active-row';
    const pct = `${((rowData.vs_slats_removed.standard_mean_ratio ?? 0) * 100).toFixed(1)}%`;
    const meanStr = formatIlluminance(rowData.standard_total.summary.mean_lux, u, { showUnit: false });
    const medStr = formatIlluminance(rowData.standard_total.summary.median_lux, u, { showUnit: false });
    tr.innerHTML = `<td>${labels[sid]}</td><td>${meanStr}</td><td>${medStr}</td><td>${pct}</td>`;
    tbody.appendChild(tr);
  }

  updateSensorReadoutText(lastInspectedSensorIdx);
}

function syncDiagnosticToggleButtons() {
  const pairs = [
    ['toggle-solar-path', state.solarPathOn],
    ['toggle-direct-only', state.directOnlyVisual],
    ['toggle-sci-direct-only', state.directOnlyVisual],
    ['toggle-opaque-window', state.opaqueWindowOn],
    ['toggle-sci-opaque', state.opaqueWindowOn],
    ['toggle-analytical-3d', state.analyticalOverlayOn],
    ['toggle-sci-analytical-3d', state.analyticalOverlayOn],
    ['toggle-lamp', state.lampOn],
    ['toggle-sun-preview', state.sunShadowsOn],
    ['toggle-arch-overlay', state.archOverlayOn],
    ['toggle-exploded', state.exploded],
    ['toggle-axes', state.axesOn],
  ];
  for (const [id, active] of pairs) {
    const btn = $(id);
    if (!btn) continue;
    btn.setAttribute('aria-pressed', String(active));
    btn.textContent = active ? 'On' : 'Off';
  }
}

function syncAllSolarViews() {
  if (fatalErrorActive) return;
  syncSkyButtons();
  updateObservatoryControlsUI();
  updateVisualSunlight();
  updateScientificOverlayAndReadouts();
  updateEducationalSunlightPanel();
  updateDataAvailabilityUI();
  scheduleUrlWrite();
}

function syncModeSceneVisibility() {
  if (fatalErrorActive) return;
  const isArch = state.mode === 'architectural';
  const isEng = state.mode === 'engineering';
  const isSci = state.mode === 'scientific';

  japandi.archShell.visible = isArch;
  japandi.furnishings.visible = isArch;
  sciRoom.group.visible = isSci;
  engAxes.visible = isEng && state.axesOn;

  const badge = $('physics-badge');
  const disc = $('mode-disclosure');
  if (isArch) {
    badge.textContent = state.directOnlyVisual ? 'Direct-Sun Diagnostic' : state.solarPathOn ? 'Solar Observatory Preview' : 'Visual Interior Preview';
    badge.className = 'pill pill-visual';
    disc.innerHTML =
      '<strong>Architectural Preview (Visual-Only)</strong>' +
      '<span>Japandi finishes &amp; real-time Three.js shadows express Ladybug sun vectors (not photometric lux). Switch to <em>Scientific</em> for calculated Radiance data.</span>';
  } else if (isEng) {
    badge.textContent = 'CAD Mechanism Inspection';
    badge.className = 'pill pill-visual';
    disc.innerHTML =
      '<strong>Engineering CAD View (51 Frozen Solids)</strong>' +
      '<span>Actual LW-SHADE-002 STEP/GLB geometry mounted at Z = 0.60 m. Slats Removed hides only the 13 slat rotors (35 opaque parts remain).</span>';
  } else {
    badge.textContent = isMatchedScientificConfig() ? 'Calculated Radiance Data' : 'Astronomy Verified · Radiance Unavailable';
    badge.className = isMatchedScientificConfig() ? 'pill pill-science' : 'pill pill-visual';
    const rb = getRoomBoundsOptical();
    const dimStr = formatRoomDimensions(rb.x[1] - rb.x[0], rb.y[1] - rb.y[0], rb.z[1] - rb.z[0], state.unitSystem);
    disc.innerHTML =
      '<strong>Scientific Bare-Room Physics (285 Sensors)</strong>' +
      `<span>Exact bare ${dimStr} Honeybee room (0.80 / 0.50 / 0.20 diffuse; glass T<sub>vis</sub> = 0.70). Furnishings omitted to match Radiance octree.</span>`;
  }

  document.querySelectorAll(SEL.modeTabs).forEach((tab) => {
    const selected = tab.dataset.mode === state.mode;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  for (const m of ['architectural', 'engineering', 'scientific']) {
    const panel = $(`panel-${m}`);
    if (m === state.mode) panel.removeAttribute('hidden');
    else panel.setAttribute('hidden', 'until-found');
  }
  app.dataset.mode = state.mode;
  syncDiagnosticToggleButtons();
  applyCadWindowState();
  syncAllSolarViews();
}

function setMode(nextMode) {
  if (fatalErrorActive) return;
  if (!['architectural', 'engineering', 'scientific'].includes(nextMode)) return;
  stopPlayback();
  state.mode = nextMode;
  if (nextMode === 'scientific' && state.customSolar === null) {
    const snapped = snapToVerified(getActiveEphemerisDay(), state.minutePst);
    if (snapped !== null) state.minutePst = snapped;
  }
  if (nextMode !== 'engineering' && state.freeAngleDeg !== null) {
    state.freeAngleDeg = null;
    syncWindowStateButtons();
  }
  syncModeSceneVisibility();
  if (nextMode === 'engineering') setCameraPreset('window');
  else if (nextMode === 'scientific') setCameraPreset('plan');
  else setCameraPreset('living');
}

function syncWindowStateButtons() {
  document.querySelectorAll(SEL.stateBtns).forEach((btn) => {
    const active = state.freeAngleDeg === null && btn.dataset.state === state.windowState;
    btn.setAttribute('aria-pressed', String(active));
  });
  const ang = state.freeAngleDeg !== null ? state.freeAngleDeg : activeAngleForWindowState(state.windowState) ?? 25;
  $('free-angle-slider').value = String(ang);
  $('free-angle-output').textContent = `${Number(ang).toFixed(1)}°`;
  app.dataset.state = state.freeAngleDeg !== null ? `unmatched_${state.freeAngleDeg}` : state.windowState;
  scheduleUrlWrite();
}

function syncSkyButtons() {
  const solar = getActiveSolarSpec();
  const activeSkyId = solar.verifiedRadianceSkyId;
  document.querySelectorAll(SEL.skyBtns).forEach((b) => {
    b.setAttribute('aria-pressed', String(activeSkyId !== null && b.dataset.sky === activeSkyId));
  });
  app.dataset.sky = activeSkyId ?? (state.customSolar ? 'custom_analytical' : `${state.dateId}_${solar.timePst}`);
}

function selectSky(skyId) {
  if (fatalErrorActive) return;
  if (!REQUIRED_SKY_CASES.includes(skyId)) {
    showFatalError('Invalid Scenario Selection', `Unknown solar scenario "${skyId}". Supported: ${REQUIRED_SKY_CASES.join(', ')}.`);
    return;
  }
  stopPlayback();
  const mapped = SKY_TO_DATE_MINUTE[skyId];
  state.sky = skyId;
  state.dateId = mapped.dateId;
  state.minutePst = mapped.minutePst;
  state.customSolar = null;
  syncModeSceneVisibility();
}

function selectDate(dateId) {
  if (fatalErrorActive) return;
  if (!REQUIRED_EPHEMERIS_DATES.includes(dateId)) return;
  stopPlayback();
  state.dateId = dateId;
  state.customSolar = null;
  const sample = getActiveEphemerisSample();
  if (sample?.verified_radiance_sky_id) state.sky = sample.verified_radiance_sky_id;
  syncModeSceneVisibility();
}

function setMinutePst(minutePst, { fromPlayback = false } = {}) {
  if (fatalErrorActive) return;
  if (!fromPlayback) stopPlayback();
  state.minutePst = snapMinutePst(minutePst);
  state.customSolar = null;
  const sample = getActiveEphemerisSample();
  if (sample?.verified_radiance_sky_id) state.sky = sample.verified_radiance_sky_id;
  syncModeSceneVisibility();
}

function setSolarPathOn(enabled) {
  if (fatalErrorActive) return;
  state.solarPathOn = Boolean(enabled);
  syncDiagnosticToggleButtons();
  syncModeSceneVisibility();
}

function setCustomSolarAngle(altitudeDeg, azimuthDeg) {
  if (fatalErrorActive) return;
  stopPlayback();
  const alt = Math.max(5, Math.min(85, Number(altitudeDeg)));
  const az = Math.max(95, Math.min(265, Number(azimuthDeg)));
  state.customSolar = { altitudeDeg: alt, azimuthDeg: az };
  syncModeSceneVisibility();
}

function selectWindowState(stateId) {
  if (fatalErrorActive) return;
  if (!REQUIRED_WINDOW_STATES.includes(stateId)) {
    showFatalError('Invalid Window State', `Unknown window state "${stateId}". Supported: ${REQUIRED_WINDOW_STATES.join(', ')}.`);
    return;
  }
  state.windowState = stateId;
  state.freeAngleDeg = null;
  syncWindowStateButtons();
  applyCadWindowState();
  updateScientificOverlayAndReadouts();
  updateEducationalSunlightPanel();
}

function selectLayer(layerId) {
  if (fatalErrorActive) return;
  if (!['standard_total', 'direct_only', 'diffuse_reflected'].includes(layerId)) return;
  state.layer = layerId;
  app.dataset.layer = layerId;
  document.querySelectorAll(SEL.layerBtns).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.layer === layerId)));
  updateScientificOverlayAndReadouts();
  scheduleUrlWrite();
}

function setUnitSystem(unitSystem) {
  if (fatalErrorActive) return;
  if (!UNIT_SYSTEMS.includes(unitSystem)) return;
  state.unitSystem = unitSystem;
  app.dataset.units = unitSystem;
  document.querySelectorAll(SEL.unitBtns).forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.units === unitSystem));
  });
  updateUnitSensitiveStaticLabels();
  syncModeSceneVisibility();
}

function setAnalyticalPlane(planeMode) {
  if (fatalErrorActive) return;
  if (!['floor', 'workplane'].includes(planeMode)) return;
  state.planeMode = planeMode;
  app.dataset.plane = planeMode;
  document.querySelectorAll(SEL.planeBtns).forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.plane === planeMode));
  });
  updateEducationalSunlightPanel();
}

function setDirectOnlyVisual(enabled) {
  if (fatalErrorActive) return;
  state.directOnlyVisual = Boolean(enabled);
  syncDiagnosticToggleButtons();
  syncModeSceneVisibility();
}

function setOpaqueWindow(enabled) {
  if (fatalErrorActive) return;
  state.opaqueWindowOn = Boolean(enabled);
  syncDiagnosticToggleButtons();
  syncAllSolarViews();
}

function setAnalyticalOverlay(enabled) {
  if (fatalErrorActive) return;
  state.analyticalOverlayOn = Boolean(enabled);
  syncDiagnosticToggleButtons();
  updateEducationalSunlightPanel();
}

// --- Build Science Walkthrough Accordion (Native <details>/<summary>, no headings inside <summary>) ---
function buildLessonsAccordion() {
  const container = $('lessons-accordion');
  container.innerHTML = '';
  for (const lesson of SEVEN_LESSONS) {
    const details = document.createElement('details');
    details.className = 'lesson-item';
    details.id = lesson.id;

    const summary = document.createElement('summary');
    const badge = document.createElement('span');
    badge.className = 'lesson-num';
    badge.textContent = String(lesson.number);
    const titleSpan = document.createElement('span');
    titleSpan.textContent = lesson.title;
    summary.append(badge, titleSpan);

    const body = document.createElement('div');
    body.className = 'lesson-body';
    const p = document.createElement('p');
    p.textContent = lesson.summary;
    const takeaway = document.createElement('div');
    takeaway.className = 'lesson-takeaway';
    takeaway.textContent = lesson.takeaway;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lesson-try-btn';
    btn.textContent = lesson.actionLabel;
    btn.addEventListener('click', () => {
      if (fatalErrorActive) return;
      stopPlayback();
      const a = lesson.action;
      state.customSolar = null;
      state.freeAngleDeg = null;
      if (a.sky && SKY_TO_DATE_MINUTE[a.sky]) {
        state.sky = a.sky;
        state.dateId = SKY_TO_DATE_MINUTE[a.sky].dateId;
        state.minutePst = SKY_TO_DATE_MINUTE[a.sky].minutePst;
      }
      if (a.dateId) state.dateId = a.dateId;
      if (a.minutePst !== undefined) state.minutePst = snapMinutePst(a.minutePst);
      if (a.windowState) state.windowState = a.windowState;
      if (a.layer) state.layer = a.layer;
      if (a.opaqueWindow !== undefined) state.opaqueWindowOn = a.opaqueWindow;
      if (a.directOnly !== undefined) state.directOnlyVisual = a.directOnly;
      if (a.analyticalOverlay !== undefined) state.analyticalOverlayOn = a.analyticalOverlay;
      if (a.solarPathOn !== undefined) state.solarPathOn = a.solarPathOn;
      if (a.planeZ !== undefined) state.planeMode = a.planeZ > 0.01 ? 'workplane' : 'floor';
      if (a.mode) state.mode = a.mode;
      syncWindowStateButtons();
      document.querySelectorAll(SEL.layerBtns).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.layer === state.layer)));
      document.querySelectorAll(SEL.planeBtns).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.plane === state.planeMode)));
      syncModeSceneVisibility();
      if (a.camera) setCameraPreset(a.camera);
    });

    body.append(p, takeaway, btn);
    details.append(summary, body);
    container.appendChild(details);
  }
}

// --- Raycast Sensor Inspection + Clickable Solar Path Picking ---
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function setPointerFromEvent(ev) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
}

function inspectSensorAtEvent(ev) {
  if (!workplaneGroup.visible || !sensorPointsMesh || !isMatchedScientificConfig()) return;
  setPointerFromEvent(ev);
  const hits = raycaster.intersectObject(sensorPointsMesh, false);
  if (!hits.length) return;
  const idx = hits[0].instanceId;
  if (idx === undefined || idx < 0 || idx >= sensorMetaList.length) return;
  lastInspectedSensorIdx = idx;
  updateSensorReadoutText(idx);
}

function handleCanvasClick(ev) {
  if (fatalErrorActive) return;
  setPointerFromEvent(ev);
  // First check clickable solar arc nodes when Observatory path is visible
  if (solarObservatory && state.solarPathOn && state.mode !== 'engineering') {
    const pickedMinute = solarObservatory.pickMinuteAtRaycaster(raycaster);
    if (pickedMinute !== null) {
      setMinutePst(pickedMinute);
      return;
    }
  }
  inspectSensorAtEvent(ev);
}

canvas.addEventListener('pointermove', inspectSensorAtEvent);
canvas.addEventListener('click', handleCanvasClick);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopPlayback();
});

// --- Bind UI Controls (strictly scoped to actual buttons; never bind to #app root) ---
const tabButtons = Array.from(document.querySelectorAll(SEL.modeTabs));
tabButtons.forEach((tab, idx) => {
  tab.addEventListener('click', () => setMode(tab.dataset.mode));
  tab.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = tabButtons[(idx + (e.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length];
      next.focus();
      setMode(next.dataset.mode);
    }
  });
});

document.querySelectorAll(SEL.unitBtns).forEach((b) => b.addEventListener('click', () => setUnitSystem(b.dataset.units)));
document.querySelectorAll(SEL.skyBtns).forEach((b) => b.addEventListener('click', () => selectSky(b.dataset.sky)));
document.querySelectorAll(SEL.dateBtns).forEach((b) => b.addEventListener('click', () => selectDate(b.dataset.date)));
document.querySelectorAll(SEL.stateBtns).forEach((b) => b.addEventListener('click', () => selectWindowState(b.dataset.state)));
document.querySelectorAll(SEL.layerBtns).forEach((b) => b.addEventListener('click', () => selectLayer(b.dataset.layer)));
document.querySelectorAll(SEL.planeBtns).forEach((b) => b.addEventListener('click', () => setAnalyticalPlane(b.dataset.plane)));
document.querySelectorAll(SEL.camBtns).forEach((b) => b.addEventListener('click', () => setCameraPreset(b.dataset.cam)));

$('toggle-solar-path').addEventListener('click', () => setSolarPathOn(!state.solarPathOn));

// M3.7: in Scientific the time bar snaps to hours that have Radiance data (no on/off flicker).
function isDataSnapActive() {
  return state.mode === 'scientific' && state.customSolar === null && snapToVerified(getActiveEphemerisDay(), state.minutePst) !== null;
}
$('solar-time-slider').addEventListener('input', (e) => {
  const raw = Number(e.target.value);
  const snapped = state.mode === 'scientific' ? snapToVerified(getActiveEphemerisDay(), raw) : null;
  setMinutePst(snapped ?? raw);
});

$('obs-btn-sunrise').addEventListener('click', () => {
  const day = getActiveEphemerisDay();
  if (day?.first_above_horizon_minute_pst !== null) setMinutePst(day.first_above_horizon_minute_pst);
});
$('obs-btn-prev').addEventListener('click', () => setMinutePst(state.minutePst - 60));
$('obs-btn-noon').addEventListener('click', () => setMinutePst(12 * 60));
$('obs-btn-next').addEventListener('click', () => setMinutePst(state.minutePst + 60));
$('obs-btn-sunset').addEventListener('click', () => {
  const day = getActiveEphemerisDay();
  if (day?.last_above_horizon_minute_pst !== null) setMinutePst(day.last_above_horizon_minute_pst);
});
$('obs-btn-play').addEventListener('click', togglePlayback);

$('toggle-lamp').addEventListener('click', () => {
  if (fatalErrorActive) return;
  state.lampOn = !state.lampOn;
  syncDiagnosticToggleButtons();
  updateVisualSunlight();
});

$('toggle-sun-preview').addEventListener('click', () => {
  if (fatalErrorActive) return;
  state.sunShadowsOn = !state.sunShadowsOn;
  syncDiagnosticToggleButtons();
  updateVisualSunlight();
});

$('toggle-direct-only').addEventListener('click', () => setDirectOnlyVisual(!state.directOnlyVisual));
$('toggle-sci-direct-only').addEventListener('click', () => setDirectOnlyVisual(!state.directOnlyVisual));

$('toggle-opaque-window').addEventListener('click', () => setOpaqueWindow(!state.opaqueWindowOn));
$('toggle-sci-opaque').addEventListener('click', () => setOpaqueWindow(!state.opaqueWindowOn));

$('toggle-analytical-3d').addEventListener('click', () => setAnalyticalOverlay(!state.analyticalOverlayOn));
$('toggle-sci-analytical-3d').addEventListener('click', () => setAnalyticalOverlay(!state.analyticalOverlayOn));

$('toggle-arch-overlay').addEventListener('click', () => {
  if (fatalErrorActive) return;
  state.archOverlayOn = !state.archOverlayOn;
  syncDiagnosticToggleButtons();
  updateScientificOverlayAndReadouts();
});

$('toggle-exploded').addEventListener('click', () => {
  if (fatalErrorActive) return;
  state.exploded = !state.exploded;
  syncDiagnosticToggleButtons();
  applyCadWindowState();
});

$('toggle-axes').addEventListener('click', () => {
  if (fatalErrorActive) return;
  state.axesOn = !state.axesOn;
  syncDiagnosticToggleButtons();
  engAxes.visible = state.mode === 'engineering' && state.axesOn;
});

$('free-angle-slider').addEventListener('input', (e) => {
  if (fatalErrorActive) return;
  const val = Number(e.target.value);
  if (val === 0) selectWindowState('pose_000');
  else if (val === 25) selectWindowState('nominal_025');
  else if (val === 60) selectWindowState('pose_060');
  else {
    state.freeAngleDeg = val;
    syncWindowStateButtons();
    applyCadWindowState();
    updateScientificOverlayAndReadouts();
    updateEducationalSunlightPanel();
  }
});

$('analytical-alt-slider').addEventListener('input', (e) => {
  const alt = Number(e.target.value);
  const az = Number($('analytical-az-slider').value);
  setCustomSolarAngle(alt, az);
});

$('analytical-az-slider').addEventListener('input', (e) => {
  const alt = Number($('analytical-alt-slider').value);
  const az = Number(e.target.value);
  setCustomSolarAngle(alt, az);
});

document.querySelectorAll(SEL.sunPresetBtns).forEach((btn) => {
  btn.addEventListener('click', () => {
    if (fatalErrorActive) return;
    const p = btn.dataset.sunPreset;
    if (p === 'equinox') selectSky('la_equinox_noon_pst');
    else if (p === 'winter') selectSky('la_winter_noon_pst');
    else if (p === 'summer') {
      stopPlayback();
      state.dateId = 'jun21';
      state.minutePst = 12 * 60;
      state.customSolar = null;
      syncModeSceneVisibility();
    } else if (p === 'low') setCustomSolarAngle(20.0, 180.0);
  });
});

// --- Resize & Render Loop ---
function resize() {
  const stage = canvas.parentElement;
  const w = Math.max(1, stage.clientWidth);
  const h = Math.max(1, stage.clientHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

new ResizeObserver(resize).observe(canvas.parentElement);
resize();

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
animate();

// --- Bootstrap Verified Bundle + Verified Solar Ephemeris + Frozen 51-Part CAD GLB ---
// ---------------------------------------------------------------------------
// M3.6 Phase 1: data availability, shareable URL state, overlays, shortcuts
// ---------------------------------------------------------------------------
function updateDataAvailabilityUI() {
  if (fatalErrorActive || !bundle) return;
  const solar = getActiveSolarSpec();
  const day = getActiveEphemerisDay();

  // Tick marks on the time bar wherever calculated Radiance data exists for this date.
  const marks = $('time-marks');
  const vmins = verifiedMinutesForDay(day);
  marks.replaceChildren(
    ...vmins.map((m, i) => {
      const t = document.createElement('span');
      t.className = 'time-mark';
      t.style.setProperty('--f', String(m / 1435));
      t.title = `${formatMinute(m)} · calculated light data`;
      if (i === 0 || i === vmins.length - 1 || m === 720) t.dataset.label = formatMinute(m);
      if (m % 60 !== 0) t.classList.add('minor');
      if (m === state.minutePst && state.customSolar === null) t.classList.add('active');
      return t;
    }),
  );
  app.dataset.dataSnap = String(isDataSnapActive());
  app.dataset.dateHasData = String(verifiedMinutesForDay(day).length > 0);

  // Off-data only because of date/time (not shutter, custom angle or free slat angle).
  const offTime = state.customSolar === null && !solar.isVerifiedRadiance;
  const targets = offTime ? jumpTargets(bundle.ephemeris.dates, state.dateId, state.minutePst) : [];
  const label = (t) =>
    t.dateId === state.dateId ? `Jump to ${formatMinute(t.minutePst)}` : `${bundle.ephemeris.dates[t.dateId]?.short_label ?? t.dateId} · ${formatMinute(t.minutePst)}`;

  const jumpBtn = $('jump-to-data');
  jumpBtn.hidden = !offTime || targets.length === 0;
  if (targets[0]) {
    jumpBtn.textContent = targets[0].dateId === state.dateId ? `Jump to ${formatMinute(targets[0].minutePst)} data` : 'Jump to a date with data';
    jumpBtn.onclick = () => jumpToData(targets[0]);
  }

  const card = $('sci-jump-card');
  card.hidden = !offTime;
  $('sci-metrics-section').hidden = offTime;
  if (offTime) {
    const sameDate = targets.length && targets[0].dateId === state.dateId;
    $('sci-jump-title').textContent = sameDate
      ? `No calculated light data at ${solar.timePst} PST`
      : `No calculated light data on ${day?.short_label ?? state.dateId}`;
    $('sci-jump-text').textContent = sameDate
      ? `On ${day?.short_label ?? 'this date'} Radiance results exist at ${dayCoverageText(day)} PST. Shadows and sun position stay live; numbers are never interpolated.`
      : 'This date has sun position and shadows only. Pick a date with calculated Radiance results:';
    $('sci-jump-actions').replaceChildren(
      ...targets.map((t) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip-btn jump-btn';
        b.textContent = label(t);
        b.addEventListener('click', () => jumpToData(t));
        return b;
      }),
    );
  }
}

function jumpToData(target) {
  if (target.dateId !== state.dateId) selectDate(target.dateId);
  setMinutePst(target.minutePst);
}

let urlWriteTimer = null;
function scheduleUrlWrite() {
  if (fatalErrorActive || app.dataset.ready !== 'true') return;
  clearTimeout(urlWriteTimer);
  urlWriteTimer = setTimeout(() => {
    if (fatalErrorActive) return;
    const qs = serializeViewState(state, DEFAULT_VIEW);
    const next = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      history.replaceState(null, '', next);
    }
  }, 200);
}

let urlNoticeTimer = null;
function showUrlNotice(text) {
  const el = $('url-notice');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(urlNoticeTimer);
  urlNoticeTimer = setTimeout(() => { el.hidden = true; }, 6000);
}

$('copy-link').addEventListener('click', async () => {
  const btn = $('copy-link');
  try {
    await navigator.clipboard.writeText(window.location.href);
    btn.textContent = 'Copied ✓';
  } catch {
    btn.textContent = 'Copy failed';
  }
  setTimeout(() => { btn.textContent = 'Copy link'; }, 1800);
});

// Collapsible overlays (state remembered for this browser session).
document.querySelectorAll('.overlay-collapse').forEach((btn) => {
  const key = `lw-collapse-${btn.dataset.collapse}`;
  const host = btn.closest('.stage-overlay');
  const apply = (collapsed) => {
    host.classList.toggle('collapsed', collapsed);
    btn.setAttribute('aria-expanded', String(!collapsed));
  };
  const stored = sessionStorage.getItem(key);
  apply(stored !== null ? stored === '1' : btn.dataset.collapse === 'lux-legend' && window.matchMedia('(max-width: 900px)').matches);
  btn.addEventListener('click', () => {
    const collapsed = !host.classList.contains('collapsed');
    sessionStorage.setItem(key, collapsed ? '1' : '0');
    apply(collapsed);
  });
});

// Keep stage overlays below the scenario bar.
const scenarioBar = $('scenario-bar');
new ResizeObserver(() => {
  canvas.parentElement.style.setProperty('--sb-h', `${scenarioBar.offsetHeight}px`);
}).observe(scenarioBar);

// Keyboard shortcuts.
document.addEventListener('keydown', (ev) => {
  const action = shortcutAction(ev);
  if (!action || fatalErrorActive) return;
  const sheet = $('shortcut-sheet');
  if (action.type === 'mode') setMode(action.value);
  else if (action.type === 'time') setMinutePst(state.minutePst + action.value);
  else if (action.type === 'play') togglePlayback();
  else if (action.type === 'help') sheet.hidden = !sheet.hidden;
  else if (action.type === 'close') { if (sheet.hidden) return; sheet.hidden = true; }
  ev.preventDefault();
});

// M3.7 hourly pilot: committed noon cases stay authoritative; hourly cases fill other whole hours.
const hourlySkyIds = new Set();
function mergeHourlyCases(hourly) {
  let added = 0;
  for (const [id, c] of Object.entries(hourly.cases)) {
    const sample = bundle.ephemeris.dates[c.date_id]?.samples?.[c.minute_pst / 5];
    if (!sample || sample.verified_radiance_sky_id) continue; // keep committed verified noon
    bundle.results.sky_cases[id] = { ...c, tier: 'hourly_pilot' };
    sample.verified_radiance_sky_id = id;
    hourlySkyIds.add(id);
    added += 1;
  }
  app.dataset.hourly = String(added);
}
function isHourlySky(id) {
  return hourlySkyIds.has(id);
}
function dayCoverageText(day) {
  const mins = verifiedMinutesForDay(day);
  if (!mins.length) return 'no times';
  if (mins.length <= 2) return mins.map(formatMinute).join(' & ');
  const step = mins[1] - mins[0];
  return `every ${step % 60 === 0 ? (step === 60 ? 'hour' : `${step / 60} h`) : `${step} min`} ${formatMinute(mins[0])}–${formatMinute(mins[mins.length - 1])}`;
}
function radianceCoverageText() {
  const parts = Object.values(bundle?.ephemeris?.dates ?? {})
    .map((d) => ({ d, mins: verifiedMinutesForDay(d) }))
    .filter((x) => x.mins.length)
    .map((x) => `${x.d.short_label} ${dayCoverageText(x.d)} PST`);
  return parts.length ? parts.join('; ') : 'no dates';
}

async function init() {
  try {
    bundle = await loadVerifiedBundle();
    try {
      const hourly = await loadHourlyBundle();
      if (hourly) mergeHourlyCases(hourly);
    } catch (err) {
      console.warn('Hourly Radiance pilot rejected; showing verified noon data only.', err);
      app.dataset.hourly = 'rejected';
    }
    const { manifest, roomGeometry, results, ephemeris, ephemManifest, glbBytes, verifiedHashes } = bundle;

    slatsRemovedHiddenSet = new Set(roomGeometry.simulation_component_contract.slats_removed_hidden_part_ids);

    // Build cutaway-independent physical shadow enclosure & opaque shutter from canonical room_geometry.json
    const shadowRig = buildPhysicalShadowEnclosure({
      roomBoundsOptical: roomGeometry.room_bounds_optical_m,
      apertureOptical: roomGeometry.window_mount.glazing_aperture_optical_m,
    });
    shadowEnclosure = shadowRig.enclosure;
    opaqueShutter = shadowRig.opaqueShutter;
    scene.add(shadowEnclosure);
    scene.add(opaqueShutter);

    // Build visible 3D Solar Observatory strictly from verified Ladybug ephemeris & shared ROOM_CENTER_THREEJS target
    solarObservatory = createSolarObservatory(ephemeris, { targetThreejs: ROOM_CENTER_THREEJS });
    scene.add(solarObservatory.root);

    // Mount frozen CAD GLB at exact room_geometry.json transform [-0.60, +0.60, 0.0]
    const [gx, gy, gz] = roomGeometry.window_mount.glb_position_threejs_m;
    windowMount.position.set(gx, gy, gz);

    const loader = new GLTFLoader();
    const gltf = await new Promise((resolve, reject) => loader.parse(glbBytes, '', resolve, reject));
    const partById = new Map(bundle.shadeSpec.parts.map((p) => [p.id, p]));
    gltf.scene.traverse((obj) => {
      if (obj.isMesh) {
        const pid = obj.userData?.part_id || obj.name;
        if (!partById.has(pid)) {
          throw new Error(`Unexpected mesh in verified GLB: ${pid}`);
        }
        const role = obj.userData?.role || partById.get(pid).role;
        if (role === 'glass') {
          obj.material = new THREE.MeshPhysicalMaterial({
            color: 0xd8ecf2,
            transparent: true,
            opacity: 0.22,
            roughness: 0.08,
            metalness: 0.04,
            depthWrite: false,
          });
          obj.castShadow = false;
          obj.receiveShadow = false;
        } else {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
        cadNodes.set(pid, obj);
        originalCadMaterials.set(pid, obj.material);
      }
    });
    windowMount.add(gltf.scene);

    if (cadNodes.size !== 51) {
      throw new Error(`Expected 51 named CAD parts in shade_full.glb, loaded ${cadNodes.size}`);
    }

    buildWorkplaneOverlay(roomGeometry);
    buildLessonsAccordion();

    // Populate Provenance panel
    $('prov-bundle').textContent = manifest.bundle_id;
    $('prov-solver').textContent = results.radiance_version;
    $('prov-ephem-engine').textContent = `ladybug-core ${ephemManifest.ladybug_core_version} (${ephemManifest.cadence_minutes} min PST)`;
    $('prov-ephem-sha').textContent = `${verifiedHashes.ephemerisData.slice(0, 14)}…`;
    const maxM1Diff = Math.max(...Object.values(results.m1_direct_crosscheck.states).map((s) => s.abs_diff_pp));
    $('prov-m1').textContent = `PASS (max ${maxM1Diff.toFixed(2)} pp ≤ 1.0)`;
    const maxConv = Math.max(...results.convergence_audit.checks.map((c) => Math.max(c.mean_rel_delta, c.median_rel_delta)));
    $('prov-conv').textContent = `PASS (max ${(maxConv * 100).toFixed(2)}% < 5%)`;
    const shutterMax = results.negative_controls.opaque_shuttered_aperture.max_lux;
    $('prov-shutter').textContent = `PASS (${shutterMax.toFixed(4)} ≤ 0.2 lux)`;
    $('prov-glb').textContent = `${verifiedHashes.glb.slice(0, 14)}…`;

    $('integrity-badge').textContent = 'SHA-256 Verified';
    $('integrity-badge').className = 'pill pill-ok';

    // Validate optional URL query parameters fail-closed
    const params = new URLSearchParams(window.location.search);
    const qMode = params.get('mode');
    const qSky = params.get('sky');
    const qDate = params.get('date');
    const qMinute = params.get('minute');
    const qState = params.get('state');
    const qUnits = params.get('units');
    if (qSky) {
      if (!REQUIRED_SKY_CASES.includes(qSky)) {
        throw new Error(`Invalid URL sky parameter: "${qSky}"`);
      }
      state.sky = qSky;
      state.dateId = SKY_TO_DATE_MINUTE[qSky].dateId;
      state.minutePst = SKY_TO_DATE_MINUTE[qSky].minutePst;
    }
    if (qDate) {
      if (!REQUIRED_EPHEMERIS_DATES.includes(qDate)) {
        throw new Error(`Invalid URL date parameter: "${qDate}"`);
      }
      state.dateId = qDate;
    }
    if (qMinute !== null) {
      const m = Number(qMinute);
      if (!Number.isFinite(m) || m < 0 || m > 1435 || m % 5 !== 0) {
        throw new Error(`Invalid URL minute parameter: "${qMinute}"`);
      }
      state.minutePst = m;
    }
    if (qState) {
      if (!REQUIRED_WINDOW_STATES.includes(qState)) {
        throw new Error(`Invalid URL window state parameter: "${qState}"`);
      }
      state.windowState = qState;
    }
    if (qMode) {
      if (!['architectural', 'engineering', 'scientific'].includes(qMode)) {
        throw new Error(`Invalid URL mode parameter: "${qMode}"`);
      }
      state.mode = qMode;
    }
    if (qUnits) {
      if (!UNIT_SYSTEMS.includes(qUnits)) {
        throw new Error(`Invalid URL units parameter: "${qUnits}"`);
      }
      state.unitSystem = qUnits;
    }

    setUnitSystem(state.unitSystem);
    syncWindowStateButtons();
    syncModeSceneVisibility();
    setCameraPreset(state.mode === 'engineering' ? 'window' : state.mode === 'scientific' ? 'plan' : 'living');
    const soft = parseSoftViewParams(params);
    if (soft.layer) selectLayer(soft.layer);
    if (soft.camera) setCameraPreset(soft.camera);
    if (soft.ignored.length) showUrlNotice(`Ignored unknown link values: ${soft.ignored.join(', ')}`);
    app.dataset.ready = 'true';
    scheduleUrlWrite();

    // Expose read-only + controlled inspection API for Playwright QA
    window.__lwDaylight = {
      getState: () => ({ ...state, matched: isMatchedScientificConfig(), cadPartCount: cadNodes.size }),
      setMode,
      selectSky,
      selectDate,
      setMinutePst,
      setSolarPathOn,
      selectWindowState,
      selectLayer,
      setCameraPreset,
      setUnitSystem,
      setAnalyticalPlane,
      setDirectOnlyVisual,
      setOpaqueWindow,
      setAnalyticalOverlay,
      setCustomSolarAngle,
      setFreeAngle: (deg) => {
        if (fatalErrorActive) return;
        stopPlayback();
        state.mode = 'engineering';
        state.freeAngleDeg = deg;
        syncModeSceneVisibility();
        syncWindowStateButtons();
      },
      isWorkplaneVisible: () => workplaneGroup.visible,
      getVisibleCadParts: () => Array.from(cadNodes.entries()).filter(([, m]) => m.visible).map(([id]) => id),
      getWindowMountPosition: () => windowMount.position.toArray(),
      getActiveSolarSpec,
      getSunVectorDiagnostics: () => ({
        lightPosition: sunLight.position.toArray(),
        targetPosition: sunLight.target.position.toArray(),
        lightVisible: sunLight.visible,
        lightIntensity: sunLight.intensity,
        solar: getActiveSolarSpec(),
        alignment: lastSunAlignment,
      }),
      getObservatoryDiagnostics: () => solarObservatory?.getDiagnostics() ?? null,
      getAnalyticalFootprint: () => lastFootprint,
      getShadowEnclosureStatus: () => ({
        enclosureVisible: Boolean(shadowEnclosure?.visible),
        shutterVisible: Boolean(opaqueShutter?.visible),
        occluderCount: shadowEnclosure?.children?.length ?? 0,
      }),
    };
  } catch (err) {
    showFatalError('Dataset or CAD Verification Failed', err instanceof Error ? err.message : String(err));
  }
}

init();
