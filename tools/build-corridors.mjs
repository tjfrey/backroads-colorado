#!/usr/bin/env node
// Builds data/corridors.json: road segments where you can pull off and camp.
//
// Two confidence tiers, drawn differently on the map:
//
//   verified   An explicit source says roadside dispersed camping is allowed
//              on that stretch: an OpenStreetMap `camping:*=dispersed` road
//              tag, or an entry in VERIFIED_CORRIDORS below (each must cite an
//              official source). Few roads qualify — the Forest Service only
//              publishes camping corridors on PDF Motor Vehicle Use Maps.
//
//   likely     Estimated, and deliberately conservative. A stretch qualifies
//              only if ALL of these hold:
//                - it crosses Forest Service or BLM land (roadside dispersed
//                  camping is generally allowed there unless posted);
//                - the route is Easy or Moderate (shelf roads and rock crawls
//                  have nowhere to pull off);
//                - there is camping evidence nearby: a mapped dispersed camp
//                  site within EVIDENCE_RADIUS, or the curated route notes say
//                  dispersed camping is allowed (whole public-land stretch);
//                - it is not near a developed campground or an official
//                  "designated sites only" area.
//
// Reads the bundled data/trails.json + data/camps.json (from build-data.mjs),
// samples BLM Surface Management Agency tiles (cached under .cache/sma), and
// writes data/corridors.json. Re-run after build-data.mjs.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { haversine, resample, simplify, latLonToPixel, nearestOnLine } from '../shared/geo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.cache');
const DATA = path.join(ROOT, 'data');
const UA = 'BackroadsColorado-databuild/1.0 (offline dataset build; low volume)';
const SMA_BASE = 'https://gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_Cached_without_PriUnk/MapServer';
const SMA_URL = (z, x, y) => `${SMA_BASE}/tile/${z}/${y}/${x}`;
// Same service, rendered on demand for one tile's Web Mercator bounds.
const SMA_EXPORT_URL = (z, x, y) => {
  const size = 20037508.342789244;
  const span = (2 * size) / 2 ** z;
  const minX = -size + x * span;
  const maxY = size - y * span;
  return `${SMA_BASE}/export?bbox=${[minX, maxY - span, minX + span, maxY].join(',')}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&f=image`;
};
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const CO_BBOX = [36.993, -109.06, 41.003, -102.041];

const Z = 12;                 // ~30 m/pixel in Colorado: enough to tell which land a road crosses
const STEP = 60;              // sample spacing along routes (m)
const MIN_RUN = 400;          // drop corridor pieces shorter than this (m)
const CAMPGROUND_BUFFER = 400; // ~1/4 mile: no dispersed camping near developed campgrounds
const DESIGNATED_ONLY_BUFFER = 2500; // official "designated sites only" areas
const EVIDENCE_RADIUS = 1500;  // stretch must be this close to a mapped dispersed site
const MAX_DIFFICULTY = 2;      // Easy / Moderate only

// Official fill colors from the SMA legend (see shared/tile-sources.js).
const AGENCY_COLORS = { usfs: [0xcc, 0xeb, 0xc5], blm: [0xfe, 0xe6, 0x79] };

// Official USFS areas where camping is limited to numbered/designated sites,
// so pulling off anywhere along the road is NOT allowed nearby. Reasons are
// quoted from the Forest Service records (.cache/fs-dispersed.json).
const DESIGNATED_SITES_ONLY = {
  'Caribou Dispersed Camping Area': 'Camping is permitted in designated campsites only',
  'West Magnolia Trailhead': 'Camping is allowed in designated campsites only',
  'Gordon Gulch Dispersed Camping Area': 'Camping is permitted in designated sites only',
  'Lincoln Creek Dispersed Camping': '22 dispersed campsites for car camping along Lincoln Creek Road',
  'Pearl Pass Dispersed Camping': '7 dispersed campsites for car camping along Pearl Pass Road',
  'Bear River Developed Camp Sites': 'Each site is designated by a numbered post',
  'Priest Lake Designated Camping Area - Norwood RD': 'nine designated camping sites',
};

// Whole routes where camping is limited to designated sites (too long for a
// point buffer). No corridors are drawn on these.
const DESIGNATED_SITES_ONLY_ROUTES = {
  'rampart-range-road': 'Rampart Range Recreation Area Designated Dispersed Camping — numbered sites, https://www.recreation.gov/camping/campsites/10132221',
};

// Hand-verified corridors on our routes. Each entry needs a citation to an
// official source that explicitly allows camping along the road; leave this
// empty rather than guess.
//   { trailId, from: [lat, lon], to: [lat, lon], source: 'https://…', note }
const VERIFIED_CORRIDORS = [];

const log = (...a) => console.log('[corridors]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n, d = 5) => Math.round(n * 10 ** d) / 10 ** d;

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

async function fetchRetry(url, opts = {}, label = url) {
  let wait = 5000;
  for (let i = 1; i <= 5; i++) {
    try {
      const res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
      if (res.ok) return res;
      if (![429, 502, 503, 504].includes(res.status)) throw new Error(`${label}: HTTP ${res.status}`);
    } catch (err) {
      if (i === 5) throw err;
    }
    log(`${label}: retrying in ${wait / 1000}s`);
    await sleep(wait);
    wait *= 2;
  }
  throw new Error(`${label}: gave up`);
}

// ---------------------------------------------------------------------------
// Land ownership from SMA tiles

const tiles = new Map();

const isPng = (buf) => buf[0] === 0x89 && buf[1] === 0x50;

async function cachedFetch(file, url, label) {
  if (await exists(file)) return fs.readFile(file);
  const res = await fetchRetry(url, {}, label);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, buf);
  return buf;
}

async function smaTile(x, y) {
  const key = `${x}/${y}`;
  if (tiles.has(key)) return tiles.get(key);
  const job = (async () => {
    let buf = await cachedFetch(path.join(CACHE, 'sma', `${Z}-${x}-${y}.png`), SMA_URL(Z, x, y), `sma ${key}`);
    // The tile cache returns a blank JPEG for tiles it never pre-rendered —
    // even over solid National Forest — so ask the service to draw it.
    if (!isPng(buf)) {
      buf = await cachedFetch(path.join(CACHE, 'sma', `${Z}-${x}-${y}.export.png`), SMA_EXPORT_URL(Z, x, y), `sma export ${key}`);
    }
    if (!isPng(buf)) return null;
    return PNG.sync.read(buf);
  })();
  tiles.set(key, job);
  return job;
}

// Classifies one pixel: 'usfs', 'blm' or null (anything else / unshaded).
export function classifyPixel(r, g, b, a) {
  if (a < 128) return null;
  let best = null;
  let bestDist = 14; // tolerance for anti-aliased edges
  for (const [agency, [cr, cg, cb]] of Object.entries(AGENCY_COLORS)) {
    const d = Math.hypot(r - cr, g - cg, b - cb);
    if (d < bestDist) { best = agency; bestDist = d; }
  }
  return best;
}

async function agencyAt(point) {
  const [px, py] = latLonToPixel(point, Z, 256);
  const tx = Math.floor(px / 256);
  const ty = Math.floor(py / 256);
  const png = await smaTile(tx, ty);
  if (!png) return null;
  const lx = Math.floor(px) - tx * 256;
  const ly = Math.floor(py) - ty * 256;
  const i = (ly * png.width + lx) * 4;
  return classifyPixel(png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]);
}

async function prefetch(points) {
  const keys = new Set(points.map((p) => {
    const [px, py] = latLonToPixel(p, Z, 256);
    return `${Math.floor(px / 256)}/${Math.floor(py / 256)}`;
  }));
  const list = [...keys];
  log(`SMA tiles: ${list.length}`);
  let done = 0;
  const worker = async () => {
    while (list.length) {
      const [x, y] = list.pop().split('/').map(Number);
      await smaTile(x, y);
      if (++done % 100 === 0) log(`  ${done} tiles`);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
}

// ---------------------------------------------------------------------------

// Splits a sampled line into runs where keep(i) is true.
function runs(points, keep) {
  const out = [];
  let cur = [];
  points.forEach((p, i) => {
    if (keep[i]) cur.push(p);
    else if (cur.length) { out.push(cur); cur = []; }
  });
  if (cur.length) out.push(cur);
  return out.filter((r) => r.length > 1 && haversine(r[0], r.at(-1)) > 0 && r.reduce((s, p, i) => (i ? s + haversine(r[i - 1], p) : 0), 0) >= MIN_RUN);
}

// Agency for a run: whichever covers most of it.
function majority(list) {
  const c = {};
  for (const a of list) c[a] = (c[a] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1])[0][0];
}

async function likelyCorridors(trails, camps) {
  const exclusions = [
    ...camps.filter((c) => c.type === 'developed').map((c) => ({ at: [c.lat, c.lon], r: CAMPGROUND_BUFFER })),
    ...camps.filter((c) => c.official && DESIGNATED_SITES_ONLY[c.name])
      .map((c) => ({ at: [c.lat, c.lon], r: DESIGNATED_ONLY_BUFFER })),
  ];
  const missing = Object.keys(DESIGNATED_SITES_ONLY).filter((n) => !camps.some((c) => c.official && c.name === n));
  if (missing.length) throw new Error(`Designated-sites-only areas not found in camps.json: ${missing.join(', ')}`);
  log(`exclusion zones: ${exclusions.length}`);

  const dispersedSites = camps.filter((c) => c.type === 'dispersed' && !DESIGNATED_SITES_ONLY[c.name]).map((c) => [c.lat, c.lon]);
  const eligible = trails.filter((t) => t.difficulty <= MAX_DIFFICULTY && !DESIGNATED_SITES_ONLY_ROUTES[t.id]);
  const unknown = Object.keys(DESIGNATED_SITES_ONLY_ROUTES).filter((id) => !trails.some((t) => t.id === id));
  if (unknown.length) throw new Error(`Designated-sites-only routes not in trails.json: ${unknown.join(', ')}`);
  log(`eligible routes (Easy/Moderate): ${eligible.length} of ${trails.length}`);
  // A curated route whose notes say dispersed camping is allowed counts as
  // evidence along its whole public-land length; otherwise only near sites.
  const nearEvidence = (t, p) => (t.curated && t.dispersed) ||
    dispersedSites.some((s) => Math.abs(s[0] - p[0]) < 0.02 && haversine(s, p) < EVIDENCE_RADIUS);

  const sampled = eligible.map((t) => ({ t, lines: [t.path, ...t.spurs].map((l) => resample(l, STEP)) }));
  await prefetch(sampled.flatMap((s) => s.lines.flat()));

  const out = [];
  for (const { t, lines } of sampled) {
    for (const pts of lines) {
      const agencies = await Promise.all(pts.map(agencyAt));
      const keep = pts.map((p, i) => agencies[i] !== null && nearEvidence(t, p) && !exclusions.some((x) => haversine(p, x.at) < x.r));
      for (const run of runs(pts, keep)) {
        const idx = pts.indexOf(run[0]);
        out.push({
          trailId: t.id,
          tier: 'likely',
          land: majority(agencies.slice(idx, idx + run.length).filter(Boolean)),
          path: simplify(run, 8).map(([a, b]) => [round(a), round(b)]),
        });
      }
    }
  }
  return out;
}

async function verifiedCorridors(trails) {
  const file = path.join(CACHE, 'osm', 'camping-ways.json');
  let osm;
  if (await exists(file)) osm = JSON.parse(await fs.readFile(file, 'utf8'));
  else {
    const q = `[out:json][timeout:100];way["highway"][~"^camping"~"dispersed"](${CO_BBOX.join(',')});out tags geom;`;
    const res = await fetchRetry(OVERPASS, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ data: q }) }, 'overpass');
    osm = await res.json();
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(osm));
  }
  const fromOsm = osm.elements.filter((e) => e.geometry).map((e) => ({
    trailId: null,
    tier: 'verified',
    name: e.tags.name || e.tags.ref || 'Unnamed road',
    source: `https://www.openstreetmap.org/way/${e.id}`,
    sourceLabel: 'OpenStreetMap road tag',
    path: e.geometry.map((g) => [round(g.lat), round(g.lon)]),
  }));

  const byId = new Map(trails.map((t) => [t.id, t]));
  const fromList = VERIFIED_CORRIDORS.map((v) => {
    const t = byId.get(v.trailId);
    if (!t) throw new Error(`Verified corridor references unknown trail ${v.trailId}`);
    if (!/^https:\/\//.test(v.source || '')) throw new Error(`Verified corridor on ${v.trailId} needs an https source`);
    const a = nearestOnLine(v.from, t.path).along;
    const b = nearestOnLine(v.to, t.path).along;
    const pts = resample(t.path, 25);
    let walked = 0;
    const seg = pts.filter((p, i) => {
      if (i) walked += haversine(pts[i - 1], p);
      return walked >= Math.min(a, b) && walked <= Math.max(a, b);
    });
    return { trailId: t.id, tier: 'verified', name: t.name, source: v.source, sourceLabel: 'USDA Forest Service', note: v.note, path: seg.map(([x, y]) => [round(x), round(y)]) };
  });
  return [...fromList, ...fromOsm];
}

async function main() {
  const trails = JSON.parse(await fs.readFile(path.join(DATA, 'trails.json'), 'utf8'));
  const camps = JSON.parse(await fs.readFile(path.join(DATA, 'camps.json'), 'utf8'));
  const verified = await verifiedCorridors(trails);
  const likely = await likelyCorridors(trails, camps);
  const corridors = [...verified, ...likely].map((c, i) => ({ id: `cor-${i}`, ...c }));
  await fs.writeFile(path.join(DATA, 'corridors.json'), JSON.stringify(corridors));

  const km = (list) => Math.round(list.reduce((s, c) => s + c.path.reduce((a, p, i) => (i ? a + haversine(c.path[i - 1], p) : 0), 0), 0) / 1000);
  log('verified:', verified.length, 'segments,', km(verified), 'km');
  log('likely:', likely.length, 'segments,', km(likely), 'km on', new Set(likely.map((c) => c.trailId)).size, 'routes',
    `(USFS ${likely.filter((c) => c.land === 'usfs').length}, BLM ${likely.filter((c) => c.land === 'blm').length})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
