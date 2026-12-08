// Narrow, typed bridge between the sandboxed renderer and the main process.
// (CommonJS: sandboxed preload scripts can't be ES modules.)

const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (callback) => {
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('backroads', {
  platform: process.platform,
  loadData: () => ipcRenderer.invoke('data:load'),
  user: {
    get: () => ipcRenderer.invoke('user:get'),
    toggleFavorite: (kind, id) => ipcRenderer.invoke('user:toggle-favorite', kind, id),
    upsertWaypoint: (w) => ipcRenderer.invoke('user:upsert-waypoint', w),
    deleteWaypoint: (id) => ipcRenderer.invoke('user:delete-waypoint', id),
    updateTrack: (id, patch) => ipcRenderer.invoke('user:update-track', id, patch),
    deleteTrack: (id) => ipcRenderer.invoke('user:delete-track', id),
    updateSettings: (patch) => ipcRenderer.invoke('user:update-settings', patch),
    onChanged: on('user-data:changed'),
  },
  gpx: {
    import: () => ipcRenderer.invoke('gpx:import'),
    export: (payload) => ipcRenderer.invoke('gpx:export', payload),
  },
  tiles: {
    download: (id, opts) => ipcRenderer.invoke('tiles:download', id, opts),
    cancel: (id) => ipcRenderer.invoke('tiles:cancel', id),
    stats: () => ipcRenderer.invoke('tiles:stats'),
    clear: () => ipcRenderer.invoke('tiles:clear'),
    onProgress: on('tiles:progress'),
  },
  theme: {
    set: (theme) => ipcRenderer.invoke('theme:set', theme),
    onChanged: on('theme:changed'),
  },
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  info: () => ipcRenderer.invoke('app:info'),
  onMenu: on('menu'),
  onToast: on('toast'),
});
