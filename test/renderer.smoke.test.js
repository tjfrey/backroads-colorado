// Boots the real renderer (index.html + all modules + Leaflet) in jsdom with a
// fake preload bridge and the bundled data, then drives the main user flows.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import * as esbuild from 'esbuild';
import { UserStore } from '../main/store.js';
import { CORRIDOR_STYLES } from '../shared/trail-logic.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'test', '.tmp', 'renderer');
let dom;
let win;
let doc;
let store;
let setDark;
let themeSet;
const errors = [];
const exports = [];

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = fn();
    if (v) return v;
    await tick(20);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

before(async () => {
  await fs.rm(TMP, { recursive: true, force: true });
  store = new UserStore(TMP);
  await store.load();
  const data = {
    trails: JSON.parse(await fs.readFile(path.join(ROOT, 'data/trails.json'), 'utf8')),
    camps: JSON.parse(await fs.readFile(path.join(ROOT, 'data/camps.json'), 'utf8')),
    corridors: JSON.parse(await fs.readFile(path.join(ROOT, 'data/corridors.json'), 'utf8')),
    meta: JSON.parse(await fs.readFile(path.join(ROOT, 'data/meta.json'), 'utf8')),
  };

  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(e));
  virtualConsole.on('error', (...a) => errors.push(new Error(a.join(' '))));

  const html = await fs.readFile(path.join(ROOT, 'renderer/index.html'), 'utf8');
  dom = new JSDOM(html, {
    url: pathToFileURL(path.join(ROOT, 'renderer/index.html')).href,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole,
  });
  win = dom.window;
  doc = win.document;

  // jsdom gaps that a real Chromium has.
  win.ResizeObserver = class { observe() {} disconnect() {} };
  win.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  win.HTMLDialogElement.prototype.close = function () {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new win.Event('close'));
  };
  win.Element.prototype.scrollIntoView = function () {};
  win.CSS = { escape: (s) => String(s).replace(/[^\w-]/g, '\\$&') };
  Object.defineProperty(win.HTMLElement.prototype, 'clientWidth', { get() { return 1000; } });
  Object.defineProperty(win.HTMLElement.prototype, 'clientHeight', { get() { return 700; } });
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, left: 0, top: 0, width: 1000, height: 700, right: 1000, bottom: 700 };
  };
  win.SVGElement.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, left: 0, top: 0, width: 400, height: 140, right: 400, bottom: 140 };
  };
  win.navigator.clipboard = { writeText: async () => {} };
  // prefers-color-scheme that the fake theme bridge flips, like nativeTheme does.
  const darkMq = Object.assign(new win.EventTarget(), { matches: false, media: '(prefers-color-scheme: dark)' });
  win.matchMedia = (q) => (q.includes('prefers-color-scheme: dark') ? darkMq : { matches: false, addEventListener() {}, removeEventListener() {} });
  const systemDark = false;
  setDark = (dark) => {
    if (darkMq.matches === dark) return;
    darkMq.matches = dark;
    darkMq.dispatchEvent(new win.Event('change'));
  };
  themeSet = async (theme) => {
    if (!['system', 'light', 'dark'].includes(theme)) throw new Error('Invalid theme');
    setDark(theme === 'system' ? systemDark : theme === 'dark');
    await store.setTheme(theme);
    return { theme, dark: darkMq.matches };
  };
  win.structuredClone = (v) => structuredClone(v);
  // No-op 2D context: enough for Leaflet's canvas renderer to run.
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  win.HTMLCanvasElement.prototype.getContext = () => ctx;

  const listeners = { 'user-data:changed': [], menu: [], toast: [], progress: [], 'theme:changed': [] };
  win.backroads = {
    platform: 'darwin',
    loadData: async () => structuredClone(data),
    user: {
      get: async () => structuredClone(store.get()),
      toggleFavorite: (k, id) => store.toggleFavorite(k, id),
      upsertWaypoint: (w) => store.upsertWaypoint(w),
      deleteWaypoint: (id) => store.deleteWaypoint(id),
      updateTrack: (id, p) => store.updateTrack(id, p),
      deleteTrack: (id) => store.deleteTrack(id),
      updateSettings: (p) => store.updateSettings(structuredClone(p)),
      onChanged: (cb) => { listeners['user-data:changed'].push(cb); return () => {}; },
    },
    gpx: { import: async () => null, export: async (payload) => { exports.push(payload); return '/tmp/x.gpx'; } },
    tiles: { download: async () => ({ done: 0, total: 0, failed: 0 }), cancel: async () => true, stats: async () => ({ files: 0, bytes: 0 }), clear: async () => {}, onProgress: () => () => {} },
    theme: { set: (t) => themeSet(t), onChanged: (cb) => { listeners['theme:changed'].push(cb); return () => {}; } },
    openExternal: async () => {},
    info: async () => ({ version: '1.0.0', platform: 'darwin' }),
    onMenu: (cb) => { listeners.menu.push(cb); return () => {}; },
    onToast: (cb) => { listeners.toast.push(cb); return () => {}; },
    _emit: (ch, ...a) => listeners[ch].forEach((cb) => cb(...a)),
  };

  // Load Leaflet (classic script) then the ES module graph.
  win.eval(await fs.readFile(path.join(ROOT, 'node_modules/leaflet/dist/leaflet.js'), 'utf8'));
  await loadModuleGraph(path.join(ROOT, 'renderer/js/app.js'));
  await until(() => doc.querySelector('#trail-list .row') || errors.length || doc.body.textContent.includes('couldn’t start'), 'trail list');
  if (!doc.querySelector('#trail-list .row')) console.error('BOOT FAILURE', errors.map((e) => e.stack || e.message), doc.body.textContent.slice(0, 300));
});

after(async () => {
  // Let debounced settings saves land, then tear Leaflet down before the
  // window so in-flight tile loads don't fire into a closed document.
  await tick(800);
  await store.queue;
  win?.eval('document.querySelectorAll(".leaflet-tile").forEach((t) => { t.onload = t.onerror = null; t.src = ""; })');
  win?.close();
  await fs.rm(TMP, { recursive: true, force: true });
});

// jsdom can't run <script type="module">, so bundle the module graph with
// esbuild (in memory) and evaluate it as a classic script.
async function loadModuleGraph(entry) {
  const result = await esbuild.build({ entryPoints: [entry], bundle: true, write: false, format: 'iife', target: 'es2022', logLevel: 'silent' });
  win.eval(result.outputFiles[0].text);
}

const $ = (s) => doc.querySelector(s);
const $$ = (s) => [...doc.querySelectorAll(s)];
const type = async (el, value) => {
  el.value = value;
  el.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(200);
};

test('boots without errors and lists trails', () => {
  assert.deepEqual(errors.map((e) => e.message), []);
  assert.match($('#data-summary').textContent, /trails/);
  assert.ok($$('#trail-list .row').length >= 100, 'renders the first page of trails');
  assert.match($('#trail-count').textContent, /^2,\d{3} trails/);
  // Featured routes come first.
  assert.ok($('#trail-list .row .tag.featured'));
});

test('search narrows the list', async () => {
  await type($('#trail-search'), 'imogene');
  const names = $$('#trail-list .row .name').map((n) => n.textContent);
  assert.ok(names.includes('Imogene Pass'), names.join(','));
  assert.ok(names.length < 10);
  await type($('#trail-search'), 'zzzz-no-such-trail');
  assert.match($('#trail-list').textContent, /No trails match/);
  await type($('#trail-search'), '');
});

test('difficulty, vehicle and camping filters work together', async () => {
  $('#filter-toggle').click();
  assert.equal($('#filters').hidden, false);
  const severe = $$('#f-difficulty .chip').find((c) => c.textContent.includes('Severe'));
  severe.click();
  await tick(10);
  const rows = $$('#trail-list .row');
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => r.querySelector('.tag.diff').textContent === 'Severe'));
  assert.equal($('#filter-badge').textContent, '1');

  const car = $$('#f-vehicle .chip').find((c) => c.textContent === 'Car');
  car.click();
  await tick(10);
  assert.match($('#trail-list').textContent, /No trails match/, 'no severe trail is car-friendly');
  car.click();
  severe.click();

  const dispersed = $('#f-camping input[value="dispersed"]');
  dispersed.checked = true;
  dispersed.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(10);
  const all = $$('#trail-list .row');
  assert.ok(all.length > 0 && all.every((r) => r.querySelector('.tag.camp')), 'every row advertises dispersed camping');

  $('#f-reset').click();
  await tick(10);
  assert.equal($('#filter-badge').hidden, true);
});

test('selecting a trail opens an info card with distance, elevation and a profile', async () => {
  await type($('#trail-search'), 'black bear');
  $('#trail-list .row').click();
  await tick(20);
  const card = $('#detail');
  assert.equal(card.hidden, false);
  assert.equal(card.querySelector('h2').textContent, 'Black Bear Pass');
  const stats = Object.fromEntries($$('#detail .stat').map((s) => [s.querySelector('.label').textContent, s.querySelector('.value').textContent]));
  assert.match(stats.Distance, /^\d+(\.\d)?mi$/);
  assert.match(stats['Elev. gain'], /^[\d,]+ft$/);
  assert.match(stats['High point'], /^12,\d{3}ft$/);
  assert.ok(card.querySelector('.profile svg path.line'));
  assert.ok(card.querySelectorAll('.chart-table tbody tr').length > 5, 'profile has a table view');
  // Hovering the chart shows a tooltip.
  card.querySelector('.profile .hit').dispatchEvent(new win.PointerEvent('pointermove', { clientX: 200, bubbles: true }));
  assert.equal(card.querySelector('.chart-tip').hidden, false);
  assert.match(card.querySelector('.chart-tip').textContent, /ft/);
  assert.equal($('#trail-list .row').getAttribute('aria-selected'), 'true');
});

test('favoriting a trail persists and shows in Saved', async () => {
  $('#detail .head-actions .fav-btn').click();
  await until(() => store.get().favorites.trails.includes('black-bear-pass'), 'favorite saved');
  await tick(10);
  $('#tab-saved').click();
  assert.equal($('#panel-saved').hidden, false);
  assert.match($('#saved-list').textContent, /Favorite trails/);
  assert.match($('#saved-list').textContent, /Black Bear Pass/);
  assert.equal($('#saved-count').textContent, '1');
  // Detail favorite button reflects the state.
  assert.equal($('#detail .head-actions .fav-btn').getAttribute('aria-pressed'), 'true');
});

test('custom waypoint: create, edit, delete', async () => {
  // Create via the menu command (waypoint at map center).
  win.backroads._emit('menu', 'new-waypoint');
  await tick(10);
  const dialog = $('#waypoint-dialog');
  assert.equal(dialog.open, true);
  const form = $('#waypoint-form');
  form.elements.name.value = 'Lunch spot';
  form.elements.notes.value = 'Great view of Ouray';
  $$('#wp-icons button').find((b) => b.dataset.icon === 'viewpoint').click();
  form.dispatchEvent(new win.Event('submit', { cancelable: true }));
  dialog.close();
  await until(() => store.get().waypoints.length === 1, 'waypoint saved');
  await tick(20);
  const w = store.get().waypoints[0];
  assert.equal(w.name, 'Lunch spot');
  assert.equal(w.icon, 'viewpoint');
  assert.match($('#saved-list').textContent, /Lunch spot/);
  assert.equal($('#detail h2').textContent, 'Lunch spot');

  // Invalid coordinates are rejected with an inline error.
  $('#detail .head-actions .fav-btn').click(); // edit button
  await tick(10);
  form.elements.lat.value = '123';
  const ev = new win.Event('submit', { cancelable: true });
  form.dispatchEvent(ev);
  assert.equal(ev.defaultPrevented, true);
  assert.equal($('#waypoint-error').hidden, false);
  form.elements.lat.value = '38.0';
  form.elements.name.value = 'Lunch spot (moved)';
  form.dispatchEvent(new win.Event('submit', { cancelable: true }));
  dialog.close();
  await until(() => store.get().waypoints[0].name === 'Lunch spot (moved)', 'waypoint edited');
  assert.equal(store.get().waypoints[0].lat, 38);

  // Delete from the Saved list.
  await tick(20);
  $$('#saved-list .wp-row .fav-btn').find((b) => b.title === 'Delete').click();
  await until(() => store.get().waypoints.length === 0, 'waypoint deleted');
});

test('go to coordinates (DMS) drops a waypoint', async () => {
  win.backroads._emit('menu', 'goto');
  const form = $('#goto-form');
  form.elements.coords.value = `37°54'N 107°43'W`;
  form.dispatchEvent(new win.Event('submit', { cancelable: true }));
  $('#goto-dialog').close();
  await tick(10);
  assert.equal($('#waypoint-dialog').open, true);
  assert.equal($('#waypoint-form').elements.lat.value, '37.900000');
  $('#waypoint-form').dispatchEvent(new win.Event('submit', { cancelable: true }));
  $('#waypoint-dialog').close();
  await until(() => store.get().waypoints.length === 1, 'goto waypoint');
});

test('camps tab lists dispersed sites and opens a camp card', async () => {
  $('#tab-camps').click();
  $('#camp-inview').checked = false;
  $('#camp-inview').dispatchEvent(new win.Event('change'));
  await tick(10);
  assert.match($('#camp-count').textContent, /^2,\d{3} camp sites/);
  const dispersedChip = $$('#camp-types .chip').find((c) => c.dataset.type === 'developed');
  dispersedChip.click();
  await tick(10);
  await type($('#camp-search'), 'dispersed camping area');
  const row = $('#camp-list .row');
  assert.ok(row, 'finds the USFS dispersed camping areas');
  row.click();
  await tick(20);
  assert.match($('#detail h2').textContent, /Dispersed/);
  assert.ok($$('#detail .stat').length === 4);
});

test('exporting the selected trail produces GPX payload', async () => {
  $('#tab-trails').click();
  await type($('#trail-search'), 'mosquito pass');
  $('#trail-list .row').click();
  win.backroads._emit('menu', 'export-trail');
  await tick(10);
  const last = exports.at(-1);
  assert.equal(last.name, 'Mosquito Pass');
  assert.ok(last.tracks[0].points.length > 20);
});

test('units setting switches to metric everywhere', async () => {
  win.backroads._emit('menu', 'settings');
  const form = $('#settings-form');
  form.elements.units.value = 'metric';
  form.dispatchEvent(new win.Event('change', { bubbles: true }));
  await until(() => store.get().settings.units === 'metric', 'metric saved');
  await tick(20);
  assert.match($('#trail-list .row .meta').textContent, /km/);
  assert.match([...$$('#detail .stat .value')].map((v) => v.textContent).join(' '), /km/);
});

test('map key opens and closes and explains every map symbol', async () => {
  $('#settings-dialog').close();
  const panel = $('#legend');
  const toggle = $('#legend-toggle');
  assert.equal(panel.hidden, true, 'closed by default');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');

  toggle.click();
  await tick(10);
  assert.equal(panel.hidden, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  await until(() => store.get().settings.legendOpen === true, 'open state saved');

  const text = $('#legend-body').textContent;
  // Every difficulty, camp type and waypoint icon the map can draw.
  for (const label of ['Easy', 'Moderate', 'Difficult', 'Severe', 'Side road / spur', 'Doesn’t match filters', 'Hovered trail',
    'Start of route', 'End of route', 'Point on elevation profile',
    'Dispersed', 'Backcountry', 'Campground', 'Selected camp site', 'Group: mostly dispersed', 'Group: all campgrounds', 'Group: mixed / backcountry',
    'Pin', 'Campsite', 'Vehicle / parking', 'Water source', 'Viewpoint', 'Hazard', 'Trailhead', 'Fuel', 'Photo spot', 'Flag',
    'Imported GPX track', 'Measurement', 'Your location']) {
    assert.ok(text.includes(label), `key mentions “${label}”`);
  }
  // Swatches use the same marks the map draws.
  assert.equal($$('#legend .key-line').length >= 7, true);
  assert.equal($$('#legend .camp-marker').length, 4);
  assert.equal($$('#legend .wp-marker').length, 10);
  assert.equal($$('#legend .camp-cluster').length, 3);
  assert.ok($('#legend .trail-end.start') && $('#legend .trail-end.end'));
  // Severe is drawn dashed on the map, and in the key.
  const severe = $$('#legend .key-row').find((r) => r.textContent.startsWith('Severe'));
  assert.equal(severe.querySelector('path:last-child').getAttribute('stroke-dasharray'), '7 5');

  // Roadside camping corridors: both yellow dotted lines are explained, drawn
  // with the same style the map uses.
  const corridorSec = $('#legend [aria-labelledby="key-corridors"]');
  assert.ok(corridorSec, 'key has a roadside camping section');
  assert.match(corridorSec.textContent, /pull off and camp/);
  for (const label of ['Roadside camping allowed', 'Roadside camping likely']) assert.ok(corridorSec.textContent.includes(label), label);
  const dots = [...corridorSec.querySelectorAll('svg path:last-child')];
  assert.equal(dots.length, 2);
  assert.deepEqual(dots.map((p) => p.getAttribute('stroke')), Object.values(CORRIDOR_STYLES).map((x) => x.color));
  assert.deepEqual(dots.map((p) => p.getAttribute('stroke-dasharray')), Object.values(CORRIDOR_STYLES).map((x) => x.dash));

  // Overlay sections reflect which overlays are on.
  const lands = () => $$('#legend .key-section').find((s) => s.querySelector('h4').textContent === 'Public land');
  assert.ok(lands().classList.contains('off'));
  assert.match(lands().textContent, /Turn on/);
  win.backroads._emit('menu', 'toggle-public-lands');
  await tick(10);
  assert.ok(!lands().classList.contains('off'));
  for (const agency of ['Forest Service', 'BLM', 'National Park Service', 'State', 'Private (unshaded)']) assert.ok(lands().textContent.includes(agency), agency);
  assert.equal(lands().querySelectorAll('.key-fill').length, 10);
  win.backroads._emit('menu', 'toggle-mvum');
  await tick(10);
  const mvum = $$('#legend .key-section').find((s) => s.querySelector('h4').textContent.startsWith('Motor vehicle use'));
  assert.equal(mvum.querySelectorAll('img.key-img').length, 6);
  assert.ok(mvum.querySelectorAll('img.key-img')[0].src.startsWith('data:image/png;base64,'));
  assert.match(mvum.textContent, /Trail, all vehicles/);
  win.backroads._emit('menu', 'toggle-public-lands');
  win.backroads._emit('menu', 'toggle-mvum');
  await tick(10);

  // Close button, Escape and the ⌘K menu command all work.
  $('#legend-close').click();
  assert.equal(panel.hidden, true);
  win.backroads._emit('menu', 'toggle-legend');
  assert.equal(panel.hidden, false);
  panel.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(panel.hidden, true);
  await until(() => store.get().settings.legendOpen === false, 'closed state saved');

  // The roadside camping layer can be switched off and on from Map layers.
  $('#layers-btn').click();
  const corridorToggle = $$('#overlay-options label').find((l) => l.textContent.includes('Roadside camping')).querySelector('input');
  assert.equal(corridorToggle.checked, true);
  corridorToggle.click();
  await until(() => store.get().settings.overlays.corridors === false, 'corridors hidden');
  corridorToggle.click();
  await until(() => store.get().settings.overlays.corridors === true, 'corridors shown');
  $('#layers-btn').click();

  // The layers panel links to the key.
  $('#layers-key-link').click();
  assert.equal(panel.hidden, false);
  $('#legend-close').click();
});

test('light/dark toggle switches appearance and stays in sync', async () => {
  const btn = $('#theme-toggle');
  assert.ok(btn, 'toggle exists in the sidebar header');
  assert.ok(btn.closest('.sidebar-header'));
  assert.equal(btn.getAttribute('aria-label'), 'Switch to dark mode');
  assert.ok(btn.querySelector('.icon-sun') && btn.querySelector('.icon-moon'));

  btn.click();
  await until(() => btn.getAttribute('aria-label') === 'Switch to light mode', 'button flips to light');
  assert.equal(store.get().settings.theme, 'dark');
  assert.equal(win.matchMedia('(prefers-color-scheme: dark)').matches, true);
  assert.equal(btn.getAttribute('aria-label'), 'Switch to light mode');
  assert.match(btn.title, /⇧⌘T/);

  btn.click();
  await until(() => btn.getAttribute('aria-label') === 'Switch to dark mode', 'button flips to dark');
  assert.equal(store.get().settings.theme, 'light');

  // Settings sheet reflects the choice and can return to following macOS.
  win.backroads._emit('menu', 'settings');
  const form = $('#settings-form');
  assert.equal(form.elements.theme.value, 'light');
  const system = $('#settings-form input[name="theme"][value="system"]');
  system.checked = true;
  system.dispatchEvent(new win.Event('change', { bubbles: true }));
  await until(() => store.get().settings.theme === 'system', 'system saved');
  await tick(10);
  $('#settings-dialog').close();

  // A change from the View → Appearance menu updates the button and the form.
  setDark(true);
  win.backroads._emit('theme:changed', { theme: 'dark', dark: true });
  await tick(10);
  assert.equal(btn.getAttribute('aria-label'), 'Switch to light mode');
  assert.equal(form.elements.theme.value, 'dark');
  // macOS flipping appearance while on "Match system" also updates the button.
  setDark(false);
  assert.equal(btn.getAttribute('aria-label'), 'Switch to dark mode');
});

test('Escape closes the detail card; no errors were logged', async () => {
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await tick(10);
  assert.equal($('#detail').hidden, true);
  assert.deepEqual(errors.map((e) => e.message), []);
});
