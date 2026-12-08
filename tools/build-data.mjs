#!/usr/bin/env node
// Builds the offline datasets bundled with the app:
//   data/trails.json  — curated + OpenStreetMap off-road routes with elevation profiles
//   data/camps.json   — dispersed, backcountry and developed camp sites
//   data/meta.json    — build info and attributions
//
// Every network response is cached under .cache/ so re-running is cheap and
// the public Overpass server is only hit a handful of times. Pass --refresh
// to ignore the cache.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { CURATED_TRAILS } from './curated-trails.mjs';
import {
  haversine, lineLength, simplify, resample, cumulativeDistances, bbox,
  elevationStats, maxGrade, latLonToPixel, nearestOnLine,
} from '../shared/geo.js';
import { regionFor, vehiclesForDifficulty } from '../shared/trail-logic.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.cache');
const OUT = path.join(ROOT, 'data');
const REFRESH = process.argv.includes('--refresh');
const UA = 'BackroadsColorado-databuild/1.0 (offline dataset build; low volume)';

// Colorado's borders are (almost exactly) this lat/lon rectangle.
const CO_BBOX = [36.993, -109.06, 41.003, -102.041];
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const DEM_URL = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const FS_REC_URL = 'https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_RecreationOpportunities_01/MapServer/0/query';

const log = (...a) => console.log('[build-data]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d;

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

async function cached(name, fetcher) {
  const file = path.join(CACHE, name);
  if (!REFRESH && (await exists(file))) return JSON.parse(await fs.readFile(file, 'utf8'));
  const data = await fetcher();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(data));
  return data;
}

async function fetchWithRetry(url, options = {}, { attempts = 6, label = url } = {}) {
  let wait = 15000;
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(url, { ...options, headers: { 'User-Agent': UA, ...(options.headers || {}) } });
      if (res.ok) return res;
      if (![429, 502, 503, 504].includes(res.status)) throw new Error(`${label}: HTTP ${res.status}`);
      log(`${label}: HTTP ${res.status}, retrying in ${wait / 1000}s (${i}/${attempts})`);
    } catch (err) {
      if (i === attempts) throw err;
      log(`${label}: ${err.message}, retrying in ${wait / 1000}s (${i}/${attempts})`);
    }
    await sleep(wait);
    wait = Math.min(wait * 2, 120000);
  }
  throw new Error(`${label}: gave up after ${attempts} attempts`);
}

async function overpass(name, query) {
  return cached(`osm/${name}.json`, async () => {
    log(`Overpass query: ${name}`);
    let lastErr;
    for (const endpoint of OVERPASS) {
      try {
        const res = await fetchWithRetry(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ data: query }),
        }, { label: `overpass:${name}`, attempts: 5 });
        const json = await res.json();
        if (json.remark && /error|timed out/i.test(json.remark)) throw new Error(json.remark);
        log(`  ${json.elements.length} elements`);
        return json;
      } catch (err) {
        lastErr = err;
        log(`  ${endpoint} failed: ${err.message}`);
      }
    }
    throw lastErr;
  });
}

// ---------------------------------------------------------------------------
// DEM sampling (Mapzen/AWS Terrarium tiles: elevation = R*256 + G + B/256 - 32768)

const demTiles = new Map();

async function loadDemTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (demTiles.has(key)) return demTiles.get(key);
  const promise = (async () => {
    const file = path.join(CACHE, 'dem', `${z}-${x}-${y}.png`);
    let buf;
    if (await exists(file)) buf = await fs.readFile(file);
    else {
      const res = await fetchWithRetry(DEM_URL(z, x, y), {}, { label: `dem ${key}`, attempts: 4 });
      buf = Buffer.from(await res.arrayBuffer());
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, buf);
    }
    const png = PNG.sync.read(buf);
    const elev = new Float32Array(png.width * png.height);
    for (let i = 0; i < elev.length; i++) {
      const o = i * 4;
      elev[i] = png.data[o] * 256 + png.data[o + 1] + png.data[o + 2] / 256 - 32768;
    }
    return { size: png.width, elev };
  })();
  demTiles.set(key, promise);
  return promise;
}

async function elevationAt(point, z) {
  const [px, py] = latLonToPixel(point, z, 256);
  // Bilinear interpolation between the four surrounding pixel centers.
  const fx = px - 0.5;
  const fy = py - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sample = async (gx, gy) => {
    const tile = await loadDemTile(z, Math.floor(gx / 256), Math.floor(gy / 256));
    const lx = ((gx % 256) + 256) % 256;
    const ly = ((gy % 256) + 256) % 256;
    return tile.elev[ly * tile.size + lx];
  };
  const [a, b, c, d] = await Promise.all([
    sample(x0, y0), sample(x0 + 1, y0), sample(x0, y0 + 1), sample(x0 + 1, y0 + 1),
  ]);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

// Prefetch every DEM tile a set of points needs, a few at a time.
async function prefetchDem(points, z) {
  const keys = new Set();
  for (const p of points) {
    const [px, py] = latLonToPixel(p, z, 256);
    for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
      keys.add(`${Math.floor((px + dx) / 256)}/${Math.floor((py + dy) / 256)}`);
    }
  }
  const list = [...keys];
  log(`DEM z${z}: ${list.length} tiles`);
  let done = 0;
  const worker = async () => {
    while (list.length) {
      const [x, y] = list.pop().split('/').map(Number);
      await loadDemTile(z, x, y);
      if (++done % 100 === 0) log(`  DEM ${done} tiles`);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
}

async function profileFor(pathCoords, z, maxSamples) {
  const total = lineLength(pathCoords);
  const step = Math.max(25, total / maxSamples);
  const pts = resample(pathCoords, step);
  const dists = cumulativeDistances(pts);
  const profile = [];
  for (let i = 0; i < pts.length; i++) profile.push({ d: dists[i], e: await elevationAt(pts[i], z) });
  return profile;
}

// ---------------------------------------------------------------------------
// Turning OSM ways into routes

const MOTOR_OK = /^(yes|designated|permissive|destination)$/;

function isDrivable(tags) {
  const hw = tags.highway;
  if (!hw) return false;
  if (['motorway', 'trunk', 'primary', 'motorway_link', 'trunk_link', 'proposed', 'construction', 'abandoned', 'razed'].includes(hw)) return false;
  if (['footway', 'path', 'cycleway', 'bridleway', 'steps', 'pedestrian'].includes(hw)) {
    return MOTOR_OK.test(tags.motorcycle || '') || MOTOR_OK.test(tags.atv || '') || MOTOR_OK.test(tags.motor_vehicle || '');
  }
  if (/^(no|private)$/.test(tags.motor_vehicle || '') || /^(no|private)$/.test(tags.access || '')) return false;
  return true;
}

// Groups ways into connected components (shared node or endpoints within 40 m).
function components(ways) {
  const parent = ways.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a, b) => { parent[find(a)] = find(b); };
  const byNode = new Map();
  ways.forEach((w, i) => {
    for (const n of w.nodes) {
      if (byNode.has(n)) union(i, byNode.get(n));
      else byNode.set(n, i);
    }
  });
  const ends = ways.map((w) => [w.geometry[0], w.geometry[w.geometry.length - 1]]);
  for (let i = 0; i < ways.length; i++) {
    for (let j = i + 1; j < ways.length; j++) {
      if (find(i) === find(j)) continue;
      if (ends[i].some((a) => ends[j].some((b) => haversine(a, b) < 40))) union(i, j);
    }
  }
  const groups = new Map();
  ways.forEach((w, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(w);
  });
  return [...groups.values()];
}

// Builds a node graph for a component and returns its longest shortest path —
// the "main line" of a route — plus the ways that aren't part of it.
function mainLine(ways) {
  const coord = new Map();
  const adj = new Map();
  const addEdge = (a, b, w) => {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push([b, w]);
    adj.get(b).push([a, w]);
  };
  for (const way of ways) {
    way.nodes.forEach((n, i) => coord.set(n, way.geometry[i]));
    for (let i = 1; i < way.nodes.length; i++) {
      addEdge(way.nodes[i - 1], way.nodes[i], haversine(way.geometry[i - 1], way.geometry[i]));
    }
  }
  // Bridge endpoint gaps the component grouping tolerated.
  const ends = ways.flatMap((w) => [w.nodes[0], w.nodes[w.nodes.length - 1]]);
  for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
    const d = haversine(coord.get(ends[i]), coord.get(ends[j]));
    if (ends[i] !== ends[j] && d < 40) addEdge(ends[i], ends[j], d);
  }

  const dijkstra = (source) => {
    const dist = new Map([[source, 0]]);
    const prev = new Map();
    const heap = [[0, source]];
    const push = (item) => {
      heap.push(item);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          const r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    while (heap.length) {
      const [d, n] = pop();
      if (d > dist.get(n)) continue;
      for (const [m, w] of adj.get(n) || []) {
        const nd = d + w;
        if (nd < (dist.get(m) ?? Infinity)) {
          dist.set(m, nd);
          prev.set(m, n);
          push([nd, m]);
        }
      }
    }
    let far = source;
    for (const [n, d] of dist) if (d > dist.get(far)) far = n;
    return { far, prev };
  };

  const start = ways[0].nodes[0];
  const { far: a } = dijkstra(start);
  const { far: b, prev } = dijkstra(a);
  const nodePath = [b];
  while (nodePath[nodePath.length - 1] !== a) nodePath.push(prev.get(nodePath[nodePath.length - 1]));
  nodePath.reverse();
  const onPath = new Set();
  for (let i = 1; i < nodePath.length; i++) onPath.add(`${nodePath[i - 1]}>${nodePath[i]}`).add(`${nodePath[i]}>${nodePath[i - 1]}`);

  // Spurs: runs of way edges that aren't on the main line.
  const spurs = [];
  for (const way of ways) {
    let run = [];
    for (let i = 1; i < way.nodes.length; i++) {
      const edge = `${way.nodes[i - 1]}>${way.nodes[i]}`;
      if (onPath.has(edge)) {
        if (run.length > 1) spurs.push(run);
        run = [];
      } else {
        if (!run.length) run.push(way.geometry[i - 1]);
        run.push(way.geometry[i]);
      }
    }
    if (run.length > 1) spurs.push(run);
  }
  return { path: nodePath.map((n) => coord.get(n)), spurs };
}

function wayRecord(el) {
  return { id: el.id, tags: el.tags || {}, nodes: el.nodes, geometry: el.geometry.map((g) => [g.lat, g.lon]) };
}

// Difficulty estimate from OSM surface tags for routes we haven't curated.
function difficultyFromTags(ways) {
  const rank = { excellent: 1, good: 1, intermediate: 1, bad: 1, very_bad: 2, horrible: 3, very_horrible: 4, impassable: 4 };
  let len = 0;
  let weighted = 0;
  let worst = 1;
  for (const w of ways) {
    const t = w.tags;
    let d = rank[t.smoothness] ?? (t.tracktype === 'grade5' ? 2 : 1);
    if (t['4wd_only'] === 'yes') d = Math.max(d, 2);
    const l = lineLength(w.geometry);
    len += l;
    weighted += d * l;
    worst = Math.max(worst, d);
  }
  // Average difficulty, bumped up when a substantial hard section exists.
  const avg = weighted / Math.max(len, 1);
  return Math.min(4, Math.max(1, Math.round(Math.max(avg, worst - 1))));
}

function vehiclesFromTags(ways, difficulty) {
  const tags = ways.map((w) => w.tags);
  const allPaths = ways.every((w) => ['path', 'footway', 'bridleway', 'cycleway'].includes(w.tags.highway));
  const narrow = tags.some((t) => parseFloat(t.maxwidth) > 0 && parseFloat(t.maxwidth) <= 1.7);
  if (allPaths) {
    const v = [];
    if (tags.some((t) => MOTOR_OK.test(t.motorcycle || '') || MOTOR_OK.test(t.motor_vehicle || ''))) v.push('moto');
    if (tags.some((t) => MOTOR_OK.test(t.atv || ''))) v.push('atv', 'sxs');
    return v.length ? [...new Set(v)] : ['moto'];
  }
  if (narrow) return ['sxs', 'atv', 'moto'];
  const smooth = tags.every((t) => /^(excellent|good|intermediate)$/.test(t.smoothness || '') || /^grade[12]$/.test(t.tracktype || '') || ['unclassified', 'tertiary'].includes(t.highway) && !t.smoothness);
  return vehiclesForDifficulty(difficulty, smooth);
}

function pickRef(ways) {
  const refs = new Set();
  for (const w of ways) for (const r of (w.tags.ref || '').split(';')) if (r.trim()) refs.add(r.trim());
  return [...refs].slice(0, 3).join(' · ');
}

function curatedQuery() {
  const parts = CURATED_TRAILS.map((t) => {
    const r = t.radius ?? 0.12;
    const [lat, lon] = t.center;
    const box = `(${lat - r},${lon - r},${lat + r},${lon + r})`;
    const byName = `way["highway"]["name"~"${t.match}",i]${box};`;
    return t.refMatch ? `${byName}way["highway"]["ref"~"${t.refMatch.replace(/\\/g, '\\\\')}"]${box};` : byName;
  });
  return `[out:json][timeout:180];(${parts.join('')});out body geom;`;
}

function communityQuery() {
  const b = CO_BBOX.join(',');
  return `[out:json][timeout:240][maxsize:1073741824];(
    way["highway"~"^(track|unclassified)$"]["name"]["4wd_only"~"^(yes|recommended)$"](${b});
    way["highway"~"^(track|unclassified)$"]["name"]["smoothness"~"^(very_bad|horrible|very_horrible|impassable)$"](${b});
    way["highway"="track"]["name"]["tracktype"~"^grade[45]$"](${b});
    way["highway"~"^(path|track)$"]["name"]["motorcycle"~"^(yes|designated)$"](${b});
    way["highway"~"^(path|track)$"]["name"]["atv"~"^(yes|designated)$"](${b});
  );out body geom;`;
}

function campsQuery() {
  const b = CO_BBOX.join(',');
  return `[out:json][timeout:120];(node["tourism"="camp_site"](${b});way["tourism"="camp_site"](${b}););out tags center;`;
}

// ---------------------------------------------------------------------------

async function buildTrails() {
  const curatedOsm = await overpass('curated', curatedQuery());
  await sleep(5000);
  const communityOsm = await overpass('community', communityQuery());

  const curatedWays = curatedOsm.elements.filter((e) => e.type === 'way' && e.geometry && isDrivable(e.tags || {})).map(wayRecord);
  const usedWayIds = new Set();
  const trails = [];

  for (const def of CURATED_TRAILS) {
    const re = new RegExp(def.match, 'i');
    const refRe = def.refMatch ? new RegExp(def.refMatch) : null;
    const r = def.radius ?? 0.12;
    const inBox = ([lat, lon]) => Math.abs(lat - def.center[0]) <= r && Math.abs(lon - def.center[1]) <= r;
    const ways = curatedWays.filter((w) =>
      (re.test(w.tags.name || '') || (refRe && refRe.test(w.tags.ref || ''))) &&
      inBox(w.geometry[Math.floor(w.geometry.length / 2)]));
    if (!ways.length) {
      log(`WARNING: no OSM geometry matched curated trail ${def.id}`);
      continue;
    }
    // Keep the longest connected piece plus any piece that starts close to it.
    const comps = components(ways).sort((a, b) => b.reduce((s, w) => s + lineLength(w.geometry), 0) - a.reduce((s, w) => s + lineLength(w.geometry), 0));
    const main = comps[0];
    for (const w of main) usedWayIds.add(w.id);
    trails.push({ def, ways: main, curated: true });
  }

  const communityWays = communityOsm.elements
    .filter((e) => e.type === 'way' && e.geometry && !usedWayIds.has(e.id) && isDrivable(e.tags || {}))
    .map(wayRecord);
  const byName = new Map();
  for (const w of communityWays) {
    const key = w.tags.name.trim();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(w);
  }
  const seenIds = new Set();
  for (const [name, ways] of byName) {
    for (const comp of components(ways)) {
      const len = comp.reduce((s, w) => s + lineLength(w.geometry), 0);
      if (len < 2000) continue; // skip tiny fragments
      const id = `osm-${Math.min(...comp.map((w) => w.id))}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      trails.push({ def: { id, name }, ways: comp, curated: false });
    }
  }
  log(`${trails.length} routes (${trails.filter((t) => t.curated).length} curated)`);

  // Geometry first, then elevation.
  const built = trails.map(({ def, ways, curated }) => {
    const { path: rawPath, spurs } = mainLine(ways);
    const pathLine = simplify(rawPath, curated ? 5 : 9);
    const spurLines = spurs.map((s) => simplify(s, 8)).filter((s) => lineLength(s) > 60);
    const allCoords = [rawPath, ...spurs].flat();
    const difficulty = curated ? def.difficulty : difficultyFromTags(ways);
    return {
      curated, def, ways, rawPath, pathLine, spurLines, difficulty,
      bbox: bbox(allCoords),
      length: lineLength(rawPath),
      networkLength: ways.reduce((s, w) => s + lineLength(w.geometry), 0),
    };
  });

  // Curated routes get z12 DEM (≈30 m pixels); the long tail uses z11.
  await prefetchDem(built.filter((t) => t.curated).flatMap((t) => resample(t.rawPath, 400)), 12);
  await prefetchDem(built.filter((t) => !t.curated).flatMap((t) => resample(t.rawPath, 400)), 11);

  const out = [];
  for (const t of built) {
    const z = t.curated ? 12 : 11;
    // Orient the route so gain/loss read in the direction it's usually driven:
    // an explicit start point, or from the low end (high end for descents).
    const start = t.def.start ?? 'low';
    const first = t.rawPath[0];
    const last = t.rawPath[t.rawPath.length - 1];
    let reverse;
    if (Array.isArray(start)) reverse = haversine(start, last) < haversine(start, first);
    else {
      const [e0, e1] = [await elevationAt(first, z), await elevationAt(last, z)];
      reverse = start === 'high' ? e1 > e0 : e1 < e0;
    }
    if (reverse) {
      t.rawPath.reverse();
      t.pathLine.reverse();
    }
    const profile = await profileFor(t.rawPath, z, t.curated ? 200 : 60);
    const stats = elevationStats(profile, z === 12 ? 4 : 6);
    const tags = t.ways.map((w) => w.tags);
    const center = t.rawPath[Math.floor(t.rawPath.length / 2)];
    const record = {
      id: t.def.id,
      name: t.def.name,
      curated: t.curated,
      difficulty: t.difficulty,
      vehicles: t.curated ? t.def.vehicles : vehiclesFromTags(t.ways, t.difficulty),
      dispersed: t.curated ? t.def.dispersed : null,
      season: t.def.season || null,
      description: t.def.description || null,
      highlights: t.def.highlights || [],
      ref: pickRef(t.ways),
      surface: [...new Set(tags.map((x) => x.surface).filter(Boolean))].slice(0, 3),
      region: regionFor(center),
      center: center.map((v) => round(v, 5)),
      bbox: t.bbox.map((v) => round(v, 5)),
      length: round(t.length),
      networkLength: round(t.networkLength),
      elevation: {
        gain: round(stats.gain), loss: round(stats.loss), min: round(stats.min), max: round(stats.max),
        start: round(stats.start), end: round(stats.end), maxGrade: round(maxGrade(profile, 300), 1),
      },
      profile: profile.map((p) => [round(p.d), round(p.e)]),
      path: t.pathLine.map(([a, b]) => [round(a, 5), round(b, 5)]),
      spurs: t.spurLines.map((s) => s.map(([a, b]) => [round(a, 5), round(b, 5)])),
      osmWays: t.ways.map((w) => w.id),
      oneWay: t.ways.some((w) => w.tags.oneway === 'yes'),
      seasonalClosure: t.ways.some((w) => /yes|winter|spring/.test(w.tags.seasonal || '')),
    };
    out.push(record);
  }
  return out;
}

const stripHtml = (s) => (s || '')
  .replace(/<\/(p|li|ul|div)>/gi, '\n').replace(/<li>/gi, '• ').replace(/<br\s*\/?>/gi, '\n')
  .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&ndash;/g, '–')
  .replace(/&mdash;/g, '—').replace(/&rsquo;/g, '’').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();

function classifyCamp(t) {
  const name = t.name || '';
  const yes = (v) => /^(yes|designated)$/.test(v || '');
  const amenities = yes(t.drinking_water) || yes(t.shower) || yes(t.power_supply) || yes(t.sanitary_dump_station) || yes(t.reservation) || t.reservation === 'required';
  if (/dispersed/i.test(name) || yes(t.impromptu)) return 'dispersed';
  if (t.backcountry === 'yes') return 'backcountry';
  if (/campground|\bRV\b|KOA|resort|camp ?park|cabins?/i.test(name) || yes(t.fee) || amenities || /^(standard|serviced|deluxe)$/.test(t.camp_site || '')) return 'developed';
  if (/^(camp\s(?!site)|ymca|scout|bible)/i.test(name) || t.group_only === 'yes') return 'developed';
  return 'dispersed';
}

async function buildCamps(trails) {
  const osm = await overpass('camps', campsQuery());
  const fs1 = await cached('fs-dispersed.json', async () => {
    log('USFS recreation opportunities query');
    const params = new URLSearchParams({
      where: "markeractivity LIKE '%Dispersed%'",
      geometry: [CO_BBOX[1], CO_BBOX[0], CO_BBOX[3], CO_BBOX[2]].join(','),
      geometryType: 'esriGeometryEnvelope', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
      outFields: 'recareaname,markeractivity,forestname,latitude,longitude,recareaurl,restrictions,recareadescription,feedescription,open_season_start,open_season_end',
      returnGeometry: 'false', f: 'json',
    });
    const res = await fetchWithRetry(`${FS_REC_URL}?${params}`, {}, { label: 'usfs' });
    return res.json();
  });

  const camps = [];
  for (const f of fs1.features || []) {
    const a = f.attributes;
    const lat = Number(a.latitude);
    const lon = Number(a.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    camps.push({
      id: `usfs-${a.recareaname.replace(/\W+/g, '-').toLowerCase()}`,
      name: a.recareaname,
      type: 'dispersed',
      official: true,
      lat, lon,
      operator: a.forestname,
      fee: a.feedescription ? stripHtml(a.feedescription) : 'no',
      season: a.open_season_start ? `${a.open_season_start} – ${a.open_season_end || ''}`.trim() : null,
      description: stripHtml(a.recareadescription).slice(0, 1200) || null,
      rules: stripHtml(a.restrictions).slice(0, 1500) || null,
      website: a.recareaurl || null,
      source: 'USFS',
    });
  }

  for (const e of osm.elements) {
    const t = e.tags || {};
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    if (lat == null) continue;
    if (t.access === 'private' || t.access === 'no') continue;
    // Skip OSM points that duplicate an official USFS area.
    if (camps.some((c) => c.official && haversine([c.lat, c.lon], [lat, lon]) < 300)) continue;
    const yn = (v) => (v == null ? null : /^(yes|designated|customers)$/.test(v) ? true : v === 'no' ? false : null);
    camps.push({
      id: `osm-${e.type[0]}${e.id}`,
      name: t.name || null,
      type: classifyCamp(t),
      official: false,
      lat: round(lat, 6), lon: round(lon, 6),
      operator: t.operator || null,
      fee: t.fee || null,
      toilets: yn(t.toilets),
      water: yn(t.drinking_water),
      fire: t.openfire ? yn(t.openfire) : null,
      tents: yn(t.tents),
      rv: yn(t.caravans) ?? yn(t.motorhome),
      fourWd: t['4wd_only'] === 'yes',
      capacity: t.capacity ? Number(t.capacity) || null : (t.maxtents ? Number(t.maxtents) || null : null),
      description: t.description || t.note || null,
      website: t.website || t['contact:website'] || null,
      source: 'OSM',
    });
  }

  // Elevation + nearest trail for every site.
  await prefetchDem(camps.map((c) => [c.lat, c.lon]), 11);
  const trailIndex = trails.map((t) => ({ t, box: t.bbox }));
  for (const c of camps) {
    c.elevation = round(await elevationAt([c.lat, c.lon], 11));
    let best = null;
    for (const { t, box } of trailIndex) {
      // ~2 km box pre-filter before exact distance.
      if (c.lat < box[0] - 0.02 || c.lat > box[2] + 0.02 || c.lon < box[1] - 0.026 || c.lon > box[3] + 0.026) continue;
      const lines = [t.path, ...t.spurs];
      for (const line of lines) {
        const { distance } = nearestOnLine([c.lat, c.lon], line);
        if (!best || distance < best.distance) best = { id: t.id, name: t.name, distance };
      }
    }
    if (best && best.distance <= 2000) {
      c.nearTrail = { id: best.id, name: best.name, distance: round(best.distance) };
    }
    c.region = regionFor([c.lat, c.lon]);
  }

  // Count campsites close to each trail (drives the "camping available" filter).
  for (const t of trails) {
    const near = camps.filter((c) => c.nearTrail?.id === t.id && c.nearTrail.distance <= 1500);
    t.campsNearby = {
      dispersed: near.filter((c) => c.type === 'dispersed').length,
      developed: near.filter((c) => c.type === 'developed').length,
      backcountry: near.filter((c) => c.type === 'backcountry').length,
    };
    if (t.dispersed == null) t.dispersed = t.campsNearby.dispersed > 0;
  }
  return camps;
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const trails = await buildTrails();
  await sleep(3000);
  const camps = await buildCamps(trails);

  trails.sort((a, b) => (b.curated - a.curated) || a.name.localeCompare(b.name));
  await fs.writeFile(path.join(OUT, 'trails.json'), JSON.stringify(trails));
  await fs.writeFile(path.join(OUT, 'camps.json'), JSON.stringify(camps));
  const meta = {
    builtAt: new Date().toISOString(),
    counts: {
      trails: trails.length,
      curated: trails.filter((t) => t.curated).length,
      camps: camps.length,
      dispersed: camps.filter((c) => c.type === 'dispersed').length,
      backcountry: camps.filter((c) => c.type === 'backcountry').length,
      developed: camps.filter((c) => c.type === 'developed').length,
    },
    attribution: [
      'Route and campsite data © OpenStreetMap contributors, available under the Open Database License (ODbL).',
      'Dispersed camping areas: USDA Forest Service Recreation Opportunities.',
      'Elevation: Terrain Tiles (AWS Open Data) — USGS 3DEP / NED.',
      'Difficulty, vehicle and season notes for featured trails are editorial guidance only.',
    ],
  };
  await fs.writeFile(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 2));
  log('done', meta.counts);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
