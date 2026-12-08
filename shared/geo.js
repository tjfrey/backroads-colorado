// Geometry helpers shared by the data pipeline, the main process and the renderer.
// Coordinates are [lat, lon] pairs in decimal degrees; distances are meters
// unless a function name says otherwise.

export const EARTH_RADIUS_M = 6371008.8;
export const M_PER_MILE = 1609.344;
export const FT_PER_M = 3.28084;

const toRad = (d) => (d * Math.PI) / 180;

export function haversine([lat1, lon1], [lat2, lon2]) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function lineLength(coords) {
  let total = 0;
  for (let i = 1; i < coords.length; i++) total += haversine(coords[i - 1], coords[i]);
  return total;
}

// Cumulative distance along a line, one entry per vertex (first is 0).
export function cumulativeDistances(coords) {
  const out = new Array(coords.length);
  out[0] = 0;
  for (let i = 1; i < coords.length; i++) out[i] = out[i - 1] + haversine(coords[i - 1], coords[i]);
  return out;
}

// Returns the point at `distance` meters along the line (clamped to its ends).
export function pointAlong(coords, distance) {
  if (coords.length === 0) return null;
  if (distance <= 0) return coords[0];
  let walked = 0;
  for (let i = 1; i < coords.length; i++) {
    const seg = haversine(coords[i - 1], coords[i]);
    if (walked + seg >= distance) {
      const t = seg === 0 ? 0 : (distance - walked) / seg;
      const [a, b] = [coords[i - 1], coords[i]];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    walked += seg;
  }
  return coords[coords.length - 1];
}

// Resamples a line to points every `step` meters (always keeps both ends).
export function resample(coords, step) {
  if (coords.length < 2) return coords.slice();
  const total = lineLength(coords);
  const n = Math.max(1, Math.round(total / step));
  const out = [];
  for (let i = 0; i <= n; i++) out.push(pointAlong(coords, (total * i) / n));
  return out;
}

export function bbox(coords) {
  let minLat = Infinity, minLon = Infinity, maxLat = -Infinity, maxLon = -Infinity;
  for (const [lat, lon] of coords) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }
  return [minLat, minLon, maxLat, maxLon];
}

// Equirectangular projection around a reference latitude, in meters. Accurate
// enough for the short distances used by simplification and nearest-point math.
function projector(refLat) {
  const kx = Math.cos(toRad(refLat)) * (Math.PI / 180) * EARTH_RADIUS_M;
  const ky = (Math.PI / 180) * EARTH_RADIUS_M;
  return ([lat, lon]) => [lon * kx, lat * ky];
}

function segDistSq(p, a, b) {
  let [x, y] = a;
  let dx = b[0] - x;
  let dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) [x, y] = b;
    else if (t > 0) { x += dx * t; y += dy * t; }
  }
  dx = p[0] - x;
  dy = p[1] - y;
  return dx * dx + dy * dy;
}

// Douglas–Peucker simplification with a tolerance in meters.
export function simplify(coords, tolerance) {
  if (coords.length <= 2) return coords.slice();
  const project = projector(coords[0][0]);
  const pts = coords.map(project);
  const keep = new Uint8Array(coords.length);
  keep[0] = keep[coords.length - 1] = 1;
  const tolSq = tolerance * tolerance;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let maxSq = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = segDistSq(pts[i], pts[first], pts[last]);
      if (d > maxSq) { maxSq = d; index = i; }
    }
    if (maxSq > tolSq) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return coords.filter((_, i) => keep[i]);
}

// Shortest distance in meters from a point to a polyline, plus the distance
// along the line where that nearest point falls.
export function nearestOnLine(point, coords) {
  const project = projector(point[0]);
  const p = project(point);
  const pts = coords.map(project);
  let best = { distance: Infinity, along: 0, index: 0 };
  let walked = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    let t = lenSq === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const x = a[0] + dx * t;
    const y = a[1] + dy * t;
    const d = Math.hypot(p[0] - x, p[1] - y);
    const segLen = Math.sqrt(lenSq);
    if (d < best.distance) best = { distance: d, along: walked + segLen * t, index: i - 1 };
    walked += segLen;
  }
  if (pts.length === 1) best = { distance: haversine(point, coords[0]), along: 0, index: 0 };
  return best;
}

// Elevation statistics for a profile of { d, e } samples (meters). Small
// wiggles below `threshold` are ignored so DEM noise doesn't inflate gain.
export function elevationStats(profile, threshold = 3) {
  if (!profile.length) return { gain: 0, loss: 0, min: 0, max: 0, start: 0, end: 0 };
  let gain = 0;
  let loss = 0;
  let min = Infinity;
  let max = -Infinity;
  let anchor = profile[0].e;
  for (const { e } of profile) {
    if (e < min) min = e;
    if (e > max) max = e;
    const diff = e - anchor;
    if (diff >= threshold) { gain += diff; anchor = e; }
    else if (diff <= -threshold) { loss -= diff; anchor = e; }
  }
  return { gain, loss, min, max, start: profile[0].e, end: profile[profile.length - 1].e };
}

// Steepest sustained grade (percent) over windows of at least `window` meters.
export function maxGrade(profile, window = 200) {
  let best = 0;
  let j = 0;
  for (let i = 0; i < profile.length; i++) {
    while (j < profile.length && profile[j].d - profile[i].d < window) j++;
    if (j >= profile.length) break;
    const run = profile[j].d - profile[i].d;
    const grade = Math.abs(profile[j].e - profile[i].e) / run;
    if (grade > best) best = grade;
  }
  return best * 100;
}

// ---------- Formatting ----------

export function formatMiles(meters, digits = 1) {
  return `${(meters / M_PER_MILE).toFixed(digits)} mi`;
}

export function formatFeet(meters) {
  return `${Math.round(meters * FT_PER_M).toLocaleString('en-US')} ft`;
}

export function formatLatLon([lat, lon], style = 'dd') {
  if (style === 'dms') {
    const part = (v, pos, neg) => {
      const abs = Math.abs(v);
      const d = Math.floor(abs);
      const mFloat = (abs - d) * 60;
      const m = Math.floor(mFloat);
      const s = (mFloat - m) * 60;
      return `${d}°${String(m).padStart(2, '0')}′${s.toFixed(1).padStart(4, '0')}″${v >= 0 ? pos : neg}`;
    };
    return `${part(lat, 'N', 'S')} ${part(lon, 'E', 'W')}`;
  }
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

// Accepts "39.1, -105.2", "39.1 -105.2" or DMS like 39°06'00"N 105°12'00"W.
export function parseLatLon(text) {
  if (typeof text !== 'string') return null;
  const s = text.trim();
  const dd = s.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (dd) {
    const lat = Number(dd[1]);
    const lon = Number(dd[2]);
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
  }
  const dms = /(\d+(?:\.\d+)?)\s*[°\s]\s*(?:(\d+(?:\.\d+)?)\s*['′\s]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:["″]|'')?\s*)?([NSEW])/gi;
  const parts = [...s.matchAll(dms)];
  if (parts.length !== 2) return null;
  const val = (m) => {
    const v = Number(m[1]) + Number(m[2] || 0) / 60 + Number(m[3] || 0) / 3600;
    return /[SW]/i.test(m[4]) ? -v : v;
  };
  const latPart = parts.find((m) => /[NS]/i.test(m[4]));
  const lonPart = parts.find((m) => /[EW]/i.test(m[4]));
  if (!latPart || !lonPart) return null;
  const lat = val(latPart);
  const lon = val(lonPart);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}

// ---------- Web Mercator tiles ----------

export function lonToTileX(lon, z) {
  return Math.floor(((lon + 180) / 360) * 2 ** z);
}

export function latToTileY(lat, z) {
  const r = toRad(lat);
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
}

// Fractional pixel position of a coordinate inside the world at zoom z for a
// given tile size — used to sample DEM tiles.
export function latLonToPixel([lat, lon], z, tileSize = 256) {
  const scale = tileSize * 2 ** z;
  const r = toRad(lat);
  const x = ((lon + 180) / 360) * scale;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * scale;
  return [x, y];
}

// Every tile covering a bounding box across a zoom range.
export function tilesInBounds([south, west, north, east], minZoom, maxZoom) {
  const tiles = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const x0 = lonToTileX(west, z);
    const x1 = lonToTileX(east, z);
    const y0 = latToTileY(north, z);
    const y1 = latToTileY(south, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push({ z, x, y });
  }
  return tiles;
}

export function countTilesInBounds(bounds, minZoom, maxZoom) {
  const [south, west, north, east] = bounds;
  let n = 0;
  for (let z = minZoom; z <= maxZoom; z++) {
    n += (lonToTileX(east, z) - lonToTileX(west, z) + 1) * (latToTileY(south, z) - latToTileY(north, z) + 1);
  }
  return n;
}
