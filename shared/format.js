// Unit-aware display formatting. `units` is 'imperial' or 'metric'.

import { M_PER_MILE, FT_PER_M, formatLatLon } from './geo.js';

export function distance(meters, units = 'imperial', digits) {
  if (units === 'metric') {
    if (meters < 1000) return `${Math.round(meters)} m`;
    const km = meters / 1000;
    return `${km.toFixed(digits ?? (km < 10 ? 1 : 0))} km`;
  }
  const mi = meters / M_PER_MILE;
  if (mi < 0.1 && digits == null) return `${Math.round(meters * FT_PER_M).toLocaleString('en-US')} ft`;
  return `${mi.toFixed(digits ?? (mi < 10 ? 1 : 0))} mi`;
}

export function elevation(meters, units = 'imperial') {
  if (meters == null || !Number.isFinite(meters)) return '—';
  return units === 'metric'
    ? `${Math.round(meters).toLocaleString('en-US')} m`
    : `${Math.round(meters * FT_PER_M).toLocaleString('en-US')} ft`;
}

export function distanceValue(meters, units = 'imperial') {
  return units === 'metric' ? meters / 1000 : meters / M_PER_MILE;
}

export function distanceUnit(units = 'imperial') {
  return units === 'metric' ? 'km' : 'mi';
}

export function elevationUnit(units = 'imperial') {
  return units === 'metric' ? 'm' : 'ft';
}

export function coords(latlon, style = 'dd') {
  return formatLatLon(latlon, style);
}

export function percent(v, digits = 0) {
  return `${v.toFixed(digits)}%`;
}

export function relativeDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
