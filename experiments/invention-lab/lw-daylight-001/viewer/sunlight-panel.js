/**
 * Interactive 1:1 Scale Side-Section SVG Sunlight Diagram & Equation Formatter.
 *
 * All ray geometry is derived directly from canonical SI room_geometry.json
 * dimensions and sunlight-math.js projections (zero hardcoded approximations).
 */

import { formatLength, formatFeetInches } from './units.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = text;
  return node;
}

/**
 * Render an accurate 1:1 geometric side-section diagram of the 5.0 m deep x 2.7 m tall
 * living room, glazing aperture (0.82..1.88 m), sensor plane (0.80 m), incoming rays,
 * solar altitude arc, and predicted near/far sunlight reach.
 */
export function renderSunlightDiagram(svgRoot, {
  footprint,
  aperture,
  roomBounds,
  unitSystem = 'metric',
  opaqueWindowOn = false,
  isVerifiedSky = true,
}) {
  while (svgRoot.firstChild) svgRoot.removeChild(svgRoot.firstChild);

  const depthM = roomBounds.y[1] - roomBounds.y[0]; // 5.0 m
  const heightM = roomBounds.z[1] - roomBounds.z[0]; // 2.7 m
  const [zSill, zHead] = aperture.z_range_m; // 0.82, 1.88 m
  const planeZ = footprint.planeZ_m; // 0.0 or 0.80 m

  // True 1:1 geometric scale: 48 px per meter
  const scale = 48;
  const originX = 82; // south wall Y = 0
  const floorY = 160; // floor Z = 0
  const toX = (yM) => originX + yM * scale;
  const toY = (zM) => floorY - zM * scale;

  const roomRightX = toX(depthM);
  const ceilY = toY(heightM);
  const planeY = toY(planeZ);
  const workplaneY = toY(0.8);
  const sillY = toY(zSill);
  const headY = toY(zHead);

  // Defs: arrowhead marker
  const defs = el('defs');
  const marker = el('marker', {
    id: 'sun-ray-arrow',
    viewBox: '0 0 10 10',
    refX: '7',
    refY: '5',
    markerWidth: '5.5',
    markerHeight: '5.5',
    orient: 'auto-start-reverse',
  });
  marker.appendChild(el('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: '#c97a16' }));
  defs.appendChild(marker);
  svgRoot.appendChild(defs);

  // Background sky strip (outdoors, left of south wall)
  svgRoot.appendChild(el('rect', {
    x: 4,
    y: 8,
    width: originX - 4,
    height: floorY - 8,
    fill: '#eef4f8',
    rx: 6,
  }));

  // Room interior cross-section
  svgRoot.appendChild(el('rect', {
    x: originX,
    y: ceilY,
    width: roomRightX - originX,
    height: floorY - ceilY,
    fill: '#fbf7f0',
  }));

  // 0.80 m sensor workplane reference dashed line
  svgRoot.appendChild(el('line', {
    x1: originX + 12,
    y1: workplaneY,
    x2: roomRightX - 12,
    y2: workplaneY,
    stroke: planeZ > 0.01 ? '#1d6a73' : '#7b8a92',
    'stroke-width': planeZ > 0.01 ? 1.8 : 1.1,
    'stroke-dasharray': '4 3',
  }));
  svgRoot.appendChild(el('text', {
    x: roomRightX - 4,
    y: workplaneY - 4,
    'text-anchor': 'end',
    'font-size': 8.5,
    fill: planeZ > 0.01 ? '#1d6a73' : '#6c767d',
    'font-family': 'ui-monospace, monospace',
  }, `Sensors ${formatLength(0.8, unitSystem, { decimals: 2 })}`));

  // Sunlight beam & rays
  if (footprint.entersSouthAperture) {
    const [, sy, sz] = footprint.sunVectorOptical;
    const slopeZperY = sz / -sy; // vertical drop per meter indoor +Y (equals tan(alt)/(-cos(az)))

    // Exterior ray segment length (in meters along Y)
    const extStartY = -1.15;
    const headExtZ = Math.min(heightM + 0.35, zHead + (-extStartY) * slopeZperY);
    const headExtStartY = -(headExtZ - zHead) / slopeZperY;
    const sillExtZ = Math.min(heightM + 0.35, zSill + (-extStartY) * slopeZperY);
    const sillExtStartY = -(sillExtZ - zSill) / slopeZperY;

    // Exterior incoming rays
    svgRoot.appendChild(el('line', {
      x1: toX(headExtStartY),
      y1: toY(headExtZ),
      x2: originX - 2,
      y2: headY,
      stroke: '#d4861e',
      'stroke-width': 1.8,
      'marker-end': 'url(#sun-ray-arrow)',
    }));
    svgRoot.appendChild(el('line', {
      x1: toX(sillExtStartY),
      y1: toY(sillExtZ),
      x2: originX - 2,
      y2: sillY,
      stroke: '#d4861e',
      'stroke-width': 1.8,
      'marker-end': 'url(#sun-ray-arrow)',
    }));

    // Sun disc icon at exterior head ray start
    svgRoot.appendChild(el('circle', {
      cx: Math.max(18, toX(headExtStartY) - 2),
      cy: Math.max(18, toY(headExtZ) - 2),
      r: 6.5,
      fill: '#f2b749',
      stroke: '#c97a16',
      'stroke-width': 1.4,
    }));

    // Solar altitude angle arc at exterior sill
    const arcR = 24;
    const apparentAltRad = Math.atan(slopeZperY);
    svgRoot.appendChild(el('line', {
      x1: originX - arcR - 10,
      y1: sillY,
      x2: originX,
      y2: sillY,
      stroke: '#8c5a32',
      'stroke-width': 1,
      'stroke-dasharray': '2 2',
    }));
    const ax1 = originX - arcR;
    const ay1 = sillY;
    const ax2 = originX - arcR * Math.cos(apparentAltRad);
    const ay2 = sillY - arcR * Math.sin(apparentAltRad);
    svgRoot.appendChild(el('path', {
      d: `M ${ax1.toFixed(1)} ${ay1.toFixed(1)} A ${arcR} ${arcR} 0 0 1 ${ax2.toFixed(1)} ${ay2.toFixed(1)}`,
      fill: 'none',
      stroke: '#8c5a32',
      'stroke-width': 1.4,
    }));
    svgRoot.appendChild(el('text', {
      x: originX - arcR - 4,
      y: sillY - 12,
      'text-anchor': 'end',
      'font-size': 9.5,
      'font-weight': '600',
      fill: '#8c5a32',
      'font-family': 'ui-monospace, monospace',
    }, `${footprint.altitudeDeg.toFixed(1)}°`));

    if (!opaqueWindowOn) {
      // Interior ray endpoints clipped to active plane Z = planeZ and north wall Y = depthM
      const headHitY = Math.min(depthM, footprint.farY_m);
      const headHitZ = footprint.hitsNorthWall ? footprint.northWallHeadHitZ_m : planeZ;
      const sillHitY = Math.min(depthM, footprint.nearY_m);
      const sillHitZ = footprint.nearY_m > depthM ? footprint.northWallSillHitZ_m : planeZ;

      // Translucent sunlit beam polygon
      const polyPts = [
        [originX, headY],
        [toX(headHitY), toY(headHitZ)],
      ];
      if (footprint.hitsNorthWall && footprint.nearY_m <= depthM) {
        polyPts.push([roomRightX, planeY]);
      }
      polyPts.push([toX(sillHitY), toY(sillHitZ)]);
      polyPts.push([originX, sillY]);

      svgRoot.appendChild(el('polygon', {
        points: polyPts.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' '),
        fill: isVerifiedSky ? 'rgba(240, 184, 76, 0.28)' : 'rgba(217, 136, 42, 0.24)',
        stroke: 'none',
      }));

      // Interior head & sill ray lines
      svgRoot.appendChild(el('line', {
        x1: originX,
        y1: headY,
        x2: toX(headHitY),
        y2: toY(headHitZ),
        stroke: '#c97a16',
        'stroke-width': 1.6,
        'stroke-dasharray': isVerifiedSky ? 'none' : '5 3',
      }));
      svgRoot.appendChild(el('line', {
        x1: originX,
        y1: sillY,
        x2: toX(sillHitY),
        y2: toY(sillHitZ),
        stroke: '#c97a16',
        'stroke-width': 1.6,
        'stroke-dasharray': isVerifiedSky ? 'none' : '5 3',
      }));

      // Active plane sunlit footprint highlight bar
      if (footprint.nearY_m <= depthM) {
        svgRoot.appendChild(el('line', {
          x1: toX(sillHitY),
          y1: planeY,
          x2: toX(Math.min(depthM, footprint.farY_m)),
          y2: planeY,
          stroke: '#b85d00',
          'stroke-width': 4.5,
          'stroke-linecap': 'round',
        }));

        // Near & far markers on active plane
        const labelBaseY = planeZ > 0.01 ? planeY + 13 : floorY + 13;
        svgRoot.appendChild(el('circle', { cx: toX(sillHitY), cy: planeY, r: 3, fill: '#b85d00' }));
        svgRoot.appendChild(el('circle', {
          cx: toX(Math.min(depthM, footprint.farY_m)),
          cy: planeY,
          r: 3,
          fill: '#b85d00',
        }));

        const nearLabel = formatLength(footprint.nearY_m, unitSystem, { decimals: 2 });
        const farLabel = formatLength(Math.min(depthM, footprint.farY_m), unitSystem, { decimals: 2 });
        const midX = (toX(sillHitY) + toX(Math.min(depthM, footprint.farY_m))) / 2;
        svgRoot.appendChild(el('text', {
          x: Math.max(originX + 26, Math.min(roomRightX - 28, midX)),
          y: labelBaseY,
          'text-anchor': 'middle',
          'font-size': 8.8,
          'font-weight': '600',
          fill: '#8a4300',
          'font-family': 'ui-monospace, monospace',
        }, `${nearLabel} → ${farLabel}`));
      }

      // North wall impact indicator if low sun hits back wall
      if (footprint.hitsNorthWall && footprint.northWallHeadHitZ_m !== null) {
        svgRoot.appendChild(el('line', {
          x1: roomRightX,
          y1: toY(footprint.northWallHeadHitZ_m),
          x2: roomRightX,
          y2: toY(footprint.northWallSillHitZ_m ?? planeZ),
          stroke: '#b85d00',
          'stroke-width': 4.5,
        }));
      }
    } else {
      // Shuttered negative control message inside room
      svgRoot.appendChild(el('text', {
        x: (originX + roomRightX) / 2,
        y: (ceilY + floorY) / 2 + 3,
        'text-anchor': 'middle',
        'font-size': 10,
        'font-weight': '600',
        fill: '#5c554c',
      }, 'Opaque Shutter Closed — 0 Direct Sun Inside'));
    }
  } else {
    const belowHorizon = footprint.altitudeDeg <= 0;
    svgRoot.appendChild(el('text', {
      x: (originX + roomRightX) / 2,
      y: (ceilY + floorY) / 2 - 4,
      'text-anchor': 'middle',
      'font-size': 10,
      'font-weight': '600',
      fill: '#5c554c',
    }, belowHorizon ? 'Sun Below Horizon (Night · PST)' : 'Sun North of South Wall (Non-Incident)'));
    svgRoot.appendChild(el('text', {
      x: (originX + roomRightX) / 2,
      y: (ceilY + floorY) / 2 + 12,
      'text-anchor': 'middle',
      'font-size': 8.6,
      fill: '#6e655b',
    }, belowHorizon ? 'Direct sunlight off — 0 direct entry' : `Azimuth ${footprint.azimuthDeg.toFixed(1)}° — 0 direct entry through south aperture`));
  }

  // Opaque structural shell: Ceiling, Floor, North wall, South wall above/below glazing
  const shellStroke = '#2f2d2a';
  // Ceiling
  svgRoot.appendChild(el('rect', { x: originX - 4, y: ceilY - 5, width: roomRightX - originX + 9, height: 5, fill: shellStroke }));
  // North back wall
  svgRoot.appendChild(el('rect', { x: roomRightX, y: ceilY - 5, width: 5, height: floorY - ceilY + 9, fill: shellStroke }));
  // Floor slab
  svgRoot.appendChild(el('rect', { x: originX - 4, y: floorY, width: roomRightX - originX + 9, height: 4, fill: shellStroke }));
  // South wall above head
  svgRoot.appendChild(el('rect', { x: originX - 4, y: ceilY, width: 4, height: headY - ceilY, fill: shellStroke }));
  // South wall below sill
  svgRoot.appendChild(el('rect', { x: originX - 4, y: sillY, width: 4, height: floorY - sillY, fill: shellStroke }));

  // Glazing aperture or Opaque shutter
  if (opaqueWindowOn) {
    svgRoot.appendChild(el('rect', { x: originX - 4, y: headY, width: 5, height: sillY - headY, fill: '#9e2a2b' }));
  } else {
    svgRoot.appendChild(el('rect', {
      x: originX - 3,
      y: headY,
      width: 3,
      height: sillY - headY,
      fill: '#5599b5',
    }));
  }

  // Dimension callouts: aperture sill/head + room height & depth (clear of altitude arc)
  svgRoot.appendChild(el('text', {
    x: originX - 7,
    y: headY - 4,
    'text-anchor': 'end',
    'font-size': 8.2,
    fill: '#46545e',
    'font-family': 'ui-monospace, monospace',
  }, formatLength(zHead, unitSystem, { decimals: 2 })));
  svgRoot.appendChild(el('text', {
    x: originX - 7,
    y: sillY + 11,
    'text-anchor': 'end',
    'font-size': 8.2,
    fill: '#46545e',
    'font-family': 'ui-monospace, monospace',
  }, formatLength(zSill, unitSystem, { decimals: 2 })));

  // Room ceiling height label
  svgRoot.appendChild(el('text', {
    x: originX + 6,
    y: ceilY + 11,
    'font-size': 8.2,
    fill: '#5c554c',
    'font-family': 'ui-monospace, monospace',
  }, `Ceiling ${formatLength(heightM, unitSystem, { decimals: 1 })}${unitSystem === 'us' ? ` (${formatFeetInches(heightM)})` : ''}`));

  // Floor depth ruler ticks
  const rulerY = floorY + 26;
  svgRoot.appendChild(el('line', {
    x1: originX,
    y1: rulerY - 4,
    x2: roomRightX,
    y2: rulerY - 4,
    stroke: '#c5b6a1',
    'stroke-width': 1,
  }));

  const ticks = unitSystem === 'us'
    ? [0, 1.2192, 2.4384, 3.6576, 4.8768] // 0, 4, 8, 12, 16 ft
    : [0, 1, 2, 3, 4, 5];
  for (const m of ticks) {
    const tx = toX(m);
    svgRoot.appendChild(el('line', { x1: tx, y1: rulerY - 7, x2: tx, y2: rulerY - 2, stroke: '#8c7e6e', 'stroke-width': 1 }));
    const lbl = unitSystem === 'us' ? `${Math.round(m / 0.3048)} ft` : `${m} m`;
    svgRoot.appendChild(el('text', {
      x: tx,
      y: rulerY + 6,
      'text-anchor': 'middle',
      'font-size': 8,
      fill: '#6e655b',
      'font-family': 'ui-monospace, monospace',
    }, lbl));
  }

  // Labels: South (outdoors) & North (indoors)
  svgRoot.appendChild(el('text', {
    x: 10,
    y: 18,
    'font-size': 8.2,
    'font-weight': '600',
    fill: '#456478',
  }, 'SOUTH (OUT)'));
  svgRoot.appendChild(el('text', {
    x: roomRightX - 4,
    y: ceilY + 11,
    'text-anchor': 'end',
    'font-size': 8.2,
    'font-weight': '600',
    fill: '#5c554c',
  }, 'NORTH WALL'));

  // Accessible text description for screen readers
  const planeName = planeZ > 0.01
    ? `sensor plane at ${formatLength(planeZ, unitSystem)}`
    : `floor at ${formatLength(0, unitSystem)}`;
  const reachDesc = opaqueWindowOn
    ? 'Opaque shutter closed; zero direct sunlight enters.'
    : footprint.entersSouthAperture
      ? `Solar altitude ${footprint.altitudeDeg.toFixed(1)} degrees, azimuth ${footprint.azimuthDeg.toFixed(1)} degrees. Idealized unshaded reach on ${planeName}: ${formatLength(footprint.nearY_m, unitSystem)} to ${formatLength(footprint.farY_m, unitSystem)}.`
      : 'Sun is behind the south wall; no direct beam enters.';
  svgRoot.setAttribute('aria-label', `Side-section sunlight diagram. ${reachDesc}`);
}
