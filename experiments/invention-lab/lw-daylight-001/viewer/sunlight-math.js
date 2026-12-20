/**
 * Authoritative Solar Vector, Coordinate Transform, and Analytical Aperture-Footprint Math.
 *
 * Canonical SI optical room coordinates (matching scenario.json & room_geometry.json):
 * - +X: East (room width [-2.0, +2.0] m)
 * - +Y: North / Indoors (room depth [0.0, 5.0] m; south window wall at Y = 0.0 m)
 * - +Z: Up (room height [0.0, 2.7] m; workplane sensor grid at Z = 0.80 m)
 *
 * Three.js viewer mapping: [X_room, Z_room, -Y_room]
 * - +X: East
 * - +Y: Up
 * - -Z: North / Indoors (south wall at Z = 0, exterior south at +Z)
 */

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const DEFAULT_ROOM_BOUNDS_OPTICAL = Object.freeze({
  x: [-2.0, 2.0],
  y: [0.0, 5.0],
  z: [0.0, 2.7],
});

export const DEFAULT_APERTURE_OPTICAL = Object.freeze({
  y_m: 0.0,
  x_range_m: [-0.54, 0.54],
  z_range_m: [0.82, 1.88],
  width_m: 1.08,
  height_m: 1.06,
  area_m2: 1.1448,
});

export const ROOM_CENTER_THREEJS = Object.freeze([0.0, 1.35, -2.5]);

export function normalize3([x, y, z]) {
  const len = Math.hypot(x, y, z);
  if (len <= 1e-12) return [0, 0, 0];
  return [x / len, y / len, z / len];
}

export function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function opticalToThreejsPoint([x, y, z]) {
  return [x, z, -y];
}

export function opticalToThreejsVector([vx, vy, vz]) {
  return [vx, vz, -vy];
}

/**
 * Ladybug solar convention (north_angle = 0 deg):
 * - altitude_deg: angle above horizon (0..90 deg)
 * - azimuth_deg: clockwise from North (+Y): 0=N, 90=E (+X), 180=S (-Y), 270=W (-X)
 * Returns unit vector TOWARD the sun in optical coordinates [sx, sy, sz].
 */
export function sunVectorFromAltAz(altitudeDeg, azimuthDeg) {
  const alt = altitudeDeg * DEG_TO_RAD;
  const az = azimuthDeg * DEG_TO_RAD;
  const cosAlt = Math.cos(alt);
  return normalize3([
    cosAlt * Math.sin(az),
    cosAlt * Math.cos(az),
    Math.sin(alt),
  ]);
}

export function altAzFromSunVector(vec) {
  const [sx, sy, sz] = normalize3(vec);
  const clampedZ = Math.max(-1, Math.min(1, sz));
  const altitudeDeg = Math.asin(clampedZ) * RAD_TO_DEG;
  const azimuthDeg = ((Math.atan2(sx, sy) * RAD_TO_DEG) + 360) % 360;
  return { altitudeDeg, azimuthDeg };
}

/**
 * Derive Three.js DirectionalLight position RELATIVE to its target so that
 * normalize(position - target) matches the mapped Ladybug unit vector exactly.
 */
export function computeDirectionalLightPosition(targetThreejs, sunVectorOptical, distance = 10.0) {
  const uThree = normalize3(opticalToThreejsVector(sunVectorOptical));
  return [
    targetThreejs[0] + uThree[0] * distance,
    targetThreejs[1] + uThree[1] * distance,
    targetThreejs[2] + uThree[2] * distance,
  ];
}

/**
 * Verify that the live Three.js directional light vector (position - target)
 * matches the mapped Ladybug optical vector to within numerical tolerance.
 */
export function verifyDirectionalLightAlignment(lightPosThreejs, targetThreejs, expectedSunVectorOptical) {
  const actualThree = normalize3([
    lightPosThreejs[0] - targetThreejs[0],
    lightPosThreejs[1] - targetThreejs[1],
    lightPosThreejs[2] - targetThreejs[2],
  ]);
  const expectedThree = normalize3(opticalToThreejsVector(expectedSunVectorOptical));
  const cosAngle = Math.max(-1, Math.min(1, dot3(actualThree, expectedThree)));
  const angularErrorDeg = Math.acos(cosAngle) * RAD_TO_DEG;
  return {
    actualThreejsUnit: actualThree,
    expectedThreejsUnit: expectedThree,
    dotProduct: cosAngle,
    angularErrorDeg,
  };
}

/**
 * Sutherland-Hodgman polygon clip against axis-aligned rectangle [minX, maxX] x [minY, maxY].
 */
export function clipPolygonToRect(points2D, minX, maxX, minY, maxY) {
  const clipEdge = (poly, isInside, intersect) => {
    if (!poly.length) return [];
    const out = [];
    for (let i = 0; i < poly.length; i += 1) {
      const curr = poly[i];
      const prev = poly[(i + poly.length - 1) % poly.length];
      const currIn = isInside(curr);
      const prevIn = isInside(prev);
      if (currIn) {
        if (!prevIn) out.push(intersect(prev, curr));
        out.push(curr);
      } else if (prevIn) {
        out.push(intersect(prev, curr));
      }
    }
    return out;
  };

  let poly = points2D.slice();
  poly = clipEdge(
    poly,
    (p) => p[0] >= minX - 1e-9,
    (a, b) => {
      const t = (minX - a[0]) / (b[0] - a[0]);
      return [minX, a[1] + t * (b[1] - a[1])];
    },
  );
  poly = clipEdge(
    poly,
    (p) => p[0] <= maxX + 1e-9,
    (a, b) => {
      const t = (maxX - a[0]) / (b[0] - a[0]);
      return [maxX, a[1] + t * (b[1] - a[1])];
    },
  );
  poly = clipEdge(
    poly,
    (p) => p[1] >= minY - 1e-9,
    (a, b) => {
      const t = (minY - a[1]) / (b[1] - a[1]);
      return [a[0] + t * (b[0] - a[0]), minY];
    },
  );
  poly = clipEdge(
    poly,
    (p) => p[1] <= maxY + 1e-9,
    (a, b) => {
      const t = (maxY - a[1]) / (b[1] - a[1]);
      return [a[0] + t * (b[0] - a[0]), maxY];
    },
  );
  return poly;
}

export function polygonArea2D(points2D) {
  if (points2D.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points2D.length; i += 1) {
    const [x0, y0] = points2D[i];
    const [x1, y1] = points2D[(i + 1) % points2D.length];
    sum += x0 * y1 - x1 * y0;
  }
  return Math.abs(sum) * 0.5;
}

/**
 * Compute idealized no-slat analytical aperture footprint on horizontal plane Z = planeZ_m
 * using full 3D ray projection from the glazing aperture on the south wall (Y = 0).
 */
export function computeAnalyticalFootprint({
  altitudeDeg,
  azimuthDeg,
  sunVectorOptical = null,
  aperture = DEFAULT_APERTURE_OPTICAL,
  roomBounds = DEFAULT_ROOM_BOUNDS_OPTICAL,
  planeZ_m = 0.0,
}) {
  const vec = sunVectorOptical
    ? normalize3(sunVectorOptical)
    : sunVectorFromAltAz(altitudeDeg, azimuthDeg);
  const derived = altAzFromSunVector(vec);
  const altDeg = altitudeDeg ?? derived.altitudeDeg;
  const azDeg = azimuthDeg ?? derived.azimuthDeg;
  const [sx, sy, sz] = vec;

  const [xMin, xMax] = aperture.x_range_m;
  const [zSill, zHead] = aperture.z_range_m;
  const [roomXMin, roomXMax] = roomBounds.x;
  const [roomYMin, roomYMax] = roomBounds.y;
  const [, roomZMax] = roomBounds.z;

  const tanAlt = Math.tan(altDeg * DEG_TO_RAD);
  const southCosine = -Math.cos(azDeg * DEG_TO_RAD); // 1.0 at due South (180 deg)
  const entersSouthAperture = sy < -1e-6 && sz > 1e-6 && zHead > planeZ_m;

  if (!entersSouthAperture) {
    return {
      entersSouthAperture: false,
      altitudeDeg: altDeg,
      azimuthDeg: azDeg,
      sunVectorOptical: vec,
      sunVectorThreejs: opticalToThreejsVector(vec),
      planeZ_m,
      nearY_m: null,
      farY_m: null,
      depthSpan_m: 0,
      dueSouthNearY_m: null,
      dueSouthFarY_m: null,
      xShiftNear_m: 0,
      xShiftFar_m: 0,
      southCosine,
      clippedNearY_m: null,
      clippedFarY_m: null,
      clippedArea_m2: 0,
      hitsNorthWall: false,
      hitsSideWall: false,
      northWallHeadHitZ_m: null,
      northWallSillHitZ_m: null,
      unclippedCornersOptical: [],
      clippedCornersOptical: [],
      clippedCornersThreejs: [],
      raySegmentsThreejs: [],
    };
  }

  const zBottom = Math.max(zSill, planeZ_m);
  const hNear = zBottom - planeZ_m;
  const hFar = zHead - planeZ_m;

  // Exact 3D ray projection: ray direction r = -s = (-sx, -sy, -sz)
  const yFactor = -sy / sz; // = -cos(az) / tan(alt)
  const xFactor = -sx / sz; // = -sin(az) / tan(alt)

  const nearY_m = hNear * yFactor;
  const farY_m = hFar * yFactor;
  const depthSpan_m = Math.max(0, farY_m - nearY_m);

  const dueSouthNearY_m = hNear / tanAlt;
  const dueSouthFarY_m = hFar / tanAlt;

  const xShiftNear_m = hNear * xFactor;
  const xShiftFar_m = hFar * xFactor;

  const apertureCorners = [
    [xMin, 0.0, zBottom],
    [xMax, 0.0, zBottom],
    [xMax, 0.0, zHead],
    [xMin, 0.0, zHead],
  ];

  const unclippedCornersOptical = apertureCorners.map(([ax, , az]) => {
    const dz = az - planeZ_m;
    return [ax + dz * xFactor, dz * yFactor, planeZ_m];
  });

  const unclipped2D = unclippedCornersOptical.map(([x, y]) => [x, y]);
  const clipped2D = clipPolygonToRect(unclipped2D, roomXMin, roomXMax, roomYMin, roomYMax);
  const clippedCornersOptical = clipped2D.map(([x, y]) => [x, y, planeZ_m]);
  const clippedCornersThreejs = clippedCornersOptical.map(opticalToThreejsPoint);
  const clippedArea_m2 = polygonArea2D(clipped2D);

  const clippedYs = clipped2D.map((p) => p[1]);
  const clippedNearY_m = clippedYs.length ? Math.min(...clippedYs) : null;
  const clippedFarY_m = clippedYs.length ? Math.max(...clippedYs) : null;

  const hitsNorthWall = farY_m > roomYMax + 1e-6;
  const hitsSideWall = unclippedCornersOptical.some(
    ([x]) => x < roomXMin - 1e-6 || x > roomXMax + 1e-6,
  );

  // Elevation where head / sill rays strike the north back wall (Y = roomYMax) if unclipped reach exceeds depth
  const northWallHeadHitZ_m = hitsNorthWall
    ? Math.max(planeZ_m, Math.min(roomZMax, zHead - roomYMax * (sz / -sy)))
    : null;
  const northWallSillHitZ_m = nearY_m > roomYMax + 1e-6
    ? Math.max(planeZ_m, Math.min(roomZMax, zBottom - roomYMax * (sz / -sy)))
    : null;

  // Clip each corner ray against the room box [roomXMin..roomXMax] x [0..roomYMax] x [planeZ_m..roomZMax]
  const raySegmentsThreejs = apertureCorners.map(([ax, ay, az]) => {
    const rx = -sx;
    const ry = -sy;
    const rz = -sz;
    const tPlane = (az - planeZ_m) / sz;
    let tHit = tPlane;
    if (ry > 1e-9) {
      tHit = Math.min(tHit, (roomYMax - ay) / ry);
    }
    if (rx > 1e-9) {
      tHit = Math.min(tHit, (roomXMax - ax) / rx);
    } else if (rx < -1e-9) {
      tHit = Math.min(tHit, (roomXMin - ax) / rx);
    }
    const endOpt = [ax + tHit * rx, ay + tHit * ry, az + tHit * rz];
    return {
      startOptical: [ax, ay, az],
      endOptical: endOpt,
      startThreejs: opticalToThreejsPoint([ax, ay, az]),
      endThreejs: opticalToThreejsPoint(endOpt),
    };
  });

  return {
    entersSouthAperture: true,
    altitudeDeg: altDeg,
    azimuthDeg: azDeg,
    sunVectorOptical: vec,
    sunVectorThreejs: opticalToThreejsVector(vec),
    planeZ_m,
    zBottom_m: zBottom,
    zHead_m: zHead,
    nearY_m,
    farY_m,
    depthSpan_m,
    dueSouthNearY_m,
    dueSouthFarY_m,
    xShiftNear_m,
    xShiftFar_m,
    southCosine,
    clippedNearY_m,
    clippedFarY_m,
    clippedArea_m2,
    hitsNorthWall,
    hitsSideWall,
    northWallHeadHitZ_m,
    northWallSillHitZ_m,
    unclippedCornersOptical,
    clippedCornersOptical,
    clippedCornersThreejs,
    raySegmentsThreejs,
  };
}

/**
 * Compare ideal no-slat analytical 3D ray projection on the workplane (Z = 0.80 m)
 * against Radiance direct-only (-ab 0) sensor readings.
 */
export function compareFootprintToRadianceSensors({
  sunVectorOptical,
  aperture = DEFAULT_APERTURE_OPTICAL,
  sensors,
  directLuxArray,
  thresholdLux = 1.0,
  gridSpacingM = 0.25,
}) {
  const [sx, sy, sz] = normalize3(sunVectorOptical);
  const [xMin, xMax] = aperture.x_range_m;
  const [zSill, zHead] = aperture.z_range_m;

  const analyticalIndices = [];
  const radianceIndices = [];
  let overlapCount = 0;
  let analyticalOnlyCount = 0;
  let radianceOutsideAnalyticalCount = 0;

  for (let i = 0; i < sensors.length; i += 1) {
    const [x, y, z] = sensors[i].position_room_m;
    let inAnalytical = false;
    if (sy < -1e-6 && sz > 1e-6) {
      const t = -y / sy;
      const hitX = x + t * sx;
      const hitZ = z + t * sz;
      inAnalytical =
        hitX >= xMin - 1e-9 &&
        hitX <= xMax + 1e-9 &&
        hitZ >= zSill - 1e-9 &&
        hitZ <= zHead + 1e-9;
    }
    const inRadiance = (directLuxArray[i] || 0) > thresholdLux;
    if (inAnalytical) analyticalIndices.push(i);
    if (inRadiance) radianceIndices.push(i);
    if (inAnalytical && inRadiance) overlapCount += 1;
    else if (inAnalytical && !inRadiance) analyticalOnlyCount += 1;
    else if (!inAnalytical && inRadiance) radianceOutsideAnalyticalCount += 1;
  }

  const yRangeOf = (idxs) => {
    if (!idxs.length) return null;
    const ys = idxs.map((idx) => sensors[idx].position_room_m[1]);
    return [Math.min(...ys), Math.max(...ys)];
  };

  return {
    totalSensors: sensors.length,
    analyticalLitCount: analyticalIndices.length,
    radianceLitCount: radianceIndices.length,
    overlapCount,
    analyticalOnlyCount, // sensors inside ideal aperture beam blocked by CAD slats/frame
    radianceOutsideAnalyticalCount, // should always be 0 (no leaks outside aperture)
    exactMatch: analyticalOnlyCount === 0 && radianceOutsideAnalyticalCount === 0,
    spatialToleranceM: gridSpacingM * 0.5,
    analyticalYRangeM: yRangeOf(analyticalIndices),
    radianceYRangeM: yRangeOf(radianceIndices),
  };
}
