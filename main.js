const { app, BrowserWindow, globalShortcut, ipcMain, screen, session, shell, Tray, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const log = require('electron-log');
const { createTrayIcon, getWindowIconPath } = require('./src/main/icon');

const SETTINGS_VERSION = 4;
const VALID_SHAPES = ['circle', 'rounded', 'rectangle'];
const VALID_RATIOS = ['1:1', '16:9', '9:16'];
const VALID_FILTERS = ['none', 'soft', 'bright', 'lowlight', 'mono', 'warm'];
const PANEL_GAP = 12;
const SIZE_LIMITS = { minWidth: 200, maxWidth: 1200, minHeight: 200, maxHeight: 1080 };
const SNAP_THRESHOLD = 24;
const POSITION_MARGIN = 24;
const POSITION_PRESETS = [
  'top-left',
  'top-center',
  'top-right',
  'center-left',
  'center',
  'center-right',
  'bottom-left',
  'bottom-center',
  'bottom-right'
];

const shortcutFallbacks = {
  toggleWindow: ['Alt+Shift+C', 'F8'],
  cycleShape: ['Alt+Shift+S', 'F9'],
  toggleMirror: ['Alt+Shift+M', 'F10'],
  increaseSize: ['Alt+Shift+=', 'F11'],
  decreaseSize: ['Alt+Shift+-', 'F12'],
  cyclePosition: ['Alt+Shift+P', 'F7'],
  togglePrivacy: ['Alt+Shift+B', 'F6'],
  toggleClickThrough: ['Alt+Shift+T', 'F5']
};

const shortcutLabels = {
  toggleWindow: '显示 / 隐藏窗口',
  cycleShape: '循环切换形状',
  toggleMirror: '开关镜像',
  increaseSize: '放大窗口',
  decreaseSize: '缩小窗口',
  cyclePosition: '循环切换位置',
  togglePrivacy: '遮挡 / 恢复画面',
  toggleClickThrough: '开关点击穿透'
};

const defaultSettings = {
  version: SETTINGS_VERSION,
  window: {
    width: 360,
    height: 360,
    x: null,
    y: null,
    position: 'bottom-right',
    alwaysOnTop: true,
    snapToEdges: true,
    clickThrough: false
  },
  appearance: {
    shape: 'circle',
    ratio: '1:1',
    mirror: true,
    opacity: 1,
    filter: 'none',
    privacy: false
  },
  camera: {
    deviceId: null
  },
  onboarding: {
    seen: false
  },
  shortcuts: {
    toggleWindow: 'Control+Alt+C',
    cycleShape: 'Control+Alt+S',
    toggleMirror: 'Control+Alt+M',
    increaseSize: 'Control+Alt+=',
    decreaseSize: 'Control+Alt+-',
    cyclePosition: 'Control+Alt+P',
    togglePrivacy: 'Control+Alt+B',
    toggleClickThrough: 'Control+Alt+T'
  }
};

let mainWindow = null;
let panelWindow = null;
let tray = null;
let settings = structuredClone(defaultSettings);
let saveTimer = null;
let snapTimer = null;
let panelHideTimer = null;
let moveSettleTimer = null;
let panelVisible = false;
let panelSuppressed = false;
let dragSession = null;
let isProgrammaticBounds = false;
let clickThrough = false;
const effectiveShortcuts = {};

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'camera-overlay-settings.json');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function mergeSettings(base, override) {
  const result = { ...base };

  for (const [key, value] of Object.entries(override || {})) {
    if (isPlainObject(value) && isPlainObject(base[key])) {
      result[key] = mergeSettings(base[key], value);
    } else {
      result[key] = value;
    }
  }

  return result;
}

function clampNumber(value, min, max) {
  const numberValue = Number(value);

  if (!Number.isFinite(numberValue)) {
    return min;
  }

  return Math.min(Math.max(numberValue, min), max);
}

function normalizeSettings(nextSettings) {
  const normalized = mergeSettings(defaultSettings, nextSettings);

  normalized.version = SETTINGS_VERSION;

  if (!VALID_SHAPES.includes(normalized.appearance.shape)) {
    normalized.appearance.shape = defaultSettings.appearance.shape;
  }

  if (!VALID_RATIOS.includes(normalized.appearance.ratio)) {
    normalized.appearance.ratio = defaultSettings.appearance.ratio;
  }

  if (normalized.appearance.shape === 'circle') {
    normalized.appearance.ratio = '1:1';
  }

  if (!VALID_FILTERS.includes(normalized.appearance.filter)) {
    normalized.appearance.filter = defaultSettings.appearance.filter;
  }

  normalized.appearance.privacy = Boolean(normalized.appearance.privacy);
  normalized.window.clickThrough = Boolean(normalized.window.clickThrough);
  normalized.onboarding.seen = Boolean(normalized.onboarding.seen);
  normalized.appearance.opacity = clampNumber(normalized.appearance.opacity, 0.3, 1);
  normalized.window.width = clampNumber(normalized.window.width, SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth);
  normalized.window.height = clampNumber(normalized.window.height, SIZE_LIMITS.minHeight, SIZE_LIMITS.maxHeight);

  return normalized;
}

function loadSettings() {
  try {
    const rawSettings = fs.readFileSync(getSettingsPath(), 'utf8');
    settings = normalizeSettings(JSON.parse(rawSettings));
  } catch (error) {
    settings = structuredClone(defaultSettings);
  }
}

function writeSettingsToDisk() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getSettingsPath(), JSON.stringify(settings, null, 2), 'utf8');
  } catch (error) {
    log.warn(`设置保存失败：${error.message}`);
  }
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeSettingsToDisk, 300);
}

function flushSave() {
  clearTimeout(saveTimer);
  writeSettingsToDisk();
}

function applySettings(partialSettings, { persistImmediately = false } = {}) {
  settings = normalizeSettings(mergeSettings(settings, partialSettings));

  if (persistImmediately) {
    flushSave();
  } else {
    scheduleSave();
  }

  return settings;
}

function pushSettings() {
  for (const win of [mainWindow, panelWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('settings:changed', settings);
    }
  }
}

function getRatio() {
  const [w, h] = settings.appearance.ratio.split(':').map(Number);
  return { w: w || 1, h: h || 1 };
}

function computeSize(targetWidth) {
  const ratio = getRatio();
  let width = clampNumber(targetWidth, SIZE_LIMITS.minWidth, SIZE_LIMITS.maxWidth);
  let height = Math.round((width * ratio.h) / ratio.w);

  if (height > SIZE_LIMITS.maxHeight) {
    height = SIZE_LIMITS.maxHeight;
    width = Math.round((height * ratio.w) / ratio.h);
  }

  if (height < SIZE_LIMITS.minHeight) {
    height = SIZE_LIMITS.minHeight;
    width = Math.round((height * ratio.w) / ratio.h);
  }

  return { width, height };
}

function applyMinimumSize() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  const ratio = getRatio();
  let minWidth = SIZE_LIMITS.minWidth;
  let minHeight = Math.round((minWidth * ratio.h) / ratio.w);

  if (minHeight < SIZE_LIMITS.minHeight) {
    minHeight = SIZE_LIMITS.minHeight;
    minWidth = Math.round((minHeight * ratio.w) / ratio.h);
  }

  mainWindow.setMinimumSize(minWidth, minHeight);
}

function applyWindowSize(targetWidth, { persistImmediately = false } = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return settings;
  }

  const bounds = mainWindow.getBounds();
  const { width, height } = computeSize(targetWidth);

  applyMinimumSize();

  isProgrammaticBounds = true;
  mainWindow.setSize(width, height);
  mainWindow.setPosition(bounds.x, bounds.y);
  isProgrammaticBounds = false;

  return applySettings({ window: { width, height } }, { persistImmediately });
}

function getWindowBounds() {
  const { width, height, x, y } = settings.window;

  if (Number.isFinite(x) && Number.isFinite(y)) {
    return { width, height, x, y };
  }

  const display = screen.getPrimaryDisplay();
  const { width: workWidth, height: workHeight } = display.workAreaSize;

  return {
    width,
    height,
    x: Math.round(workWidth - width - 48),
    y: Math.round(workHeight - height - 64)
  };
}

function rememberWindowBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  const bounds = mainWindow.getBounds();
  applySettings({
    window: {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y
    }
  });
}

function snapWindowToEdges() {
  if (!mainWindow || mainWindow.isDestroyed() || !settings.window.snapToEdges) {
    return;
  }

  const bounds = mainWindow.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  let { x, y } = bounds;

  if (Math.abs(x - area.x) <= SNAP_THRESHOLD) {
    x = area.x;
  } else if (Math.abs(area.x + area.width - (x + bounds.width)) <= SNAP_THRESHOLD) {
    x = area.x + area.width - bounds.width;
  }

  if (Math.abs(y - area.y) <= SNAP_THRESHOLD) {
    y = area.y;
  } else if (Math.abs(area.y + area.height - (y + bounds.height)) <= SNAP_THRESHOLD) {
    y = area.y + area.height - bounds.height;
  }

  if (x !== bounds.x || y !== bounds.y) {
    isProgrammaticBounds = true;
    mainWindow.setPosition(x, y);
    isProgrammaticBounds = false;
    rememberWindowBounds();
  }
}

function maybeShowPanelAtCursor() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  const point = screen.getCursorScreenPoint();
  const bounds = mainWindow.getBounds();
  const inside =
    point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height;

  if (inside) {
    showPanel();
  }
}

function handleWindowMove() {
  if (isProgrammaticBounds) {
    return;
  }

  rememberWindowBounds();

  panelSuppressed = true;
  hidePanelNow();

  clearTimeout(snapTimer);
  clearTimeout(moveSettleTimer);
  snapTimer = setTimeout(snapWindowToEdges, 160);
  moveSettleTimer = setTimeout(() => {
    panelSuppressed = false;
    maybeShowPanelAtCursor();
  }, 240);
}

function computePresetPosition(preset, bounds, area) {
  const [vertical, horizontal] = preset.split('-');

  const left = area.x + POSITION_MARGIN;
  const right = area.x + area.width - bounds.width - POSITION_MARGIN;
  const centerX = Math.round(area.x + (area.width - bounds.width) / 2);

  const top = area.y + POSITION_MARGIN;
  const bottom = area.y + area.height - bounds.height - POSITION_MARGIN;
  const centerY = Math.round(area.y + (area.height - bounds.height) / 2);

  const x = { left, center: centerX, right }[horizontal] ?? centerX;
  const y = { top, center: centerY, bottom }[vertical] ?? centerY;

  return { x, y };
}

function moveToPreset(preset) {
  if (!mainWindow || mainWindow.isDestroyed() || !POSITION_PRESETS.includes(preset)) {
    return settings;
  }

  const bounds = mainWindow.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  const { x, y } = computePresetPosition(preset, bounds, area);

  isProgrammaticBounds = true;
  mainWindow.setPosition(x, y);
  isProgrammaticBounds = false;

  const next = applySettings({ window: { x, y, position: preset } }, { persistImmediately: true });
  pushSettings();
  rebuildTrayMenu();
  return next;
}

function cyclePositionPreset() {
  const currentIndex = POSITION_PRESETS.indexOf(settings.window.position);
  const nextPreset = POSITION_PRESETS[(currentIndex + 1) % POSITION_PRESETS.length];
  moveToPreset(nextPreset);
}

function setClickThrough(value) {
  clickThrough = Boolean(value);
  applySettings({ window: { clickThrough } }, { persistImmediately: true });

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setIgnoreMouseEvents(clickThrough, { forward: true });
    mainWindow.webContents.send('clickthrough:changed', clickThrough);
  }

  if (clickThrough) {
    hidePanelNow();
  }

  pushSettings();
  rebuildTrayMenu();
  return clickThrough;
}

/* Control panel window */
function createPanelWindow() {
  panelWindow = new BrowserWindow({
    width: 240,
    height: 336,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    focusable: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  panelWindow.setAlwaysOnTop(true, 'screen-saver');
  panelWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'panel.html'));
}

function positionPanel() {
  if (!panelWindow || panelWindow.isDestroyed() || !mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  const cam = mainWindow.getBounds();
  const area = screen.getDisplayMatching(cam).workArea;
  const { width: pw, height: ph } = panelWindow.getBounds();

  let x = cam.x + cam.width + PANEL_GAP;
  let y = cam.y;

  if (x + pw > area.x + area.width) {
    x = cam.x - pw - PANEL_GAP;
  }

  if (x < area.x) {
    x = Math.round(cam.x + (cam.width - pw) / 2);
    y = cam.y + cam.height + PANEL_GAP;
  }

  x = Math.min(Math.max(x, area.x), area.x + area.width - pw);
  y = Math.min(Math.max(y, area.y), area.y + area.height - ph);

  panelWindow.setBounds({ x, y, width: pw, height: ph });
}

function showPanel() {
  clearTimeout(panelHideTimer);

  if (!panelWindow || panelWindow.isDestroyed() || clickThrough || panelSuppressed || (mainWindow && !mainWindow.isVisible())) {
    return;
  }

  if (!panelVisible) {
    panelVisible = true;
    positionPanel();
    panelWindow.showInactive();
  }

  panelWindow.webContents.send('panel:visible', true);
}

function scheduleHidePanel() {
  clearTimeout(panelHideTimer);
  panelHideTimer = setTimeout(() => {
    panelVisible = false;

    if (panelWindow && !panelWindow.isDestroyed()) {
      panelWindow.webContents.send('panel:visible', false);
      setTimeout(() => {
        if (!panelVisible && panelWindow && !panelWindow.isDestroyed()) {
          panelWindow.hide();
        }
      }, 200);
    }
  }, 260);
}

function hidePanelNow() {
  clearTimeout(panelHideTimer);
  panelVisible = false;

  if (panelWindow && !panelWindow.isDestroyed()) {
    panelWindow.hide();
  }
}

function configureMediaPermissions() {
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => permission === 'media');
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media');
  });
}

function createWindow() {
  const bounds = getWindowBounds();
  const iconPath = getWindowIconPath();

  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: SIZE_LIMITS.minWidth,
    minHeight: SIZE_LIMITS.minHeight,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: settings.window.alwaysOnTop,
    backgroundColor: '#00000000',
    skipTaskbar: false,
    title: '摄像头悬浮窗',
    ...(iconPath ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.setAlwaysOnTop(settings.window.alwaysOnTop, 'screen-saver');
  applyMinimumSize();
  mainWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));

  mainWindow.on('move', handleWindowMove);
  mainWindow.on('resize', () => {
    if (!isProgrammaticBounds) {
      rememberWindowBounds();
    }
  });
  mainWindow.on('close', flushSave);
}

function toggleWindowVisibility() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }

  rebuildTrayMenu();
}

function sendShortcut(action) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  if (action === 'toggleWindow') {
    toggleWindowVisibility();
    return;
  }

  if (action === 'cyclePosition') {
    cyclePositionPreset();
    return;
  }

  if (action === 'toggleClickThrough') {
    setClickThrough(!clickThrough);
    return;
  }

  if (!mainWindow.isVisible()) {
    mainWindow.showInactive();
  }

  mainWindow.webContents.send('shortcut:triggered', action);
}

function getShortcutCandidates(action, accelerator) {
  const candidates = Array.isArray(accelerator) ? accelerator : [accelerator];
  return [...new Set([...candidates, ...(shortcutFallbacks[action] || [])].filter(Boolean))];
}

function registerShortcut(accelerator, action) {
  for (const candidate of getShortcutCandidates(action, accelerator)) {
    const registered = globalShortcut.register(candidate, () => sendShortcut(action));

    if (registered) {
      if (candidate !== accelerator) {
        log.info(`快捷键 ${accelerator} 被占用，已使用备用快捷键：${candidate}`);
      }

      return candidate;
    }
  }

  log.warn(`快捷键注册失败：${action}`);
  return null;
}

function registerGlobalShortcuts() {
  globalShortcut.unregisterAll();

  for (const [action, accelerator] of Object.entries(settings.shortcuts)) {
    effectiveShortcuts[action] = registerShortcut(accelerator, action);
  }
}

function getEffectiveShortcuts() {
  return Object.keys(shortcutLabels).map((action) => ({
    action,
    label: shortcutLabels[action],
    accelerator: effectiveShortcuts[action] || settings.shortcuts[action],
    fallback: Boolean(effectiveShortcuts[action]) && effectiveShortcuts[action] !== settings.shortcuts[action]
  }));
}

function setShape(shape, { fromTray = false } = {}) {
  if (!VALID_SHAPES.includes(shape)) {
    return;
  }

  applySettings({ appearance: { shape } }, { persistImmediately: fromTray });

  if (settings.appearance.shape === 'circle') {
    applyWindowSize(mainWindow ? mainWindow.getBounds().width : settings.window.width, {
      persistImmediately: fromTray
    });
  }

  pushSettings();
  rebuildTrayMenu();
}

function setAlwaysOnTop(value) {
  applySettings({ window: { alwaysOnTop: value } }, { persistImmediately: true });

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(value, 'screen-saver');
  }

  pushSettings();
  rebuildTrayMenu();
}

function quitApp() {
  flushSave();
  app.isQuitting = true;
  app.quit();
}

function rebuildTrayMenu() {
  if (!tray) {
    return;
  }

  const isVisible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());

  const menu = Menu.buildFromTemplate([
    {
      label: isVisible ? '隐藏窗口' : '显示窗口',
      click: toggleWindowVisibility
    },
    { type: 'separator' },
    {
      label: '画面形状',
      submenu: VALID_SHAPES.map((shape) => ({
        label: { circle: '圆形', rounded: '圆角', rectangle: '矩形' }[shape],
        type: 'radio',
        checked: settings.appearance.shape === shape,
        click: () => setShape(shape, { fromTray: true })
      }))
    },
    {
      label: '画面位置',
      submenu: [
        { key: 'top-left', label: '左上' },
        { key: 'top-center', label: '上中' },
        { key: 'top-right', label: '右上' },
        { key: 'center-left', label: '左中' },
        { key: 'center', label: '居中' },
        { key: 'center-right', label: '右中' },
        { key: 'bottom-left', label: '左下' },
        { key: 'bottom-center', label: '下中' },
        { key: 'bottom-right', label: '右下' }
      ].map(({ key, label }) => ({
        label,
        type: 'radio',
        checked: settings.window.position === key,
        click: () => moveToPreset(key)
      }))
    },
    {
      label: '窗口置顶',
      type: 'checkbox',
      checked: settings.window.alwaysOnTop,
      click: (item) => setAlwaysOnTop(item.checked)
    },
    {
      label: '点击穿透',
      type: 'checkbox',
      checked: clickThrough,
      click: (item) => setClickThrough(item.checked)
    },
    { type: 'separator' },
    { label: '退出', click: quitApp }
  ]);

  tray.setContextMenu(menu);
}

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('摄像头悬浮窗');
  tray.on('click', toggleWindowVisibility);
  rebuildTrayMenu();
}

function registerIpcHandlers() {
  ipcMain.handle('app:get-version', () => app.getVersion());
  ipcMain.handle('app:quit', quitApp);
  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('shortcuts:get-effective', () => getEffectiveShortcuts());

  ipcMain.handle('settings:update', (_event, partialSettings) => {
    const previousRatio = settings.appearance.ratio;
    applySettings(partialSettings);

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(settings.window.alwaysOnTop, 'screen-saver');
    }

    if (settings.appearance.ratio !== previousRatio || settings.appearance.shape === 'circle') {
      applyWindowSize(mainWindow ? mainWindow.getBounds().width : settings.window.width);
    }

    registerGlobalShortcuts();
    rebuildTrayMenu();
    pushSettings();
    return settings;
  });

  ipcMain.handle('hover:change', (_event, entering) => {
    if (entering) {
      showPanel();
    } else {
      scheduleHidePanel();
    }
  });

  ipcMain.handle('drag:start', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }

    dragSession = { cursor: screen.getCursorScreenPoint(), bounds: mainWindow.getBounds() };
    panelSuppressed = true;
    hidePanelNow();
  });

  ipcMain.handle('drag:move', () => {
    if (!mainWindow || mainWindow.isDestroyed() || !dragSession) {
      return;
    }

    const point = screen.getCursorScreenPoint();
    const { cursor, bounds } = dragSession;

    isProgrammaticBounds = true;
    mainWindow.setBounds({
      x: Math.round(bounds.x + (point.x - cursor.x)),
      y: Math.round(bounds.y + (point.y - cursor.y)),
      width: bounds.width,
      height: bounds.height
    });
    isProgrammaticBounds = false;
  });

  ipcMain.handle('drag:end', () => {
    dragSession = null;
    rememberWindowBounds();
    clearTimeout(snapTimer);
    snapTimer = setTimeout(snapWindowToEdges, 120);
    panelSuppressed = false;
    maybeShowPanelAtCursor();
  });

  ipcMain.handle('panel:resize', (_event, size) => {
    if (panelWindow && !panelWindow.isDestroyed() && size) {
      const bounds = panelWindow.getBounds();
      panelWindow.setBounds({
        ...bounds,
        width: Math.round(size.width || bounds.width),
        height: Math.round(size.height || bounds.height)
      });

      if (panelVisible) {
        positionPanel();
      }
    }
  });

  ipcMain.handle('status:set', (_event, status) => {
    if (panelWindow && !panelWindow.isDestroyed()) {
      panelWindow.webContents.send('status:changed', status);
    }
  });

  ipcMain.handle('devices:set', (_event, devices) => {
    if (panelWindow && !panelWindow.isDestroyed()) {
      panelWindow.webContents.send('devices:changed', devices);
    }
  });

  ipcMain.handle('window:hide', () => {
    mainWindow?.hide();
    hidePanelNow();
    rebuildTrayMenu();
  });

  ipcMain.handle('window:close', quitApp);
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:resize-by', (_event, delta) => {
    const bounds = mainWindow ? mainWindow.getBounds() : settings.window;
    return applyWindowSize(bounds.width + (Number(delta) || 0), { persistImmediately: true });
  });
  ipcMain.handle('window:set-width', (_event, width) => applyWindowSize(width));
  ipcMain.handle('window:get-bounds', () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : null));
  ipcMain.handle('window:move-to', (_event, position) => {
    if (!mainWindow || mainWindow.isDestroyed() || !position) {
      return;
    }

    mainWindow.setPosition(Math.round(position.x), Math.round(position.y));
  });
  ipcMain.handle('window:move-preset', (_event, preset) => moveToPreset(preset));
  ipcMain.handle('app:set-click-through', (_event, value) => setClickThrough(value));
  ipcMain.handle('system:open-camera-settings', async () => {
    try {
      await shell.openExternal('ms-settings:privacy-webcam');
      return true;
    } catch (error) {
      log.warn(`打开系统摄像头设置失败：${error.message}`);
      return false;
    }
  });
}

app.whenReady().then(() => {
  loadSettings();
  configureMediaPermissions();
  registerIpcHandlers();
  createWindow();
  createPanelWindow();
  createTray();
  registerGlobalShortcuts();

  clickThrough = Boolean(settings.window.clickThrough);
  if (clickThrough && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else {
      mainWindow?.show();
    }
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  flushSave();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
