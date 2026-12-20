// Pure M3.6 UI helpers (no DOM / Three.js), unit tested in spec.test.mjs.

export const MODE_IDS = ['architectural', 'engineering', 'scientific'];
export const CAMERA_IDS = ['living', 'window', 'exterior', 'plan', 'observatory'];
export const LAYER_IDS = ['standard_total', 'direct_only', 'diffuse_reflected'];
export const DEFAULT_CAMERA_FOR_MODE = { architectural: 'living', engineering: 'window', scientific: 'plan' };

/** Minutes (PST) on an ephemeris day that carry a verified Radiance sky binding. */
export function verifiedMinutesForDay(day) {
  const samples = day?.samples ?? [];
  const out = [];
  samples.forEach((s, i) => {
    if (s?.verified_radiance_sky_id) out.push(i * 5);
  });
  return out;
}

/**
 * Where "Jump to data" should go: the nearest verified minute on the same date,
 * or, when the date has none, every verified {dateId, minutePst} target to choose from.
 */
export function jumpTargets(ephemerisDates, dateId, minutePst) {
  const same = verifiedMinutesForDay(ephemerisDates?.[dateId]);
  if (same.length) {
    const best = same.reduce((a, b) => (Math.abs(b - minutePst) < Math.abs(a - minutePst) ? b : a));
    return [{ dateId, minutePst: best }];
  }
  const all = [];
  for (const [d, day] of Object.entries(ephemerisDates ?? {})) {
    for (const m of verifiedMinutesForDay(day)) all.push({ dateId: d, minutePst: m });
  }
  return all;
}

export function formatMinute(minutePst) {
  const h = Math.floor(minutePst / 60);
  const m = minutePst % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Query string for the current view; values equal to defaults are omitted. */
export function serializeViewState(s, defaults) {
  const p = new URLSearchParams();
  const put = (key, val, def) => {
    if (val !== undefined && val !== null && val !== def) p.set(key, String(val));
  };
  put('mode', s.mode, defaults.mode);
  put('date', s.dateId, defaults.dateId);
  put('minute', s.minutePst, defaults.minutePst);
  put('state', s.windowState, defaults.windowState);
  put('units', s.unitSystem, defaults.unitSystem);
  put('cam', s.camera, DEFAULT_CAMERA_FOR_MODE[s.mode]);
  put('layer', s.layer, defaults.layer);
  return p.toString();
}

/**
 * Soft (non fail-closed) view params added in M3.6. Unknown values are ignored and reported,
 * unlike mode/sky/date/minute/state/units, which stay fail-closed per the M3.x negative controls.
 */
export function parseSoftViewParams(params) {
  const out = { camera: null, layer: null, ignored: [] };
  const cam = params.get('cam');
  if (cam !== null) {
    if (CAMERA_IDS.includes(cam)) out.camera = cam;
    else out.ignored.push(`cam=${cam}`);
  }
  const layer = params.get('layer');
  if (layer !== null) {
    if (LAYER_IDS.includes(layer)) out.layer = layer;
    else out.ignored.push(`layer=${layer}`);
  }
  return out;
}

/** True when keystrokes belong to a form control and must not trigger shortcuts. */
export function isTypingTarget(el) {
  if (!el) return false;
  const tag = (el.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(el.isContentEditable);
}

/** Maps a keyboard event to a viewer action, or null. */
export function shortcutAction(ev) {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return null;
  if (isTypingTarget(ev.target)) return null;
  // Mode tabs use arrow keys for roving focus; leave those alone.
  if (ev.key.startsWith('Arrow') && ev.target?.getAttribute?.('role') === 'tab') return null;
  switch (ev.key) {
    case '1': return { type: 'mode', value: 'architectural' };
    case '2': return { type: 'mode', value: 'engineering' };
    case '3': return { type: 'mode', value: 'scientific' };
    case 'ArrowLeft': return { type: 'time', value: -60 };
    case 'ArrowRight': return { type: 'time', value: 60 };
    case ' ':
      // Space on a focused button already activates that button.
      return (ev.target?.tagName || '').toLowerCase() === 'button' ? null : { type: 'play' };
    case '?': return { type: 'help' };
    case 'Escape': return { type: 'close' };
    default: return null;
  }
}

/** Nearest verified minute on this day (or null when the day has no data). */
export function snapToVerified(day, minutePst) {
  const mins = verifiedMinutesForDay(day);
  if (!mins.length) return null;
  return mins.reduce((a, b) => (Math.abs(b - minutePst) < Math.abs(a - minutePst) ? b : a));
}

/** Next verified minute strictly after minutePst (or null at the end). */
export function nextVerified(day, minutePst) {
  return verifiedMinutesForDay(day).find((m) => m > minutePst) ?? null;
}
