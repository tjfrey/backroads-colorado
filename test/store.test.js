import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserStore, migrate, sanitizeWaypoint, sanitizeTrack, emptyUserData } from '../main/store.js';

const TMP = path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp', 'store');

beforeEach(async () => {
  await fs.rm(TMP, { recursive: true, force: true });
  await fs.mkdir(TMP, { recursive: true });
});
after(() => fs.rm(TMP, { recursive: true, force: true }));

test('starts empty and persists favorites + waypoints across reloads', async () => {
  const store = new UserStore(TMP);
  assert.deepEqual(await store.load(), emptyUserData());
  assert.equal(await store.toggleFavorite('trails', 'imogene-pass'), true);
  assert.equal(await store.toggleFavorite('camps', 'osm-n1'), true);
  const w = await store.upsertWaypoint({ name: 'Camp spot', lat: 37.95, lon: -107.7, icon: 'camp', notes: 'flat' });
  assert.ok(w.id);

  const again = new UserStore(TMP);
  const data = await again.load();
  assert.deepEqual(data.favorites, { trails: ['imogene-pass'], camps: ['osm-n1'] });
  assert.equal(data.waypoints.length, 1);
  assert.equal(data.waypoints[0].name, 'Camp spot');
  assert.equal(data.waypoints[0].icon, 'camp');
});

test('toggleFavorite removes on second call and rejects bad kinds', async () => {
  const store = new UserStore(TMP);
  await store.load();
  await store.toggleFavorite('trails', 'a');
  assert.equal(await store.toggleFavorite('trails', 'a'), false);
  assert.deepEqual(store.get().favorites.trails, []);
  await assert.rejects(store.toggleFavorite('__proto__', 'a'), /Invalid favorite/);
});

test('upsert updates in place and preserves createdAt', async () => {
  const store = new UserStore(TMP);
  await store.load();
  const w = await store.upsertWaypoint({ name: 'A', lat: 39, lon: -106 });
  const updated = await store.upsertWaypoint({ ...w, name: 'B', createdAt: '1999-01-01T00:00:00Z' });
  assert.equal(store.get().waypoints.length, 1);
  assert.equal(updated.name, 'B');
  assert.equal(updated.createdAt, w.createdAt);
  assert.equal(await store.deleteWaypoint(w.id), true);
  assert.equal(await store.deleteWaypoint(w.id), false);
});

test('rejects invalid waypoints', async () => {
  const store = new UserStore(TMP);
  await store.load();
  await assert.rejects(store.upsertWaypoint({ name: 'x', lat: 200, lon: 0 }), /Invalid waypoint/);
  await assert.rejects(store.upsertWaypoint({ name: 'x', lat: 'abc', lon: 0 }), /Invalid waypoint/);
  await assert.rejects(store.upsertWaypoint(null), /Invalid waypoint/);
});

test('sanitizeWaypoint clamps strings and drops unknown fields', () => {
  const w = sanitizeWaypoint({ name: 'x'.repeat(500), lat: '39.1', lon: '-106', icon: 'evil', color: 'red;', id: '../../etc', extra: 1 });
  assert.equal(w.name.length, 120);
  assert.equal(w.icon, 'pin');
  assert.equal(w.color, '#e8590c');
  assert.notEqual(w.id, '../../etc');
  assert.equal(w.lat, 39.1);
  assert.ok(!('extra' in w));
  assert.equal(sanitizeWaypoint({ name: '', lat: 1, lon: 1 }).name, 'Waypoint');
  assert.equal(sanitizeWaypoint({ lat: 1, lon: 1, ele: '' }).ele, null);
});

test('sanitizeTrack drops invalid points and needs at least two', () => {
  const t = sanitizeTrack({ name: 'T', points: [[39, -106, 3000], [91, 0], { lat: 39.1, lon: -106.1 }, ['a', 'b']] });
  assert.deepEqual(t.points, [[39, -106, 3000], [39.1, -106.1]]);
  assert.equal(sanitizeTrack({ points: [[39, -106]] }), null);
});

test('tracks: add, update, delete', async () => {
  const store = new UserStore(TMP);
  await store.load();
  const [t] = await store.addTracks([{ name: 'Day 1', points: [[39, -106], [39.1, -106.1]] }, { points: [] }]);
  assert.equal(store.get().tracks.length, 1);
  await store.updateTrack(t.id, { visible: false, name: '  Renamed ', color: 'bad' });
  assert.equal(store.get().tracks[0].visible, false);
  assert.equal(store.get().tracks[0].name, 'Renamed');
  assert.equal(store.get().tracks[0].color, t.color);
  await store.deleteTrack(t.id);
  assert.equal(store.get().tracks.length, 0);
});

test('settings only accept known keys', async () => {
  const store = new UserStore(TMP);
  await store.load();
  await store.updateSettings({ units: 'metric', evil: true, basemap: 'satellite' });
  assert.equal(store.get().settings.units, 'metric');
  assert.equal(store.get().settings.basemap, 'satellite');
  assert.ok(!('evil' in store.get().settings));
});

test('corrupt file is preserved and replaced with defaults', async () => {
  await fs.writeFile(path.join(TMP, 'user-data.json'), '{not json');
  const store = new UserStore(TMP);
  const data = await store.load();
  assert.deepEqual(data, emptyUserData());
  const files = await fs.readdir(TMP);
  assert.ok(files.some((f) => f.startsWith('user-data.json.corrupt-')));
});

test('concurrent saves never leave a partial file', async () => {
  const store = new UserStore(TMP);
  await store.load();
  await Promise.all(Array.from({ length: 25 }, (_, i) => store.upsertWaypoint({ name: `W${i}`, lat: 39, lon: -106 })));
  const raw = JSON.parse(await fs.readFile(path.join(TMP, 'user-data.json'), 'utf8'));
  assert.equal(raw.waypoints.length, 25);
  const leftovers = (await fs.readdir(TMP)).filter((f) => f.endsWith('.tmp'));
  assert.deepEqual(leftovers, []);
});

test('migrate tolerates garbage', () => {
  assert.deepEqual(migrate(null), emptyUserData());
  const m = migrate({ favorites: { trails: ['a', 'a', 5] }, waypoints: [{ lat: 1, lon: 2 }, 'x'], settings: 'nope' });
  assert.deepEqual(m.favorites.trails, ['a']);
  assert.equal(m.waypoints.length, 1);
  assert.equal(m.settings.units, 'imperial');
});

test('theme: defaults to system, validates, persists, and repairs bad saved values', async () => {
  const store = new UserStore(TMP);
  await store.load();
  assert.equal(store.get().settings.theme, 'system');
  assert.equal(await store.setTheme('dark'), 'dark');
  await assert.rejects(store.setTheme('purple'), /Invalid theme/);
  await assert.rejects(store.setTheme(undefined), /Invalid theme/);
  // The generic settings path can't set it.
  await store.updateSettings({ theme: 'nonsense' });
  assert.equal(store.get().settings.theme, 'dark');
  const again = new UserStore(TMP);
  assert.equal((await again.load()).settings.theme, 'dark');
  assert.equal(migrate({ settings: { theme: '<script>' } }).settings.theme, 'system');
});
