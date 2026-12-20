/**
 * Procedural Warm Japandi Interior & Bare-Room Scientific Geometry Builders.
 *
 * Strict separation of concerns:
 * - `buildArchitecturalScene()` creates VISUAL-ONLY Japandi finishes, furniture,
 *   plants, and exterior engawa terrace (never included in Radiance physics).
 * - `buildScientificBareRoom()` reproduces the EXACT bare 4.0 x 5.0 x 2.7 m
 *   Honeybee reference room (neutral diffuse 0.80 ceiling / 0.50 walls / 0.20 floor,
 *   exact 1.08 x 1.06 m aperture cutout) in Three.js coordinates [X, Z, -Y].
 */

import * as THREE from 'three';

function makeCanvasTexture(width, height, drawFn, repeatX = 1, repeatY = 1) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  drawFn(ctx, width, height);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  return tex;
}

function createOakPlankTexture() {
  return makeCanvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#c8ab86';
    ctx.fillRect(0, 0, w, h);
    const plankCount = 8;
    const pw = w / plankCount;
    for (let i = 0; i < plankCount; i += 1) {
      const tone = (i % 3) * 6 - 6;
      ctx.fillStyle = `rgb(${198 + tone}, ${168 + tone}, ${130 + tone})`;
      ctx.fillRect(i * pw + 1, 0, pw - 2, h);
      // Subtle wood grain fibers
      for (let g = 0; g < 22; g += 1) {
        const gx = i * pw + 3 + ((g * 19 + i * 7) % Math.max(4, pw - 6));
        ctx.strokeStyle = g % 2 === 0 ? 'rgba(130, 96, 62, 0.14)' : 'rgba(235, 215, 188, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.bezierCurveTo(gx + 2, h * 0.33, gx - 2, h * 0.66, gx + 1, h);
        ctx.stroke();
      }
      // Plank seam
      ctx.fillStyle = 'rgba(92, 68, 44, 0.28)';
      ctx.fillRect(i * pw, 0, 1.5, h);
      // Staggered butt joint
      const jointY = ((i * 157 + 60) % (h - 60)) + 30;
      ctx.fillRect(i * pw, jointY, pw, 1.5);
    }
  }, 3, 3.6);
}

function createPlasterTexture() {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f0eae0';
    ctx.fillRect(0, 0, w, h);
    // Subtle seamless fine-grain shikkui limewash (no banding)
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    let seed = 1337;
    for (let i = 0; i < d.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const n = ((seed >>> 24) / 255 - 0.5) * 9;
      d[i] = Math.max(0, Math.min(255, 240 + n));
      d[i + 1] = Math.max(0, Math.min(255, 234 + n));
      d[i + 2] = Math.max(0, Math.min(255, 224 + n));
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, 1, 1);
}

function createLinenWeaveTexture(baseHex = '#ded5c7', threadDark = 'rgba(130,115,96,0.16)') {
  return makeCanvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = threadDark;
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
    for (let x = 0; x < w; x += 4) ctx.fillRect(x, 0, 1, h);
    ctx.fillStyle = 'rgba(255,252,246,0.14)';
    for (let y = 2; y < h; y += 4) ctx.fillRect(0, y, w, 1);
  }, 6, 6);
}

function createRakedGravelTexture() {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#cfc7ba';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) {
      ctx.fillStyle = 'rgba(155, 146, 132, 0.35)';
      ctx.fillRect(0, y, w, 2);
      ctx.fillStyle = 'rgba(245, 240, 232, 0.35)';
      ctx.fillRect(0, y + 3, w, 2);
    }
  }, 5, 4);
}

function addBox(parent, w, h, d, mat, x, y, z, { cast = true, receive = true } = {}) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  parent.add(mesh);
  return mesh;
}

/**
 * Build the warm Japandi architectural shell (4.0 x 5.0 x 2.7 m) + exterior engawa terrace
 * and separately grouped visual-only furnishings so they can be cleanly toggled by mode.
 */
export function buildJapandiLivingRoom() {
  const archShell = new THREE.Group();
  archShell.name = 'japandi_architectural_shell';

  const furnishings = new THREE.Group();
  furnishings.name = 'japandi_visual_furnishings';

  const oakTex = createOakPlankTexture();
  const plasterTex = createPlasterTexture();
  const linenRugTex = createLinenWeaveTexture('#d9cfc0', 'rgba(116,102,84,0.18)');
  const sofaLinenTex = createLinenWeaveTexture('#e7e0d4', 'rgba(130,118,102,0.14)');
  const gravelTex = createRakedGravelTexture();

  const floorMat = new THREE.MeshStandardMaterial({ map: oakTex, roughness: 0.68, metalness: 0.02 });
  const wallMat = new THREE.MeshStandardMaterial({
    map: plasterTex,
    roughness: 0.9,
    metalness: 0.0,
    side: THREE.FrontSide,
  });
  const wallDoubleMat = new THREE.MeshStandardMaterial({
    map: plasterTex,
    roughness: 0.9,
    metalness: 0.0,
  });
  const extPlasterMat = new THREE.MeshStandardMaterial({
    color: 0xd9d1c5,
    roughness: 0.92,
    metalness: 0.0,
  });
  const ceilingMat = new THREE.MeshStandardMaterial({ color: 0xf4efe7, roughness: 0.92 });
  const warmOakMat = new THREE.MeshStandardMaterial({ color: 0xb58d63, roughness: 0.62, metalness: 0.02 });
  const darkOakMat = new THREE.MeshStandardMaterial({ color: 0x7b5c3e, roughness: 0.66, metalness: 0.03 });
  const cedarMat = new THREE.MeshStandardMaterial({ color: 0xa47b52, roughness: 0.72, metalness: 0.02 });
  const sofaMat = new THREE.MeshStandardMaterial({ map: sofaLinenTex, roughness: 0.92 });
  const clayPillowMat = new THREE.MeshStandardMaterial({ color: 0xb87456, roughness: 0.88 });
  const sagePillowMat = new THREE.MeshStandardMaterial({ color: 0x8d9782, roughness: 0.88 });
  const boucleMat = new THREE.MeshStandardMaterial({ color: 0xebe5da, roughness: 0.95 });
  const charcoalMat = new THREE.MeshStandardMaterial({ color: 0x2f2d2a, roughness: 0.55, metalness: 0.18 });
  const ceramicCreamMat = new THREE.MeshStandardMaterial({ color: 0xe8dfd2, roughness: 0.48, metalness: 0.04 });
  const terracottaMat = new THREE.MeshStandardMaterial({ color: 0xb96f4d, roughness: 0.82 });
  const foliageMat = new THREE.MeshStandardMaterial({ color: 0x5c7352, roughness: 0.78 });
  const foliageLightMat = new THREE.MeshStandardMaterial({ color: 0x738a65, roughness: 0.78 });
  const washiMat = new THREE.MeshStandardMaterial({
    color: 0xfff7e8,
    emissive: 0xffd59c,
    emissiveIntensity: 0.58,
    roughness: 0.92,
  });

  // --- Floor & Ceiling (exact 4.0 x 5.0 x 2.7 m interior bounds) ---
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 5.0), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, -2.5);
  floor.receiveShadow = true;
  archShell.add(floor);

  // Subtle floor slab underside so exterior/cutaway looks solid
  addBox(archShell, 4.24, 0.14, 5.24, extPlasterMat, 0, -0.075, -2.5, { cast: false, receive: true });

  // Ceiling (FrontSide downward so overhead camera can look cleanly into room when toggled, plus beams)
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 5.0), ceilingMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, 2.7, -2.5);
  ceiling.receiveShadow = true;
  ceiling.name = 'arch_ceiling_plane';
  archShell.add(ceiling);

  // Warm exposed cedar ceiling beams (Japandi rhythm along X)
  const beamsGroup = new THREE.Group();
  beamsGroup.name = 'arch_ceiling_beams';
  for (const bz of [-0.75, -1.9, -3.05, -4.2]) {
    addBox(beamsGroup, 3.96, 0.09, 0.07, warmOakMat, 0, 2.655, bz, { cast: true, receive: true });
  }
  archShell.add(beamsGroup);

  // --- Interior Walls (FrontSide inward so orbiting outside sees cleanly into room!) ---
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 2.7), wallMat);
  backWall.position.set(0, 1.35, -5.0);
  backWall.receiveShadow = true;
  archShell.add(backWall);

  const westWall = new THREE.Mesh(new THREE.PlaneGeometry(5.0, 2.7), wallMat);
  westWall.rotation.y = Math.PI / 2;
  westWall.position.set(-2.0, 1.35, -2.5);
  westWall.receiveShadow = true;
  archShell.add(westWall);

  const eastWall = new THREE.Mesh(new THREE.PlaneGeometry(5.0, 2.7), wallMat);
  eastWall.rotation.y = -Math.PI / 2;
  eastWall.position.set(2.0, 1.35, -2.5);
  eastWall.receiveShadow = true;
  archShell.add(eastWall);

  // Subtle exterior shells on West/East/North (back-face culled from outside when cutaway active)
  const shellOutside = new THREE.Group();
  shellOutside.name = 'arch_exterior_shell';
  const extBack = new THREE.Mesh(new THREE.PlaneGeometry(4.24, 2.84), extPlasterMat);
  extBack.rotation.y = Math.PI;
  extBack.position.set(0, 1.35, -5.12);
  shellOutside.add(extBack);
  archShell.add(shellOutside);

  // --- South Window Wall (Z = 0, exact rough opening 1.20 x 1.50 m around CAD window frame) ---
  // Window frame spans X in [-0.60, +0.60], Y in [0.60, 2.10], Z in [-0.050, +0.050]
  const wallT = 0.07; // sits cleanly from Z = -0.035 to +0.035 inside the 0.10 m frame depth
  addBox(archShell, 4.0, 0.6, wallT, wallDoubleMat, 0, 0.3, 0.0); // below frame bottom (0..0.60)
  addBox(archShell, 4.0, 0.6, wallT, wallDoubleMat, 0, 2.4, 0.0); // above frame top (2.10..2.70)
  addBox(archShell, 1.4, 1.5, wallT, wallDoubleMat, -1.3, 1.35, 0.0); // west pier (-2.0..-0.60)
  addBox(archShell, 1.4, 1.5, wallT, wallDoubleMat, 1.3, 1.35, 0.0); // east pier (+0.60..+2.0)

  // Low minimalist oak baseboards
  addBox(archShell, 4.0, 0.07, 0.016, warmOakMat, 0, 0.035, -4.992, { cast: false });
  addBox(archShell, 0.016, 0.07, 5.0, warmOakMat, -1.992, 0.035, -2.5, { cast: false });
  addBox(archShell, 0.016, 0.07, 5.0, warmOakMat, 1.992, 0.035, -2.5, { cast: false });

  // Vertical Japandi oak slatted accent panel on the east wall
  for (let i = 0; i < 16; i += 1) {
    addBox(archShell, 0.022, 2.55, 0.032, warmOakMat, 1.985, 1.35, -2.1 - i * 0.068, { cast: true });
  }

  // --- Exterior Japanese Engawa Cedar Terrace & Raked Gravel Garden (Z > 0) ---
  addBox(archShell, 4.8, 0.12, 1.5, cedarMat, 0, -0.06, 0.8, { cast: false, receive: true });
  // Engawa deck board lines
  for (let i = 0; i < 7; i += 1) {
    addBox(archShell, 4.8, 0.004, 0.008, darkOakMat, 0, 0.002, 0.18 + i * 0.2, { cast: false });
  }
  const gravelPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 10),
    new THREE.MeshStandardMaterial({ map: gravelTex, roughness: 0.96 }),
  );
  gravelPlane.rotation.x = -Math.PI / 2;
  gravelPlane.position.set(0, -0.13, 3.0);
  gravelPlane.receiveShadow = true;
  archShell.add(gravelPlane);

  // Subtle architectural overhang eave above exterior south wall (high enough above 2.7 m not to touch window)
  addBox(archShell, 4.4, 0.08, 0.42, cedarMat, 0, 2.74, 0.21, { cast: false, receive: true });

  // =========================================================================
  // VISUAL-ONLY JAPANDI FURNISHINGS (hidden in Engineering & Scientific modes)
  // =========================================================================

  // 1. Woven natural linen area rug
  const rug = new THREE.Mesh(
    new THREE.BoxGeometry(2.55, 0.012, 2.75),
    new THREE.MeshStandardMaterial({ map: linenRugTex, roughness: 0.96 }),
  );
  rug.position.set(-0.08, 0.006, -2.45);
  rug.receiveShadow = true;
  furnishings.add(rug);

  // 2. Low-profile Oak & Natural Linen Japandi Sofa (west side, facing east + window light)
  const sofa = new THREE.Group();
  sofa.position.set(-1.32, 0, -2.6);
  // Oak plinth & legs
  addBox(sofa, 0.86, 0.06, 2.08, warmOakMat, 0, 0.2, 0);
  for (const lx of [-0.36, 0.36]) {
    for (const lz of [-0.94, 0.94]) {
      addBox(sofa, 0.05, 0.17, 0.05, darkOakMat, lx, 0.085, lz);
    }
  }
  // Seat cushions (3 sections)
  for (const cz of [-0.66, 0, 0.66]) {
    addBox(sofa, 0.8, 0.16, 0.63, sofaMat, 0.02, 0.31, cz);
  }
  // Low slatted oak back + plush back cushions
  addBox(sofa, 0.07, 0.44, 2.08, warmOakMat, -0.4, 0.45, 0);
  for (const cz of [-0.66, 0, 0.66]) {
    const bc = addBox(sofa, 0.18, 0.34, 0.62, sofaMat, -0.26, 0.54, cz);
    bc.rotation.z = 0.12;
  }
  // Low armrests
  addBox(sofa, 0.82, 0.26, 0.07, warmOakMat, 0, 0.36, -1.02);
  addBox(sofa, 0.82, 0.26, 0.07, warmOakMat, 0, 0.36, 1.02);
  // Accent pillows (terracotta clay & muted sage)
  const p1 = addBox(sofa, 0.12, 0.3, 0.34, clayPillowMat, -0.12, 0.52, -0.78);
  p1.rotation.set(0.18, 0.24, 0.22);
  const p2 = addBox(sofa, 0.12, 0.28, 0.32, sagePillowMat, -0.11, 0.5, 0.76);
  p2.rotation.set(-0.15, -0.26, 0.2);
  furnishings.add(sofa);

  // 3. Sculpted Low Oak Coffee Table + Cast-Iron Tea Set & Art Book
  const table = new THREE.Group();
  table.position.set(0.02, 0, -2.55);
  const topMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.52, 0.036, 40), warmOakMat);
  topMesh.scale.set(0.85, 1, 1.25);
  topMesh.position.set(0, 0.36, 0);
  topMesh.castShadow = true;
  topMesh.receiveShadow = true;
  table.add(topMesh);
  for (const [lx, lz] of [[-0.24, -0.34], [0.24, -0.34], [-0.24, 0.34], [0.24, 0.34]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.015, 0.35, 14), darkOakMat);
    leg.position.set(lx, 0.175, lz);
    leg.castShadow = true;
    table.add(leg);
  }
  // Wooden tea tray + kyusu teapot + 2 stoneware cups
  addBox(table, 0.3, 0.014, 0.22, darkOakMat, 0.02, 0.386, -0.14);
  const pot = new THREE.Mesh(new THREE.SphereGeometry(0.062, 20, 14), charcoalMat);
  pot.scale.set(1, 0.72, 1);
  pot.position.set(-0.02, 0.43, -0.15);
  pot.castShadow = true;
  table.add(pot);
  for (const [cx, cz] of [[0.09, -0.1], [0.09, -0.2]]) {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.021, 0.052, 16), ceramicCreamMat);
    cup.position.set(cx, 0.418, cz);
    cup.castShadow = true;
    table.add(cup);
  }
  // Architectural monograph book
  addBox(table, 0.24, 0.022, 0.31, ceramicCreamMat, -0.04, 0.389, 0.22);
  furnishings.add(table);

  // 4. Woven Bouclé & Oak Accent Lounge Chair (east side, angled toward room)
  const chair = new THREE.Group();
  chair.position.set(1.18, 0, -2.15);
  chair.rotation.y = -0.62;
  addBox(chair, 0.68, 0.05, 0.66, warmOakMat, 0, 0.28, 0);
  for (const lx of [-0.29, 0.29]) {
    for (const lz of [-0.27, 0.27]) {
      addBox(chair, 0.042, 0.28, 0.042, darkOakMat, lx, 0.14, lz);
    }
  }
  addBox(chair, 0.64, 0.12, 0.62, boucleMat, 0, 0.36, 0.02);
  const chairBack = addBox(chair, 0.64, 0.34, 0.12, boucleMat, 0, 0.56, -0.24);
  chairBack.rotation.x = -0.22;
  addBox(chair, 0.045, 0.22, 0.66, warmOakMat, -0.32, 0.42, 0);
  addBox(chair, 0.045, 0.22, 0.66, warmOakMat, 0.32, 0.42, 0);
  furnishings.add(chair);

  // 5. Floating Oak Credenza on North Wall + Ikebana Ceramic Vase + Framed Linen Art
  const credenza = new THREE.Group();
  credenza.position.set(0.15, 0, -4.74);
  addBox(credenza, 1.9, 0.44, 0.42, warmOakMat, 0, 0.46, 0);
  for (let i = -8; i <= 8; i += 1) {
    addBox(credenza, 0.018, 0.38, 0.018, darkOakMat, i * 0.105, 0.46, 0.215);
  }
  // Minimalist stoneware vase
  const vase = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.095, 0.26, 22), ceramicCreamMat);
  vase.position.set(-0.52, 0.81, 0.02);
  vase.castShadow = true;
  credenza.add(vase);
  // Framed wabi-sabi artwork above credenza
  addBox(credenza, 0.92, 0.66, 0.028, darkOakMat, 0.15, 1.48, -0.23);
  addBox(credenza, 0.84, 0.58, 0.032, ceramicCreamMat, 0.15, 1.48, -0.228);
  const artCircle = new THREE.Mesh(new THREE.CircleGeometry(0.18, 32), clayPillowMat);
  artCircle.position.set(0.08, 1.51, -0.21);
  credenza.add(artCircle);
  furnishings.add(credenza);

  // 6. Akari-Inspired Rice-Paper (Washi) Floor Lamp (back-west corner)
  const lamp = new THREE.Group();
  lamp.position.set(-1.54, 0, -4.42);
  for (const ang of [0, 2.094, 4.188]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.42, 8), charcoalMat);
    leg.position.set(Math.cos(ang) * 0.13, 0.2, Math.sin(ang) * 0.13);
    leg.rotation.z = -Math.cos(ang) * 0.14;
    leg.rotation.x = Math.sin(ang) * 0.14;
    lamp.add(leg);
  }
  const shade = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 18), washiMat);
  shade.scale.set(0.88, 1.45, 0.88);
  shade.position.set(0, 0.72, 0);
  lamp.add(shade);
  const lampLight = new THREE.PointLight(0xffd7a3, 1.35, 5.8, 1.6);
  lampLight.position.set(0, 0.78, 0);
  lamp.add(lampLight);
  furnishings.add(lamp);

  // 7. Potted Olive / Ficus Tree in Matte Terracotta Planter (organic multi-stem branches + layered foliage)
  const plant = new THREE.Group();
  plant.position.set(1.46, 0, -0.78);
  const potMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.145, 0.34, 28), terracottaMat);
  potMesh.position.set(0, 0.17, 0);
  potMesh.castShadow = true;
  potMesh.receiveShadow = true;
  plant.add(potMesh);
  const potRim = new THREE.Mesh(new THREE.TorusGeometry(0.198, 0.015, 10, 28), terracottaMat);
  potRim.rotation.x = Math.PI / 2;
  potRim.position.set(0, 0.34, 0);
  plant.add(potRim);
  const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.185, 0.02, 20), darkOakMat);
  soil.position.set(0, 0.33, 0);
  plant.add(soil);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.024, 0.92, 10), darkOakMat);
  trunk.position.set(0, 0.78, 0);
  trunk.rotation.z = 0.07;
  trunk.castShadow = true;
  plant.add(trunk);
  const branch1 = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.013, 0.45, 8), darkOakMat);
  branch1.position.set(-0.11, 1.08, 0.05);
  branch1.rotation.set(0.18, 0, 0.42);
  plant.add(branch1);
  const branch2 = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.013, 0.42, 8), darkOakMat);
  branch2.position.set(0.11, 1.05, -0.05);
  branch2.rotation.set(-0.18, 0, -0.38);
  plant.add(branch2);
  const canopyClusters = [
    [0.02, 1.38, 0.02, 0.15, foliageMat],
    [-0.19, 1.28, 0.11, 0.13, foliageLightMat],
    [0.19, 1.24, -0.09, 0.13, foliageMat],
    [-0.11, 1.48, -0.08, 0.12, foliageLightMat],
    [0.13, 1.44, 0.11, 0.11, foliageMat],
    [-0.04, 1.22, -0.14, 0.11, foliageMat],
    [0.08, 1.31, 0.16, 0.1, foliageLightMat],
    [-0.22, 1.15, -0.04, 0.1, foliageMat],
    [0.24, 1.12, 0.07, 0.095, foliageLightMat],
    [0.0, 1.56, 0.03, 0.11, foliageLightMat],
  ];
  for (const [cx, cy, cz, cr, cmat] of canopyClusters) {
    const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(cr, 1), cmat);
    puff.scale.set(1.15, 0.78, 1.05);
    puff.position.set(cx, cy, cz);
    puff.castShadow = true;
    puff.receiveShadow = true;
    plant.add(puff);
  }
  furnishings.add(plant);

  // Every interior mesh must receive shadows so no decorative object ignores opaque walls/ceiling
  archShell.traverse((obj) => {
    if (obj.isMesh) obj.receiveShadow = true;
  });
  furnishings.traverse((obj) => {
    if (obj.isMesh) obj.receiveShadow = true;
  });

  return { archShell, furnishings, lampLight, washiMat, archCeiling: ceiling, archBeams: beamsGroup, archExtBack: shellOutside };
}

/**
 * Build the EXACT bare-room reference geometry used in the Radiance/Honeybee simulation:
 * 4.0 x 5.0 x 2.7 m, neutral diffuse surfaces (0.80 ceiling / 0.50 walls / 0.20 floor),
 * single south-wall glazing aperture cutout 1.08 x 1.06 m (X in [-0.54, +0.54], Y in [0.82, 1.88]).
 */
export function buildScientificBareRoom() {
  const group = new THREE.Group();
  group.name = 'scientific_bare_room';

  // Neutral diffuse sRGB approximations of linear 0.80 / 0.50 / 0.20 reflectances
  const ceilMat = new THREE.MeshStandardMaterial({ color: 0xe6e6e6, roughness: 1.0, metalness: 0.0, side: THREE.FrontSide });
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xbcbcbc, roughness: 1.0, metalness: 0.0, side: THREE.FrontSide });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x7b7b7b, roughness: 1.0, metalness: 0.0, side: THREE.FrontSide });
  const southMat = new THREE.MeshStandardMaterial({ color: 0xbcbcbc, roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide });

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 5.0), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, -2.5);
  floor.receiveShadow = true;
  group.add(floor);

  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 5.0), ceilMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, 2.7, -2.5);
  ceiling.receiveShadow = true;
  ceiling.name = 'sci_ceiling_plane';
  group.add(ceiling);

  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 2.7), wallMat);
  backWall.position.set(0, 1.35, -5.0);
  backWall.receiveShadow = true;
  group.add(backWall);

  const westWall = new THREE.Mesh(new THREE.PlaneGeometry(5.0, 2.7), wallMat);
  westWall.rotation.y = Math.PI / 2;
  westWall.position.set(-2.0, 1.35, -2.5);
  westWall.receiveShadow = true;
  group.add(westWall);

  const eastWall = new THREE.Mesh(new THREE.PlaneGeometry(5.0, 2.7), wallMat);
  eastWall.rotation.y = -Math.PI / 2;
  eastWall.position.set(2.0, 1.35, -2.5);
  eastWall.receiveShadow = true;
  group.add(eastWall);

  // Exact Honeybee south-wall aperture cutout at Z = 0: X in [-0.54, +0.54], Y in [0.82, 1.88]
  const southPanels = [
    [4.0, 0.82, 0.0, 0.41],       // below glazing bottom (0..0.82)
    [4.0, 0.82, 0.0, 2.29],       // above glazing top (1.88..2.70)
    [1.46, 1.06, -1.27, 1.35],    // west of glazing (-2.0..-0.54)
    [1.46, 1.06, 1.27, 1.35],     // east of glazing (+0.54..+2.0)
  ];
  for (const [w, h, px, py] of southPanels) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), southMat);
    p.position.set(px, py, 0.0);
    p.receiveShadow = true;
    group.add(p);
  }

  // Subtle architectural room wireframe edges for spatial readability in Scientific mode
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(4.0, 2.7, 5.0)),
    new THREE.LineBasicMaterial({ color: 0x4b5563, transparent: true, opacity: 0.55 }),
  );
  edges.position.set(0, 1.35, -2.5);
  group.add(edges);

  return { group, sciCeiling: ceiling };
}

/**
 * Build a watertight, camera-invisible physical shadow-occluder enclosure derived from
 * canonical SI room_geometry.json bounds and glazing aperture.
 *
 * Uses colorWrite:false + depthWrite:false so orbiting cameras and overhead cutaway
 * (Plan) views remain completely unobstructed while WebGLShadowMap still renders the
 * full opaque ceiling, walls, and south wall with the exact 1.08 x 1.06 m glazing cutout.
 * Also builds a toggleable opaque window shutter for negative-control validation.
 */
export function buildPhysicalShadowEnclosure({
  roomBoundsOptical = { x: [-2.0, 2.0], y: [0.0, 5.0], z: [0.0, 2.7] },
  apertureOptical = { x_range_m: [-0.54, 0.54], z_range_m: [0.82, 1.88] },
} = {}) {
  const enclosure = new THREE.Group();
  enclosure.name = 'physical_shadow_enclosure';

  const occluderMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    shadowSide: THREE.DoubleSide,
  });

  const [xMin, xMax] = roomBoundsOptical.x;
  const [, depth] = roomBoundsOptical.y;
  const [, height] = roomBoundsOptical.z;
  const width = xMax - xMin;
  const [ax0, ax1] = apertureOptical.x_range_m;
  const [ay0, ay1] = apertureOptical.z_range_m;

  const t = 0.06; // 60 mm solid shadow barrier thickness (zero grazing-angle seam leaks)
  const st = 0.035; // south wall shadow barrier sits strictly within Z in [-0.035, 0.0]

  const addOccluder = (name, w, h, d, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), occluderMat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    enclosure.add(mesh);
    return mesh;
  };

  // Ceiling slab (flush with south wall at Z = 0 so it never casts a false exterior overhang)
  addOccluder('shadow_ceiling', width + 2 * t, t, depth + t, (xMin + xMax) / 2, height + t / 2, -depth / 2 - t / 2);
  // Floor slab
  addOccluder('shadow_floor', width + 2 * t, t, depth + t, (xMin + xMax) / 2, -t / 2, -depth / 2 - t / 2);
  // North back wall (Z = -depth)
  addOccluder('shadow_north_wall', width + 2 * t, height + 2 * t, t, (xMin + xMax) / 2, height / 2, -depth - t / 2);
  // West wall (X = xMin)
  addOccluder('shadow_west_wall', t, height + 2 * t, depth + t, xMin - t / 2, height / 2, -depth / 2 - t / 2);
  // East wall (X = xMax)
  addOccluder('shadow_east_wall', t, height + 2 * t, depth + t, xMax + t / 2, height / 2, -depth / 2 - t / 2);

  // South wall (Z in [-0.035, 0.0]) with exact Honeybee glazing aperture cutout [ax0..ax1] x [ay0..ay1]
  const belowH = ay0 + t;
  addOccluder('shadow_south_below', width + 2 * t, belowH, st, (xMin + xMax) / 2, ay0 - belowH / 2, -st / 2);

  const aboveH = height + t - ay1;
  addOccluder('shadow_south_above', width + 2 * t, aboveH, st, (xMin + xMax) / 2, ay1 + aboveH / 2, -st / 2);

  const westW = ax0 - (xMin - t);
  const sideH = ay1 - ay0 + 0.02; // 10 mm vertical overlap into top/bottom slabs to seal corners
  addOccluder('shadow_south_west', westW, sideH, st, xMin - t + westW / 2, (ay0 + ay1) / 2, -st / 2);

  const eastW = xMax + t - ax1;
  addOccluder('shadow_south_east', eastW, sideH, st, ax1 + eastW / 2, (ay0 + ay1) / 2, -st / 2);

  // Toggleable visible + shadow-casting opaque window shutter for negative-control validation
  const shutterMat = new THREE.MeshStandardMaterial({
    color: 0x202428,
    roughness: 0.96,
    metalness: 0.0,
    side: THREE.DoubleSide,
    shadowSide: THREE.DoubleSide,
  });
  const opaqueShutter = new THREE.Mesh(
    new THREE.BoxGeometry(ax1 - ax0 + 0.06, ay1 - ay0 + 0.06, 0.026),
    shutterMat,
  );
  opaqueShutter.name = 'opaque_window_shutter';
  opaqueShutter.position.set((ax0 + ax1) / 2, (ay0 + ay1) / 2, -0.016);
  opaqueShutter.castShadow = true;
  opaqueShutter.receiveShadow = true;
  opaqueShutter.visible = false;

  return { enclosure, opaqueShutter };
}
