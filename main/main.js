// Electron main process: window, native macOS menu, user-data persistence,
// offline tile cache (tiles:// protocol) and GPX import/export.

import { app, BrowserWindow, Menu, ipcMain, dialog, protocol, net, shell, nativeTheme, screen } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserStore } from './store.js';
import { TileCache } from './tile-cache.js';
import { parseGpx, buildGpx } from '../shared/gpx.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const isMac = process.platform === 'darwin';

app.setName('Backroads Colorado');

// Must be registered before app ready so tiles:// gets fetch/caching semantics.
protocol.registerSchemesAsPrivileged([
  { scheme: 'tiles', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

let mainWindow = null;
let store = null;
let tiles = null;
let pendingOpenFiles = [];

const send = (channel, payload) => mainWindow?.webContents.send(channel, payload);

// ---------------------------------------------------------------------------
// Window

async function loadWindowState() {
  try {
    const s = JSON.parse(await fs.readFile(path.join(app.getPath('userData'), 'window-state.json'), 'utf8'));
    const visible = screen.getAllDisplays().some(({ workArea: a }) =>
      s.x >= a.x - 50 && s.y >= a.y - 50 && s.x < a.x + a.width && s.y < a.y + a.height);
    return visible ? s : { width: s.width, height: s.height };
  } catch {
    return { width: 1440, height: 900 };
  }
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const b = mainWindow.getNormalBounds();
  fs.writeFile(
    path.join(app.getPath('userData'), 'window-state.json'),
    JSON.stringify({ ...b, maximized: mainWindow.isMaximized() }),
  ).catch(() => {});
}

async function createWindow() {
  const state = await loadWindowState();
  mainWindow = new BrowserWindow({
    ...state,
    minWidth: 960,
    minHeight: 600,
    title: 'Backroads Colorado',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#f5f5f7',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 18 },
    vibrancy: isMac ? 'sidebar' : undefined,
    show: false,
    webPreferences: {
      // Dev tooling only (tools/dev/screenshot.mjs): render without a display.
      offscreen: process.env.BACKROADS_OFFSCREEN === '1',
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (state.maximized) mainWindow.maximize();
  mainWindow.once('ready-to-show', () => mainWindow.show());

  let saveTimer;
  const queueSave = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveWindowState, 400); };
  mainWindow.on('resize', queueSave);
  mainWindow.on('move', queueSave);
  mainWindow.on('close', saveWindowState);
  mainWindow.on('closed', () => { mainWindow = null; });

  // Links open in the default browser; the app never navigates away.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });

  await mainWindow.loadFile(path.join(ROOT, 'renderer', 'index.html'));
  for (const f of pendingOpenFiles.splice(0)) importGpxFile(f);
}

// ---------------------------------------------------------------------------
// GPX

async function importGpxFile(file) {
  try {
    const xml = await fs.readFile(file, 'utf8');
    const { waypoints, tracks } = parseGpx(xml);
    const addedW = await store.importWaypoints(waypoints.map((w) => ({
      name: w.name, notes: w.desc || '', lat: w.lat, lon: w.lon, ele: w.ele,
      icon: /camp/i.test(w.sym || '') ? 'camp' : 'pin',
    })));
    const addedT = await store.addTracks(tracks.map((t) => ({
      name: t.name || path.basename(file, path.extname(file)),
      points: t.points.map((p) => [p.lat, p.lon, p.ele]),
    })));
    app.addRecentDocument(file);
    send('user-data:changed', store.get());
    send('toast', {
      kind: 'success',
      message: `Imported ${addedW.length} waypoint${addedW.length === 1 ? '' : 's'} and ${addedT.length} track${addedT.length === 1 ? '' : 's'} from ${path.basename(file)}`,
      focus: addedT[0] ? { track: addedT[0].id } : addedW[0] ? { waypoint: addedW[0].id } : null,
    });
    return { waypoints: addedW.length, tracks: addedT.length };
  } catch (err) {
    send('toast', { kind: 'error', message: `Couldn't import ${path.basename(file)}: ${err.message}` });
    return { error: err.message };
  }
}

async function importGpxDialog() {
  if (!mainWindow) return null;
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Import GPX',
    filters: [{ name: 'GPS Exchange Format', extensions: ['gpx'] }],
    properties: ['openFile', 'multiSelections'],
  });
  if (res.canceled) return null;
  const results = [];
  for (const f of res.filePaths) results.push(await importGpxFile(f));
  return results;
}

async function exportGpx(payload) {
  const safe = String(payload?.name || 'Backroads Colorado').replace(/[/\\:*?"<>|]+/g, '-').slice(0, 80);
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Export GPX',
    defaultPath: path.join(app.getPath('documents'), `${safe}.gpx`),
    filters: [{ name: 'GPS Exchange Format', extensions: ['gpx'] }],
  });
  if (res.canceled || !res.filePath) return null;
  await fs.writeFile(res.filePath, buildGpx(payload));
  send('toast', { kind: 'success', message: `Saved ${path.basename(res.filePath)}` });
  return res.filePath;
}

// ---------------------------------------------------------------------------
// Appearance

// 'system' follows macOS; 'light'/'dark' override it for the whole app
// (CSS prefers-color-scheme, native dialogs, sidebar vibrancy).
async function applyTheme(theme) {
  await store.setTheme(theme);
  nativeTheme.themeSource = theme;
  buildMenu();
  return { theme, dark: nativeTheme.shouldUseDarkColors };
}

// ---------------------------------------------------------------------------
// Menu

function buildMenu() {
  const cmd = (name) => () => send('menu', name);
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: cmd('settings') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Waypoint at Map Center', accelerator: 'CmdOrCtrl+N', click: cmd('new-waypoint') },
        { type: 'separator' },
        { label: 'Import GPX…', accelerator: 'CmdOrCtrl+O', click: () => importGpxDialog() },
        { label: 'Export Waypoints as GPX…', accelerator: 'CmdOrCtrl+Shift+E', click: cmd('export-waypoints') },
        { label: 'Export Selected Trail as GPX…', accelerator: 'CmdOrCtrl+E', click: cmd('export-trail') },
        { type: 'separator' },
        { label: 'Download Visible Area for Offline…', accelerator: 'CmdOrCtrl+Shift+D', click: cmd('offline') },
        ...(isMac ? [{ type: 'separator' }, { role: 'close' }] : [{ type: 'separator' }, { role: 'quit' }]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find Trails…', accelerator: 'CmdOrCtrl+F', click: cmd('focus-search') },
        { label: 'Go to Coordinates…', accelerator: 'CmdOrCtrl+G', click: cmd('goto') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Trails', accelerator: 'CmdOrCtrl+1', click: cmd('tab-trails') },
        { label: 'Camps', accelerator: 'CmdOrCtrl+2', click: cmd('tab-camps') },
        { label: 'Saved', accelerator: 'CmdOrCtrl+3', click: cmd('tab-saved') },
        { type: 'separator' },
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+\\', click: cmd('toggle-sidebar') },
        { label: 'Toggle Filters', accelerator: 'CmdOrCtrl+Shift+F', click: cmd('toggle-filters') },
        { label: 'Toggle Map Key', accelerator: 'CmdOrCtrl+K', click: cmd('toggle-legend') },
        {
          label: 'Appearance',
          submenu: [
            ['system', 'Match System'], ['light', 'Light'], ['dark', 'Dark'],
          ].map(([value, label]) => ({
            label, type: 'radio', checked: (store?.get().settings.theme ?? 'system') === value,
            click: async () => send('theme:changed', await applyTheme(value)),
          })),
        },
        { label: 'Toggle Light / Dark', accelerator: 'CmdOrCtrl+Shift+T', click: async () => {
          send('theme:changed', await applyTheme(nativeTheme.shouldUseDarkColors ? 'light' : 'dark'));
        } },
        { type: 'separator' },
        { label: 'Topo Map', accelerator: 'CmdOrCtrl+Alt+1', click: () => send('menu', 'basemap:topo') },
        { label: 'Satellite + Topo', accelerator: 'CmdOrCtrl+Alt+2', click: () => send('menu', 'basemap:satellite') },
        { label: 'Satellite', accelerator: 'CmdOrCtrl+Alt+3', click: () => send('menu', 'basemap:imagery') },
        { label: 'OpenTopoMap', accelerator: 'CmdOrCtrl+Alt+4', click: () => send('menu', 'basemap:opentopo') },
        { type: 'separator' },
        { label: 'Public Lands Overlay', accelerator: 'CmdOrCtrl+Shift+L', click: cmd('toggle-public-lands') },
        { label: 'Motor Vehicle Use Overlay', accelerator: 'CmdOrCtrl+Shift+M', click: cmd('toggle-mvum') },
        { type: 'separator' },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: cmd('zoom-in') },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: cmd('zoom-out') },
        { label: 'Show All of Colorado', accelerator: 'CmdOrCtrl+0', click: cmd('zoom-colorado') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ role: 'reload' }, { role: 'toggleDevTools' }]),
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Keyboard Shortcuts', accelerator: 'CmdOrCtrl+/', click: cmd('shortcuts') },
        { label: 'Data Sources & Attribution', click: cmd('about-data') },
        { type: 'separator' },
        { label: 'Stay The Trail Colorado', click: () => shell.openExternal('https://staythetrail.org/') },
        { label: 'COTREX Trail Conditions', click: () => shell.openExternal('https://trails.colorado.gov/') },
        { label: 'Colorado Fire Restrictions', click: () => shell.openExternal('https://www.coemergency.com/p/fire-bans-danger.html') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------------
// IPC

function registerIpc() {
  const dataDir = path.join(ROOT, 'data');
  const readJson = async (name) => JSON.parse(await fs.readFile(path.join(dataDir, name), 'utf8'));

  ipcMain.handle('data:load', async () => {
    const [trails, camps, corridors, meta] = await Promise.all([readJson('trails.json'), readJson('camps.json'), readJson('corridors.json'), readJson('meta.json')]);
    return { trails, camps, corridors, meta };
  });
  ipcMain.handle('user:get', () => store.get());
  ipcMain.handle('user:toggle-favorite', (_e, kind, id) => store.toggleFavorite(kind, id));
  ipcMain.handle('user:upsert-waypoint', (_e, w) => store.upsertWaypoint(w));
  ipcMain.handle('user:delete-waypoint', (_e, id) => store.deleteWaypoint(id));
  ipcMain.handle('user:update-track', (_e, id, patch) => store.updateTrack(id, patch));
  ipcMain.handle('user:delete-track', (_e, id) => store.deleteTrack(id));
  ipcMain.handle('user:update-settings', (_e, patch) => store.updateSettings(patch));
  ipcMain.handle('theme:set', (_e, theme) => applyTheme(theme));
  ipcMain.handle('gpx:import', () => importGpxDialog());
  ipcMain.handle('gpx:export', (_e, payload) => exportGpx(payload));
  ipcMain.handle('tiles:download', (e, id, opts) =>
    tiles.downloadArea(id, opts, (p) => { if (!e.sender.isDestroyed()) e.sender.send('tiles:progress', id, p); }));
  ipcMain.handle('tiles:cancel', (_e, id) => tiles.cancel(id));
  ipcMain.handle('tiles:stats', () => tiles.stats());
  ipcMain.handle('tiles:clear', () => tiles.clear());
  ipcMain.handle('app:open-external', (_e, url) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
  });
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: process.platform }));
}

function registerTileProtocol() {
  protocol.handle('tiles', async (request) => {
    const parsed = TileCache.parseUrl(request.url);
    if (!parsed) return new Response('Bad tile request', { status: 400 });
    try {
      const { body, contentType, cached } = await tiles.get(parsed.source, parsed.z, parsed.x, parsed.y);
      return new Response(body, {
        headers: { 'Content-Type': contentType, 'Cache-Control': 'max-age=86400', 'X-Tile-Cache': cached ? 'hit' : 'miss' },
      });
    } catch (err) {
      return new Response('Tile unavailable', { status: err.status === 404 ? 404 : 503 });
    }
  });
}

// ---------------------------------------------------------------------------
// Lifecycle

// Double-clicking a .gpx in Finder (may arrive before the window exists).
app.on('open-file', (event, file) => {
  event.preventDefault();
  if (mainWindow && store) importGpxFile(file);
  else pendingOpenFiles.push(file);
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    app.setAboutPanelOptions({
      applicationName: 'Backroads Colorado',
      applicationVersion: app.getVersion(),
      credits: 'Off-road trails & dispersed camping for Colorado.\nMap data © OpenStreetMap contributors, USGS, USFS, BLM.',
    });
    store = new UserStore(app.getPath('userData'));
    await store.load();
    nativeTheme.themeSource = store.get().settings.theme;
    // Tiles go in the OS cache directory, not alongside user data.
    tiles = new TileCache(path.join(app.getPath('sessionData'), 'TileCache'), (url, opts) => net.fetch(url, opts));
    registerTileProtocol();
    registerIpc();
    buildMenu();
    await createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });
}

