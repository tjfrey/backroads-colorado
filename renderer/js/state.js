// Central app state with a tiny subscribe/notify mechanism. Modules read
// `state` directly and call `update()` to change it; listeners receive the
// set of changed keys so they can skip irrelevant work.

import { DEFAULT_FILTERS } from '../../shared/trail-logic.js';

export const state = {
  trails: [],
  trailById: new Map(),
  camps: [],
  corridors: [],              // roadside dispersed-camping segments (data/corridors.json)
  campById: new Map(),
  meta: null,
  user: null,                 // { favorites, waypoints, tracks, settings }
  tab: 'trails',
  filters: { ...DEFAULT_FILTERS },
  inViewOnly: false,
  campTypes: ['dispersed', 'backcountry', 'developed'],
  campQuery: '',
  campInViewOnly: true,
  selection: null,            // { kind: 'trail'|'camp'|'waypoint'|'track', id }
  hoverTrailId: null,
  mapBounds: null,            // [south, west, north, east]
  mapCenter: null,            // [lat, lon]
  visibleTrailIds: null,      // Set of ids passing the attribute filters (null = all)
  visibleCamps: null,         // camps passing the camp filters (null = all)
  online: navigator.onLine,
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function update(patch) {
  const changed = new Set();
  for (const [k, v] of Object.entries(patch)) {
    if (state[k] !== v) {
      state[k] = v;
      changed.add(k);
    }
  }
  if (changed.size) for (const fn of listeners) fn(changed);
}

export const units = () => state.user?.settings?.units ?? 'imperial';
export const coordFormat = () => state.user?.settings?.coordFormat ?? 'dd';
export const favoriteTrails = () => new Set(state.user?.favorites?.trails ?? []);
export const favoriteCamps = () => new Set(state.user?.favorites?.camps ?? []);
export const isFavorite = (kind, id) => (state.user?.favorites?.[kind] ?? []).includes(id);

export function setUser(user) {
  update({ user: structuredClone(user) });
}

// Persists a settings patch and mirrors it locally.
export async function saveSettings(patch) {
  const settings = await window.backroads.user.updateSettings(patch);
  update({ user: { ...state.user, settings } });
}
