// Renderer entry point: loads data, wires the modules together and maps menu
// commands / shortcuts to actions.

import { state, update, setUser, coordFormat } from './state.js';
import { $, h, toast } from './dom.js';
import * as mapView from './map.js';
import { initSidebar, onSidebarAction, setTab, focusSearch, toggleFilters } from './sidebar.js';
import { initDetail, onDetailAction } from './detail.js';
import * as dialogs from './dialogs.js';
import { initLegend, setLegendOpen, toggleLegend } from './legend.js';
import { initTheme } from './theme.js';
import { TILE_SOURCES, BASEMAPS, OVERLAYS } from '../../shared/tile-sources.js';
import { campDisplayName } from '../../shared/trail-logic.js';
import * as fmt from '../../shared/format.js';

const api = window.backroads;

async function boot() {
  document.body.classList.add(`platform-${api.platform}`);
  const [{ trails, camps, corridors, meta }, user] = await Promise.all([api.loadData(), api.user.get()]);
  update({
    trails,
    trailById: new Map(trails.map((t) => [t.id, t])),
    camps,
    campById: new Map(camps.map((c) => [c.id, c])),
    corridors,
    meta,
  });
  setUser(user);

  $('#data-summary').textContent = `${trails.length.toLocaleString('en-US')} trails · ${camps.filter((c) => c.type === 'dispersed').length.toLocaleString('en-US')} dispersed camps`;

  mapView.initMap();
  initSidebar();
  initDetail();
  initLayersPanel();
  initLegend();
  initTheme();
  dialogs.initWaypointDialog();
  dialogs.initGotoDialog(onGoto);
  dialogs.initOfflineDialog();
  dialogs.initSettingsDialog();
  dialogs.initInfoDialog();
  wireActions();
  wireControls();
  wireMenu();

  api.user.onChanged((u) => setUser(u));
  api.onToast(({ kind, message, focus }) => {
    toast(message, {
      kind,
      action: focus ? { label: 'Show', run: () => (focus.track ? selectTrack(focus.track) : selectWaypoint(focus.waypoint, { fly: true })) } : null,
    });
    if (focus) setTab('saved');
  });
}

// ---------------------------------------------------------------------------
// Selection

function selectTrail(id, { fit = false } = {}) {
  if (!state.trailById.has(id)) return;
  update({ selection: { kind: 'trail', id } });
  if (fit) requestAnimationFrame(() => mapView.fitTrail(id));
}

function selectCamp(id, { fly = false } = {}) {
  const c = state.campById.get(id);
  if (!c) return;
  update({ selection: { kind: 'camp', id } });
  if (fly) mapView.flyTo([c.lat, c.lon], 13);
}

function selectWaypoint(id, { fly = false } = {}) {
  const w = state.user.waypoints.find((x) => x.id === id);
  if (!w) return;
  update({ selection: { kind: 'waypoint', id } });
  if (fly) mapView.flyTo([w.lat, w.lon], 14);
}

function selectTrack(id) {
  update({ selection: { kind: 'track', id } });
  mapView.fitTrack(id);
}

function clearSelection() {
  update({ selection: null });
}

// ---------------------------------------------------------------------------
// Favorites, waypoints, tracks

async function toggleFavorite(kind, id) {
  const added = await api.user.toggleFavorite(kind, id);
  const list = state.user.favorites[kind].filter((x) => x !== id);
  if (added) list.push(id);
  update({ user: { ...state.user, favorites: { ...state.user.favorites, [kind]: list } } });
  const name = kind === 'trails' ? state.trailById.get(id)?.name : campDisplayName(state.campById.get(id) || {});
  toast(added ? `Added ${name} to Saved` : `Removed ${name} from Saved`, {
    action: added ? { label: 'View', run: () => setTab('saved') } : { label: 'Undo', run: () => toggleFavorite(kind, id) },
  });
}

async function saveWaypoint(w) {
  const saved = await api.user.upsertWaypoint(w);
  const exists = state.user.waypoints.some((x) => x.id === saved.id);
  const waypoints = exists ? state.user.waypoints.map((x) => (x.id === saved.id ? saved : x)) : [...state.user.waypoints, saved];
  update({ user: { ...state.user, waypoints } });
  return saved;
}

async function newWaypointAt(latlng, name = '', icon = 'pin') {
  const result = await dialogs.editWaypoint({ name: name || `Waypoint ${state.user.waypoints.length + 1}`, lat: latlng[0], lon: latlng[1], icon, notes: '' });
  if (!result || result.delete) return;
  const saved = await saveWaypoint(result);
  setTab('saved');
  selectWaypoint(saved.id);
  toast(`Saved waypoint “${saved.name}”`, { kind: 'success' });
}

async function editWaypoint(id) {
  const w = state.user.waypoints.find((x) => x.id === id);
  if (!w) return;
  const result = await dialogs.editWaypoint(w);
  if (!result) return;
  if (result.delete) return deleteWaypoint(id);
  await saveWaypoint(result);
}

async function deleteWaypoint(id) {
  const w = state.user.waypoints.find((x) => x.id === id);
  if (!w) return;
  await api.user.deleteWaypoint(id);
  update({
    user: { ...state.user, waypoints: state.user.waypoints.filter((x) => x.id !== id) },
    selection: state.selection?.kind === 'waypoint' && state.selection.id === id ? null : state.selection,
  });
  toast(`Deleted “${w.name}”`, { action: { label: 'Undo', run: () => saveWaypoint(w) } });
}

async function toggleTrack(id) {
  const t = state.user.tracks.find((x) => x.id === id);
  if (!t) return;
  const updated = await api.user.updateTrack(id, { visible: !t.visible });
  update({ user: { ...state.user, tracks: state.user.tracks.map((x) => (x.id === id ? updated : x)) } });
}

async function deleteTrack(id) {
  const t = state.user.tracks.find((x) => x.id === id);
  if (!t) return;
  await api.user.deleteTrack(id);
  update({
    user: { ...state.user, tracks: state.user.tracks.filter((x) => x.id !== id) },
    selection: state.selection?.kind === 'track' && state.selection.id === id ? null : state.selection,
  });
  toast(`Deleted track “${t.name}”`);
}

// ---------------------------------------------------------------------------
// GPX export

function trailGpx(t) {
  return {
    name: t.name,
    tracks: [{ name: t.name, desc: t.description || '', points: t.path.map(([lat, lon]) => [lat, lon]) }],
    waypoints: [
      { name: `${t.name} — start`, lat: t.path[0][0], lon: t.path[0][1], ele: t.elevation.start, sym: 'Trailhead' },
      { name: `${t.name} — end`, lat: t.path.at(-1)[0], lon: t.path.at(-1)[1], ele: t.elevation.end, sym: 'Flag, Red' },
    ],
  };
}

function exportTrail(id) {
  const t = state.trailById.get(id ?? (state.selection?.kind === 'trail' ? state.selection.id : null));
  if (!t) return toast('Select a trail to export first');
  api.gpx.export(trailGpx(t));
}

function exportTrack(id) {
  const t = state.user.tracks.find((x) => x.id === id);
  if (!t) return;
  api.gpx.export({ name: t.name, tracks: [{ name: t.name, points: t.points }] });
}

function exportSaved() {
  const { waypoints, favorites, tracks } = state.user;
  const favTrails = favorites.trails.map((id) => state.trailById.get(id)).filter(Boolean);
  const favCamps = favorites.camps.map((id) => state.campById.get(id)).filter(Boolean);
  api.gpx.export({
    name: 'Backroads Colorado — saved places',
    waypoints: [
      ...waypoints.map((w) => ({ name: w.name, desc: w.notes, lat: w.lat, lon: w.lon, ele: w.ele, sym: w.icon === 'camp' ? 'Campground' : 'Flag, Blue' })),
      ...favCamps.map((c) => ({ name: campDisplayName(c), desc: `${c.type} camp site`, lat: c.lat, lon: c.lon, ele: c.elevation, sym: 'Campground' })),
    ],
    tracks: [
      ...favTrails.map((t) => ({ name: t.name, desc: t.description || '', points: t.path })),
      ...tracks.map((t) => ({ name: t.name, points: t.points })),
    ],
  });
}

// ---------------------------------------------------------------------------
// Wiring

function wireActions() {
  mapView.onMapAction('selectTrail', selectTrail);
  mapView.onMapAction('selectCamp', selectCamp);
  mapView.onMapAction('selectWaypoint', selectWaypoint);
  mapView.onMapAction('selectTrack', selectTrack);
  mapView.onMapAction('newWaypointAt', (ll) => newWaypointAt(ll));

  onSidebarAction('selectTrail', selectTrail);
  onSidebarAction('selectCamp', selectCamp);
  onSidebarAction('selectWaypoint', selectWaypoint);
  onSidebarAction('selectTrack', selectTrack);
  onSidebarAction('toggleFavorite', toggleFavorite);
  onSidebarAction('editWaypoint', editWaypoint);
  onSidebarAction('deleteWaypoint', deleteWaypoint);
  onSidebarAction('newWaypoint', () => { mapView.startPlacingWaypoint(); });
  onSidebarAction('toggleTrack', toggleTrack);
  onSidebarAction('deleteTrack', deleteTrack);
  onSidebarAction('exportSaved', exportSaved);
  onSidebarAction('importGpx', () => api.gpx.import());

  onDetailAction('close', clearSelection);
  onDetailAction('toggleFavorite', toggleFavorite);
  onDetailAction('selectTrail', selectTrail);
  onDetailAction('selectCamp', selectCamp);
  onDetailAction('fitTrail', (id) => mapView.fitTrail(id));
  onDetailAction('exportTrail', exportTrail);
  onDetailAction('editWaypoint', editWaypoint);
  onDetailAction('deleteWaypoint', deleteWaypoint);
  onDetailAction('newWaypointAt', newWaypointAt);
  onDetailAction('fly', (ll, z) => mapView.flyTo(ll, z));
  onDetailAction('fitTrack', (id) => mapView.fitTrack(id));
  onDetailAction('exportTrack', exportTrack);
  onDetailAction('deleteTrack', deleteTrack);
}

function wireControls() {
  $('#zoom-in').addEventListener('click', mapView.zoomIn);
  $('#zoom-out').addEventListener('click', mapView.zoomOut);
  $('#locate-btn').addEventListener('click', () => mapView.locate().catch((err) => toast(err.message, { kind: 'error' })));
  $('#measure-btn').addEventListener('click', () => (mapView.isMeasuring() ? mapView.stopMeasure() : mapView.startMeasure()));
  $('#measure-clear').addEventListener('click', mapView.clearMeasure);
  $('#measure-done').addEventListener('click', mapView.cancelModes);
  $('#offline-btn').addEventListener('click', dialogs.openOffline);

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.querySelector('dialog[open]');
    if (e.key === 'Escape') {
      if (!$('#layers-panel').hidden) closeLayers();
      mapView.cancelModes();
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'm' || e.key === 'M') mapView.isMeasuring() ? mapView.stopMeasure() : mapView.startMeasure();
    if (e.key === '/') { e.preventDefault(); focusSearch(); }
  });

  // Leaflet needs to know when the map container changes size.
  new ResizeObserver(() => mapView.invalidate()).observe($('.map-wrap'));
}

function closeLayers() {
  $('#layers-panel').hidden = true;
  $('#layers-btn').setAttribute('aria-expanded', 'false');
}

function initLayersPanel() {
  const btn = $('#layers-btn');
  const panel = $('#layers-panel');
  btn.addEventListener('click', () => {
    const open = panel.hidden;
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !btn.contains(e.target)) closeLayers();
  });

  // Base map thumbnails use a tile over Ouray from each source (via the cache).
  const grid = $('#basemap-options');
  const renderBase = () => {
    const current = mapView.currentBasemap();
    grid.replaceChildren(...BASEMAPS.map((key) => h('button', {
      type: 'button', class: 'basemap-option', 'aria-pressed': String(key === current),
      onclick: () => mapView.setBasemap(key),
    }, h('span', { class: 'thumb', style: { backgroundImage: `url("tiles://${key}/11/416/791")` } }), TILE_SOURCES[key].label)));
  };
  renderBase();
  document.addEventListener('basemap-changed', renderBase);

  const opts = $('#overlay-options');
  const renderOverlays = () => {
    const ov = state.user.settings.overlays || {};
    opts.replaceChildren(
      h('label', {}, h('input', { type: 'checkbox', checked: ov.trails !== false, onchange: (e) => mapView.setTrailsVisible(e.target.checked) }), 'Trails & routes'),
      h('label', {}, h('input', { type: 'checkbox', checked: ov.camps !== false, onchange: (e) => mapView.setCampsVisible(e.target.checked) }), 'Camp sites'),
      h('label', {}, h('input', { type: 'checkbox', checked: ov.corridors !== false, onchange: (e) => mapView.setCorridorsVisible(e.target.checked) }), 'Roadside camping', h('span', { class: 'hint' }, 'zoom 9+')),
      ...OVERLAYS.map((key) => h('label', {},
        h('input', { type: 'checkbox', checked: mapView.overlayOn(key), onchange: (e) => mapView.setOverlay(key, e.target.checked) }),
        TILE_SOURCES[key].label,
        TILE_SOURCES[key].minZoom ? h('span', { class: 'hint' }, `zoom ${TILE_SOURCES[key].minZoom}+`) : null)),
    );
  };
  $('#layers-key-link').addEventListener('click', () => { closeLayers(); setLegendOpen(true); });
  renderOverlays();
  document.addEventListener('overlays-changed', renderOverlays);

  // Apply the camps/trails visibility the user last chose.
  const ov = state.user.settings.overlays || {};
  if (ov.camps === false) mapView.setCampsVisible(false);
  if (ov.trails === false) mapView.setTrailsVisible(false);
  if (ov.corridors === false) mapView.setCorridorsVisible(false);
}

function onGoto(coords, drop) {
  mapView.flyTo(coords, 14);
  if (drop) newWaypointAt(coords, fmt.coords(coords, coordFormat()));
}

function wireMenu() {
  const commands = {
    'new-waypoint': () => { const c = mapView.getMap().getCenter(); newWaypointAt([c.lat, c.lng]); },
    'export-waypoints': exportSaved,
    'export-trail': () => exportTrail(),
    offline: dialogs.openOffline,
    'focus-search': focusSearch,
    goto: dialogs.openGoto,
    'tab-trails': () => setTab('trails'),
    'tab-camps': () => setTab('camps'),
    'tab-saved': () => setTab('saved'),
    'toggle-sidebar': () => { $('#app').classList.toggle('sidebar-collapsed'); mapView.invalidate(); },
    'toggle-filters': () => toggleFilters(),
    'toggle-legend': toggleLegend,
    'toggle-public-lands': () => mapView.setOverlay('publicLands', !mapView.overlayOn('publicLands')),
    'toggle-mvum': () => mapView.setOverlay('mvum', !mapView.overlayOn('mvum')),
    'zoom-in': mapView.zoomIn,
    'zoom-out': mapView.zoomOut,
    'zoom-colorado': mapView.zoomColorado,
    settings: dialogs.openSettings,
    shortcuts: dialogs.openShortcuts,
    'about-data': dialogs.openAboutData,
  };
  api.onMenu((cmd) => {
    if (cmd.startsWith('basemap:')) return mapView.setBasemap(cmd.slice(8));
    commands[cmd]?.();
  });
}

boot().catch((err) => {
  console.error(err);
  document.body.replaceChildren(h('div', { style: { padding: '40px', font: '14px system-ui' } },
    h('h2', {}, 'Backroads Colorado couldn’t start'),
    h('p', {}, err.message)));
});

