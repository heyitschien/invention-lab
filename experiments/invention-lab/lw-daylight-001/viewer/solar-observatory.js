/**
 * 3D Visible Solar Observatory Instrument (Three.js).
 *
 * Expresses the exact Ladybug optical solar vector [sx, sy, sz] mapped to
 * Three.js [sx, sz, -sy] relative to the shared target ROOM_CENTER_THREEJS
 * ([0, 1.35, -2.5]) — identical to sunLight.target.position.
 *
 * Display radius (5.6 m) and sun sphere diameter (0.56 m) are illustrative
 * instrument scales, NOT astronomical distance/size. Every mesh/line is
 * strictly non-occluding (castShadow=false, receiveShadow=false) and adds
 * ZERO extra light sources.
 */

import * as THREE from 'three';
import {
  computeDirectionalLightPosition,
  ROOM_CENTER_THREEJS,
} from './sunlight-math.js';

export const OBSERVATORY_RADIUS_M = 5.6;

const SEASON_COLORS = {
  mar21: 0xc97a16, // Equinox: warm amber
  jun21: 0xd95f3b, // Summer: warm coral-terracotta
  dec21: 0x2b7a9b, // Winter: crisp winter sky blue
};

function makeTextSprite(text, { bg = 'rgba(251, 248, 243, 0.92)', fg = '#24211d', border = '#c5b6a1', fontSize = 30, scale = 0.72 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 112;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`;
  const metrics = ctx.measureText(text);
  const padX = 28;
  const boxW = Math.min(canvas.width - 16, Math.max(88, metrics.width + padX * 2));
  const boxH = 66;
  const bx = (canvas.width - boxW) / 2;
  const by = (canvas.height - boxH) / 2;

  ctx.fillStyle = bg;
  ctx.strokeStyle = border;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, 33);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scale * (canvas.width / canvas.height), scale, 1);
  sprite.renderOrder = 20;
  return { sprite, canvas, ctx, tex };
}

function updateBadgeSprite(spriteHandle, text, { bg = 'rgba(251, 248, 243, 0.94)', fg = '#24211d', border = '#c97a16', fontSize = 28 } = {}) {
  const { canvas, ctx, tex } = spriteHandle;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  const metrics = ctx.measureText(text);
  const padX = 24;
  const boxW = Math.min(canvas.width - 12, Math.max(120, metrics.width + padX * 2));
  const boxH = 62;
  const bx = (canvas.width - boxW) / 2;
  const by = (canvas.height - boxH) / 2;

  ctx.fillStyle = bg;
  ctx.strokeStyle = border;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, 31);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
  tex.needsUpdate = true;
}

export function createSolarObservatory(ephemeris, { targetThreejs = ROOM_CENTER_THREEJS, radiusM = OBSERVATORY_RADIUS_M } = {}) {
  const root = new THREE.Group();
  root.name = 'solar_observatory_instrument';
  root.visible = false;

  const targetVec = new THREE.Vector3(...targetThreejs);

  // 1. Celestial Horizon Ring at Y = target.y (exact alt = 0 deg elevation!)
  const ringPts = [];
  const segs = 128;
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    ringPts.push(new THREE.Vector3(
      targetVec.x + Math.cos(a) * radiusM,
      targetVec.y,
      targetVec.z + Math.sin(a) * radiusM,
    ));
  }
  const horizonRing = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(ringPts),
    new THREE.LineBasicMaterial({ color: 0x6b645c, transparent: true, opacity: 0.65 }),
  );
  horizonRing.name = 'observatory_horizon_ring';
  root.add(horizonRing);

  // Cardinal axis ticks (N-S and E-W along horizon plane)
  const spokeVerts = [
    targetVec.x - radiusM, targetVec.y, targetVec.z,
    targetVec.x + radiusM, targetVec.y, targetVec.z,
    targetVec.x, targetVec.y, targetVec.z - radiusM,
    targetVec.x, targetVec.y, targetVec.z + radiusM,
  ];
  const spokeGeom = new THREE.BufferGeometry();
  spokeGeom.setAttribute('position', new THREE.Float32BufferAttribute(spokeVerts, 3));
  const spokes = new THREE.LineSegments(
    spokeGeom,
    new THREE.LineBasicMaterial({ color: 0x8d8376, transparent: true, opacity: 0.35 }),
  );
  root.add(spokes);

  // Cardinal Compass Badges (Three.js: +X=East, -X=West, -Z=North, +Z=South/Window)
  const cardinals = [
    { label: 'S · South', pos: [targetVec.x, targetVec.y + 0.16, targetVec.z + radiusM + 0.58], border: '#8c5a32', fg: '#8c5a32' },
    { label: 'N · North', pos: [targetVec.x, targetVec.y + 0.16, targetVec.z - radiusM - 0.58], border: '#6b645c', fg: '#46413b' },
    { label: 'E · East', pos: [targetVec.x + radiusM + 0.58, targetVec.y + 0.16, targetVec.z], border: '#6b645c', fg: '#46413b' },
    { label: 'W · West', pos: [targetVec.x - radiusM - 0.58, targetVec.y + 0.16, targetVec.z], border: '#6b645c', fg: '#46413b' },
  ];
  for (const c of cardinals) {
    const { sprite } = makeTextSprite(c.label, { border: c.border, fg: c.fg, fontSize: 30, scale: 0.62 });
    sprite.position.set(...c.pos);
    sprite.name = `compass_${c.label[0]}`;
    root.add(sprite);
  }

  // 2. Seasonal Daylight Arcs (Mar 21, Jun 21, Dec 21)
  const seasonArcsGroup = new THREE.Group();
  seasonArcsGroup.name = 'observatory_seasonal_arcs';
  root.add(seasonArcsGroup);

  const arcRefs = new Map();
  for (const dateId of ephemeris.date_order) {
    const dayObj = ephemeris.dates[dateId];
    const aboveSamples = dayObj.samples.filter((s) => s.above_horizon);
    const pts = aboveSamples.map((s) => {
      const p = computeDirectionalLightPosition(targetThreejs, s.sun_vector_toward_sun, radiusM);
      return new THREE.Vector3(...p);
    });
    if (pts.length < 2) continue;

    const curve = new THREE.CatmullRomCurve3(pts);
    const tubeGeom = new THREE.TubeGeometry(curve, Math.max(48, pts.length), 0.026, 8, false);
    const tubeMat = new THREE.MeshBasicMaterial({
      color: SEASON_COLORS[dateId] ?? 0xc97a16,
      transparent: true,
      opacity: 0.92,
    });
    const tubeMesh = new THREE.Mesh(tubeGeom, tubeMat);
    tubeMesh.name = `solar_arc_active_${dateId}`;

    const thinLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({
        color: SEASON_COLORS[dateId] ?? 0xc97a16,
        transparent: true,
        opacity: 0.42,
      }),
    );
    thinLine.name = `solar_arc_ref_${dateId}`;

    seasonArcsGroup.add(tubeMesh);
    seasonArcsGroup.add(thinLine);
    arcRefs.set(dateId, { tubeMesh, thinLine, aboveSamples });
  }

  // 3. Clickable Sample Nodes along the active date's daylight path (every 15 min + whole-hour markers)
  const pickNodesGroup = new THREE.Group();
  pickNodesGroup.name = 'observatory_pick_nodes';
  root.add(pickNodesGroup);

  let activePickMesh = null;
  let activePickMinutes = [];
  let builtPickDateId = null;

  function rebuildPickNodesForDate(dateId) {
    if (builtPickDateId === dateId) return;
    builtPickDateId = dateId;
    while (pickNodesGroup.children.length > 0) {
      const ch = pickNodesGroup.children.pop();
      if (ch.geometry) ch.geometry.dispose();
      if (ch.material) ch.material.dispose();
    }
    const dayObj = ephemeris.dates[dateId];
    if (!dayObj) return;
    const nodeSamples = dayObj.samples.filter((s) => s.above_horizon && (s.minute_pst % 15 === 0));
    activePickMinutes = nodeSamples.map((s) => s.minute_pst);
    const geom = new THREE.SphereGeometry(0.085, 12, 10);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const inst = new THREE.InstancedMesh(geom, mat, nodeSamples.length);
    inst.name = `observatory_nodes_${dateId}`;
    const dummy = new THREE.Object3D();
    const hourColor = new THREE.Color(SEASON_COLORS[dateId] ?? 0xc97a16);
    const quarterColor = new THREE.Color(0xf6ead6);
    for (let i = 0; i < nodeSamples.length; i += 1) {
      const s = nodeSamples[i];
      const p = computeDirectionalLightPosition(targetThreejs, s.sun_vector_toward_sun, radiusM);
      const isWholeHour = s.minute_pst % 60 === 0;
      const isNoon = s.minute_pst === 720;
      dummy.position.set(p[0], p[1], p[2]);
      const sc = isNoon ? 1.45 : isWholeHour ? 1.05 : 0.55;
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      inst.setColorAt(i, isWholeHour ? hourColor : quarterColor);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    pickNodesGroup.add(inst);
    activePickMesh = inst;
  }

  // 4. Visible Sun Marker (strictly non-occluding, hidden when altitude <= 0)
  const sunMarkerGroup = new THREE.Group();
  sunMarkerGroup.name = 'observatory_sun_marker';
  const sunCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 24, 18),
    new THREE.MeshBasicMaterial({ color: 0xffd25a }),
  );
  const sunHalo = new THREE.Mesh(
    new THREE.SphereGeometry(0.35, 24, 18),
    new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.28, depthWrite: false }),
  );
  sunMarkerGroup.add(sunCore, sunHalo);
  root.add(sunMarkerGroup);

  const sunLabelHandle = makeTextSprite('12:00 PST · 56.5°', {
    bg: 'rgba(255, 249, 235, 0.95)',
    fg: '#7a4100',
    border: '#d4861e',
    fontSize: 28,
    scale: 0.58,
  });
  sunLabelHandle.sprite.name = 'observatory_sun_label';
  root.add(sunLabelHandle.sprite);

  // 5. Directional Ray Guide from Sun Marker to Window Aperture Center (or Room Center if North-side)
  const rayGeom = new THREE.BufferGeometry();
  rayGeom.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
  const rayMat = new THREE.LineBasicMaterial({ color: 0xe08a1e, transparent: true, opacity: 0.8 });
  const rayLine = new THREE.Line(rayGeom, rayMat);
  rayLine.name = 'observatory_sun_ray';
  root.add(rayLine);

  // Enforce zero shadow casting/receiving on every child of the observatory
  root.traverse((obj) => {
    obj.castShadow = false;
    obj.receiveShadow = false;
  });

  function update({ visible, dateId, solarSpec, isCustomSolar = false }) {
    root.visible = Boolean(visible);

    for (const [did, refs] of arcRefs.entries()) {
      const isSelected = !isCustomSolar && did === dateId;
      refs.tubeMesh.visible = isSelected;
      refs.thinLine.visible = !isSelected;
    }

    if (!isCustomSolar && dateId) {
      rebuildPickNodesForDate(dateId);
      pickNodesGroup.visible = true;
    } else {
      pickNodesGroup.visible = false;
    }

    const above = solarSpec.altitudeDeg > 0;
    const southIncident = above && solarSpec.sunVectorOptical[1] < -1e-6;
    const pos = computeDirectionalLightPosition(targetThreejs, solarSpec.sunVectorOptical, radiusM);

    sunMarkerGroup.position.set(pos[0], pos[1], pos[2]);
    sunMarkerGroup.visible = above;

    sunLabelHandle.sprite.position.set(pos[0], pos[1] + 0.56, pos[2]);
    sunLabelHandle.sprite.visible = above;
    if (above) {
      const timeStr = isCustomSolar ? 'Custom' : `${solarSpec.timePst} PST`;
      const tag = southIncident ? `${timeStr} · ${solarSpec.altitudeDeg.toFixed(1)}°` : `${timeStr} · ${solarSpec.altitudeDeg.toFixed(1)}° (North)`;
      updateBadgeSprite(sunLabelHandle, tag, {
        border: southIncident ? '#d4861e' : '#5c6b78',
        fg: southIncident ? '#7a4100' : '#334155',
      });
    }

    rayLine.visible = above;
    if (above) {
      // Trace ray from visible sun marker toward glazing center (0, 1.35, 0) when south-incident, else toward room center
      const aim = southIncident ? [0.0, 1.35, 0.0] : targetThreejs;
      const posAttr = rayLine.geometry.getAttribute('position');
      posAttr.setXYZ(0, pos[0], pos[1], pos[2]);
      posAttr.setXYZ(1, aim[0], aim[1], aim[2]);
      posAttr.needsUpdate = true;
      rayLine.material.color.setHex(southIncident ? 0xe08a1e : 0x64748b);
      rayLine.material.opacity = southIncident ? 0.82 : 0.45;
    }
  }

  function pickMinuteAtRaycaster(raycaster) {
    if (!root.visible || !pickNodesGroup.visible || !activePickMesh) return null;
    const hits = raycaster.intersectObject(activePickMesh, false);
    if (!hits.length) return null;
    const idx = hits[0].instanceId;
    if (idx === undefined || idx < 0 || idx >= activePickMinutes.length) return null;
    return activePickMinutes[idx];
  }

  function getDiagnostics() {
    return {
      observatoryVisible: root.visible,
      sunMarkerVisible: sunMarkerGroup.visible,
      markerPosition: sunMarkerGroup.position.toArray(),
      targetPosition: [...targetThreejs],
      radiusM,
      rayVisible: rayLine.visible,
      activeArcDateId: builtPickDateId,
    };
  }

  return { root, update, pickMinuteAtRaycaster, getDiagnostics };
}
