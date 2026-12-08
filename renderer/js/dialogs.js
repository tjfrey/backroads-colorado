// Modal sheets: waypoint editor, go-to-coordinates, offline download,
// settings, data attribution and keyboard shortcuts.

import { state, update, units, saveSettings } from './state.js';
import { h, $, $$, toast } from './dom.js';
import { parseLatLon, countTilesInBounds } from '../../shared/geo.js';
import { VEHICLES, WAYPOINT_ICONS } from '../../shared/trail-logic.js';
import { TILE_SOURCES } from '../../shared/tile-sources.js';
import { getMap, currentBasemap, overlayOn } from './map.js';
import { setTheme } from './theme.js';

const WP_COLORS = ['#e8590c', '#d6336c', '#7048e8', '#1c7ed6', '#0ca678', '#2b8a3e', '#f59f00', '#495057'];

function wireClose(dialog) {
  for (const btn of $$('[data-close]', dialog)) btn.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
}

// ---------------------------------------------------------------------------
// Waypoint editor

let wpResolve = null;
let wpEditing = null;

export function initWaypointDialog() {
  const dialog = $('#waypoint-dialog');
  const form = $('#waypoint-form');
  const icons = $('#wp-icons');
  for (const [key, { glyph, label }] of Object.entries(WAYPOINT_ICONS)) {
    icons.append(h('button', { type: 'button', 'aria-pressed': 'false', title: label, 'aria-label': label, dataset: { icon: key }, onclick: () => pickIcon(key) }, glyph));
  }
  const colors = $('#wp-colors');
  for (const c of WP_COLORS) {
    colors.append(h('button', { type: 'button', 'aria-pressed': 'false', 'aria-label': `Color ${c}`, dataset: { color: c }, style: { background: c }, onclick: () => pickColor(c) }));
  }
  $('#wp-cancel').addEventListener('click', () => dialog.close());
  $('#wp-delete').addEventListener('click', () => {
    dialog.close();
    if (wpResolve) wpResolve({ delete: true, id: wpEditing.id });
    wpResolve = null;
  });
  form.addEventListener('submit', (e) => {
    const lat = Number(form.elements.lat.value.trim());
    const lon = Number(form.elements.lon.value.trim());
    let coords = Number.isFinite(lat) && Number.isFinite(lon) && form.elements.lat.value.trim() && form.elements.lon.value.trim() ? [lat, lon] : null;
    if (!coords) coords = parseLatLon(`${form.elements.lat.value} ${form.elements.lon.value}`);
    if (!coords || Math.abs(coords[0]) > 90 || Math.abs(coords[1]) > 180) {
      e.preventDefault();
      $('#waypoint-error').textContent = 'Enter a valid latitude (−90 to 90) and longitude (−180 to 180).';
      $('#waypoint-error').hidden = false;
      return;
    }
    const result = {
      ...wpEditing,
      name: form.elements.name.value.trim() || 'Waypoint',
      notes: form.elements.notes.value,
      lat: coords[0],
      lon: coords[1],
      icon: $('#wp-icons [aria-pressed="true"]')?.dataset.icon || 'pin',
      color: $('#wp-colors [aria-pressed="true"]')?.dataset.color || WP_COLORS[0],
    };
    if (wpResolve) wpResolve(result);
    wpResolve = null;
  });
  dialog.addEventListener('close', () => {
    if (wpResolve) wpResolve(null);
    wpResolve = null;
  });
  wireClose(dialog);
}

function pickIcon(key) {
  for (const b of $$('#wp-icons button')) b.setAttribute('aria-pressed', String(b.dataset.icon === key));
}
function pickColor(c) {
  for (const b of $$('#wp-colors button')) b.setAttribute('aria-pressed', String(b.dataset.color === c));
}

// Opens the editor; resolves with the edited waypoint, {delete:true}, or null.
export function editWaypoint(initial) {
  const dialog = $('#waypoint-dialog');
  const form = $('#waypoint-form');
  wpEditing = { ...initial };
  $('#waypoint-dialog-title').textContent = initial.id ? 'Edit waypoint' : 'New waypoint';
  form.elements.name.value = initial.name || '';
  form.elements.lat.value = initial.lat?.toFixed(6) ?? '';
  form.elements.lon.value = initial.lon?.toFixed(6) ?? '';
  form.elements.notes.value = initial.notes || '';
  pickIcon(initial.icon || 'pin');
  pickColor(initial.color || WP_COLORS[0]);
  $('#wp-delete').hidden = !initial.id;
  $('#waypoint-error').hidden = true;
  dialog.showModal();
  form.elements.name.focus();
  form.elements.name.select();
  return new Promise((resolve) => { wpResolve = resolve; });
}

// ---------------------------------------------------------------------------
// Go to coordinates

export function initGotoDialog(onGo) {
  const dialog = $('#goto-dialog');
  const form = $('#goto-form');
  form.addEventListener('submit', (e) => {
    const coords = parseLatLon(form.elements.coords.value);
    if (!coords) {
      e.preventDefault();
      $('#goto-error').textContent = 'Couldn’t read those coordinates. Try “39.05, -106.38” or “37°54′N 107°43′W”.';
      $('#goto-error').hidden = false;
      return;
    }
    onGo(coords, form.elements.drop.checked);
  });
  wireClose(dialog);
}

export function openGoto() {
  const dialog = $('#goto-dialog');
  $('#goto-error').hidden = true;
  dialog.showModal();
  $('#goto-form').elements.coords.select();
}

// ---------------------------------------------------------------------------
// Offline download

let downloadId = null;

export function initOfflineDialog() {
  const dialog = $('#offline-dialog');
  const form = $('#offline-form');
  const zoomSel = $('#offline-zoom');
  for (const [z, label] of [[12, 'Overview (zoom 12)'], [13, 'Standard (zoom 13)'], [14, 'Detailed (zoom 14)'], [15, 'Very detailed (zoom 15)'], [16, 'Maximum (zoom 16)']]) {
    zoomSel.append(h('option', { value: z }, label));
  }
  zoomSel.value = '14';
  zoomSel.addEventListener('change', updateEstimate);
  form.addEventListener('change', updateEstimate);

  $('#offline-cancel').addEventListener('click', async () => {
    if (downloadId) await window.backroads.tiles.cancel(downloadId);
    dialog.close();
  });
  $('#offline-clear').addEventListener('click', async () => {
    await window.backroads.tiles.clear();
    toast('Offline map cache cleared');
    refreshCacheStats();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (downloadId) return;
    const sources = $$('#offline-layers input:checked').map((i) => i.value);
    if (!sources.length) return;
    const map = getMap();
    const b = map.getBounds();
    const opts = { bounds: [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()], minZoom: Math.max(6, Math.floor(map.getZoom()) - 2), maxZoom: Number(zoomSel.value), sources };
    const total = estimate(opts);
    if (total > 40000) {
      $('#offline-estimate').textContent = `That's ${total.toLocaleString('en-US')} tiles — zoom in or choose a lower detail level (limit 40,000).`;
      return;
    }
    downloadId = `dl-${Date.now()}`;
    const prog = $('#offline-progress');
    prog.hidden = false;
    $('#offline-start').disabled = true;
    $('#offline-cancel').textContent = 'Cancel';
    const off = window.backroads.tiles.onProgress((id, p) => {
      if (id !== downloadId) return;
      prog.querySelector('.bar').style.setProperty('--p', `${(p.done / Math.max(1, p.total)) * 100}%`);
      prog.querySelector('span').textContent = `${p.done.toLocaleString('en-US')} of ${p.total.toLocaleString('en-US')} tiles${p.failed ? ` · ${p.failed} failed` : ''}`;
    });
    try {
      const res = await window.backroads.tiles.download(downloadId, opts);
      if (res.cancelled) toast('Download cancelled');
      else if (res.failed) toast(`Saved ${res.done - res.failed} tiles; ${res.failed} couldn't be downloaded`, { kind: res.failed === res.total ? 'error' : 'info' });
      else toast(`Saved ${res.done.toLocaleString('en-US')} tiles for offline use`, { kind: 'success' });
    } catch (err) {
      toast(`Download failed: ${err.message}`, { kind: 'error' });
    } finally {
      off();
      downloadId = null;
      $('#offline-start').disabled = false;
      $('#offline-cancel').textContent = 'Close';
      refreshCacheStats();
    }
  });
}

function estimate({ bounds, minZoom, maxZoom, sources }) {
  return sources.reduce((sum, s) => {
    const def = TILE_SOURCES[s];
    return sum + countTilesInBounds(bounds, Math.max(minZoom, def.minZoom ?? 0), Math.min(maxZoom, def.maxNativeZoom));
  }, 0);
}

function updateEstimate() {
  const map = getMap();
  const b = map.getBounds();
  const sources = $$('#offline-layers input:checked').map((i) => i.value);
  const n = estimate({ bounds: [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()], minZoom: Math.max(6, Math.floor(map.getZoom()) - 2), maxZoom: Number($('#offline-zoom').value), sources });
  // ~25 KB per tile is typical for topo JPEGs.
  const mb = (n * 25) / 1024;
  $('#offline-estimate').textContent = sources.length
    ? `About ${n.toLocaleString('en-US')} tiles (~${mb < 1 ? '<1' : Math.round(mb)} MB).${n > 40000 ? ' That’s over the 40,000 tile limit — zoom in first.' : ''}`
    : 'Choose at least one layer.';
  $('#offline-start').disabled = !sources.length || n > 40000 || Boolean(downloadId);
}

async function refreshCacheStats() {
  const s = await window.backroads.tiles.stats();
  $('#offline-cache').textContent = `Offline cache: ${s.files.toLocaleString('en-US')} tiles, ${(s.bytes / 1048576).toFixed(1)} MB`;
}

export function openOffline() {
  const dialog = $('#offline-dialog');
  const layers = $('#offline-layers');
  layers.replaceChildren();
  const base = currentBasemap();
  for (const [key, src] of Object.entries(TILE_SOURCES)) {
    const checked = key === base || (src.kind === 'overlay' && overlayOn(key));
    layers.append(h('label', {}, h('input', { type: 'checkbox', value: key, checked }), `${src.label}${src.kind === 'overlay' ? ' (overlay)' : ''}`));
  }
  $('#offline-progress').hidden = !downloadId;
  updateEstimate();
  refreshCacheStats();
  dialog.showModal();
}

// ---------------------------------------------------------------------------
// Settings

export function initSettingsDialog() {
  const dialog = $('#settings-dialog');
  const form = $('#settings-form');
  const sel = $('#settings-vehicle');
  for (const [k, v] of Object.entries(VEHICLES)) sel.append(h('option', { value: k }, v.label));
  form.addEventListener('change', async (e) => {
    // Appearance is applied app-wide by the main process, not a plain setting.
    if (e.target.name === 'theme') return setTheme(e.target.value);
    await saveSettings({
      units: form.elements.units.value,
      coordFormat: form.elements.coordFormat.value,
      vehicle: form.elements.vehicle.value || null,
    });
    // Units/vehicle change every rendered label — trigger a full refresh.
    update({ filters: { ...state.filters } });
  });
  wireClose(dialog);
}

export function openSettings() {
  const form = $('#settings-form');
  const s = state.user.settings;
  form.elements.units.value = s.units || 'imperial';
  form.elements.coordFormat.value = s.coordFormat || 'dd';
  form.elements.vehicle.value = s.vehicle || '';
  form.elements.theme.value = s.theme || 'system';
  $('#settings-dialog').showModal();
}

// ---------------------------------------------------------------------------
// Info sheets

export function initInfoDialog() {
  wireClose($('#info-dialog'));
}

export function openAboutData() {
  const m = state.meta;
  const c = m?.counts || {};
  $('#info-content').replaceChildren(
    h('h2', {}, 'Data sources & attribution'),
    h('p', {}, `This build includes ${(c.trails || 0).toLocaleString('en-US')} off-road routes (${c.curated || 0} featured) and ${(c.camps || 0).toLocaleString('en-US')} camp sites — ${(c.dispersed || 0).toLocaleString('en-US')} dispersed, ${(c.backcountry || 0).toLocaleString('en-US')} backcountry and ${(c.developed || 0).toLocaleString('en-US')} developed. Data compiled ${m ? new Date(m.builtAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : ''}.`),
    h('ul', {}, (m?.attribution || []).map((a) => h('li', {}, a)),
      Object.values(TILE_SOURCES).map((s) => h('li', {}, `${s.label} map layer: ${s.attribution}`))),
    h('p', { class: 'muted small', style: { marginTop: '10px' } },
      'Always verify that a route is open to your vehicle class on the official USFS Motor Vehicle Use Map, respect private property and seasonal closures, and practice Leave No Trace. Trail difficulty ratings are estimates.'),
  );
  $('#info-dialog').showModal();
}

export function openShortcuts() {
  const mod = window.backroads.platform === 'darwin' ? '⌘' : 'Ctrl+';
  const rows = [
    ['Search trails', `${mod}F`], ['Toggle filters', `⇧${mod}F`], ['Light / dark mode', `⇧${mod}T`], ['Show / hide map key', `${mod}K`], ['Trails / Camps / Saved tabs', `${mod}1 / 2 / 3`],
    ['New waypoint at map center', `${mod}N`], ['Go to coordinates', `${mod}G`], ['Import GPX', `${mod}O`],
    ['Export selected trail', `${mod}E`], ['Download area for offline', `⇧${mod}D`], ['Toggle sidebar', `${mod}\\`],
    ['Zoom in / out', `${mod}= / ${mod}−`], ['Show all of Colorado', `${mod}0`], ['Measure distance', 'M'],
    ['Navigate list', '↑ ↓, Enter to open'], ['Favorite focused row', 'F'], ['Close details / cancel', 'Esc'],
    ['Drop waypoint', 'Right-click map'], ['Settings', `${mod},`],
  ];
  $('#info-content').replaceChildren(
    h('h2', {}, 'Keyboard shortcuts'),
    h('table', { class: 'shortcut-table' }, h('tbody', {}, rows.map(([a, k]) => h('tr', {}, h('td', {}, a), h('td', {}, h('kbd', {}, k)))))),
  );
  $('#info-dialog').showModal();
}

