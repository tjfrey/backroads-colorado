// Domain rules for trails and camps: labels, vehicle classes, regions,
// filtering and sorting. Pure functions — used by the renderer, the data
// build and the tests.

import { haversine, M_PER_MILE, FT_PER_M } from './geo.js';

export const DIFFICULTY = {
  1: { key: 'easy', label: 'Easy', color: '#2e9e5b', blurb: 'Graded dirt or gravel. Most stock vehicles with good tires.' },
  2: { key: 'moderate', label: 'Moderate', color: '#2f74c0', blurb: 'Rocky, rutted or steep. High clearance and low range recommended.' },
  3: { key: 'difficult', label: 'Difficult', color: '#1d1d1f', blurb: 'Large rocks, ledges and shelf roads. 4x4 with skid plates and experience.' },
  4: { key: 'severe', label: 'Severe', color: '#d1342f', dash: '7 5', blurb: 'Extreme obstacles. Lockers, armor and a spotter. Expect damage.' },
};

export const VEHICLES = {
  car: { label: 'Passenger car', short: 'Car' },
  awd: { label: 'AWD / crossover', short: 'AWD' },
  suv: { label: 'Stock 4x4 (high clearance)', short: '4x4' },
  modified: { label: 'Modified 4x4 (lockers, 33"+)', short: 'Built 4x4' },
  sxs: { label: 'Side-by-side (UTV)', short: 'SxS' },
  atv: { label: 'ATV', short: 'ATV' },
  moto: { label: 'Dirt bike', short: 'Moto' },
};

export const CAMP_TYPES = {
  dispersed: { label: 'Dispersed', color: '#c46b19', blurb: 'Free, primitive roadside camping. No services.' },
  backcountry: { label: 'Backcountry', color: '#7a4fb5', blurb: 'Hike-in or remote primitive site.' },
  developed: { label: 'Campground', color: '#2b7a78', blurb: 'Developed campground — may require fees or reservations.' },
};

// Roadside dispersed-camping corridors (data/corridors.json), drawn as yellow
// dotted lines on the route. Each dot gets a dark-brown ring so it stands out
// from the green Easy trail color and green Forest Service shading it usually
// sits on. Dots are round caps on a zero-length dash.
export const CORRIDOR_STYLES = {
  verified: {
    label: 'Roadside camping allowed',
    blurb: 'Pull off anywhere along this stretch to camp, per an explicit source (OpenStreetMap road tag or Forest Service designation).',
    color: '#ffd400', casing: '#3d2e00', weight: 6, casingWeight: 9, dash: '0 11', opacity: 1, casingOpacity: 0.9,
  },
  likely: {
    label: 'Roadside camping likely',
    blurb: 'Estimated: an easy or moderate road on Forest Service or BLM land with known dispersed sites nearby. Generally allowed unless posted — check signs and local rules.',
    color: '#ffd400', casing: '#3d2e00', weight: 4.5, casingWeight: 7, dash: '0 10', opacity: 0.95, casingOpacity: 0.7,
  },
};

// Waypoint icon choices. Glyphs are plain symbols (not color emoji) so they
// render in any font and stay legible in white on a 13px pin.
export const WAYPOINT_ICONS = {
  pin: { glyph: '●', label: 'Pin' },
  camp: { glyph: '▲', label: 'Campsite' },
  vehicle: { glyph: '◆', label: 'Vehicle / parking' },
  water: { glyph: '≈', label: 'Water source' },
  viewpoint: { glyph: '◉', label: 'Viewpoint' },
  hazard: { glyph: '!', label: 'Hazard' },
  trailhead: { glyph: '⚑', label: 'Trailhead' },
  fuel: { glyph: 'F', label: 'Fuel' },
  photo: { glyph: '■', label: 'Photo spot' },
  flag: { glyph: '★', label: 'Flag' },
};

export const waypointGlyph = (icon) => WAYPOINT_ICONS[icon]?.glyph ?? WAYPOINT_ICONS.pin.glyph;

// Which vehicles can handle a route, given its difficulty. `smooth` widens
// the easy class to passenger cars.
export function vehiclesForDifficulty(difficulty, smooth = false) {
  switch (difficulty) {
    case 1: return smooth ? ['car', 'awd', 'suv', 'modified', 'sxs', 'atv', 'moto'] : ['awd', 'suv', 'modified', 'sxs', 'atv', 'moto'];
    case 2: return ['suv', 'modified', 'sxs', 'atv', 'moto'];
    case 3: return ['suv', 'modified', 'sxs', 'atv', 'moto'];
    default: return ['modified', 'sxs', 'moto'];
  }
}

// Rough Colorado travel regions, used for grouping and the region filter.
// Checked in order; first match wins.
export const REGIONS = [
  { key: 'san-juans', label: 'San Juan Mountains', test: (lat, lon) => lat < 38.25 && lon > -108.3 && lon < -106.4 },
  { key: 'sangres', label: 'Sangre de Cristo & San Luis Valley', test: (lat, lon) => lat < 38.4 && lon >= -106.4 && lon < -104.9 },
  { key: 'four-corners', label: 'Four Corners & Dolores', test: (lat, lon) => lat < 38.25 && lon <= -108.3 },
  { key: 'sawatch', label: 'Sawatch & Collegiate Peaks', test: (lat, lon) => lat >= 38.25 && lat < 39.5 && lon > -106.7 && lon <= -106.15 },
  { key: 'elk', label: 'Elk Mountains & Gunnison', test: (lat, lon) => lat >= 38.25 && lat < 39.4 && lon > -107.6 && lon <= -106.7 },
  { key: 'mosquito', label: 'Mosquito Range & South Park', test: (lat, lon) => lat >= 38.4 && lat < 39.5 && lon > -106.15 && lon <= -105.4 },
  { key: 'front-range', label: 'Front Range', test: (lat, lon) => lat >= 38.4 && lat < 40.7 && lon > -105.9 && lon <= -104.6 },
  { key: 'western-slope', label: 'Western Slope & Grand Mesa', test: (lat, lon) => lat >= 38.25 && lat < 39.9 && lon <= -107.6 },
  { key: 'northwest', label: 'Northwest & Flat Tops', test: (lat, lon) => lat >= 39.4 && lon <= -106.2 },
  { key: 'north-central', label: 'North Park & Rabbit Ears', test: (lat, lon) => lat >= 39.9 && lon > -106.9 && lon <= -105.6 },
  { key: 'eastern-plains', label: 'Eastern Plains', test: (lat, lon) => lon > -104.6 },
];

export function regionFor([lat, lon]) {
  const r = REGIONS.find((x) => x.test(lat, lon));
  return r ? r.key : 'other';
}

export function regionLabel(key) {
  return REGIONS.find((r) => r.key === key)?.label ?? 'Colorado';
}

export const DEFAULT_FILTERS = Object.freeze({
  query: '',
  difficulties: [],     // empty = any
  vehicles: [],         // trail must allow at least one
  camping: 'any',       // any | dispersed | any-camping
  regions: [],
  minMiles: 0,
  maxMiles: Infinity,
  maxElevationFt: Infinity,
  featuredOnly: false,
  favoritesOnly: false,
  sort: 'featured',     // featured | name | length | gain | difficulty | elevation | distance
});

export function normalize(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Search text for a trail, built once and cached on the object.
function searchText(trail) {
  if (!trail.__search) {
    Object.defineProperty(trail, '__search', {
      value: normalize([
        trail.name, trail.ref, regionLabel(trail.region), trail.description,
        ...(trail.highlights || []), DIFFICULTY[trail.difficulty]?.label,
      ].join(' ')),
      enumerable: false,
    });
  }
  return trail.__search;
}

// Each query word must appear somewhere (prefix match on any token).
export function matchesQuery(trail, query) {
  const words = normalize(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const text = ` ${searchText(trail)}`;
  return words.every((w) => text.includes(` ${w}`));
}

// Whether a route offers dispersed camping. For featured routes the curated
// `dispersed` flag is an editorial decision and wins (e.g. Rampart Range Road
// has mapped sites but is designated-sites-only); other routes go by mapped
// dispersed sites nearby.
export function offersDispersed(trail) {
  if (trail.curated) return Boolean(trail.dispersed);
  return Boolean(trail.dispersed) || (trail.campsNearby?.dispersed ?? 0) > 0;
}

export function hasCamping(trail, mode) {
  if (mode === 'any') return true;
  if (mode === 'dispersed') return offersDispersed(trail);
  const near = trail.campsNearby || { dispersed: 0, developed: 0, backcountry: 0 };
  return offersDispersed(trail) || near.developed + near.backcountry > 0;
}

export function filterTrails(trails, filters, { favorites = new Set(), origin = null } = {}) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  const minM = (f.minMiles || 0) * M_PER_MILE;
  const maxM = Number.isFinite(f.maxMiles) ? f.maxMiles * M_PER_MILE : Infinity;
  const maxElevM = Number.isFinite(f.maxElevationFt) ? f.maxElevationFt / FT_PER_M : Infinity;
  const result = trails.filter((t) =>
    (!f.difficulties.length || f.difficulties.includes(t.difficulty)) &&
    (!f.vehicles.length || f.vehicles.some((v) => t.vehicles.includes(v))) &&
    (!f.regions.length || f.regions.includes(t.region)) &&
    hasCamping(t, f.camping) &&
    t.length >= minM && t.length <= maxM &&
    (t.elevation?.max ?? 0) <= maxElevM &&
    (!f.featuredOnly || t.curated) &&
    (!f.favoritesOnly || favorites.has(t.id)) &&
    matchesQuery(t, f.query),
  );
  const sorted = sortTrails(result, f.sort, origin);
  return f.query.trim() ? rankByRelevance(sorted, f.query) : sorted;
}

// Stable re-rank for searches: exact phrase in the name first, then names
// that start with the query, then names containing every query word, then
// matches found only in descriptions/regions. Ties keep the chosen sort.
export function relevance(trail, query) {
  const q = normalize(query);
  const name = ` ${normalize(trail.name)} `;
  if (name.trim() === q) return 0;
  if (name.startsWith(` ${q}`)) return 1;
  if (name.includes(` ${q}`)) return 2;
  const words = q.split(' ').filter(Boolean);
  if (words.every((w) => name.includes(` ${w}`))) return 3;
  return 4;
}

function rankByRelevance(list, query) {
  return list
    .map((t, i) => ({ t, i, r: relevance(t, query) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.t);
}

export function sortTrails(trails, sort, origin = null) {
  const list = trails.slice();
  const byName = (a, b) => a.name.localeCompare(b.name);
  const cmp = {
    name: byName,
    length: (a, b) => b.length - a.length || byName(a, b),
    gain: (a, b) => b.elevation.gain - a.elevation.gain || byName(a, b),
    elevation: (a, b) => b.elevation.max - a.elevation.max || byName(a, b),
    difficulty: (a, b) => b.difficulty - a.difficulty || byName(a, b),
    featured: (a, b) => (b.curated - a.curated) || b.length - a.length,
    distance: origin
      ? (a, b) => haversine(origin, a.center) - haversine(origin, b.center) || byName(a, b)
      : byName,
  }[sort] || byName;
  return list.sort(cmp);
}

export function filterCamps(camps, { types = ['dispersed', 'backcountry', 'developed'], query = '', freeOnly = false } = {}) {
  const words = normalize(query).split(' ').filter(Boolean);
  return camps.filter((c) => {
    if (!types.includes(c.type)) return false;
    if (freeOnly && c.fee && c.fee !== 'no') return false;
    if (!words.length) return true;
    const text = ` ${normalize([c.name, c.operator, c.nearTrail?.name, regionLabel(c.region), CAMP_TYPES[c.type]?.label].join(' '))}`;
    return words.every((w) => text.includes(` ${w}`));
  });
}

export function campDisplayName(camp) {
  if (camp.name) return camp.name;
  const kind = CAMP_TYPES[camp.type]?.label ?? 'Camp';
  if (camp.nearTrail) return `${kind} site near ${camp.nearTrail.name}`;
  return `${kind} site`;
}

// Rough drive time: dirt-road speeds by difficulty (mph).
export function estimateDriveTime(lengthMeters, difficulty) {
  const mph = { 1: 18, 2: 10, 3: 6, 4: 3 }[difficulty] ?? 10;
  const hours = lengthMeters / M_PER_MILE / mph;
  if (hours < 1) return `${Math.max(5, Math.round((hours * 60) / 5) * 5)} min`;
  const h = Math.floor(hours);
  const m = Math.round(((hours - h) * 60) / 15) * 15;
  return m === 60 ? `${h + 1} hr` : m ? `${h} hr ${m} min` : `${h} hr`;
}

export function countActiveFilters(filters) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  return (
    (f.difficulties.length ? 1 : 0) + (f.vehicles.length ? 1 : 0) + (f.regions.length ? 1 : 0) +
    (f.camping !== 'any' ? 1 : 0) + (f.minMiles > 0 ? 1 : 0) + (Number.isFinite(f.maxMiles) ? 1 : 0) +
    (Number.isFinite(f.maxElevationFt) ? 1 : 0) + (f.featuredOnly ? 1 : 0) + (f.favoritesOnly ? 1 : 0)
  );
}
