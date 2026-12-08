// Sanity checks on the bundled roadside-camping corridors (data/corridors.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORRIDOR_STYLES } from '../shared/trail-logic.js';
import { lineLength } from '../shared/geo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', f), 'utf8'));
const corridors = load('corridors.json');
const trails = new Map(load('trails.json').map((t) => [t.id, t]));

test('every corridor is well-formed', () => {
  assert.ok(corridors.length > 0);
  const ids = new Set();
  for (const c of corridors) {
    assert.ok(CORRIDOR_STYLES[c.tier], `${c.id}: unknown tier ${c.tier}`);
    assert.ok(!ids.has(c.id), `duplicate id ${c.id}`);
    ids.add(c.id);
    assert.ok(Array.isArray(c.path) && c.path.length >= 2, `${c.id}: needs a line`);
    for (const [lat, lon] of c.path) assert.ok(lat > 36.9 && lat < 41.1 && lon > -109.1 && lon < -102, `${c.id}: point outside Colorado`);
    if (c.trailId) assert.ok(trails.has(c.trailId), `${c.id}: unknown trail ${c.trailId}`);
  }
});

test('verified corridors cite a source', () => {
  for (const c of corridors.filter((x) => x.tier === 'verified')) {
    assert.match(c.source, /^https:\/\//, `${c.id}: verified corridor needs an https source`);
  }
});

test('likely corridors follow the conservative rules', () => {
  for (const c of corridors.filter((x) => x.tier === 'likely')) {
    const t = trails.get(c.trailId);
    assert.ok(t, `${c.id}: likely corridors must sit on a known route`);
    assert.ok(t.difficulty <= 2, `${c.id}: no pull-off camping on ${t.name} (difficulty ${t.difficulty})`);
    assert.ok(['usfs', 'blm'].includes(c.land), `${c.id}: must be Forest Service or BLM land`);
    assert.ok(lineLength(c.path) >= 350, `${c.id}: too short to be useful`);
  }
  // Designated-sites-only roads never get corridors.
  assert.equal(corridors.filter((c) => c.trailId === 'rampart-range-road').length, 0);
  // Shelf roads and rock crawls never get corridors.
  for (const id of ['black-bear-pass', 'lake-como-road', 'pearl-pass', 'red-cone']) {
    assert.equal(corridors.filter((c) => c.trailId === id).length, 0, id);
  }
});
