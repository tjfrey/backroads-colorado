// JSON-file persistence for user data (favorites, waypoints, settings).
// Writes are atomic (temp file + rename) and serialized so concurrent saves
// can't interleave. Kept free of Electron imports so it can be unit tested.

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { WAYPOINT_ICONS } from '../shared/trail-logic.js';

export const SCHEMA_VERSION = 1;

export function emptyUserData() {
  return {
    version: SCHEMA_VERSION,
    favorites: { trails: [], camps: [] },
    waypoints: [],
    tracks: [],
    settings: {
      units: 'imperial',
      coordFormat: 'dd',
      theme: 'system',
      basemap: 'topo',
      overlays: { camps: true, trails: true },
      vehicle: null,
      lastView: null,
    },
  };
}

const ICON_KEYS = new Set(Object.keys(WAYPOINT_ICONS));
export const THEMES = ['system', 'light', 'dark'];

// Coerces untrusted data (file on disk, GPX import, renderer IPC) into a valid
// waypoint, or returns null.
export function sanitizeWaypoint(w) {
  if (!w || typeof w !== 'object') return null;
  const lat = Number(w.lat);
  const lon = Number(w.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const now = new Date().toISOString();
  return {
    id: typeof w.id === 'string' && /^[\w-]{1,64}$/.test(w.id) ? w.id : crypto.randomUUID(),
    name: str(w.name, 120).trim() || 'Waypoint',
    notes: str(w.notes, 4000),
    icon: ICON_KEYS.has(w.icon) ? w.icon : 'pin',
    color: typeof w.color === 'string' && /^#[0-9a-f]{6}$/i.test(w.color) ? w.color : '#e8590c',
    lat, lon,
    ele: Number.isFinite(Number(w.ele)) && w.ele !== null && w.ele !== '' ? Number(w.ele) : null,
    createdAt: typeof w.createdAt === 'string' ? w.createdAt : now,
    updatedAt: now,
  };
}

export function sanitizeTrack(t) {
  if (!t || typeof t !== 'object' || !Array.isArray(t.points)) return null;
  const pts = t.points
    .map((p) => (Array.isArray(p) ? p : [p?.lat, p?.lon, p?.ele]))
    .map(([lat, lon, ele]) => [Number(lat), Number(lon), ele == null ? null : Number(ele)])
    .filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180)
    .map(([lat, lon, ele]) => (Number.isFinite(ele) ? [lat, lon, ele] : [lat, lon]));
  if (pts.length < 2) return null;
  return {
    id: typeof t.id === 'string' && /^[\w-]{1,64}$/.test(t.id) ? t.id : crypto.randomUUID(),
    name: (typeof t.name === 'string' && t.name.trim().slice(0, 120)) || 'Imported track',
    color: typeof t.color === 'string' && /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : '#7048e8',
    visible: t.visible !== false,
    points: pts,
    createdAt: typeof t.createdAt === 'string' ? t.createdAt : new Date().toISOString(),
  };
}

function uniqStrings(list) {
  return Array.isArray(list) ? [...new Set(list.filter((x) => typeof x === 'string' && x.length <= 128))] : [];
}

export function migrate(raw) {
  const base = emptyUserData();
  if (!raw || typeof raw !== 'object') return base;
  const settings = { ...base.settings, ...(raw.settings && typeof raw.settings === 'object' ? raw.settings : {}) };
  if (!THEMES.includes(settings.theme)) settings.theme = 'system';
  return {
    version: SCHEMA_VERSION,
    favorites: {
      trails: uniqStrings(raw.favorites?.trails),
      camps: uniqStrings(raw.favorites?.camps),
    },
    waypoints: (Array.isArray(raw.waypoints) ? raw.waypoints : []).map(sanitizeWaypoint).filter(Boolean),
    tracks: (Array.isArray(raw.tracks) ? raw.tracks : []).map(sanitizeTrack).filter(Boolean),
    settings,
  };
}

export class UserStore {
  constructor(dir) {
    this.file = path.join(dir, 'user-data.json');
    this.data = null;
    this.queue = Promise.resolve();
  }

  async load() {
    try {
      this.data = migrate(JSON.parse(await fs.readFile(this.file, 'utf8')));
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Keep the unreadable file for recovery rather than silently losing it.
        await fs.rename(this.file, `${this.file}.corrupt-${Date.now()}`).catch(() => {});
      }
      this.data = emptyUserData();
    }
    return this.data;
  }

  save() {
    const snapshot = JSON.stringify(this.data, null, 2);
    this.queue = this.queue.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, snapshot);
      await fs.rename(tmp, this.file);
    });
    return this.queue;
  }

  get() {
    return this.data;
  }

  async toggleFavorite(kind, id) {
    if (!['trails', 'camps'].includes(kind) || typeof id !== 'string') throw new Error('Invalid favorite');
    const list = this.data.favorites[kind];
    const i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1);
    else list.push(id);
    await this.save();
    return i < 0;
  }

  async upsertWaypoint(input) {
    const w = sanitizeWaypoint(input);
    if (!w) throw new Error('Invalid waypoint');
    const i = this.data.waypoints.findIndex((x) => x.id === w.id);
    if (i >= 0) this.data.waypoints[i] = { ...w, createdAt: this.data.waypoints[i].createdAt };
    else this.data.waypoints.push(w);
    await this.save();
    return i >= 0 ? this.data.waypoints[i] : w;
  }

  async deleteWaypoint(id) {
    const before = this.data.waypoints.length;
    this.data.waypoints = this.data.waypoints.filter((w) => w.id !== id);
    await this.save();
    return this.data.waypoints.length < before;
  }

  async addTracks(tracks) {
    const clean = tracks.map(sanitizeTrack).filter(Boolean);
    this.data.tracks.push(...clean);
    await this.save();
    return clean;
  }

  async updateTrack(id, patch) {
    const t = this.data.tracks.find((x) => x.id === id);
    if (!t) throw new Error('Track not found');
    if (typeof patch.name === 'string') t.name = patch.name.trim().slice(0, 120) || t.name;
    if (typeof patch.visible === 'boolean') t.visible = patch.visible;
    if (typeof patch.color === 'string' && /^#[0-9a-f]{6}$/i.test(patch.color)) t.color = patch.color;
    await this.save();
    return t;
  }

  async deleteTrack(id) {
    this.data.tracks = this.data.tracks.filter((t) => t.id !== id);
    await this.save();
  }

  async importWaypoints(list) {
    const clean = list.map((w) => sanitizeWaypoint({ ...w, id: undefined })).filter(Boolean);
    this.data.waypoints.push(...clean);
    await this.save();
    return clean;
  }

  async updateSettings(patch) {
    if (!patch || typeof patch !== 'object') return this.data.settings;
    const allowed = ['units', 'coordFormat', 'basemap', 'overlays', 'vehicle', 'lastView', 'filters', 'sidebarWidth', 'campTypes', 'legendOpen'];
    for (const k of allowed) if (k in patch) this.data.settings[k] = patch[k];
    await this.save();
    return this.data.settings;
  }

  async setTheme(theme) {
    if (!THEMES.includes(theme)) throw new Error('Invalid theme');
    this.data.settings.theme = theme;
    await this.save();
    return theme;
  }
}
