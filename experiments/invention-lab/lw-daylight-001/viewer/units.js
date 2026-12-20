/**
 * Metric (SI) <-> US Customary Display Unit Conversions.
 *
 * Canonical scientific geometry, solver inputs, coordinates, and artifact
 * schemas ALWAYS remain in SI (meters, millimeters, lux). These helpers
 * convert for display only, with exact standard definitions and zero
 * mutation of underlying SI state.
 */

export const METERS_PER_FOOT = 0.3048; // exact international foot
export const MM_PER_INCH = 25.4; // exact
export const LUX_PER_FOOTCANDLE = 10.7639104167; // 1 fc = 1 lm/ft^2 = 1 / 0.3048^2 lx
export const SQ_FEET_PER_SQ_METER = 1 / (METERS_PER_FOOT * METERS_PER_FOOT);

export const UNIT_SYSTEMS = ['metric', 'us'];

export function metersToFeet(meters) {
  return meters / METERS_PER_FOOT;
}

export function feetToMeters(feet) {
  return feet * METERS_PER_FOOT;
}

export function mmToInches(mm) {
  return mm / MM_PER_INCH;
}

export function inchesToMm(inches) {
  return inches * MM_PER_INCH;
}

export function luxToFootCandles(lux) {
  return lux / LUX_PER_FOOTCANDLE;
}

export function footCandlesToLux(fc) {
  return fc * LUX_PER_FOOTCANDLE;
}

/**
 * Convert meters into architectural feet and inches, handling rounding carry
 * cleanly so 12.0 in carries to +1 ft.
 */
export function metersToFeetInches(meters, inchDecimals = 0) {
  const sign = meters < 0 ? -1 : 1;
  const totalInches = (Math.abs(meters) * 1000) / MM_PER_INCH;
  const scale = 10 ** inchDecimals;
  let roundedTotalInches = Math.round(totalInches * scale) / scale;
  let feet = Math.floor(roundedTotalInches / 12);
  let inches = Number((roundedTotalInches - feet * 12).toFixed(inchDecimals));
  if (inches >= 12) {
    feet += 1;
    inches = 0;
  }
  return { sign, feet, inches };
}

export function formatFeetInches(meters, inchDecimals = 0) {
  if (!Number.isFinite(meters)) return '—';
  const { sign, feet, inches } = metersToFeetInches(meters, inchDecimals);
  const prefix = sign < 0 ? '−' : '';
  const inStr = inchDecimals > 0 ? inches.toFixed(inchDecimals) : String(Math.round(inches));
  return `${prefix}${feet}' ${inStr}"`;
}

export function formatLength(meters, unitSystem = 'metric', { decimals = 2, showFeetInches = false, signed = false } = {}) {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) return '—';
  const signPrefix = signed ? (meters >= 0 ? '+' : '−') : meters < 0 ? '−' : '';
  const absM = Math.abs(meters);
  if (unitSystem === 'us') {
    const ft = metersToFeet(absM);
    const ftText = `${signPrefix}${ft.toFixed(decimals)} ft`;
    if (showFeetInches) {
      return `${ftText} (${formatFeetInches(meters, 0)})`;
    }
    return ftText;
  }
  return `${signPrefix}${absM.toFixed(decimals)} m`;
}

export function formatSmallLength(mm, unitSystem = 'metric', { decimalsMm = 0, decimalsIn = 2 } = {}) {
  if (mm === null || mm === undefined || !Number.isFinite(mm)) return '—';
  if (unitSystem === 'us') {
    return `${mmToInches(mm).toFixed(decimalsIn)} in`;
  }
  return `${mm.toFixed(decimalsMm)} mm`;
}

export function formatArea(m2, unitSystem = 'metric', decimals = 2) {
  if (m2 === null || m2 === undefined || !Number.isFinite(m2)) return '—';
  if (unitSystem === 'us') {
    return `${(m2 * SQ_FEET_PER_SQ_METER).toFixed(decimals)} ft²`;
  }
  return `${m2.toFixed(decimals)} m²`;
}

export function formatIlluminance(lux, unitSystem = 'metric', { signed = false, showUnit = true } = {}) {
  if (lux === null || lux === undefined || !Number.isFinite(lux)) return '—';
  const signPrefix = signed ? (lux >= 0 ? '+' : '−') : lux < 0 ? '−' : '';
  const absLux = Math.abs(lux);
  if (unitSystem === 'us') {
    const fc = luxToFootCandles(absLux);
    const digits = fc >= 100 ? 0 : 1;
    const formatted = fc.toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    return `${signPrefix}${formatted}${showUnit ? ' fc' : ''}`;
  }
  const formatted = Math.round(absLux).toLocaleString('en-US');
  return `${signPrefix}${formatted}${showUnit ? ' lux' : ''}`;
}

export function illuminanceUnitLabel(unitSystem = 'metric') {
  return unitSystem === 'us' ? 'fc' : 'lux';
}

export function formatRoomDimensions(widthM, depthM, heightM, unitSystem = 'metric') {
  if (unitSystem === 'us') {
    return `${metersToFeet(widthM).toFixed(1)} × ${metersToFeet(depthM).toFixed(1)} × ${metersToFeet(heightM).toFixed(1)} ft`;
  }
  return `${widthM.toFixed(1)} × ${depthM.toFixed(1)} × ${heightM.toFixed(1)} m`;
}
