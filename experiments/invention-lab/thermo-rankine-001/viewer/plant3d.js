import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export const COMPONENT_INFO = Object.freeze({
  pump: {
    id: 'pump',
    name: 'Feedwater Pump',
    process: '1 → 2',
    role: 'Pressurizes saturated condensate from condenser pressure P₁ to boiler pressure P₂.',
    equation: 'w_p = h₂ − h₁ = (h₂s − h₁) / η_p',
    view: 'pump',
    stepId: '1-2',
  },
  boiler: {
    id: 'boiler',
    name: 'Boiler & Superheater',
    process: '2 → 3',
    role: 'Adds heat at constant pressure P₂: warms compressed water, boils it in the drum, and superheats vapor to T₃.',
    equation: 'q_in = h₃ − h₂',
    view: 'boiler',
    stepId: '2-3',
  },
  turbine: {
    id: 'turbine',
    name: 'Multi-Stage Steam Turbine',
    process: '3 → 4',
    role: 'Expands high-pressure superheated steam through rotor stages to convert enthalpy into shaft work.',
    equation: 'w_t = h₃ − h₄ = η_t (h₃ − h₄s)',
    view: 'turbine',
    stepId: '3-4',
  },
  generator: {
    id: 'generator',
    name: 'Synchronous Generator',
    process: 'Shaft Output',
    role: 'Coupled directly to the turbine shaft. Reported Ẇ_net is net shaft power (generator electrical losses excluded).',
    equation: 'Ẇ_net = ṁ (w_t − w_p)',
    view: 'turbine',
    stepId: '3-4',
  },
  condenser: {
    id: 'condenser',
    name: 'Surface Condenser',
    process: '4 → 1',
    role: 'Rejects heat at constant low pressure P₄ across cooling-water tubes until exhaust fully condenses to State 1.',
    equation: 'q_out = h₄ − h₁',
    view: 'condenser',
    stepId: '4-1',
  },
});

export const CAMERA_PRESETS = Object.freeze({
  overview: { pos: [0.45, 3.85, 13.8], target: [0.45, 1.92, 0.0], label: 'Overview' },
  boiler: { pos: [-4.6, 2.75, 5.8], target: [-3.1, 2.05, 0.0], label: 'Boiler' },
  turbine: { pos: [3.2, 3.55, 5.6], target: [3.05, 2.6, 0.0], label: 'Turbine & Gen' },
  condenser: { pos: [2.6, 1.85, 5.1], target: [2.35, 0.95, 0.0], label: 'Condenser' },
  pump: { pos: [-0.95, 1.55, 3.8], target: [-0.95, 0.65, 0.0], label: 'Pump' },
});

// 3D anchor positions for States 1–4 callouts
const STATE_ANCHORS = {
  '1': new THREE.Vector3(0.45, 0.56, 0.25),
  '2': new THREE.Vector3(-1.95, 1.04, 0.25),
  '3': new THREE.Vector3(-0.35, 3.88, 0.25),
  '4': new THREE.Vector3(2.35, 1.82, 0.35),
};

const ENERGY_ANCHORS = {
  qin: new THREE.Vector3(-3.2, 0.24, 1.15),
  qout: new THREE.Vector3(3.75, 0.72, 0.85),
  wnet: new THREE.Vector3(3.45, 3.58, 0.2),
  wp: new THREE.Vector3(-0.95, 1.44, -0.35),
};

function makeGlassMaterial(color = 0x9ad8f0, opacity = 0.22) {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.12,
    metalness: 0.05,
    transmission: 0.55,
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function makePipeSegment(points, radius, material, radialSegments = 16) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.2);
  const geom = new THREE.TubeGeometry(curve, 36, radius, radialSegments, false);
  const mesh = new THREE.Mesh(geom, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, curve };
}

function makeFlange(position, direction, outerRadius, material) {
  const geom = new THREE.CylinderGeometry(outerRadius, outerRadius, 0.075, 20);
  const mesh = new THREE.Mesh(geom, material);
  mesh.position.copy(position);
  const up = new THREE.Vector3(0, 1, 0);
  const dir = direction.clone().normalize();
  if (dir.lengthSq() > 0.001) {
    mesh.quaternion.setFromUnitVectors(up, dir);
  }
  return mesh;
}

function makeChevronArrow(color, emissiveIntensity = 0.75) {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity,
    roughness: 0.3,
    metalness: 0.2,
  });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.38, 12), mat);
  shaft.position.y = -0.14;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.115, 0.24, 14), mat);
  head.position.y = 0.16;
  group.add(shaft, head);
  return { group, mat };
}

export class RankinePlant3D {
  constructor(canvas, calloutLayer, options = {}) {
    this.canvas = canvas;
    this.calloutLayer = calloutLayer;
    this.onSelectComponent = options.onSelectComponent || (() => {});
    this.reducedMotion = Boolean(options.reducedMotion);

    this.playing = !this.reducedMotion;
    this.speed = 1.0;
    this.simTime = 0;
    this.showLabels = true;
    this.selectedComponent = null;
    this.activeStep = 'all';
    this.currentView = 'overview';
    this.cycleData = null;

    this.cameraTween = null;
    this.componentGroups = new Map();
    this.componentBaseMaterials = new Map();
    this.pickMeshes = [];
    this.calloutNodes = {};
    this.energyNodes = {};

    this.initScene();
    this.buildDeck();
    this.buildBoiler();
    this.buildTurbineAndGenerator();
    this.buildCondenser();
    this.buildPump();
    this.buildPipingAndParticles();
    this.buildCallouts();
    this.bindEvents();
    this.resize();
    this.renderFrame(0);
  }

  initScene() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x07111a, 0.022);

    this.camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 80);
    const p = CAMERA_PRESETS.overview;
    this.camera.position.set(...p.pos);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 2.6;
    this.controls.maxDistance = 19.5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(...p.target);
    this.controls.update();

    // Studio three-point + hemisphere industrial lighting
    const hemi = new THREE.HemisphereLight(0xbbe0ff, 0x162938, 1.2);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff5e8, 2.45);
    key.position.set(7.5, 11.0, 9.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -7.5;
    key.shadow.camera.right = 7.5;
    key.shadow.camera.top = 7.5;
    key.shadow.camera.bottom = -3.5;
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x88c4e8, 1.05);
    fill.position.set(-7.0, 4.5, 8.0);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0x52c7e8, 1.25);
    rim.position.set(-8.5, 6.5, -7.0);
    this.scene.add(rim);

    // Dynamic furnace glow light
    this.boilerLight = new THREE.PointLight(0xff7b29, 3.8, 7.0, 1.5);
    this.boilerLight.position.set(-3.2, 0.95, 0.6);
    this.scene.add(this.boilerLight);

    // Subtle generator cyan accent light
    this.genLight = new THREE.PointLight(0x3de6c4, 1.8, 4.5, 1.6);
    this.genLight.position.set(4.25, 2.9, 0.9);
    this.scene.add(this.genLight);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.pointerDownPos = { x: 0, y: 0 };
  }

  registerComponent(id, group) {
    group.userData.componentId = id;
    this.componentGroups.set(id, group);
    const mats = [];
    group.traverse((child) => {
      if (child.isMesh) {
        child.userData.componentId = id;
        this.pickMeshes.push(child);
        if (child.material && child.material.emissive && !child.userData.keepEmissive) {
          mats.push({
            mat: child.material,
            baseEmissive: child.material.emissive.clone(),
            baseIntensity: child.material.emissiveIntensity ?? 0,
          });
        }
      }
    });
    this.componentBaseMaterials.set(id, mats);
    this.scene.add(group);
  }

  buildDeck() {
    const deckGroup = new THREE.Group();

    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x0d1b26,
      roughness: 0.72,
      metalness: 0.35,
    });
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.24, 5.4), plinthMat);
    plinth.position.set(0.35, -0.12, 0);
    plinth.receiveShadow = true;
    deckGroup.add(plinth);

    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x26485d,
      roughness: 0.45,
      metalness: 0.65,
    });
    const trim = new THREE.Mesh(new THREE.BoxGeometry(11.72, 0.05, 5.52), trimMat);
    trim.position.set(0.35, -0.02, 0);
    deckGroup.add(trim);

    // Subtle engineering floor grid
    const grid = new THREE.GridHelper(11.0, 22, 0x28546d, 0x152c3b);
    grid.position.set(0.35, 0.004, 0);
    grid.scale.set(1, 1, 0.45);
    deckGroup.add(grid);

    // Elevated steel platform supporting turbine & generator
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x203444,
      roughness: 0.5,
      metalness: 0.75,
    });
    const tableTop = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.14, 2.0), steelMat);
    tableTop.position.set(3.25, 1.98, 0);
    tableTop.castShadow = true;
    tableTop.receiveShadow = true;
    deckGroup.add(tableTop);

    // 4 Support columns for turbine deck (leaving open clearance for condenser below!)
    const colGeom = new THREE.BoxGeometry(0.14, 1.98, 0.14);
    for (const [cx, cz] of [
      [1.42, -0.86],
      [1.42, 0.86],
      [5.08, -0.86],
      [5.08, 0.86],
    ]) {
      const col = new THREE.Mesh(colGeom, steelMat);
      col.position.set(cx, 0.99, cz);
      col.castShadow = true;
      col.receiveShadow = true;
      deckGroup.add(col);
    }

    this.scene.add(deckGroup);
  }

  buildBoiler() {
    const g = new THREE.Group();
    g.position.set(-3.2, 0, 0);

    const casingMat = new THREE.MeshStandardMaterial({ color: 0x354b5c, roughness: 0.5, metalness: 0.62 });
    const refractoryMat = new THREE.MeshStandardMaterial({ color: 0x3a261f, roughness: 0.88, metalness: 0.1 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x5c7282, roughness: 0.35, metalness: 0.82 });
    const hotCoilMat = new THREE.MeshStandardMaterial({
      color: 0xd98743,
      emissive: 0xff6a1a,
      emissiveIntensity: 0.32,
      roughness: 0.32,
      metalness: 0.75,
    });
    this.superheaterMat = hotCoilMat;

    // Base pedestal
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.24, 2.0), casingMat);
    base.position.set(0, 0.12, 0);
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    // Cutaway outer shell (back, left, right, roof — open front for cutaway clarity!)
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(2.16, 3.7, 0.14), casingMat);
    backWall.position.set(0, 2.08, -0.88);
    backWall.castShadow = true;
    g.add(backWall);

    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.7, 1.9), casingMat);
    leftWall.position.set(-1.02, 2.08, 0);
    leftWall.castShadow = true;
    g.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.7, 1.9), casingMat);
    rightWall.position.set(1.02, 2.08, 0);
    rightWall.castShadow = true;
    g.add(rightWall);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.14, 1.96), casingMat);
    roof.position.set(0, 3.96, 0);
    roof.castShadow = true;
    g.add(roof);

    // Front cutaway glass viewport frame
    const glassFront = new THREE.Mesh(new THREE.PlaneGeometry(1.92, 3.55), makeGlassMaterial(0xffd2a6, 0.08));
    glassFront.position.set(0, 2.08, 0.92);
    g.add(glassFront);

    // Refractory firebox liner
    const hearth = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.14, 1.6), refractoryMat);
    hearth.position.set(0, 0.3, -0.05);
    g.add(hearth);

    // Radiant burner core (3 flame cones + glowing ember bed)
    this.flameMeshes = [];
    const emberMat = new THREE.MeshStandardMaterial({
      color: 0xff5a1f,
      emissive: 0xff4500,
      emissiveIntensity: 1.5,
      roughness: 0.4,
    });
    const emberBed = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.12, 1.05), emberMat);
    emberBed.position.set(0, 0.41, -0.06);
    emberBed.userData.keepEmissive = true;
    g.add(emberBed);
    this.emberMat = emberMat;

    for (const fx of [-0.46, 0, 0.46]) {
      const fMat = new THREE.MeshStandardMaterial({
        color: 0xffc857,
        emissive: 0xff7b1c,
        emissiveIntensity: 1.9,
        transparent: true,
        opacity: 0.88,
        roughness: 0.2,
      });
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.72, 14), fMat);
      flame.position.set(fx, 0.78, -0.06);
      flame.userData.keepEmissive = true;
      flame.userData.baseY = 0.78;
      flame.userData.phase = fx * 3.1;
      g.add(flame);
      this.flameMeshes.push(flame);
    }

    // Waterwall riser tubes (6 vertical tubes rising into steam drum)
    for (let i = 0; i < 6; i++) {
      const x = -0.68 + i * 0.27;
      const frac = i / 5;
      const tubeColor = new THREE.Color().lerpColors(new THREE.Color(0x3e8ed0), new THREE.Color(0xd98a4a), 0.35 + frac * 0.35);
      const tMat = new THREE.MeshStandardMaterial({
        color: tubeColor,
        roughness: 0.35,
        metalness: 0.72,
      });
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.05, 12), tMat);
      tube.position.set(x, 1.82, -0.52);
      g.add(tube);
    }

    // Cutaway horizontal Steam Drum (upper-mid boiler)
    const drumGroup = new THREE.Group();
    drumGroup.position.set(0, 2.72, 0.08);

    const drumBack = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.38, 1.62, 24, 1, true, Math.PI * 0.5, Math.PI),
      steelMat
    );
    drumBack.rotation.z = Math.PI / 2;
    drumGroup.add(drumBack);

    const drumGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.38, 1.62, 24, 1, true, -Math.PI * 0.5, Math.PI),
      makeGlassMaterial(0xb4e3f8, 0.28)
    );
    drumGlass.rotation.z = Math.PI / 2;
    drumGroup.add(drumGlass);

    // Liquid half inside steam drum
    const liquidMat = new THREE.MeshStandardMaterial({
      color: 0x228be6,
      emissive: 0x0c4a80,
      emissiveIntensity: 0.45,
      roughness: 0.2,
      metalness: 0.1,
    });
    const liquidHalf = new THREE.Mesh(
      new THREE.CylinderGeometry(0.34, 0.34, 1.56, 20, 1, false, Math.PI * 0.5, Math.PI),
      liquidMat
    );
    liquidHalf.rotation.z = Math.PI / 2;
    liquidHalf.rotation.x = Math.PI / 2;
    liquidHalf.userData.keepEmissive = true;
    drumGroup.add(liquidHalf);

    // Drum end caps
    for (const dx of [-0.81, 0.81]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.38, 18, 12), steelMat);
      cap.scale.set(0.35, 1, 1);
      cap.position.x = dx;
      drumGroup.add(cap);
    }
    g.add(drumGroup);

    // Superheater serpentine coil bank (top zone Y = 3.25..3.75)
    for (let row = 0; row < 3; row++) {
      const z = -0.35 + row * 0.35;
      const pts = [
        new THREE.Vector3(-0.72, 3.28, z),
        new THREE.Vector3(0.68, 3.36, z),
        new THREE.Vector3(-0.68, 3.52, z),
        new THREE.Vector3(0.76, 3.65, z),
      ];
      const { mesh } = makePipeSegment(pts, 0.042, hotCoilMat, 10);
      mesh.userData.keepEmissive = true;
      g.add(mesh);
    }

    // Heat-In (Q_in) arrow cluster at front-bottom of firebox
    this.qinArrows = new THREE.Group();
    for (const ax of [-0.45, 0, 0.45]) {
      const { group: arrow } = makeChevronArrow(0xff7828, 0.85);
      arrow.position.set(ax, 0.32, 1.15);
      arrow.rotation.x = -0.35;
      arrow.userData.keepEmissive = true;
      this.qinArrows.add(arrow);
    }
    g.add(this.qinArrows);

    this.registerComponent('boiler', g);
  }

  buildTurbineAndGenerator() {
    // --- TURBINE ---
    const tg = new THREE.Group();
    tg.position.set(2.15, 2.65, 0);

    const casingMat = new THREE.MeshStandardMaterial({ color: 0x476378, roughness: 0.38, metalness: 0.76 });
    const rotorMat = new THREE.MeshStandardMaterial({ color: 0xc8d8e4, roughness: 0.24, metalness: 0.92 });
    const bladeMat = new THREE.MeshStandardMaterial({
      color: 0xe6c38d,
      roughness: 0.28,
      metalness: 0.85,
    });

    // Lower half diverging turbine casing (open top-front cutaway)
    const outerShell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.78, 1.72, 28, 1, true, Math.PI * 0.12, Math.PI * 1.18),
      casingMat
    );
    outerShell.rotation.z = Math.PI / 2;
    outerShell.castShadow = true;
    tg.add(outerShell);

    // Translucent cutaway inspection hood on front-top
    const glassHood = new THREE.Mesh(
      new THREE.CylinderGeometry(0.43, 0.79, 1.72, 28, 1, true, -Math.PI * 0.7, Math.PI * 0.82),
      makeGlassMaterial(0xa4dfff, 0.2)
    );
    glassHood.rotation.z = Math.PI / 2;
    tg.add(glassHood);

    // End bearing housings
    const leftEnd = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.14, 24), casingMat);
    leftEnd.rotation.z = Math.PI / 2;
    leftEnd.position.x = -0.88;
    tg.add(leftEnd);

    const rightEnd = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.14, 24), casingMat);
    rightEnd.rotation.z = Math.PI / 2;
    rightEnd.position.x = 0.88;
    tg.add(rightEnd);

    // Spinning rotor assembly (shared visual axis extending into generator)
    this.turbineRotor = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 2.55, 18), rotorMat);
    shaft.rotation.z = Math.PI / 2;
    shaft.position.x = 0.28;
    this.turbineRotor.add(shaft);

    // 5 diverging rotor stages with angled impulse/reaction blades
    const stages = [
      { x: -0.62, r: 0.30, n: 12 },
      { x: -0.32, r: 0.38, n: 14 },
      { x: -0.02, r: 0.47, n: 16 },
      { x: 0.28, r: 0.56, n: 18 },
      { x: 0.58, r: 0.65, n: 20 },
    ];
    for (const st of stages) {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(st.r * 0.65, st.r * 0.65, 0.08, 20), rotorMat);
      disc.rotation.z = Math.PI / 2;
      disc.position.x = st.x;
      this.turbineRotor.add(disc);

      const bladeLen = st.r * 0.52;
      const bladeGeom = new THREE.BoxGeometry(0.06, bladeLen, 0.032);
      for (let b = 0; b < st.n; b++) {
        const ang = (b / st.n) * Math.PI * 2;
        const blade = new THREE.Mesh(bladeGeom, bladeMat);
        const rad = st.r * 0.72;
        blade.position.set(st.x, Math.cos(ang) * rad, Math.sin(ang) * rad);
        blade.rotation.x = ang;
        blade.rotation.y = 0.35;
        this.turbineRotor.add(blade);
      }
    }
    tg.add(this.turbineRotor);

    // Shaft Work Output ring (W_net) around coupling
    const workRingMat = new THREE.MeshStandardMaterial({
      color: 0x3de6c4,
      emissive: 0x20c997,
      emissiveIntensity: 0.9,
      roughness: 0.25,
    });
    this.workRing = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.032, 12, 28, Math.PI * 1.45), workRingMat);
    this.workRing.rotation.y = Math.PI / 2;
    this.workRing.position.set(1.22, 0, 0);
    this.workRing.userData.keepEmissive = true;
    tg.add(this.workRing);

    this.registerComponent('turbine', tg);

    // --- SYNCHRONOUS GENERATOR ---
    const gg = new THREE.Group();
    gg.position.set(4.25, 2.65, 0);

    const genHousingMat = new THREE.MeshStandardMaterial({ color: 0x2b596c, roughness: 0.42, metalness: 0.7 });
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xd97a3a,
      emissive: 0x5c2c0e,
      emissiveIntensity: 0.35,
      roughness: 0.3,
      metalness: 0.88,
    });
    const busMat = new THREE.MeshStandardMaterial({
      color: 0x5df2d6,
      emissive: 0x24d1b2,
      emissiveIntensity: 0.85,
      roughness: 0.25,
    });

    // Cutaway stator shell
    const statorBack = new THREE.Mesh(
      new THREE.CylinderGeometry(0.58, 0.58, 1.32, 26, 1, true, Math.PI * 0.25, Math.PI * 1.35),
      genHousingMat
    );
    statorBack.rotation.z = Math.PI / 2;
    statorBack.castShadow = true;
    gg.add(statorBack);

    const statorGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.59, 0.59, 1.32, 26, 1, true, -Math.PI * 0.4, Math.PI * 0.65),
      makeGlassMaterial(0x7af5e1, 0.22)
    );
    statorGlass.rotation.z = Math.PI / 2;
    gg.add(statorGlass);

    // Cooling ribs
    for (let rx = -0.52; rx <= 0.52; rx += 0.26) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.60, 0.025, 8, 24), genHousingMat);
      rib.rotation.y = Math.PI / 2;
      rib.position.x = rx;
      gg.add(rib);
    }

    // Copper stator winding coils visible through cutaway
    for (let c = 0; c < 8; c++) {
      const ang = (c / 8) * Math.PI * 2;
      const coil = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.11, 0.14), copperMat);
      coil.position.set(0, Math.cos(ang) * 0.45, Math.sin(ang) * 0.45);
      coil.rotation.x = ang;
      gg.add(coil);
    }

    // Generator spinning core
    this.genRotor = new THREE.Group();
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1.15, 16), rotorMat);
    core.rotation.z = Math.PI / 2;
    this.genRotor.add(core);
    for (let p = 0; p < 4; p++) {
      const ang = (p / 4) * Math.PI * 2;
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.14, 0.08), copperMat);
      pole.position.set(0, Math.cos(ang) * 0.30, Math.sin(ang) * 0.30);
      pole.rotation.x = ang;
      this.genRotor.add(pole);
    }
    gg.add(this.genRotor);

    // Terminal box & electrical insulators on top
    const termBox = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.22, 0.48), genHousingMat);
    termBox.position.set(0, 0.68, 0);
    gg.add(termBox);
    for (const bx of [-0.16, 0, 0.16]) {
      const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.048, 0.26, 12), busMat);
      ins.position.set(bx, 0.90, 0);
      ins.userData.keepEmissive = true;
      gg.add(ins);
    }

    // Mounting feet onto elevated deck
    const foot = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.16, 1.0), genHousingMat);
    foot.position.set(0, -0.58, 0);
    gg.add(foot);

    this.registerComponent('generator', gg);
  }

  buildCondenser() {
    const cg = new THREE.Group();
    cg.position.set(2.35, 0.92, 0);

    const shellMat = new THREE.MeshStandardMaterial({ color: 0x263f52, roughness: 0.48, metalness: 0.72 });
    const tubeMat = new THREE.MeshStandardMaterial({ color: 0x7cb8d4, roughness: 0.28, metalness: 0.85 });
    const poolMat = new THREE.MeshStandardMaterial({
      color: 0x1c7ed6,
      emissive: 0x0b4b8a,
      emissiveIntensity: 0.5,
      roughness: 0.18,
      metalness: 0.1,
    });

    // Cutaway horizontal shell
    const shellBack = new THREE.Mesh(
      new THREE.CylinderGeometry(0.68, 0.68, 2.35, 28, 1, true, Math.PI * 0.35, Math.PI * 1.25),
      shellMat
    );
    shellBack.rotation.z = Math.PI / 2;
    shellBack.castShadow = true;
    cg.add(shellBack);

    const shellGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.69, 0.69, 2.35, 28, 1, true, -Math.PI * 0.4, Math.PI * 0.75),
      makeGlassMaterial(0x9be2ff, 0.24)
    );
    shellGlass.rotation.z = Math.PI / 2;
    cg.add(shellGlass);

    // End tube sheets / waterboxes
    for (const ex of [-1.22, 1.22]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.70, 0.70, 0.18, 24), shellMat);
      cap.rotation.z = Math.PI / 2;
      cap.position.x = ex;
      cg.add(cap);
    }

    // Internal horizontal cooling-water tube bundle (13 visible tubes)
    const tubeGeom = new THREE.CylinderGeometry(0.034, 0.034, 2.28, 10);
    const tubeOffsets = [
      [0.18, -0.24], [0.18, 0], [0.18, 0.24],
      [0.02, -0.34], [0.02, -0.12], [0.02, 0.12], [0.02, 0.34],
      [-0.14, -0.24], [-0.14, 0], [-0.14, 0.24],
      [-0.28, -0.14], [-0.28, 0.14],
    ];
    for (const [ty, tz] of tubeOffsets) {
      const tube = new THREE.Mesh(tubeGeom, tubeMat);
      tube.rotation.z = Math.PI / 2;
      tube.position.set(0, ty, tz);
      cg.add(tube);
    }

    // Hotwell saturated liquid pool at bottom
    const hotwell = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.24, 0.92), poolMat);
    hotwell.position.set(0, -0.49, 0);
    hotwell.userData.keepEmissive = true;
    cg.add(hotwell);

    // Saddle supports onto deck
    for (const sx of [-0.75, 0.75]) {
      const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.36, 1.15), shellMat);
      saddle.position.set(sx, -0.74, 0);
      cg.add(saddle);
    }

    // Rejected heat (Q_out) arrows leaving cooling water outlet
    this.qoutArrows = new THREE.Group();
    for (const ay of [-0.22, 0.12]) {
      const { group: arrow } = makeChevronArrow(0x52c7f2, 0.8);
      arrow.position.set(1.52, ay, 0.45);
      arrow.rotation.z = -Math.PI / 2;
      arrow.userData.keepEmissive = true;
      this.qoutArrows.add(arrow);
    }
    cg.add(this.qoutArrows);

    this.registerComponent('condenser', cg);
  }

  buildPump() {
    const pg = new THREE.Group();
    pg.position.set(-0.95, 0.62, 0);

    const voluteMat = new THREE.MeshStandardMaterial({ color: 0x2d5068, roughness: 0.42, metalness: 0.78 });
    const impellerMat = new THREE.MeshStandardMaterial({ color: 0x6cd8f5, roughness: 0.25, metalness: 0.88 });
    const motorMat = new THREE.MeshStandardMaterial({ color: 0x1c3242, roughness: 0.55, metalness: 0.68 });

    // Base plinth
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.14, 1.15), motorMat);
    base.position.set(0, -0.55, -0.18);
    pg.add(base);

    // Volute pump ring casing
    const volute = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.12, 16, 28), voluteMat);
    volute.castShadow = true;
    pg.add(volute);

    const backPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.10, 24), voluteMat);
    backPlate.rotation.x = Math.PI / 2;
    backPlate.position.z = -0.12;
    pg.add(backPlate);

    // Front inspection glass
    const frontGlass = new THREE.Mesh(new THREE.CircleGeometry(0.38, 24), makeGlassMaterial(0x88dcff, 0.3));
    frontGlass.position.z = 0.12;
    pg.add(frontGlass);

    // Spinning 6-vane impeller
    this.pumpImpeller = new THREE.Group();
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.10, 0.16, 16), impellerMat);
    hub.rotation.x = Math.PI / 2;
    this.pumpImpeller.add(hub);
    for (let v = 0; v < 6; v++) {
      const ang = (v / 6) * Math.PI * 2;
      const vane = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.045, 0.11), impellerMat);
      vane.position.set(Math.cos(ang) * 0.17, Math.sin(ang) * 0.17, 0);
      vane.rotation.z = ang + 0.42;
      this.pumpImpeller.add(vane);
    }
    pg.add(this.pumpImpeller);

    // Coupled electric drive motor behind volute
    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.56, 20), motorMat);
    motor.rotation.x = Math.PI / 2;
    motor.position.z = -0.52;
    pg.add(motor);

    // Pump work-in indicator arrow
    const { group: wpArrow } = makeChevronArrow(0xa38cff, 0.85);
    wpArrow.position.set(0, 0.62, -0.42);
    wpArrow.rotation.z = Math.PI;
    wpArrow.scale.setScalar(0.75);
    wpArrow.userData.keepEmissive = true;
    pg.add(wpArrow);

    this.registerComponent('pump', pg);
  }

  buildPipingAndParticles() {
    const pipeGroup = new THREE.Group();
    const pipeGlass = makeGlassMaterial(0xbde7fa, 0.26);
    const flangeMat = new THREE.MeshStandardMaterial({ color: 0x627c8f, roughness: 0.35, metalness: 0.85 });

    // Define exact 4-segment closed loop for pipes AND particle advection
    const seg1Pts = [
      // Condenser hotwell exit -> Pump suction (State 1)
      new THREE.Vector3(1.18, 0.48, 0),
      new THREE.Vector3(0.45, 0.48, 0),
      new THREE.Vector3(-0.48, 0.52, 0),
    ];
    const seg2Pts = [
      // Pump discharge -> Boiler inlet (State 2)
      new THREE.Vector3(-1.35, 0.78, 0),
      new THREE.Vector3(-1.95, 0.78, 0),
      new THREE.Vector3(-2.45, 0.88, 0),
      new THREE.Vector3(-2.65, 1.25, 0),
    ];
    const seg3Pts = [
      // Boiler superheater exit -> Turbine inlet (State 3)
      new THREE.Vector3(-2.22, 3.65, 0),
      new THREE.Vector3(-0.35, 3.65, 0),
      new THREE.Vector3(1.12, 3.65, 0),
      new THREE.Vector3(1.38, 3.12, 0),
    ];
    const seg4Pts = [
      // Turbine exhaust -> Condenser top inlet (State 4)
      new THREE.Vector3(2.58, 2.15, 0),
      new THREE.Vector3(2.38, 1.85, 0),
      new THREE.Vector3(2.35, 1.54, 0),
    ];

    for (const [pts, radius] of [
      [seg1Pts, 0.11],
      [seg2Pts, 0.105],
      [seg3Pts, 0.135],
      [seg4Pts, 0.21],
    ]) {
      const { mesh } = makePipeSegment(pts, radius, pipeGlass, 18);
      pipeGroup.add(mesh);
      // Add flanges at start and end
      pipeGroup.add(makeFlange(pts[0], pts[1].clone().sub(pts[0]), radius * 1.48, flangeMat));
      const last = pts.length - 1;
      pipeGroup.add(makeFlange(pts[last], pts[last].clone().sub(pts[last - 1]), radius * 1.48, flangeMat));
    }
    this.scene.add(pipeGroup);

    // Closed parametric flow loop (4 thermodynamic legs, normalized u in [0, 1])
    // Leg A (0.00..0.18): Condenser -> Pump -> State 1
    // Leg B (0.18..0.34): Pump -> Boiler Inlet (State 2)
    // Leg C (0.34..0.56): Inside Boiler (Waterwall -> Drum -> Superheater)
    // Leg D (0.56..0.76): Superheated Steam Main -> Turbine Inlet (State 3)
    // Leg E (0.76..0.90): Through Turbine -> Exhaust Chute (State 4)
    // Leg F (0.90..1.00): Condensing through Condenser to Hotwell
    this.flowCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(1.55, 0.48, 0),   // Condenser hotwell
        new THREE.Vector3(0.45, 0.48, 0),   // State 1
        new THREE.Vector3(-0.55, 0.55, 0),  // Pump suction
        new THREE.Vector3(-0.95, 0.62, 0),  // Pump center
        new THREE.Vector3(-1.42, 0.78, 0),  // Pump discharge
        new THREE.Vector3(-1.95, 0.78, 0),  // State 2
        new THREE.Vector3(-2.65, 1.15, 0),  // Boiler lower header
        new THREE.Vector3(-3.35, 1.85, -0.35), // Waterwall rise
        new THREE.Vector3(-3.20, 2.72, 0.05),  // Steam drum
        new THREE.Vector3(-3.05, 3.50, 0.05),  // Superheater coils
        new THREE.Vector3(-2.15, 3.65, 0),  // Boiler outlet
        new THREE.Vector3(-0.35, 3.65, 0),  // State 3
        new THREE.Vector3(1.12, 3.62, 0),   // Steam chest
        new THREE.Vector3(1.48, 2.82, 0),   // Turbine inlet
        new THREE.Vector3(2.25, 2.65, 0),   // Mid turbine
        new THREE.Vector3(2.62, 2.18, 0),   // Turbine exhaust hood
        new THREE.Vector3(2.35, 1.72, 0),   // State 4
        new THREE.Vector3(2.35, 1.15, 0),   // Condenser tube bank
        new THREE.Vector3(2.15, 0.56, 0),   // Condenser hotwell collection
      ],
      true,
      'centripetal'
    );

    this.particleCount = 210;
    const pGeom = new THREE.SphereGeometry(0.058, 10, 10);
    const pMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.25,
      metalness: 0.08,
      emissive: 0x102030,
      emissiveIntensity: 0.35,
    });
    this.particles = new THREE.InstancedMesh(pGeom, pMat, this.particleCount);
    this.particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.particles);

    this.particleOffsets = Array.from({ length: this.particleCount }, (_, i) => ({
      u0: i / this.particleCount,
      radial: ((i * 37) % 100) / 100 - 0.5,
      angle: ((i * 73) % 360) * (Math.PI / 180),
      dropletSeed: ((i * 53) % 100) / 100,
    }));

    this._dummy = new THREE.Object3D();
    this._color = new THREE.Color();
    this._cLiquid = new THREE.Color(0x2894ff);
    this._cCompressed = new THREE.Color(0x4fc3ff);
    this._cBoiling = new THREE.Color(0x52e5c7);
    this._cSuperheat = new THREE.Color(0xffa938);
    this._cWetVapor = new THREE.Color(0xbcecff);
    this._cWetDroplet = new THREE.Color(0x2b8ae2);
    this._cDryExhaust = new THREE.Color(0xffcc78);
  }

  buildCallouts() {
    this.calloutLayer.innerHTML = '';
    for (const id of ['1', '2', '3', '4']) {
      const el = document.createElement('div');
      el.className = 'state-callout';
      el.dataset.stateId = id;
      el.innerHTML = `<span class="state-num">${id}</span><span class="state-readout">—</span>`;
      this.calloutLayer.appendChild(el);
      this.calloutNodes[id] = el;
    }

    const energyLabels = [
      { key: 'qin', cls: 'energy-qin', prefix: 'Q̇in' },
      { key: 'qout', cls: 'energy-qout', prefix: 'Q̇out' },
      { key: 'wnet', cls: 'energy-wnet', prefix: 'Ẇnet' },
      { key: 'wp', cls: 'energy-wp', prefix: 'Ẇp' },
    ];
    for (const item of energyLabels) {
      const el = document.createElement('div');
      el.className = `energy-callout ${item.cls}`;
      el.dataset.energyKey = item.key;
      el.textContent = item.prefix;
      this.calloutLayer.appendChild(el);
      this.energyNodes[item.key] = el;
    }
  }

  bindEvents() {
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);

    this.canvas.addEventListener('pointerdown', (e) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.cameraTween = null;
    });

    this.canvas.addEventListener('pointerup', (e) => {
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      if (Math.hypot(dx, dy) > 6) return;
      const rect = this.canvas.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(this.pickMeshes, false);
      if (hits.length > 0) {
        const compId = hits[0].object.userData.componentId;
        if (compId) this.onSelectComponent(compId);
      }
    });
  }

  getResponsivePresetPose(viewName) {
    const preset = CAMERA_PRESETS[viewName] || CAMERA_PRESETS.overview;
    const toTarget = new THREE.Vector3(...preset.target);
    const toPos = new THREE.Vector3(...preset.pos);
    const aspect = this.camera.aspect || 1.33;
    // Widen distance smoothly on narrow/portrait viewports so the full loop stays unclipped
    if (aspect < 1.18) {
      const pull = viewName === 'overview'
        ? Math.min(1.62, 1.18 / Math.max(0.65, aspect))
        : Math.min(1.32, 1.12 / Math.max(0.7, aspect));
      const offset = toPos.clone().sub(toTarget).multiplyScalar(pull);
      toPos.copy(toTarget).add(offset);
    }
    return { toPos, toTarget };
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const w = Math.max(240, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));
    const prevAspect = this.camera.aspect;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    if (!this._hasSized || Math.abs(prevAspect - this.camera.aspect) > 0.08) {
      this._hasSized = true;
      const { toPos, toTarget } = this.getResponsivePresetPose(this.currentView);
      this.camera.position.copy(toPos);
      this.controls.target.copy(toTarget);
      this.controls.update();
    }
    this.updateCalloutPositions();
  }

  setCycleData(comparison) {
    this.cycleData = comparison;
    const { actual } = comparison;
    const m = actual.metrics;

    // Scale boiler glow smoothly with Q_in
    const qNorm = Math.min(1.6, Math.max(0.55, m.Q_in_kW / 32000));
    this.boilerLight.intensity = 2.6 + qNorm * 2.1;
    this.emberMat.emissiveIntensity = 1.0 + qNorm * 0.9;
    this.superheaterMat.emissiveIntensity = 0.2 + Math.min(0.65, (actual.states['3'].T_C - 200) / 600);
    this.qinArrows.scale.setScalar(0.85 + Math.min(0.35, qNorm * 0.18));

    const qOutNorm = Math.min(1.5, Math.max(0.6, m.Q_out_kW / 20000));
    this.qoutArrows.scale.setScalar(0.82 + Math.min(0.3, qOutNorm * 0.16));

    // Update state callout labels
    for (const id of ['1', '2', '3', '4']) {
      const st = actual.states[id];
      const pText = st.P_kPa >= 1000 ? `${st.P_MPa.toFixed(1)} MPa` : `${st.P_kPa.toFixed(0)} kPa`;
      const xText = st.x !== null ? ` · x=${st.x.toFixed(2)}` : '';
      this.calloutNodes[id].querySelector('.state-readout').textContent =
        `${pText} · ${st.T_C.toFixed(0)}°C${xText}`;
    }

    const fmtPower = (kw) => (kw >= 1000 ? `${(kw / 1000).toFixed(2)} MW` : `${kw.toFixed(0)} kW`);
    this.energyNodes.qin.textContent = `Q̇in ${fmtPower(m.Q_in_kW)}`;
    this.energyNodes.qout.textContent = `Q̇out ${fmtPower(m.Q_out_kW)}`;
    this.energyNodes.wnet.textContent = `Ẇnet ${fmtPower(m.W_net_kW)}`;
    this.energyNodes.wp.textContent = `Ẇp ${fmtPower(m.W_p_kW)}`;

    this.updateParticles(this.simTime);
  }

  setView(viewName) {
    this.currentView = viewName;
    const { toPos, toTarget } = this.getResponsivePresetPose(viewName);
    if (this.reducedMotion) {
      this.camera.position.copy(toPos);
      this.controls.target.copy(toTarget);
      this.controls.update();
      this.cameraTween = null;
      return;
    }
    this.cameraTween = {
      fromPos: this.camera.position.clone(),
      toPos,
      fromTarget: this.controls.target.clone(),
      toTarget,
      progress: 0,
      duration: 0.65,
    };
  }

  setHighlight(componentId, stepId = 'all') {
    this.selectedComponent = componentId;
    this.activeStep = stepId;

    const highlightedIds = new Set();
    if (componentId) {
      highlightedIds.add(componentId);
      if (componentId === 'turbine') highlightedIds.add('generator');
    } else if (stepId === '1-2') {
      highlightedIds.add('pump');
    } else if (stepId === '2-3') {
      highlightedIds.add('boiler');
    } else if (stepId === '3-4') {
      highlightedIds.add('turbine');
      highlightedIds.add('generator');
    } else if (stepId === '4-1') {
      highlightedIds.add('condenser');
    }

    for (const [id, entries] of this.componentBaseMaterials.entries()) {
      const isActive = highlightedIds.size > 0 && highlightedIds.has(id);
      for (const entry of entries) {
        if (isActive) {
          entry.mat.emissive.setHex(0x2884a8);
          entry.mat.emissiveIntensity = 0.42;
        } else {
          entry.mat.emissive.copy(entry.baseEmissive);
          entry.mat.emissiveIntensity = entry.baseIntensity;
        }
      }
    }

    for (const id of ['1', '2', '3', '4']) {
      const node = this.calloutNodes[id];
      const active =
        (stepId === '1-2' && (id === '1' || id === '2')) ||
        (stepId === '2-3' && (id === '2' || id === '3')) ||
        (stepId === '3-4' && (id === '3' || id === '4')) ||
        (stepId === '4-1' && (id === '4' || id === '1'));
      node.classList.toggle('active', active);
    }
  }

  setPlaying(isPlaying) {
    this.playing = Boolean(isPlaying);
  }

  setSpeed(speed) {
    this.speed = Number(speed) || 1.0;
  }

  setShowLabels(visible) {
    this.showLabels = Boolean(visible);
    this.calloutLayer.classList.toggle('hidden', !this.showLabels);
  }

  freezeAt(timeSeconds) {
    this.playing = false;
    this.simTime = Number(timeSeconds) || 0;
    this.cameraTween = null;
    this.updateAnimatedMeshes(this.simTime);
    this.updateParticles(this.simTime);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.updateCalloutPositions();
  }

  updateAnimatedMeshes(t) {
    const powerScale = this.cycleData
      ? Math.max(0.4, Math.min(2.2, this.cycleData.actual.metrics.W_net_kW / 12000))
      : 1.0;

    // Spin turbine, generator, and pump impeller
    this.turbineRotor.rotation.x = t * (4.2 * powerScale);
    this.genRotor.rotation.x = t * (4.2 * powerScale);
    this.pumpImpeller.rotation.z = -t * 5.0;
    this.workRing.rotation.x = t * 2.2;

    // Gentle non-flashing flame undulation (< 1.5 Hz)
    for (const flame of this.flameMeshes) {
      const pulse = 1 + 0.08 * Math.sin(t * 4.5 + flame.userData.phase);
      flame.scale.set(1, pulse, 1);
      flame.position.y = flame.userData.baseY + (pulse - 1) * 0.14;
    }
  }

  updateParticles(t) {
    const st4 = this.cycleData?.actual?.states?.['4'];
    const isTwoPhase4 = !st4 || st4.phase === 'two-phase';
    const x4 = isTwoPhase4 ? (st4?.x ?? 0.80) : 1.0;

    const flowAdvance = t * 0.068;
    const pos = new THREE.Vector3();
    const tan = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < this.particleCount; i++) {
      const p = this.particleOffsets[i];
      const uRaw = (((p.u0 + flowAdvance) % 1) + 1) % 1;
      const u = Math.min(0.999999, Math.max(0, uRaw));
      this.flowCurve.getPointAt(u, pos);
      this.flowCurve.getTangentAt(u, tan);

      normal.crossVectors(tan, up);
      if (normal.lengthSq() < 0.001) normal.set(1, 0, 0);
      normal.normalize();

      // Radial spread reflects vapor expansion vs compact liquid
      let spread = 0.045;
      let scale = 0.85;
      if (u < 0.16) {
        // Condenser exit -> Pump (State 1 saturated liquid)
        this._color.copy(this._cLiquid);
        spread = 0.038;
        scale = 0.82;
      } else if (u < 0.30) {
        // Pump -> Boiler inlet (State 2 compressed liquid)
        this._color.copy(this._cCompressed);
        spread = 0.036;
        scale = 0.82;
      } else if (u < 0.50) {
        // Inside Boiler: subcooled -> boiling -> superheated
        const bFrac = (u - 0.30) / 0.20;
        if (bFrac < 0.5) {
          this._color.lerpColors(this._cCompressed, this._cBoiling, bFrac * 2);
        } else {
          this._color.lerpColors(this._cBoiling, this._cSuperheat, (bFrac - 0.5) * 2);
        }
        spread = 0.05 + bFrac * 0.08;
        scale = 0.85 + bFrac * 0.35;
      } else if (u < 0.72) {
        // Main steam line -> Turbine inlet (State 3 superheated vapor)
        this._color.copy(this._cSuperheat);
        spread = 0.065;
        scale = 1.15;
      } else if (u < 0.90) {
        // Turbine expansion -> Condenser inlet (State 4)
        const eFrac = (u - 0.72) / 0.18;
        if (isTwoPhase4) {
          const isDroplet = p.dropletSeed > x4;
          const targetColor = isDroplet ? this._cWetDroplet : this._cWetVapor;
          this._color.lerpColors(this._cSuperheat, targetColor, Math.min(1, eFrac * 1.4));
          scale = isDroplet ? 0.78 : 1.08;
        } else {
          this._color.lerpColors(this._cSuperheat, this._cDryExhaust, Math.min(1, eFrac * 1.3));
          scale = 1.12;
        }
        spread = 0.10;
      } else {
        // Condensing inside Condenser back to saturated liquid
        const cFrac = (u - 0.90) / 0.10;
        this._color.lerpColors(isTwoPhase4 ? this._cWetVapor : this._cDryExhaust, this._cLiquid, cFrac);
        spread = 0.08 * (1 - cFrac * 0.5);
        scale = 1.0 - cFrac * 0.18;
      }

      pos.addScaledVector(normal, p.radial * spread * Math.cos(p.angle));
      pos.y += p.radial * spread * Math.sin(p.angle);

      this._dummy.position.copy(pos);
      this._dummy.scale.setScalar(scale);
      this._dummy.updateMatrix();
      this.particles.setMatrixAt(i, this._dummy.matrix);
      this.particles.setColorAt(i, this._color);
    }
    this.particles.instanceMatrix.needsUpdate = true;
    if (this.particles.instanceColor) this.particles.instanceColor.needsUpdate = true;
  }

  updateCalloutPositions() {
    if (!this.showLabels) return;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    const proj = new THREE.Vector3();

    const place = (el, worldPos) => {
      proj.copy(worldPos).project(this.camera);
      const visible = proj.z > -1 && proj.z < 1;
      el.style.opacity = visible ? '1' : '0';
      if (!visible) return;
      const x = (proj.x * 0.5 + 0.5) * width;
      const y = (-proj.y * 0.5 + 0.5) * height;
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    };

    for (const [id, vec] of Object.entries(STATE_ANCHORS)) {
      place(this.calloutNodes[id], vec);
    }
    for (const [key, vec] of Object.entries(ENERGY_ANCHORS)) {
      place(this.energyNodes[key], vec);
    }
  }

  getProjectedCalloutCoords() {
    const out = {};
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    const proj = new THREE.Vector3();
    for (const [id, vec] of Object.entries(STATE_ANCHORS)) {
      proj.copy(vec).project(this.camera);
      out[id] = {
        x: Math.round((proj.x * 0.5 + 0.5) * width),
        y: Math.round((-proj.y * 0.5 + 0.5) * height),
      };
    }
    return out;
  }

  renderFrame(dtSeconds) {
    if (this.cameraTween) {
      this.cameraTween.progress += dtSeconds / this.cameraTween.duration;
      const t = Math.min(1, this.cameraTween.progress);
      const ease = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(this.cameraTween.fromPos, this.cameraTween.toPos, ease);
      this.controls.target.lerpVectors(this.cameraTween.fromTarget, this.cameraTween.toTarget, ease);
      if (t >= 1) this.cameraTween = null;
    }

    if (this.playing) {
      this.simTime += dtSeconds * this.speed;
      this.updateAnimatedMeshes(this.simTime);
      this.updateParticles(this.simTime);
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.updateCalloutPositions();
  }

  startLoop() {
    let last = performance.now();
    const tick = (now) => {
      this._rafId = requestAnimationFrame(tick);
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
      last = now;
      this.renderFrame(dt);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  dispose() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    window.removeEventListener('resize', this._onResize);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
