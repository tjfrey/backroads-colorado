// Disk-backed map tile cache. The renderer requests tiles as
// `tiles://<source>/<z>/<x>/<y>`; we serve from disk when possible and fall
// back to the network, saving what we fetch. Also powers "download area for
// offline use". No Electron imports — `fetchImpl` is injected.

import fs from 'node:fs/promises';
import path from 'node:path';
import { TILE_SOURCES } from '../shared/tile-sources.js';
import { tilesInBounds } from '../shared/geo.js';

const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 60; // refresh tiles older than 60 days when online
const USER_AGENT = 'BackroadsColorado/1.0 (desktop map viewer)';
const isPng = (buf) => buf.length > 1 && buf[0] === 0x89 && buf[1] === 0x50;
const SOURCE_BY_LOWER = new Map(Object.keys(TILE_SOURCES).map((k) => [k.toLowerCase(), k]));

export class TileCache {
  constructor(dir, fetchImpl = globalThis.fetch) {
    this.dir = dir;
    this.fetch = fetchImpl;
    this.inflight = new Map();
    this.downloads = new Map();
  }

  tilePath(source, z, x, y) {
    const ext = TILE_SOURCES[source].ext;
    return path.join(this.dir, source, String(z), String(x), `${y}.${ext}`);
  }

  static parseUrl(url) {
    const m = String(url).match(/^tiles:\/\/([a-z0-9-]+)\/(\d{1,2})\/(\d+)\/(\d+)(?:\.\w+)?(?:\?.*)?$/i);
    if (!m) return null;
    const [, host, z, x, y] = m;
    // tiles:// is a standard scheme, so Chromium lowercases the host
    // ("publicLands" arrives as "publiclands"); match keys case-insensitively.
    const source = SOURCE_BY_LOWER.get(host.toLowerCase());
    const zi = Number(z), xi = Number(x), yi = Number(y);
    const def = source && TILE_SOURCES[source];
    if (!def || zi > def.maxNativeZoom || xi >= 2 ** zi || yi >= 2 ** zi) return null;
    return { source, z: zi, x: xi, y: yi };
  }

  async fetchRemote(source, z, x, y) {
    const def = TILE_SOURCES[source];
    const body = await this.download(def.url(z, x, y));
    // A PNG source that answers with something else (the BLM cache's blank
    // JPEG) gets one retry from its on-demand fallback.
    if (def.fallbackUrl && def.ext === 'png' && !isPng(body)) return this.download(def.fallbackUrl(z, x, y));
    return body;
  }

  async download(url) {
    const res = await this.fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return Buffer.from(await res.arrayBuffer());
  }

  // Returns { body, contentType, cached } or throws.
  async get(source, z, x, y, { preferCache = true } = {}) {
    const key = `${source}/${z}/${x}/${y}`;
    if (this.inflight.has(key)) return this.inflight.get(key);
    const job = (async () => {
      const file = this.tilePath(source, z, x, y);
      const contentType = TILE_SOURCES[source].contentType;
      let stat = null;
      try { stat = await fs.stat(file); } catch { /* not cached */ }
      const fresh = stat && Date.now() - stat.mtimeMs < MAX_AGE_MS;
      if (stat && (fresh || preferCache)) {
        if (!fresh) this.refreshInBackground(source, z, x, y);
        return { body: await fs.readFile(file), contentType, cached: true };
      }
      try {
        const body = await this.fetchRemote(source, z, x, y);
        await this.write(file, body);
        return { body, contentType, cached: false };
      } catch (err) {
        // Offline or upstream error: serve a stale copy if we have one.
        if (stat) return { body: await fs.readFile(file), contentType, cached: true };
        throw err;
      }
    })();
    this.inflight.set(key, job);
    try {
      return await job;
    } finally {
      this.inflight.delete(key);
    }
  }

  refreshInBackground(source, z, x, y) {
    this.fetchRemote(source, z, x, y)
      .then((body) => this.write(this.tilePath(source, z, x, y), body))
      .catch(() => {});
  }

  async write(file, body) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    await fs.writeFile(tmp, body);
    await fs.rename(tmp, file);
  }

  // Downloads every tile in bounds for the given sources/zooms. Calls
  // onProgress({ done, total, failed }). Returns a summary.
  async downloadArea(id, { bounds, minZoom, maxZoom, sources }, onProgress = () => {}) {
    const jobs = [];
    for (const source of sources) {
      const def = TILE_SOURCES[source];
      if (!def) continue;
      const hi = Math.min(maxZoom, def.maxNativeZoom);
      for (const t of tilesInBounds(bounds, Math.max(minZoom, def.minZoom ?? 0), hi)) jobs.push({ source, ...t });
    }
    const state = { done: 0, failed: 0, total: jobs.length, cancelled: false };
    this.downloads.set(id, state);
    let next = 0;
    let lastReport = 0;
    const report = (force) => {
      const now = Date.now();
      if (force || now - lastReport > 150) {
        lastReport = now;
        onProgress({ done: state.done, total: state.total, failed: state.failed });
      }
    };
    const worker = async () => {
      while (!state.cancelled && next < jobs.length) {
        const { source, z, x, y } = jobs[next++];
        try {
          await this.get(source, z, x, y, { preferCache: true });
        } catch {
          state.failed++;
        }
        state.done++;
        report(false);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    report(true);
    this.downloads.delete(id);
    return { done: state.done, total: state.total, failed: state.failed, cancelled: state.cancelled };
  }

  cancel(id) {
    const s = this.downloads.get(id);
    if (s) s.cancelled = true;
    return Boolean(s);
  }

  async stats() {
    let files = 0;
    let bytes = 0;
    const walk = async (dir) => {
      let entries;
      try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (!e.name.endsWith('.tmp')) {
          files++;
          bytes += (await fs.stat(p)).size;
        }
      }
    };
    await walk(this.dir);
    return { files, bytes };
  }

  async clear() {
    await fs.rm(this.dir, { recursive: true, force: true });
    await fs.mkdir(this.dir, { recursive: true });
  }
}
