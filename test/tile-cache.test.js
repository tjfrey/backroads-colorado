import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TileCache } from '../main/tile-cache.js';
import { TILE_SOURCES } from '../shared/tile-sources.js';

const TMP = path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp', 'tiles');

function fakeFetch({ fail = false, status = 200 } = {}) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    if (fail) throw new Error('offline');
    return { ok: status === 200, status, arrayBuffer: async () => new TextEncoder().encode(`tile:${url}`).buffer };
  };
  fn.calls = calls;
  return fn;
}

beforeEach(async () => {
  await fs.rm(TMP, { recursive: true, force: true });
});
after(() => fs.rm(TMP, { recursive: true, force: true }));

test('parseUrl validates source and coordinates', () => {
  assert.deepEqual(TileCache.parseUrl('tiles://topo/10/213/388'), { source: 'topo', z: 10, x: 213, y: 388 });
  assert.deepEqual(TileCache.parseUrl('tiles://topo/10/213/388.png?x=1'), { source: 'topo', z: 10, x: 213, y: 388 });
  // Chromium lowercases standard-scheme hosts; mixed-case keys must still resolve.
  assert.deepEqual(TileCache.parseUrl('tiles://publiclands/12/834/1551'), { source: 'publicLands', z: 12, x: 834, y: 1551 });
  assert.deepEqual(TileCache.parseUrl(new URL('tiles://publicLands/12/834/1551').href), { source: 'publicLands', z: 12, x: 834, y: 1551 });
  assert.equal(TileCache.parseUrl('tiles://nope/10/1/1'), null);
  assert.equal(TileCache.parseUrl('tiles://topo/2/9/1'), null);      // x out of range
  assert.equal(TileCache.parseUrl('tiles://topo/20/1/1'), null);     // beyond max native zoom
  assert.equal(TileCache.parseUrl('tiles://topo/../../etc/passwd'), null);
  assert.equal(TileCache.parseUrl('tiles://__proto__/1/0/0'), null);
});

test('fetches once, then serves from disk', async () => {
  const f = fakeFetch();
  const cache = new TileCache(TMP, f);
  const a = await cache.get('topo', 10, 213, 388);
  assert.equal(a.cached, false);
  assert.equal(a.contentType, 'image/jpeg');
  assert.equal(f.calls[0], TILE_SOURCES.topo.url(10, 213, 388));
  const b = await cache.get('topo', 10, 213, 388);
  assert.equal(b.cached, true);
  assert.equal(f.calls.length, 1);
  assert.equal(b.body.toString(), a.body.toString());
});

test('concurrent requests for one tile share a single fetch', async () => {
  const f = fakeFetch();
  const cache = new TileCache(TMP, f);
  await Promise.all(Array.from({ length: 5 }, () => cache.get('topo', 5, 6, 12)));
  assert.equal(f.calls.length, 1);
});

test('offline with no cached tile throws; HTTP errors carry status', async () => {
  await assert.rejects(new TileCache(TMP, fakeFetch({ fail: true })).get('topo', 3, 1, 1), /offline/);
  await assert.rejects(new TileCache(TMP, fakeFetch({ status: 404 })).get('topo', 3, 1, 1), (err) => err.status === 404);
});

test('downloadArea fetches every tile, reports progress and can be summarized', async () => {
  const f = fakeFetch();
  const cache = new TileCache(TMP, f);
  const progress = [];
  const res = await cache.downloadArea('a', { bounds: [39.0, -106.5, 39.2, -106.2], minZoom: 8, maxZoom: 10, sources: ['topo', 'mvum'] }, (p) => progress.push(p));
  assert.equal(res.failed, 0);
  assert.equal(res.done, res.total);
  assert.ok(res.total > 0);
  // mvum starts at z10, so it contributes fewer tiles than topo.
  const mvumCalls = f.calls.filter((u) => u.includes('MVUM')).length;
  const topoCalls = f.calls.filter((u) => u.includes('USGSTopo')).length;
  assert.ok(mvumCalls > 0 && mvumCalls < topoCalls);
  assert.deepEqual(progress.at(-1), { done: res.total, total: res.total, failed: 0 });
  const stats = await cache.stats();
  assert.equal(stats.files, res.total);
  await cache.clear();
  assert.equal((await cache.stats()).files, 0);
});

test('mvum export URL covers the right Web Mercator bbox', () => {
  const url = TILE_SOURCES.mvum.url(0, 0, 0);
  const bbox = new URL(url).searchParams.get('bbox').split(',').map(Number);
  assert.ok(Math.abs(bbox[0] + 20037508.34) < 1 && Math.abs(bbox[3] - 20037508.34) < 1);
});

test('public lands: a blank JPEG from the tile cache is re-drawn via the export fallback', async () => {
  const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    const body = url.includes('/export?') ? PNG_BYTES : JPEG_BYTES;
    return { ok: true, status: 200, arrayBuffer: async () => body.buffer.slice(0) };
  };
  const cache = new TileCache(TMP, fetchFn);
  const tile = await cache.get('publicLands', 12, 828, 1566);
  assert.equal(calls.length, 2);
  assert.match(calls[0], /\/tile\/12\/1566\/828$/);
  assert.match(calls[1], /\/export\?bbox=/);
  assert.ok(!calls[1].includes('layers='), 'fallback draws all layers');
  assert.equal(tile.body[0], 0x89, 'serves the PNG');
  // A real PNG from the tile cache needs no fallback.
  const pngOnly = async (url) => { calls.push(url); return { ok: true, status: 200, arrayBuffer: async () => PNG_BYTES.buffer.slice(0) }; };
  calls.length = 0;
  await new TileCache(path.join(TMP, 'b'), pngOnly).get('publicLands', 12, 1, 1);
  assert.equal(calls.length, 1);
});
