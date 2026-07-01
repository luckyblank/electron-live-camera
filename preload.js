const { contextBridge, ipcRenderer } = require('electron');

const shortcutListeners = new Set();
const settingsListeners = new Set();
const clickThroughListeners = new Set();
const panelVisibleListeners = new Set();
const statusListeners = new Set();
const deviceListeners = new Set();

ipcRenderer.on('shortcut:triggered', (_event, action) => {
  for (const listener of shortcutListeners) {
    listener(action);
  }
});

ipcRenderer.on('settings:changed', (_event, settings) => {
  for (const listener of settingsListeners) {
    listener(settings);
  }
});

ipcRenderer.on('clickthrough:changed', (_event, value) => {
  for (const listener of clickThroughListeners) {
    listener(value);
  }
});

ipcRenderer.on('panel:visible', (_event, value) => {
  for (const listener of panelVisibleListeners) {
    listener(value);
  }
});

ipcRenderer.on('status:changed', (_event, status) => {
  for (const listener of statusListeners) {
    listener(status);
  }
});

ipcRenderer.on('devices:changed', (_event, devices) => {
  for (const listener of deviceListeners) {
    listener(devices);
  }
});

function subscribe(collection, listener) {
  if (typeof listener !== 'function') {
    return () => {};
  }

  collection.add(listener);

  return () => {
    collection.delete(listener);
  };
}

contextBridge.exposeInMainWorld('cameraOverlay', {
  getVersion: () => ipcRenderer.invoke('app:get-version'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (partialSettings) => ipcRenderer.invoke('settings:update', partialSettings),
  getEffectiveShortcuts: () => ipcRenderer.invoke('shortcuts:get-effective'),
  hideWindow: () => ipcRenderer.invoke('window:hide'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  resizeBy: (delta) => ipcRenderer.invoke('window:resize-by', delta),
  setWidth: (width) => ipcRenderer.invoke('window:set-width', width),
  getBounds: () => ipcRenderer.invoke('window:get-bounds'),
  moveTo: (position) => ipcRenderer.invoke('window:move-to', position),
  moveToPreset: (preset) => ipcRenderer.invoke('window:move-preset', preset),
  setClickThrough: (value) => ipcRenderer.invoke('app:set-click-through', value),
  openCameraSettings: () => ipcRenderer.invoke('system:open-camera-settings'),
  hoverChange: (entering) => ipcRenderer.invoke('hover:change', entering),
  dragStart: () => ipcRenderer.invoke('drag:start'),
  dragMove: () => ipcRenderer.invoke('drag:move'),
  dragEnd: () => ipcRenderer.invoke('drag:end'),
  resizePanel: (size) => ipcRenderer.invoke('panel:resize', size),
  setStatus: (status) => ipcRenderer.invoke('status:set', status),
  setDevices: (devices) => ipcRenderer.invoke('devices:set', devices),
  onShortcut: (listener) => subscribe(shortcutListeners, listener),
  onSettingsChanged: (listener) => subscribe(settingsListeners, listener),
  onClickThroughChanged: (listener) => subscribe(clickThroughListeners, listener),
  onPanelVisible: (listener) => subscribe(panelVisibleListeners, listener),
  onStatus: (listener) => subscribe(statusListeners, listener),
  onDevices: (listener) => subscribe(deviceListeners, listener)
});
