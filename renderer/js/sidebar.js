// Sidebar: tabs, trail search + filters, camp list and the Saved tab.

import { state, subscribe, update, units, favoriteTrails, saveSettings } from './state.js';
import { h, $, $$, icon, debounce } from './dom.js';
import {
  DIFFICULTY, VEHICLES, CAMP_TYPES, REGIONS, DEFAULT_FILTERS,
  filterTrails, filterCamps, countActiveFilters, campDisplayName, regionLabel, waypointGlyph, offersDispersed,
} from '../../shared/trail-logic.js';
import { haversine, lineLength } from '../../shared/geo.js';
import * as fmt from '../../shared/format.js';
import { campGlyph } from './map.js';

const PAGE = 120;

const actions = {
  selectTrail: () => {},
  selectCamp: () => {},
  selectWaypoint: () => {},
  selectTrack: () => {},
  toggleFavorite: () => {},
  editWaypoint: () => {},
  deleteWaypoint: () => {},
  newWaypoint: () => {},
  toggleTrack: () => {},
  deleteTrack: () => {},
  exportSaved: () => {},
  importGpx: () => {},
};

export function onSidebarAction(name, fn) {
  actions[name] = fn;
}

let filteredTrails = [];
let filteredCamps = [];
let trailRendered = 0;
let campRendered = 0;

export function initSidebar() {
  // Tabs
  for (const btn of $$('.tabs [role="tab"]')) btn.addEventListener('click', () => setTab(btn.dataset.tab));
  $('.tabs').addEventListener('keydown', (e) => {
    const tabs = ['trails', 'camps', 'saved'];
    const i = tabs.indexOf(state.tab);
    if (e.key === 'ArrowRight') { setTab(tabs[(i + 1) % 3]); $(`#tab-${state.tab}`).focus(); }
    if (e.key === 'ArrowLeft') { setTab(tabs[(i + 2) % 3]); $(`#tab-${state.tab}`).focus(); }
  });

  buildFilterControls();
  restoreFilters();

  $('#trail-search').addEventListener('input', debounce((e) => setFilter({ query: e.target.value }), 120));
  $('#trail-search').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); focusRow($('#trail-list'), 0); }
    if (e.key === 'Enter' && filteredTrails[0]) actions.selectTrail(filteredTrails[0].id, { fit: true });
  });
  $('#trail-sort').addEventListener('change', (e) => setFilter({ sort: e.target.value }));
  $('#filter-toggle').addEventListener('click', () => toggleFilters());
  $('#f-reset').addEventListener('click', resetFilters);

  $('#camp-search').addEventListener('input', debounce((e) => update({ campQuery: e.target.value }), 120));
  $('#camp-inview').addEventListener('change', (e) => update({ campInViewOnly: e.target.checked }));
  const campTypes = $('#camp-types');
  for (const [key, t] of Object.entries(CAMP_TYPES)) {
    campTypes.append(h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(state.campTypes.includes(key)), dataset: { type: key }, title: t.blurb,
      onclick: (e) => {
        const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
        e.currentTarget.setAttribute('aria-pressed', String(on));
        const types = on ? [...state.campTypes, key] : state.campTypes.filter((x) => x !== key);
        update({ campTypes: types });
        saveSettings({ campTypes: types });
      },
    }, h('span', { class: 'dot', style: { background: t.color } }), t.label));
  }

  $('#add-waypoint').addEventListener('click', () => actions.newWaypoint());
  $('#import-gpx').addEventListener('click', () => actions.importGpx());
  $('#export-gpx').addEventListener('click', () => actions.exportSaved());

  // Infinite scroll for the long lists.
  $('#trail-list').addEventListener('scroll', (e) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) appendTrailRows();
  });
  $('#camp-list').addEventListener('scroll', (e) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) appendCampRows();
  });
  for (const id of ['trail-list', 'camp-list']) $(`#${id}`).addEventListener('keydown', listKeyNav);

  initResizer();

  subscribe((changed) => {
    const viewMoved = changed.has('mapBounds');
    if (changed.has('filters') || changed.has('trails') || changed.has('user') || (viewMoved && (state.inViewOnly || state.filters.sort === 'distance'))) {
      refreshTrails();
    }
    if (changed.has('campTypes') || changed.has('campQuery') || changed.has('campInViewOnly') || (viewMoved && state.campInViewOnly)) {
      refreshCamps();
    }
    if (changed.has('selection')) syncSelection();
    if (changed.has('user') || changed.has('selection')) renderSaved();
    if (changed.has('hoverTrailId')) {
      for (const row of $$('#trail-list .row')) row.classList.toggle('hovered', row.dataset.id === state.hoverTrailId);
    }
  });

  refreshTrails();
  refreshCamps();
  renderSaved();
}

export function setTab(tab) {
  update({ tab });
  for (const btn of $$('.tabs [role="tab"]')) {
    const on = btn.dataset.tab === tab;
    btn.setAttribute('aria-selected', String(on));
    btn.tabIndex = on ? 0 : -1;
  }
  for (const panel of $$('.panel')) panel.hidden = panel.id !== `panel-${tab}`;
}

export function focusSearch() {
  setTab('trails');
  $('#trail-search').focus();
  $('#trail-search').select();
}

export function toggleFilters(force) {
  const form = $('#filters');
  const open = force ?? form.hidden;
  form.hidden = !open;
  $('#filter-toggle').setAttribute('aria-expanded', String(open));
  if (open) setTab('trails');
}

// ---------------------------------------------------------------------------
// Filters

function chip(label, pressed, onToggle, { color, title } = {}) {
  return h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(pressed), title,
    onclick: (e) => {
      const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
      e.currentTarget.setAttribute('aria-pressed', String(on));
      onToggle(on);
    },
  }, color ? h('span', { class: 'dot', style: { background: color } }) : null, label);
}

function buildFilterControls() {
  const diff = $('#f-difficulty');
  for (const [lvl, d] of Object.entries(DIFFICULTY)) {
    const n = Number(lvl);
    diff.append(chip(d.label, false, (on) => {
      const list = on ? [...state.filters.difficulties, n] : state.filters.difficulties.filter((x) => x !== n);
      setFilter({ difficulties: list });
    }, { color: d.color, title: d.blurb }));
  }
  const veh = $('#f-vehicle');
  for (const [key, v] of Object.entries(VEHICLES)) {
    veh.append(chip(v.short, false, (on) => {
      const list = on ? [...state.filters.vehicles, key] : state.filters.vehicles.filter((x) => x !== key);
      setFilter({ vehicles: list });
    }, { title: v.label }));
  }
  const region = $('#f-region');
  for (const r of REGIONS) region.append(h('option', { value: r.key }, r.label));
  region.addEventListener('change', (e) => setFilter({ regions: e.target.value ? [e.target.value] : [] }));

  for (const input of $$('#f-camping input')) input.addEventListener('change', (e) => setFilter({ camping: e.target.value }));
  $('#f-length').addEventListener('change', (e) => {
    const v = e.target.value;
    if (v === 'any') return setFilter({ minMiles: 0, maxMiles: Infinity });
    const [lo, hi] = v.split('-');
    setFilter({ minMiles: Number(lo) || 0, maxMiles: hi ? Number(hi) : Infinity });
  });
  $('#f-elevation').addEventListener('change', (e) => setFilter({ maxElevationFt: e.target.value === 'any' ? Infinity : Number(e.target.value) }));
  $('#f-featured').addEventListener('change', (e) => setFilter({ featuredOnly: e.target.checked }));
  $('#f-favorites').addEventListener('change', (e) => setFilter({ favoritesOnly: e.target.checked }));
  $('#f-inview').addEventListener('change', (e) => { update({ inViewOnly: e.target.checked }); refreshTrails(); });
}

// Persisted filters use JSON, which can't hold Infinity — store nulls.
function serializeFilters(f) {
  return { ...f, maxMiles: Number.isFinite(f.maxMiles) ? f.maxMiles : null, maxElevationFt: Number.isFinite(f.maxElevationFt) ? f.maxElevationFt : null, query: '' };
}

function restoreFilters() {
  const saved = state.user.settings.filters;
  if (saved && typeof saved === 'object') {
    const f = {
      ...DEFAULT_FILTERS, ...saved, query: '',
      maxMiles: saved.maxMiles ?? Infinity,
      maxElevationFt: saved.maxElevationFt ?? Infinity,
    };
    update({ filters: f });
  }
  if (Array.isArray(state.user.settings.campTypes)) update({ campTypes: state.user.settings.campTypes });
  syncFilterControls();
}

function syncFilterControls() {
  const f = state.filters;
  $$('#f-difficulty .chip').forEach((el, i) => el.setAttribute('aria-pressed', String(f.difficulties.includes(i + 1))));
  const vkeys = Object.keys(VEHICLES);
  $$('#f-vehicle .chip').forEach((el, i) => el.setAttribute('aria-pressed', String(f.vehicles.includes(vkeys[i]))));
  for (const input of $$('#f-camping input')) input.checked = input.value === f.camping;
  $('#f-region').value = f.regions[0] || '';
  const lengthKey = f.minMiles === 0 && !Number.isFinite(f.maxMiles) ? 'any' : `${f.minMiles}-${Number.isFinite(f.maxMiles) ? f.maxMiles : ''}`;
  $('#f-length').value = [...$('#f-length').options].some((o) => o.value === lengthKey) ? lengthKey : 'any';
  $('#f-elevation').value = Number.isFinite(f.maxElevationFt) ? String(f.maxElevationFt) : 'any';
  $('#f-featured').checked = f.featuredOnly;
  $('#f-favorites').checked = f.favoritesOnly;
  $('#f-inview').checked = state.inViewOnly;
  $('#trail-sort').value = f.sort;
  $('#trail-search').value = f.query;
  for (const el of $$('#camp-types .chip')) el.setAttribute('aria-pressed', String(state.campTypes.includes(el.dataset.type)));
}

const persistFilters = debounce(() => saveSettings({ filters: serializeFilters(state.filters) }), 600);

export function setFilter(patch) {
  update({ filters: { ...state.filters, ...patch } });
  persistFilters();
}

export function resetFilters() {
  update({ filters: { ...DEFAULT_FILTERS, query: state.filters.query }, inViewOnly: false });
  syncFilterControls();
  persistFilters();
}

// ---------------------------------------------------------------------------
// Trail list

function inView(t) {
  const b = state.mapBounds;
  if (!b) return true;
  return !(t.bbox[2] < b[0] || t.bbox[0] > b[2] || t.bbox[3] < b[1] || t.bbox[1] > b[3]);
}

function refreshTrails() {
  const favorites = favoriteTrails();
  let list = filterTrails(state.trails, state.filters, { favorites, origin: state.mapCenter });
  // The map dims trails that fail the attribute filters, independent of view.
  const visibleTrailIds = new Set(list.map((t) => t.id));
  if (state.inViewOnly) list = list.filter(inView);
  filteredTrails = list;
  update({ visibleTrailIds });

  const active = countActiveFilters(state.filters) + (state.inViewOnly ? 1 : 0);
  $('#filter-badge').hidden = active === 0;
  $('#filter-badge').textContent = String(active);
  $('#trail-count').textContent = `${list.length.toLocaleString('en-US')} trail${list.length === 1 ? '' : 's'}${active || state.filters.query ? ' match' : ''}`;

  const host = $('#trail-list');
  host.replaceChildren();
  host.scrollTop = 0;
  trailRendered = 0;
  if (!list.length) {
    host.append(h('div', { class: 'list-empty' },
      h('strong', {}, 'No trails match'),
      'Try removing a filter or searching for a different name.',
      h('div', { style: { marginTop: '10px' } }, h('button', { class: 'btn', type: 'button', onclick: () => { $('#trail-search').value = ''; setFilter({ query: '' }); resetFilters(); } }, 'Clear search & filters')),
    ));
    return;
  }
  appendTrailRows();
}

function appendTrailRows() {
  if (trailRendered >= filteredTrails.length) return;
  const host = $('#trail-list');
  const favs = favoriteTrails();
  const frag = document.createDocumentFragment();
  const end = Math.min(filteredTrails.length, trailRendered + PAGE);
  for (let i = trailRendered; i < end; i++) frag.append(trailRow(filteredTrails[i], favs.has(filteredTrails[i].id)));
  trailRendered = end;
  host.append(frag);
}

export function trailRow(t, fav) {
  const u = units();
  const d = DIFFICULTY[t.difficulty];
  const myVehicle = state.user.settings.vehicle;
  const camping = offersDispersed(t);
  const selected = state.selection?.kind === 'trail' && state.selection.id === t.id;
  const row = h('div', {
    class: 'row', role: 'option', 'aria-selected': String(selected), tabindex: '-1', dataset: { id: t.id, kind: 'trail' },
    onclick: () => actions.selectTrail(t.id, { fit: true }),
    onmouseenter: () => update({ hoverTrailId: t.id }),
    onmouseleave: () => { if (state.hoverTrailId === t.id) update({ hoverTrailId: null }); },
  },
  h('span', { class: 'stripe', style: { background: d.color } }),
  h('div', { class: 'main' },
    h('div', { class: 'title' }, h('span', { class: 'name' }, t.name)),
    h('div', { class: 'meta' },
      h('span', {}, fmt.distance(t.length, u)),
      h('span', { class: 'sep' }, `↑ ${fmt.elevation(t.elevation.gain, u)}`),
      h('span', { class: 'sep' }, `${fmt.elevation(t.elevation.max, u)} high`),
    ),
    h('div', { class: 'tags' },
      h('span', { class: 'tag diff', style: { background: d.color } }, d.label),
      t.curated ? h('span', { class: 'tag featured' }, 'Featured') : null,
      camping ? h('span', { class: 'tag camp' }, 'Dispersed camping') : null,
      myVehicle && t.vehicles.includes(myVehicle) ? h('span', { class: 'tag fits' }, `Fits ${VEHICLES[myVehicle].short}`) : null,
      h('span', { class: 'tag' }, regionLabel(t.region)),
    ),
  ),
  favButton('trails', t.id, fav, t.name));
  return row;
}

function favButton(kind, id, on, name) {
  return h('button', {
    type: 'button', class: 'fav-btn', 'aria-pressed': String(on),
    'aria-label': on ? `Remove ${name} from favorites` : `Add ${name} to favorites`,
    title: on ? 'Remove from favorites' : 'Add to favorites',
    onclick: (e) => { e.stopPropagation(); actions.toggleFavorite(kind, id); },
  }, icon(on ? 'star' : 'starOutline'));
}

// ---------------------------------------------------------------------------
// Camp list

function refreshCamps() {
  let list = filterCamps(state.camps, { types: state.campTypes, query: state.campQuery });
  update({ visibleCamps: list });
  if (state.campInViewOnly && state.mapBounds) {
    const [s, w, n, e] = state.mapBounds;
    list = list.filter((c) => c.lat >= s && c.lat <= n && c.lon >= w && c.lon <= e);
  }
  const center = state.mapCenter;
  if (center) list = list.slice().sort((a, b) => haversine(center, [a.lat, a.lon]) - haversine(center, [b.lat, b.lon]));
  filteredCamps = list;
  $('#camp-count').textContent = `${list.length.toLocaleString('en-US')} camp site${list.length === 1 ? '' : 's'}${state.campInViewOnly ? ' in view' : ''}${center ? ' · nearest first' : ''}`;
  const host = $('#camp-list');
  host.replaceChildren();
  host.scrollTop = 0;
  campRendered = 0;
  if (!list.length) {
    host.append(h('div', { class: 'list-empty' }, h('strong', {}, 'No camp sites here'),
      state.campInViewOnly ? 'Zoom out or pan the map to find more sites.' : 'Try another search or camp type.'));
    return;
  }
  appendCampRows();
}

function appendCampRows() {
  if (campRendered >= filteredCamps.length) return;
  const host = $('#camp-list');
  const frag = document.createDocumentFragment();
  const end = Math.min(filteredCamps.length, campRendered + PAGE);
  const favs = new Set(state.user.favorites.camps);
  for (let i = campRendered; i < end; i++) frag.append(campRow(filteredCamps[i], favs.has(filteredCamps[i].id)));
  campRendered = end;
  host.append(frag);
}

export function campRow(c, fav) {
  const u = units();
  const type = CAMP_TYPES[c.type];
  const selected = state.selection?.kind === 'camp' && state.selection.id === c.id;
  const glyph = h('div', { class: 'camp-icon', style: { background: type.color } });
  glyph.innerHTML = campGlyph(c.type); // trusted static SVG from map.js
  const center = state.mapCenter;
  return h('div', {
    class: 'row camp-row', role: 'option', 'aria-selected': String(selected), tabindex: '-1', dataset: { id: c.id, kind: 'camp' },
    onclick: () => actions.selectCamp(c.id, { fly: true }),
  },
  glyph,
  h('div', { class: 'main' },
    h('div', { class: 'title' }, h('span', { class: 'name' }, campDisplayName(c))),
    h('div', { class: 'meta' },
      h('span', {}, type.label),
      c.elevation ? h('span', { class: 'sep' }, fmt.elevation(c.elevation, u)) : null,
      center ? h('span', { class: 'sep' }, `${fmt.distance(haversine(center, [c.lat, c.lon]), u)} away`) : null,
    ),
    c.official || c.fee === 'no' || c.fourWd ? h('div', { class: 'tags' },
      c.official ? h('span', { class: 'tag featured' }, 'USFS designated') : null,
      c.fee === 'no' ? h('span', { class: 'tag' }, 'Free') : null,
      c.fourWd ? h('span', { class: 'tag' }, '4WD access') : null,
    ) : null,
  ),
  favButton('camps', c.id, fav, campDisplayName(c)));
}

// ---------------------------------------------------------------------------
// Saved tab

function renderSaved() {
  const host = $('#saved-list');
  const u = units();
  const { favorites, waypoints, tracks } = state.user;
  const favTrails = favorites.trails.map((id) => state.trailById.get(id)).filter(Boolean);
  const favCamps = favorites.camps.map((id) => state.campById.get(id)).filter(Boolean);
  const total = favTrails.length + favCamps.length + waypoints.length + tracks.length;
  $('#saved-count').hidden = total === 0;
  $('#saved-count').textContent = String(total);
  $('#export-gpx').disabled = waypoints.length + favTrails.length + favCamps.length + tracks.length === 0;

  const nodes = [];
  if (!total) {
    nodes.push(h('div', { class: 'list-empty' },
      h('strong', {}, 'Nothing saved yet'),
      'Star trails and camp sites to keep them here. Right-click the map or press ⌘N to drop a custom waypoint.'));
  }

  if (waypoints.length) {
    nodes.push(h('div', { class: 'section-title' }, h('span', {}, 'Waypoints'), h('span', {}, String(waypoints.length))));
    const sorted = waypoints.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    for (const w of sorted) {
      const selected = state.selection?.kind === 'waypoint' && state.selection.id === w.id;
      nodes.push(h('div', {
        class: 'row wp-row', role: 'option', 'aria-selected': String(selected), dataset: { id: w.id, kind: 'waypoint' },
        onclick: () => actions.selectWaypoint(w.id, { fly: true }),
      },
      h('div', { class: 'wp-swatch', style: { background: w.color } }, waypointGlyph(w.icon)),
      h('div', { class: 'main' },
        h('div', { class: 'title' }, h('span', { class: 'name' }, w.name)),
        h('div', { class: 'meta' },
          h('span', { class: 'mono' }, fmt.coords([w.lat, w.lon], state.user.settings.coordFormat)),
          w.ele != null ? h('span', { class: 'sep' }, fmt.elevation(w.ele, u)) : null),
      ),
      h('div', { class: 'row-actions' },
        h('button', { type: 'button', class: 'fav-btn', title: 'Edit', 'aria-label': `Edit ${w.name}`, onclick: (e) => { e.stopPropagation(); actions.editWaypoint(w.id); } }, icon('edit')),
        h('button', { type: 'button', class: 'fav-btn', title: 'Delete', 'aria-label': `Delete ${w.name}`, onclick: (e) => { e.stopPropagation(); actions.deleteWaypoint(w.id); } }, icon('trash')),
      )));
    }
  }

  if (favTrails.length) {
    nodes.push(h('div', { class: 'section-title' }, h('span', {}, 'Favorite trails'), h('span', {}, String(favTrails.length))));
    for (const t of favTrails) nodes.push(trailRow(t, true));
  }
  if (favCamps.length) {
    nodes.push(h('div', { class: 'section-title' }, h('span', {}, 'Favorite camp sites'), h('span', {}, String(favCamps.length))));
    for (const c of favCamps) nodes.push(campRow(c, true));
  }
  if (tracks.length) {
    nodes.push(h('div', { class: 'section-title' }, h('span', {}, 'Imported tracks'), h('span', {}, String(tracks.length))));
    for (const t of tracks) {
      const len = lineLength(t.points.map((p) => [p[0], p[1]]));
      nodes.push(h('div', {
        class: 'row wp-row', role: 'option', 'aria-selected': String(state.selection?.kind === 'track' && state.selection.id === t.id), dataset: { id: t.id, kind: 'track' },
        onclick: () => actions.selectTrack(t.id),
      },
      h('div', { class: 'wp-swatch', style: { background: t.color, borderRadius: '7px' } }, icon('route')),
      h('div', { class: 'main' },
        h('div', { class: 'title' }, h('span', { class: 'name' }, t.name)),
        h('div', { class: 'meta' }, h('span', {}, fmt.distance(len, u)), h('span', { class: 'sep' }, `${t.points.length.toLocaleString('en-US')} points`))),
      h('div', { class: 'row-actions' },
        h('button', { type: 'button', class: 'fav-btn', title: t.visible ? 'Hide on map' : 'Show on map', 'aria-pressed': String(t.visible), 'aria-label': `${t.visible ? 'Hide' : 'Show'} ${t.name}`, onclick: (e) => { e.stopPropagation(); actions.toggleTrack(t.id); } }, icon(t.visible ? 'eye' : 'eyeOff')),
        h('button', { type: 'button', class: 'fav-btn', title: 'Delete', 'aria-label': `Delete ${t.name}`, onclick: (e) => { e.stopPropagation(); actions.deleteTrack(t.id); } }, icon('trash')),
      )));
    }
  }
  host.replaceChildren(...nodes);
}

// ---------------------------------------------------------------------------
// Selection + keyboard

function syncSelection() {
  const sel = state.selection;
  for (const row of $$('.list .row')) {
    const on = Boolean(sel) && row.dataset.kind === sel.kind && row.dataset.id === sel.id;
    row.setAttribute('aria-selected', String(on));
  }
  // Keep the selected row visible when selection came from the map.
  const panel = $(`#panel-${state.tab}`);
  const row = sel && panel ? panel.querySelector(`.row[data-kind="${sel.kind}"][data-id="${CSS.escape(sel.id)}"]`) : null;
  row?.scrollIntoView({ block: 'nearest' });
}

function focusRow(list, index) {
  const rows = $$('.row', list);
  if (!rows.length) return;
  const row = rows[Math.max(0, Math.min(rows.length - 1, index))];
  row.focus();
  row.scrollIntoView({ block: 'nearest' });
}

function listKeyNav(e) {
  const list = e.currentTarget;
  const rows = $$('.row', list);
  const i = rows.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); focusRow(list, i + 1); if (i + 1 >= rows.length - 5) list.id === 'trail-list' ? appendTrailRows() : appendCampRows(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); if (i <= 0 && list.id === 'trail-list') $('#trail-search').focus(); else focusRow(list, i - 1); }
  else if (e.key === 'Enter' && i >= 0) { e.preventDefault(); rows[i].click(); }
  else if ((e.key === 'f' || e.key === 's') && i >= 0) { rows[i].querySelector('.fav-btn')?.click(); }
}

function initResizer() {
  const handle = $('#sidebar-resizer');
  const sidebar = $('#sidebar');
  const saved = state.user.settings.sidebarWidth;
  if (saved) document.documentElement.style.setProperty('--sidebar-w', `${saved}px`);
  let startX = 0;
  let startW = 0;
  const move = (e) => {
    const w = Math.max(300, Math.min(560, startW + e.clientX - startX));
    document.documentElement.style.setProperty('--sidebar-w', `${w}px`);
    document.dispatchEvent(new Event('sidebar-resized'));
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    saveSettings({ sidebarWidth: sidebar.getBoundingClientRect().width });
  };
  handle.addEventListener('pointerdown', (e) => {
    startX = e.clientX;
    startW = sidebar.getBoundingClientRect().width;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  handle.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const w = Math.max(300, Math.min(560, sidebar.getBoundingClientRect().width + (e.key === 'ArrowRight' ? 20 : -20)));
    document.documentElement.style.setProperty('--sidebar-w', `${w}px`);
    document.dispatchEvent(new Event('sidebar-resized'));
    saveSettings({ sidebarWidth: w });
  });
}

