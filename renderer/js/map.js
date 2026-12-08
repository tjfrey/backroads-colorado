// Map view: Leaflet setup, base layers/overlays, trails, camps, waypoints,
// imported tracks, measuring and the right-click menu.

/* global L */
import { state, subscribe, update, units, coordFormat, saveSettings } from './state.js';
import { h, debounce, copyText } from './dom.js';
import { TILE_SOURCES, BASEMAPS, OVERLAYS } from '../../shared/tile-sources.js';
import { DIFFICULTY, CAMP_TYPES, CORRIDOR_STYLES, campDisplayName, waypointGlyph } from '../../shared/trail-logic.js';
import { lineLength, formatLatLon } from '../../shared/geo.js';
import * as fmt from '../../shared/format.js';

export const COLORADO_BOUNDS = [[36.99, -109.06], [41.0, -102.04]];

let map;
let baseLayer;
const overlayLayers = {};
let trailRenderer;
let trailLayer;          // L.LayerGroup of polylines (all trails)
let corridorLayer;       // roadside dispersed-camping dotted lines
const corridorLines = []; // { corridor, casing, line, shown }
const trailLines = new Map(); // id -> { casing, line, spurs }
let highlight;           // L.LayerGroup for the selected trail
let campLayer;
let waypointLayer;
let trackLayer;
let profileCursor;
let locationMarker;
let measure = null;
let placeMode = null;

const handlers = {
  selectTrail: () => {},
  selectCamp: () => {},
  selectWaypoint: () => {},
  selectTrack: () => {},
  newWaypointAt: () => {},
};

export function onMapAction(name, fn) {
  handlers[name] = fn;
}

export function getMap() {
  return map;
}

// ---------------------------------------------------------------------------
// Setup

export function initMap() {
  map = L.map('map', {
    zoomControl: false,
    attributionControl: true,
    preferCanvas: false,
    minZoom: 5,
    maxZoom: 18,
    maxBounds: [[33.5, -114], [44.5, -97]],
    maxBoundsViscosity: 0.8,
    worldCopyJump: false,
    zoomSnap: 0.25,
    zoomDelta: 1,
    wheelPxPerZoomLevel: 90,
  });
  map.attributionControl.setPrefix(false);
  // Bottom-left: the bottom-right corner belongs to the map key.
  L.control.scale({ position: 'bottomleft', imperial: true, metric: true }).addTo(map);

  // Corridors sit just above trail lines (default overlay pane, 400) so the
  // dots read on top of the road they describe.
  map.createPane('corridors').style.zIndex = 405;
  map.createPane('tracks').style.zIndex = 410;
  map.createPane('highlight').style.zIndex = 420;
  map.createPane('camps').style.zIndex = 610;
  map.createPane('waypoints').style.zIndex = 630;

  trailRenderer = L.canvas({ padding: 0.3, tolerance: 6 });
  trailLayer = L.layerGroup().addTo(map);
  corridorLayer = L.layerGroup().addTo(map);
  highlight = L.layerGroup().addTo(map);
  trackLayer = L.layerGroup().addTo(map);
  campLayer = L.layerGroup().addTo(map);
  waypointLayer = L.layerGroup().addTo(map);

  const settings = state.user.settings;
  setBasemap(settings.basemap || 'topo', { persist: false });
  for (const key of OVERLAYS) if (settings.overlays?.[key]) setOverlay(key, true, { persist: false });

  const last = settings.lastView;
  if (last && Array.isArray(last.center) && Number.isFinite(last.zoom)) map.setView(last.center, last.zoom);
  else map.fitBounds(COLORADO_BOUNDS, { padding: [10, 10] });

  buildTrailLines();
  buildCorridorLines();
  renderCamps();
  renderWaypoints();
  renderTracks();

  const syncView = () => {
    const b = map.getBounds();
    update({
      mapBounds: [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()],
      mapCenter: [map.getCenter().lat, map.getCenter().lng],
    });
    updateTrailStyles();
    updateCorridors();
    renderCamps();
    updateScaleText();
  };
  map.on('moveend zoomend', syncView);
  map.on('moveend', debounce(() => {
    saveSettings({ lastView: { center: [map.getCenter().lat, map.getCenter().lng], zoom: map.getZoom() } });
  }, 1200));
  syncView();

  map.on('mousemove', (e) => {
    document.getElementById('cursor-coords').textContent = formatLatLon([e.latlng.lat, e.latlng.lng], coordFormat());
  });
  map.on('mouseout', () => { document.getElementById('cursor-coords').textContent = ''; });
  map.on('contextmenu', (e) => openContextMenu(e.latlng));
  map.on('click', onMapClick);

  // Tiles failing usually means we're offline; the cache serves what it has.
  window.addEventListener('online', () => setOnline(true));
  window.addEventListener('offline', () => setOnline(false));
  setOnline(navigator.onLine);

  subscribe((changed) => {
    if (changed.has('user')) {
      renderWaypoints();
      renderTracks();
    }
    if (changed.has('selection')) {
      renderHighlight();
      renderWaypoints();
    }
    if (changed.has('hoverTrailId')) renderHover();
    if (changed.has('visibleTrailIds') || changed.has('user')) updateTrailStyles();
    if (changed.has('visibleCamps') || changed.has('selection')) renderCamps();
  });
  return map;
}

function setOnline(online) {
  update({ online });
  document.getElementById('offline-indicator').hidden = online;
}

function updateScaleText() {
  document.getElementById('scale-text').textContent = `Zoom ${map.getZoom().toFixed(1)}`;
}

function tileLayer(key) {
  const src = TILE_SOURCES[key];
  return L.tileLayer(`tiles://${key}/{z}/{x}/{y}`, {
    maxZoom: 18,
    maxNativeZoom: src.maxNativeZoom,
    minZoom: src.minZoom ?? 0,
    opacity: src.opacity ?? 1,
    attribution: src.attribution,
    crossOrigin: false,
    keepBuffer: 3,
    updateWhenIdle: false,
  });
}

export function setBasemap(key, { persist = true } = {}) {
  if (!TILE_SOURCES[key] || TILE_SOURCES[key].kind !== 'base') return;
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = tileLayer(key).addTo(map);
  baseLayer.bringToBack();
  if (persist) saveSettings({ basemap: key });
  document.dispatchEvent(new CustomEvent('basemap-changed', { detail: key }));
}

export function currentBasemap() {
  return state.user.settings.basemap || 'topo';
}

export function setOverlay(key, on, { persist = true } = {}) {
  if (on && !overlayLayers[key]) {
    overlayLayers[key] = tileLayer(key).addTo(map);
    overlayLayers[key].setZIndex(5);
  } else if (!on && overlayLayers[key]) {
    map.removeLayer(overlayLayers[key]);
    delete overlayLayers[key];
  }
  if (persist) saveSettings({ overlays: { ...state.user.settings.overlays, [key]: on } });
  document.dispatchEvent(new CustomEvent('overlays-changed'));
}

export function overlayOn(key) {
  return Boolean(overlayLayers[key]);
}

export function setCampsVisible(on) {
  if (on) campLayer.addTo(map);
  else map.removeLayer(campLayer);
  saveSettings({ overlays: { ...state.user.settings.overlays, camps: on } });
}

export function setTrailsVisible(on) {
  if (on) trailLayer.addTo(map);
  else map.removeLayer(trailLayer);
  saveSettings({ overlays: { ...state.user.settings.overlays, trails: on } });
}

export function setCorridorsVisible(on) {
  if (on) corridorLayer.addTo(map);
  else map.removeLayer(corridorLayer);
  saveSettings({ overlays: { ...state.user.settings.overlays, corridors: on } });
}

// ---------------------------------------------------------------------------
// Roadside dispersed-camping corridors

const CORRIDOR_MIN_ZOOM = 9;

function buildCorridorLines() {
  const renderer = L.canvas({ pane: 'corridors', padding: 0.3, tolerance: 6 });
  for (const c of state.corridors) {
    const s = CORRIDOR_STYLES[c.tier];
    if (!s) continue;
    const common = { renderer, pane: 'corridors', lineCap: 'round', lineJoin: 'round', bubblingMouseEvents: false };
    const casing = L.polyline(c.path, { ...common, color: s.casing, weight: s.casingWeight, opacity: s.casingOpacity, dashArray: s.dash, interactive: false });
    const line = L.polyline(c.path, { ...common, color: s.color, weight: s.weight, opacity: s.opacity, dashArray: s.dash });
    const trail = c.trailId ? state.trailById.get(c.trailId) : null;
    line.bindTooltip(() => {
      const where = trail ? trail.name : c.name;
      const land = c.land === 'blm' ? ' · BLM land' : c.land === 'usfs' ? ' · National Forest' : '';
      return `<strong>${escapeHtml(s.label)}</strong><br>${escapeHtml(where || '')}${land}`;
    }, { sticky: true, className: 'map-tip', direction: 'top', offset: [0, -6] });
    if (trail) line.on('click', () => handlers.selectTrail(trail.id, { fit: false }));
    const lats = c.path.map((p) => p[0]);
    const lons = c.path.map((p) => p[1]);
    corridorLines.push({ corridor: c, casing, line, shown: false, bbox: [Math.min(...lats), Math.min(...lons), Math.max(...lats), Math.max(...lons)] });
  }
}

function updateCorridors() {
  if (!map) return;
  const z = map.getZoom();
  const [s, w, n, e] = state.mapBounds || [-90, -180, 90, 180];
  const pad = 0.1;
  for (const entry of corridorLines) {
    const b = entry.bbox;
    const inView = !(b[2] < s - pad || b[0] > n + pad || b[3] < w - pad || b[1] > e + pad);
    const show = z >= CORRIDOR_MIN_ZOOM && inView;
    if (show !== entry.shown) {
      for (const l of [entry.casing, entry.line]) show ? corridorLayer.addLayer(l) : corridorLayer.removeLayer(l);
      entry.shown = show;
    }
  }
}

// Leaflet tooltips take HTML strings; names come from OSM and user GPX files.
function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

// ---------------------------------------------------------------------------
// Trails

function trailColor(t) {
  return DIFFICULTY[t.difficulty]?.color ?? '#555';
}

function buildTrailLines() {
  for (const t of state.trails) {
    const color = trailColor(t);
    const common = { renderer: trailRenderer, interactive: true, bubblingMouseEvents: false };
    const casing = L.polyline(t.path, { ...common, color: '#fff', weight: 6, opacity: 0.85, interactive: false });
    const line = L.polyline(t.path, { ...common, color, weight: 3, opacity: 0.95, dashArray: DIFFICULTY[t.difficulty]?.dash ?? null });
    const spurs = t.spurs.length ? L.polyline(t.spurs, { ...common, color, weight: 2, opacity: 0.6 }) : null;
    for (const l of [line, spurs].filter(Boolean)) {
      l.on('click', () => handlers.selectTrail(t.id, { fit: false }));
      l.on('mouseover', () => update({ hoverTrailId: t.id }));
      l.on('mouseout', () => { if (state.hoverTrailId === t.id) update({ hoverTrailId: null }); });
      l.bindTooltip(() => `${escapeHtml(t.name)} · ${fmt.distance(t.length, units())}`, { sticky: true, className: 'map-tip', direction: 'top', offset: [0, -6] });
    }
    trailLines.set(t.id, { casing, line, spurs, trail: t, shown: false });
  }
}

// Shows featured routes at every zoom and the long tail once zoomed in, and
// dims trails that don't match the current filters.
function updateTrailStyles() {
  if (!map) return;
  const z = map.getZoom();
  const visible = state.visibleTrailIds;
  const [s, w, n, e] = state.mapBounds || [-90, -180, 90, 180];
  const pad = 0.15;
  for (const entry of trailLines.values()) {
    const t = entry.trail;
    const matches = !visible || visible.has(t.id);
    const big = t.curated || t.length > 16000;
    const minZoom = t.curated ? 0 : big ? 8 : 9.5;
    const inView = !(t.bbox[2] < s - pad || t.bbox[0] > n + pad || t.bbox[3] < w - pad || t.bbox[1] > e + pad);
    const show = inView && z >= minZoom && (matches || z >= 10);
    if (show !== entry.shown) {
      for (const l of [entry.casing, entry.line, entry.spurs]) if (l) show ? trailLayer.addLayer(l) : trailLayer.removeLayer(l);
      entry.shown = show;
    }
    if (show) {
      const opacity = matches ? 0.95 : 0.25;
      const weight = (t.curated ? 4 : 3) + (z >= 12 ? 1 : 0);
      if (entry.line.options.opacity !== opacity || entry.line.options.weight !== weight) {
        entry.line.setStyle({ opacity, weight });
        entry.casing.setStyle({ opacity: matches ? 0.85 : 0.3, weight: weight + 3 });
        entry.spurs?.setStyle({ opacity: matches ? 0.6 : 0.2, weight: weight - 1 });
      }
    }
  }
}

function renderHover() {
  for (const entry of trailLines.values()) {
    const hovered = entry.trail.id === state.hoverTrailId;
    if (entry.hovered !== hovered) {
      entry.casing.setStyle({ color: hovered ? '#ffe066' : '#fff' });
      entry.hovered = hovered;
    }
  }
}

function renderHighlight() {
  highlight.clearLayers();
  profileCursor = null;
  const sel = state.selection;
  if (sel?.kind !== 'trail') return;
  const t = state.trailById.get(sel.id);
  if (!t) return;
  const color = trailColor(t);
  L.polyline(t.path, { pane: 'highlight', color: '#fff', weight: 11, opacity: 1, interactive: false }).addTo(highlight);
  L.polyline(t.path, { pane: 'highlight', color: '#0a64d8', weight: 8, opacity: 0.35, interactive: false }).addTo(highlight);
  L.polyline(t.path, { pane: 'highlight', color, weight: 5, opacity: 1, interactive: false, dashArray: DIFFICULTY[t.difficulty]?.dash ? '9 6' : null }).addTo(highlight);
  for (const s of t.spurs) L.polyline(s, { pane: 'highlight', color, weight: 3, opacity: 0.8, interactive: false }).addTo(highlight);
  const endIcon = (cls) => L.divIcon({ className: '', html: `<div class="trail-end ${cls}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] });
  L.marker(t.path[0], { icon: endIcon('start'), pane: 'highlight', keyboard: false, title: 'Start' }).addTo(highlight);
  L.marker(t.path[t.path.length - 1], { icon: endIcon('end'), pane: 'highlight', keyboard: false, title: 'End' }).addTo(highlight);
}

export function fitTrail(id, { animate = true } = {}) {
  const t = state.trailById.get(id);
  if (!t) return;
  const [s, w, n, e] = t.bbox;
  const detailOpen = !document.getElementById('detail').hidden;
  map.fitBounds([[s, w], [n, e]], {
    paddingTopLeft: [detailOpen ? 470 : 40, 50],
    paddingBottomRight: [70, detailOpen ? 60 : 50],
    maxZoom: 15,
    animate,
  });
}

export function flyTo(latlng, zoom = 14) {
  map.flyTo(latlng, Math.max(map.getZoom(), zoom), { duration: 0.6 });
}

// Moves the profile cursor along the selected trail (from the elevation chart).
export function showProfilePoint(latlng) {
  if (!latlng) {
    if (profileCursor) highlight.removeLayer(profileCursor);
    profileCursor = null;
    return;
  }
  if (!profileCursor) {
    profileCursor = L.marker(latlng, {
      icon: L.divIcon({ className: '', html: '<div class="profile-cursor"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }),
      pane: 'highlight', interactive: false, keyboard: false,
    }).addTo(highlight);
  } else profileCursor.setLatLng(latlng);
}

// ---------------------------------------------------------------------------
// Camps (simple grid clustering — fast enough for a few thousand points)

const CAMP_GLYPH = {
  dispersed: '<svg viewBox="0 0 20 20"><path d="M10 2.5 11 4l-.8.9L18 17h-3.2L10 9.5 5.2 17H2L9.8 4.9 9 4zM10 12.2 12.8 17H7.2z" fill="currentColor"/></svg>',
  backcountry: '<svg viewBox="0 0 20 20"><path d="M8 2h4v2h1.5A2.5 2.5 0 0 1 16 6.5V17a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6.5A2.5 2.5 0 0 1 6.5 4H8zm1.5 0v2h1V2zM6 10v3h8v-3z" fill="currentColor"/></svg>',
  developed: '<svg viewBox="0 0 20 20"><path d="M10 2 18 9h-2v9H4V9H2zm-2 9v7h4v-7z" fill="currentColor"/></svg>',
};

export function campGlyph(type) {
  return CAMP_GLYPH[type] || CAMP_GLYPH.dispersed;
}

export function visibleCamps() {
  return state.visibleCamps || state.camps;
}

function renderCamps() {
  if (!map || !state.user) return;
  campLayer.clearLayers();
  const z = map.getZoom();
  const bounds = map.getBounds().pad(0.2);
  const camps = visibleCamps().filter((c) => bounds.contains([c.lat, c.lon]));
  const selectedId = state.selection?.kind === 'camp' ? state.selection.id : null;

  if (z >= 11.5 || camps.length < 150) {
    for (const c of camps) campLayer.addLayer(campMarker(c, c.id === selectedId));
    return;
  }
  // Cluster into screen cells — coarser when zoomed out so camps don't
  // drown out the trail lines.
  const cell = z < 8 ? 110 : z < 10 ? 85 : 70;
  const cells = new Map();
  for (const c of camps) {
    const p = map.project([c.lat, c.lon], z);
    const key = `${Math.floor(p.x / cell)}:${Math.floor(p.y / cell)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(c);
  }
  for (const group of cells.values()) {
    if (group.length === 1 || group.some((c) => c.id === selectedId)) {
      for (const c of group) campLayer.addLayer(campMarker(c, c.id === selectedId));
      continue;
    }
    const lat = group.reduce((s, c) => s + c.lat, 0) / group.length;
    const lon = group.reduce((s, c) => s + c.lon, 0) / group.length;
    const size = z < 9 ? (group.length < 25 ? 22 : group.length < 100 ? 26 : 30) : group.length < 10 ? 26 : group.length < 50 ? 30 : 36;
    const dispersed = group.filter((c) => c.type === 'dispersed').length;
    const color = dispersed / group.length >= 0.5 ? CAMP_TYPES.dispersed.color : group.every((c) => c.type === 'developed') ? CAMP_TYPES.developed.color : CAMP_TYPES.backcountry.color;
    const m = L.marker([lat, lon], {
      pane: 'camps',
      icon: L.divIcon({
        className: '',
        html: `<div class="camp-cluster" style="width:${size}px;height:${size}px;background:${color}">${group.length}</div>`,
        iconSize: [size, size], iconAnchor: [size / 2, size / 2],
      }),
      title: `${group.length} camp sites (${dispersed} dispersed)`,
      keyboard: false,
    });
    m.on('click', () => {
      const lats = group.map((c) => c.lat);
      const lons = group.map((c) => c.lon);
      map.fitBounds([[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]], { padding: [60, 60], maxZoom: 13 });
    });
    campLayer.addLayer(m);
  }
}

function campMarker(c, selected) {
  const color = CAMP_TYPES[c.type]?.color ?? '#888';
  const size = selected ? 30 : 22;
  const m = L.marker([c.lat, c.lon], {
    pane: 'camps',
    icon: L.divIcon({
      className: '',
      html: `<div class="camp-marker" style="background:${color};width:${size}px;height:${size}px;${selected ? 'box-shadow:0 0 0 3px #0a64d8,0 2px 6px rgba(0,0,0,.5)' : ''}">${CAMP_GLYPH[c.type] || ''}</div>`,
      iconSize: [size, size], iconAnchor: [size / 2, size / 2],
    }),
    title: campDisplayName(c),
    riseOnHover: true,
    zIndexOffset: selected ? 1000 : 0,
  });
  m.on('click', () => handlers.selectCamp(c.id));
  return m;
}

// ---------------------------------------------------------------------------
// Waypoints & tracks

export function pinHtml(color, glyph) {
  return `<div class="wp-marker"><svg class="pin" viewBox="0 0 28 36"><path d="M14 1C7 1 1.5 6.4 1.5 13.2 1.5 22.5 14 35 14 35s12.5-12.5 12.5-21.8C26.5 6.4 21 1 14 1Z" fill="${color}" stroke="#fff" stroke-width="2"/></svg><div class="glyph">${glyph}</div></div>`;
}

function renderWaypoints() {
  if (!waypointLayer) return;
  waypointLayer.clearLayers();
  const selected = state.selection?.kind === 'waypoint' ? state.selection.id : null;
  for (const w of state.user.waypoints) {
    // Colors are validated hex in the store; glyphs come from a fixed table.
    const color = /^#[0-9a-f]{6}$/i.test(w.color) ? w.color : '#e8590c';
    const m = L.marker([w.lat, w.lon], {
      pane: 'waypoints',
      draggable: true,
      icon: L.divIcon({ className: w.id === selected ? 'selected' : '', html: pinHtml(color, waypointGlyph(w.icon)), iconSize: [28, 36], iconAnchor: [14, 35] }),
      title: w.name,
      zIndexOffset: w.id === selected ? 1000 : 0,
    });
    m.on('click', () => handlers.selectWaypoint(w.id));
    m.on('dragend', async () => {
      const ll = m.getLatLng();
      const saved = await window.backroads.user.upsertWaypoint({ ...w, lat: ll.lat, lon: ll.lng });
      const waypoints = state.user.waypoints.map((x) => (x.id === saved.id ? saved : x));
      update({ user: { ...state.user, waypoints } });
    });
    waypointLayer.addLayer(m);
  }
}

function renderTracks() {
  if (!trackLayer) return;
  trackLayer.clearLayers();
  for (const t of state.user.tracks) {
    if (!t.visible) continue;
    const latlngs = t.points.map((p) => [p[0], p[1]]);
    L.polyline(latlngs, { pane: 'tracks', color: '#fff', weight: 7, opacity: 0.8, interactive: false }).addTo(trackLayer);
    const line = L.polyline(latlngs, { pane: 'tracks', color: t.color, weight: 4, opacity: 1 }).addTo(trackLayer);
    line.on('click', () => handlers.selectTrack(t.id));
    line.bindTooltip(`${escapeHtml(t.name)} · ${fmt.distance(lineLength(latlngs), units())}`, { sticky: true, className: 'map-tip' });
  }
}

export function fitTrack(id) {
  const t = state.user.tracks.find((x) => x.id === id);
  if (!t) return;
  map.fitBounds(L.latLngBounds(t.points.map((p) => [p[0], p[1]])), { padding: [60, 60], maxZoom: 15 });
}

// ---------------------------------------------------------------------------
// Context menu, placing waypoints, measuring, locating

function openContextMenu(latlng) {
  const coords = formatLatLon([latlng.lat, latlng.lng], coordFormat());
  const close = () => map.closePopup();
  const item = (label, fn) => h('button', { type: 'button', onclick: () => { close(); fn(); } }, label);
  const menu = h('div', { class: 'ctx-menu' },
    h('div', { class: 'coords' }, coords),
    item('Drop waypoint here', () => handlers.newWaypointAt([latlng.lat, latlng.lng])),
    item('Measure from here', () => startMeasure([latlng.lat, latlng.lng])),
    item('Copy coordinates', () => copyText(formatLatLon([latlng.lat, latlng.lng], coordFormat()))),
    item('Center map here', () => map.panTo(latlng)),
  );
  L.popup({ closeButton: false, offset: [0, 0], autoPan: true, className: 'ctx-popup' }).setLatLng(latlng).setContent(menu).openOn(map);
}

export function startPlacingWaypoint() {
  placeMode = true;
  map.getContainer().classList.add('placing');
  document.getElementById('measure-readout').hidden = false;
  document.getElementById('measure-text').textContent = 'Click the map to place a waypoint';
  document.getElementById('measure-clear').hidden = true;
}

function stopPlacing() {
  placeMode = null;
  map.getContainer().classList.remove('placing');
  document.getElementById('measure-readout').hidden = true;
  document.getElementById('measure-clear').hidden = false;
}

function onMapClick(e) {
  if (placeMode) {
    stopPlacing();
    handlers.newWaypointAt([e.latlng.lat, e.latlng.lng]);
    return;
  }
  if (measure) {
    addMeasurePoint([e.latlng.lat, e.latlng.lng]);
  }
}

export function startMeasure(first) {
  if (placeMode) stopPlacing();
  stopMeasure();
  measure = { points: [], layer: L.layerGroup().addTo(map) };
  map.getContainer().classList.add('measuring');
  document.getElementById('measure-readout').hidden = false;
  document.getElementById('measure-btn').setAttribute('aria-pressed', 'true');
  updateMeasureText();
  if (first) addMeasurePoint(first);
}

export function stopMeasure() {
  if (!measure) return;
  map.removeLayer(measure.layer);
  measure = null;
  map.getContainer().classList.remove('measuring');
  document.getElementById('measure-readout').hidden = true;
  document.getElementById('measure-btn').setAttribute('aria-pressed', 'false');
}

export function clearMeasure() {
  if (!measure) return;
  measure.points = [];
  measure.layer.clearLayers();
  updateMeasureText();
}

export function isMeasuring() {
  return Boolean(measure);
}

export function cancelModes() {
  if (placeMode) stopPlacing();
  stopMeasure();
}

function addMeasurePoint(p) {
  measure.points.push(p);
  measure.layer.clearLayers();
  L.polyline(measure.points, { color: '#fff', weight: 6, opacity: 0.9, interactive: false }).addTo(measure.layer);
  L.polyline(measure.points, { color: '#e8590c', weight: 3, dashArray: '6 5', interactive: false }).addTo(measure.layer);
  for (const pt of measure.points) {
    L.marker(pt, { icon: L.divIcon({ className: '', html: '<div class="measure-vertex"></div>', iconSize: [10, 10], iconAnchor: [5, 5] }), interactive: false }).addTo(measure.layer);
  }
  updateMeasureText();
}

function updateMeasureText() {
  const el = document.getElementById('measure-text');
  if (!measure.points.length) el.textContent = 'Click the map to measure';
  else if (measure.points.length === 1) el.textContent = 'Click to add points';
  else el.textContent = `Distance: ${fmt.distance(lineLength(measure.points), units(), 2)} (${measure.points.length - 1} segment${measure.points.length > 2 ? 's' : ''})`;
}

export function locate() {
  const btn = document.getElementById('locate-btn');
  if (!navigator.geolocation) return Promise.reject(new Error('Location is not available'));
  btn.classList.add('busy');
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        btn.classList.remove('busy');
        const ll = [pos.coords.latitude, pos.coords.longitude];
        if (!locationMarker) {
          locationMarker = L.marker(ll, {
            icon: L.divIcon({ className: '', html: '<div class="location-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }),
            interactive: false, keyboard: false, zIndexOffset: 2000,
          }).addTo(map);
        } else locationMarker.setLatLng(ll);
        flyTo(ll, 12);
        resolve(ll);
      },
      (err) => {
        btn.classList.remove('busy');
        reject(new Error(err.code === 1 ? 'Location permission was denied. Enable it in System Settings → Privacy & Security → Location Services.' : 'Could not determine your location'));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  });
}

export function zoomIn() { map.zoomIn(); }
export function zoomOut() { map.zoomOut(); }
export function zoomColorado() { map.fitBounds(COLORADO_BOUNDS, { padding: [10, 10] }); }
export function invalidate() { map?.invalidateSize(); }

export { BASEMAPS, OVERLAYS };
