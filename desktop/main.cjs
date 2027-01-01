'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { DEFAULT_ROUTE, validateRoute, applyRoute, checkConnection } = require('./connection.cjs');
const { createDiscordPresence } = require('./discord.cjs');
const { createUpdater } = require('./updater.cjs');
const { fitWindowBounds } = require('./window-layout.cjs');
const {
  app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, globalShortcut,
  shell, session, screen, Notification
} = require('electron');

const APP_URL = 'https://mkwmusic.ru/';
const APP_HOSTS = new Set(['mkwmusic.ru', 'www.mkwmusic.ru']);
const APP_ORIGIN = 'https://mkwmusic.ru';
const MIN_WIDTH = 960;
const MIN_HEIGHT = 640;
const DISCORD_APPLICATION_ID = '1566880916784029786';

const DEFAULT_SETTINGS = Object.freeze({
  islandEnabled: true,
  islandPreview: false,
  showWhenPaused: false,
  showProgress: true,
  islandSize: 'compact',
  islandPosition: 'center',
  islandX: null,
  islandY: null,
  autoStart: false,
  startMinimized: false,
  autoUpdate: true,
  discordEnabled: true,
  minimizeToTray: true,
  trackNotifications: false,
  taskbarProgress: true,
  globalHotkeys: true
});

let desktopSettings = { ...DEFAULT_SETTINGS };
let mainWindow = null;
let islandWindow = null;
let connectionWindow = null;
let connectionRoute = { ...DEFAULT_ROUTE };
let connectionWarning = '';
let connectionBusy = false;
const CONNECTION_PAGE = pathToFileURL(path.join(__dirname, 'connection.html')).href;
const OFFLINE_PAGE = pathToFileURL(path.join(__dirname, 'offline.html')).href;
let tray = null;
let quitting = false;
let launchHidden = false;
let windowStateTimer = null;
let appPageReady = false;
let pendingSettingsOpen = false;
let offlinePageActive = false;
let updater = null;
let discordPresence = null;
let discordStatus = { connected: false, message: 'Ожидание Discord' };
let mediaState = { hasTrack: false, trackId: '', playing: false, title: '', artist: '', artwork: '', time: 0, duration: 0 };
let previewStartedAt = Date.now();
let previewOffset = 74;
let lastNotifiedTrackId = ''; 

app.setAppUserModelId('ru.mkwmusic.desktop');
const hasSingleInstance = app.requestSingleInstanceLock();
if (!hasSingleInstance) app.quit();
else app.on('second-instance', showMainWindow);

function isAppUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' && APP_HOSTS.has(url.hostname);
  } catch { return false; }
}

function getIcon() {
  const iconPath = path.join(__dirname, 'icon.png');
  if (fs.existsSync(iconPath)) return nativeImage.createFromPath(iconPath);
  return nativeImage.createFromDataURL('data:image/svg+xml;base64,' +
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="18" fill="#17121c"/><path d="M32 9 38 25 55 32 38 39 32 55 25 39 9 32 25 25Z" fill="#ed78b3"/></svg>').toString('base64'));
}

function settingsPath() { return path.join(app.getPath('userData'), 'desktop-settings.json'); }
function windowStatePath() { return path.join(app.getPath('userData'), 'window-state.json'); }

function readWindowState() {
  try {
    const value = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8'));
    if (value && Number.isFinite(value.x) && Number.isFinite(value.y) &&
        Number.isFinite(value.width) && Number.isFinite(value.height)) return value;
  } catch { /* first launch or damaged state: use a safe default */ }
  return null;
}

function getWindowLayout() {
  const saved = readWindowState();
  const fallback = screen.getPrimaryDisplay();
  let display = fallback;
  if (saved) {
    try { display = screen.getDisplayMatching(saved); } catch { display = fallback; }
  }
  return fitWindowBounds(display.workArea, saved);
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized() || mainWindow.isFullScreen()) return;
  try {
    const bounds = mainWindow.getNormalBounds();
    fs.mkdirSync(path.dirname(windowStatePath()), { recursive: true });
    fs.writeFileSync(windowStatePath(), JSON.stringify({
      ...bounds,
      maximized: mainWindow.isMaximized()
    }, null, 2), 'utf8');
  } catch (error) {
    console.warn('Не удалось сохранить размер окна Windows:', error);
  }
}

function scheduleWindowStateSave() {
  if (windowStateTimer) clearTimeout(windowStateTimer);
  windowStateTimer = setTimeout(() => {
    windowStateTimer = null;
    saveWindowState();
  }, 450);
  if (windowStateTimer.unref) windowStateTimer.unref();
}

function normalizeSettings(input = {}) {
  const next = { ...DEFAULT_SETTINGS };
  if (typeof input.islandEnabled === 'boolean') next.islandEnabled = input.islandEnabled;
  if (typeof input.islandPreview === 'boolean') next.islandPreview = input.islandPreview;
  if (typeof input.showWhenPaused === 'boolean') next.showWhenPaused = input.showWhenPaused;
  if (typeof input.showProgress === 'boolean') next.showProgress = input.showProgress;
  if (['compact', 'regular', 'wide'].includes(input.islandSize)) next.islandSize = input.islandSize;
  if (['left', 'center', 'right'].includes(input.islandPosition)) next.islandPosition = input.islandPosition;
  // User-dragged coordinates are intentionally ignored: the island is anchored to the screen.
  if (typeof input.autoStart === 'boolean') next.autoStart = input.autoStart;
  if (typeof input.startMinimized === 'boolean') next.startMinimized = input.startMinimized;
  if (typeof input.autoUpdate === 'boolean') next.autoUpdate = input.autoUpdate;
  if (typeof input.discordEnabled === 'boolean') next.discordEnabled = input.discordEnabled;
  if (typeof input.minimizeToTray === 'boolean') next.minimizeToTray = input.minimizeToTray;
  if (typeof input.trackNotifications === 'boolean') next.trackNotifications = input.trackNotifications;
  if (typeof input.taskbarProgress === 'boolean') next.taskbarProgress = input.taskbarProgress;
  if (typeof input.globalHotkeys === 'boolean') next.globalHotkeys = input.globalHotkeys;
  return next;
}

function loadDesktopSettings() {
  try { desktopSettings = normalizeSettings(JSON.parse(fs.readFileSync(settingsPath(), 'utf8'))); }
  catch { desktopSettings = { ...DEFAULT_SETTINGS }; }
  const loginSettings = app.getLoginItemSettings();
  launchHidden = Boolean(process.argv.includes('--hidden') || (loginSettings.wasOpenedAtLogin && desktopSettings.startMinimized));
  app.setLoginItemSettings({ openAtLogin: desktopSettings.autoStart, args: desktopSettings.startMinimized ? ['--hidden'] : [] });
}

function persistSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(desktopSettings, null, 2), 'utf8');
  } catch (error) { console.error('Не удалось сохранить настройки Windows:', error); }
}

function isTrustedSender(event) {
  return [mainWindow, islandWindow].some((win) =>
    win && !win.isDestroyed() && event.sender.id === win.webContents.id);
}

function sendMediaAction(action) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (['toggle', 'next', 'previous'].includes(action)) mainWindow.webContents.send('mkw:media-control', action);
}

function sendVolumeDelta(delta) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const value = Number(delta);
  if (!Number.isFinite(value)) return;
  mainWindow.webContents.send('mkw:media-volume', Math.max(-0.2, Math.min(0.2, value)));
}

function registerGlobalShortcuts() {
  globalShortcut.unregisterAll();
  if (!desktopSettings.globalHotkeys) return;
  const entries = [
    ['MediaPlayPause', () => sendMediaAction('toggle')],
    ['MediaNextTrack', () => sendMediaAction('next')],
    ['MediaPreviousTrack', () => sendMediaAction('previous')],
    ['CommandOrControl+,', openSettingsWindow],
    ['Alt+Shift+Space', () => sendMediaAction('toggle')],
    ['Alt+Shift+Left', () => sendMediaAction('previous')],
    ['Alt+Shift+Right', () => sendMediaAction('next')],
    ['Alt+Shift+Up', () => sendVolumeDelta(0.05)],
    ['Alt+Shift+Down', () => sendVolumeDelta(-0.05)],
    ['CommandOrControl+Alt+M', showMainWindow]
  ];
  for (const [accelerator, callback] of entries) {
    try { if (!globalShortcut.register(accelerator, callback)) console.warn('Не удалось зарегистрировать горячую клавишу:', accelerator); }
    catch (error) { console.warn('Ошибка горячей клавиши:', accelerator, error); }
  }
}

function updateTaskbarProgress() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!desktopSettings.taskbarProgress || !mediaState.hasTrack || !(mediaState.duration > 0)) {
    mainWindow.setProgressBar(-1);
    return;
  }
  const progress = Math.max(0, Math.min(1, mediaState.time / mediaState.duration));
  mainWindow.setProgressBar(progress, { mode: mediaState.playing ? 'normal' : 'paused' });
}

function updateTrayTitle() {
  if (!tray) return;
  const name = mediaState.hasTrack ? `${mediaState.title || 'MKW Music'}${mediaState.artist ? ' · ' + mediaState.artist : ''}` : 'MKW Music';
  tray.setToolTip(name.slice(0, 120));
}

function notifyTrack() {
  if (!mediaState.hasTrack || !mediaState.trackId || !mediaState.playing) return;
  const changed = Boolean(lastNotifiedTrackId && lastNotifiedTrackId !== mediaState.trackId);
  if (changed && desktopSettings.trackNotifications) {
    try {
      if (Notification.isSupported()) {
        new Notification({ title: mediaState.title || 'Новый трек', body: mediaState.artist || 'MKW Music', silent: true }).show();
      }
    } catch (error) { console.warn('Уведомление о треке недоступно:', error); }
  }
  lastNotifiedTrackId = mediaState.trackId;
}

function showOfflinePage() {
  if (!mainWindow || mainWindow.isDestroyed() || offlinePageActive) return;
  offlinePageActive = true;
  appPageReady = false;
  mainWindow.loadFile(path.join(__dirname, 'offline.html')).catch((error) => {
    console.error('Не удалось открыть экран автономного режима:', error);
  });
}

function loadAppFromStartup() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  appPageReady = false;
  offlinePageActive = false;
  mainWindow.loadFile(path.join(__dirname, 'startup.html')).then(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.loadURL(APP_URL).catch(showOfflinePage);
    }, 320);
  }).catch(() => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(APP_URL).catch(showOfflinePage);
  });
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function islandDimensions() {
  if (desktopSettings.islandSize === 'compact') return { width: 370, height: 78 };
  if (desktopSettings.islandSize === 'wide') return { width: 560, height: 96 };
  return { width: 480, height: 88 };
}

function islandBounds() {
  const size = islandDimensions();
  const reference = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : screen.getPrimaryDisplay().workArea;
  const area = screen.getDisplayMatching(reference).workArea;
  const width = Math.min(size.width, area.width - 24);
  let x = area.x + Math.round((area.width - width) / 2);
  let y = area.y + 8;
  if (desktopSettings.islandPosition === 'left') x = area.x + 16;
  if (desktopSettings.islandPosition === 'right') x = area.x + area.width - width - 16;
  return { x, y, width, height: size.height };
}

function resizeIsland() {
  if (!islandWindow || islandWindow.isDestroyed()) return;
  const bounds = islandBounds();
  const current = islandWindow.getBounds();
  if (current.x !== bounds.x || current.y !== bounds.y ||
      current.width !== bounds.width || current.height !== bounds.height) {
    islandWindow.setBounds(bounds, false);
  }
  if (!islandWindow.webContents.isLoading()) {
    islandWindow.webContents.send('mkw:island:size', desktopSettings.islandSize);
  }
}

function islandDisplayState() {
  if (desktopSettings.islandPreview && !mediaState.hasTrack) {
    const duration = 218;
    const time = (previewOffset + (Date.now() - previewStartedAt) / 1000) % duration;
    return {
      hasTrack: true, trackId: 'mkw-preview', playing: true,
      title: 'Ночной город', artist: 'MKW Music · Предпросмотр', artwork: '',
      time, duration, showProgress: true, preview: true
    };
  }
  return { ...mediaState, showProgress: desktopSettings.showProgress, preview: false };
}

function shouldShowIsland() {
  if (!desktopSettings.islandEnabled) return false;
  if (desktopSettings.islandPreview && !mediaState.hasTrack) return true;
  if (!mediaState.hasTrack) return false;
  return mediaState.playing || desktopSettings.showWhenPaused;
}

function updateIslandVisibility() {
  if (!islandWindow || islandWindow.isDestroyed()) return;
  if (!shouldShowIsland()) { islandWindow.hide(); return; }
  resizeIsland();
  if (!islandWindow.webContents.isLoading()) islandWindow.webContents.send('mkw:island:state', islandDisplayState());
  islandWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  if (!islandWindow.isVisible()) islandWindow.showInactive();
}

function updateMediaState(input = {}) {
  const wasVisible = shouldShowIsland();
  const num = (value) => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
  mediaState = {
    hasTrack: input.hasTrack === true,
    trackId: typeof input.trackId === 'string' ? input.trackId.slice(0, 160) : '',
    playing: input.playing === true,
    title: typeof input.title === 'string' ? input.title.slice(0, 180) : '',
    artist: typeof input.artist === 'string' ? input.artist.slice(0, 180) : '',
    artwork: typeof input.artwork === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(input.artwork) ? input.artwork : '',
    time: num(input.time),
    duration: num(input.duration)
  };
  if (discordPresence) discordPresence.update(mediaState);
  updateTaskbarProgress();
  updateTrayTitle();
  notifyTrack();
  if (!islandWindow || islandWindow.isDestroyed()) return;
  const visible = shouldShowIsland();
  if (visible !== wasVisible) updateIslandVisibility();
  else if (visible && !islandWindow.webContents.isLoading()) {
    islandWindow.webContents.send('mkw:island:state', islandDisplayState());
  }
}

function applySettings(patch) {
  const safePatch = {};
  if (patch && typeof patch === 'object') {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) safePatch[key] = patch[key];
    }
  }
  const previous = desktopSettings;
  desktopSettings = normalizeSettings({ ...desktopSettings, ...safePatch });
  if (!previous.islandPreview && desktopSettings.islandPreview) { previewOffset = 74; previewStartedAt = Date.now(); }
  app.setLoginItemSettings({ openAtLogin: desktopSettings.autoStart, args: desktopSettings.startMinimized ? ['--hidden'] : [] });
  if (discordPresence && previous.discordEnabled !== desktopSettings.discordEnabled) {
    discordPresence.setEnabled(desktopSettings.discordEnabled);
  }
  if (previous.trackNotifications !== desktopSettings.trackNotifications) {
    lastNotifiedTrackId = mediaState.trackId || '';
  }
  if (updater && previous.autoUpdate !== desktopSettings.autoUpdate) updater.setEnabled(desktopSettings.autoUpdate);
  if (previous.globalHotkeys !== desktopSettings.globalHotkeys) registerGlobalShortcuts();
  updateTaskbarProgress();
  persistSettings();
  resizeIsland();
  updateIslandVisibility();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('mkw:settings:changed', desktopSettings);
  return {
    ...desktopSettings,
    desktopVersion: app.getVersion(),
    updateState: updater ? updater.getState() : null,
    discordState: { ...discordStatus }
  };
}

function createIslandWindow() {
  if (islandWindow && !islandWindow.isDestroyed()) return;
  const bounds = islandBounds();
  islandWindow = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'island-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });
  islandWindow.setAlwaysOnTop(true, 'screen-saver', 1);
  islandWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  islandWindow.on('closed', () => { islandWindow = null; });
  islandWindow.webContents.on('did-finish-load', updateIslandVisibility);
  islandWindow.loadFile(path.join(__dirname, 'island.html')).catch((error) => console.error('Остров:', error));
}

function createMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return;
  const layout = getWindowLayout();
  mainWindow = new BrowserWindow({
    x: layout.x,
    y: layout.y,
    width: layout.width,
    height: layout.height,
    minWidth: layout.minWidth,
    minHeight: layout.minHeight,
    show: false,
    frame: true,
    title: 'MKW Music',
    backgroundColor: '#09080c',
    autoHideMenuBar: true,
    icon: getIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true
    }
  });
  mainWindow.removeMenu();
  mainWindow.on('close', (event) => {
    if (!quitting && desktopSettings.minimizeToTray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) setImmediate(() => mainWindow && !mainWindow.isDestroyed() && mainWindow.loadURL(url));
    else {
      try {
        const parsed = new URL(url);
        if (['https:', 'http:', 'mailto:'].includes(parsed.protocol)) void shell.openExternal(url);
      } catch {}
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('did-finish-load', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (isAppUrl(mainWindow.webContents.getURL())) {
      appPageReady = true;
      offlinePageActive = false;
      if (pendingSettingsOpen) {
        pendingSettingsOpen = false;
        mainWindow.webContents.send('mkw:settings:open');
      }
    }
  });
  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || !isAppUrl(validatedURL)) return;
    console.warn('Не удалось загрузить MKW Music:', errorCode, errorDescription);
    showOfflinePage();
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    try {
      const parsed = new URL(url);
      if (['https:', 'http:', 'mailto:'].includes(parsed.protocol)) void shell.openExternal(url);
    } catch {}
  });
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      event.preventDefault();
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    } else if (input.control && input.key === ',') {
      event.preventDefault();
      openSettingsWindow();
    }
  });
  const refreshWindowLayout = () => {
    scheduleWindowStateSave();
    updateIslandVisibility();
  };
  mainWindow.on('move', refreshWindowLayout);
  mainWindow.on('resize', scheduleWindowStateSave);
  mainWindow.on('maximize', scheduleWindowStateSave);
  mainWindow.on('unmaximize', scheduleWindowStateSave);
  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (layout.maximized) mainWindow.maximize();
    if (launchHidden) { mainWindow.hide(); return; }
    mainWindow.show(); mainWindow.focus();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (windowStateTimer) { clearTimeout(windowStateTimer); windowStateTimer = null; }
    if (islandWindow && !islandWindow.isDestroyed()) islandWindow.close();
    if (process.platform !== 'darwin' && !quitting) app.quit();
  });
  loadAppFromStartup();
}

function openSettingsWindow() {
  showMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!appPageReady) { pendingSettingsOpen = true; return; }
  mainWindow.webContents.send('mkw:settings:open');
}

function connectionPath() { return path.join(app.getPath('userData'), 'connection.json'); }

function saveConnectionRoute(route) {
  const file = connectionPath();
  const temp = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(temp, JSON.stringify(route, null, 2), 'utf8');
    fs.renameSync(temp, file);
  } finally { if (fs.existsSync(temp)) fs.rmSync(temp, { force: true }); }
}

async function restoreConnectionRoute(ses) {
  try {
    let saved = DEFAULT_ROUTE;
    if (fs.existsSync(connectionPath())) saved = JSON.parse(fs.readFileSync(connectionPath(), 'utf8'));
    connectionRoute = await applyRoute(ses, saved);
  } catch (error) {
    console.warn('Не удалось восстановить маршрут подключения:', error.message);
    connectionRoute = { ...DEFAULT_ROUTE };
    connectionWarning = 'Сохранённый маршрут не удалось восстановить. Выбран обычный режим; проверь параметры.';
    try { await applyRoute(ses, DEFAULT_ROUTE); }
    catch { connectionWarning = 'Не удалось настроить подключение. Перезапусти MKW.'; }
  }
}

function openConnectionWindow() {
  if (connectionWindow && !connectionWindow.isDestroyed()) {
    connectionWindow.show(); connectionWindow.focus(); return;
  }
  showMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const win = new BrowserWindow({
    parent: mainWindow, modal: true, width: 540, height: 720,
    minWidth: 420, minHeight: 420, show: false, title: 'Подключение MKW',
    autoHideMenuBar: true, backgroundColor: '#15121b', icon: getIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'connection-preload.cjs'),
      partition: 'mkw-connection-ui', contextIsolation: true, nodeIntegration: false,
      sandbox: true, webSecurity: true
    }
  });
  connectionWindow = win;
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.on('closed', () => { if (connectionWindow === win) connectionWindow = null; });
  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show(); });
  win.loadFile(path.join(__dirname, 'connection.html')).catch(() => { if (!win.isDestroyed()) win.destroy(); });
}

function isConnectionSender(event) {
  return connectionWindow && !connectionWindow.isDestroyed() &&
    event.sender === connectionWindow.webContents &&
    event.senderFrame === connectionWindow.webContents.mainFrame &&
    event.senderFrame.url === CONNECTION_PAGE;
}

ipcMain.on('mkw:connection:open', event => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents ||
      event.senderFrame !== mainWindow.webContents.mainFrame) return;
  if (isAppUrl(event.senderFrame.url) || event.senderFrame.url === OFFLINE_PAGE) openConnectionWindow();
});

ipcMain.handle('mkw:connection:get', event => {
  if (!isConnectionSender(event)) throw new Error('Недоступно');
  return { route: connectionRoute, warning: connectionWarning };
});

ipcMain.handle('mkw:connection:apply', async (event, input) => {
  if (!isConnectionSender(event)) throw new Error('Недоступно');
  if (connectionBusy) return { ok: false, route: connectionRoute, message: 'Уже выполняется проверка или изменение маршрута.' };
  connectionBusy = true;
  const previous = connectionRoute;
  const ses = session.defaultSession;
  try {
    const next = validateRoute(input);
    if (JSON.stringify(previous) !== JSON.stringify(next) || connectionWarning) {
      try {
        await applyRoute(ses, next, { close: true });
        saveConnectionRoute(next);
      } catch (error) {
        try { await applyRoute(ses, previous, { close: true }); }
        catch {
          connectionRoute = { ...DEFAULT_ROUTE };
          try { await applyRoute(ses, DEFAULT_ROUTE, { close: true }); } catch {}
          connectionWarning = 'Не удалось восстановить предыдущий маршрут. Перезапусти MKW.';
        }
        throw new Error('Маршрут не сохранён. ' + (connectionWarning || 'Проверь настройки и повтори.'));
      }
    }
    connectionRoute = next;
    connectionWarning = '';
    return { ok: true, route: connectionRoute };
  } catch (error) {
    return { ok: false, route: connectionRoute, message: error.message };
  } finally { connectionBusy = false; }
});

ipcMain.handle('mkw:connection:check', async event => {
  if (!isConnectionSender(event) || connectionBusy) throw new Error('Недоступно');
  connectionBusy = true;
  try { return await checkConnection(session.defaultSession); }
  finally { connectionBusy = false; }
});

function createTray() {
  if (tray) return;
  tray = new Tray(getIcon().resize({ width: 16, height: 16 }));
  tray.setToolTip('MKW Music');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Открыть MKW Music', click: showMainWindow },
    { label: 'Настройки Windows', click: openSettingsWindow },
    { label: 'Подключение MKW', click: openConnectionWindow },
    { label: 'Проверить обновления Windows', click: () => updater && updater.check() },
    { type: 'separator' },
    { label: 'Предыдущий трек', click: () => sendMediaAction('previous') },
    { label: 'Воспроизвести / пауза', click: () => sendMediaAction('toggle') },
    { label: 'Следующий трек', click: () => sendMediaAction('next') },
    { type: 'separator' },
    {
      label: 'Выключить системный остров',
      type: 'checkbox',
      checked: !desktopSettings.islandEnabled,
      click: (item) => applySettings({ islandEnabled: !item.checked })
    },
    { type: 'separator' },
    { label: 'Выйти полностью', click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on('double-click', showMainWindow);
}

ipcMain.on('mkw:app:retry', (event) => {
  if (!mainWindow || event.sender.id !== mainWindow.webContents.id) return;
  pendingSettingsOpen = false;
  loadAppFromStartup();
});
ipcMain.on('mkw:open-settings', (event) => {
  if (!mainWindow || event.sender.id !== mainWindow.webContents.id) return;
  openSettingsWindow();
});
ipcMain.on('mkw:track-state', (event, state) => {
  if (!mainWindow || event.sender.id !== mainWindow.webContents.id) return;
  updateMediaState(state);
});
ipcMain.on('mkw:island:control', (event, action) => {
  if (!islandWindow || event.sender.id !== islandWindow.webContents.id) return;
  sendMediaAction(action);
});
ipcMain.on('mkw:media-control', (event, action) => {
  if (isTrustedSender(event)) sendMediaAction(action);
});
ipcMain.on('mkw:island:seek', (event, seconds) => {
  if (!islandWindow || event.sender.id !== islandWindow.webContents.id) return;
  const value = Number(seconds);
  if (!Number.isFinite(value) || value < 0) return;
  if (desktopSettings.islandPreview && !mediaState.hasTrack) {
    previewOffset = Math.min(value, 217.9);
    previewStartedAt = Date.now();
    updateIslandVisibility();
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('mkw:media-seek', Math.min(value, mediaState.duration || value));
});
ipcMain.on('mkw:media-volume-adjust', (event, delta) => {
  if (!isTrustedSender(event)) return;
  sendVolumeDelta(delta);
});
ipcMain.handle('mkw:settings:get', (event) => isTrustedSender(event) ? {
  ...desktopSettings,
  desktopVersion: app.getVersion(),
  updateState: updater ? updater.getState() : null,
  discordState: { ...discordStatus }
} : { ...DEFAULT_SETTINGS });
ipcMain.handle('mkw:settings:set', (event, patch) => isTrustedSender(event) ? applySettings(patch) : { ...desktopSettings });
ipcMain.handle('mkw:updates:check', (event) => {
  if (!isTrustedSender(event) || !updater) return false;
  return updater.check();
});
ipcMain.handle('mkw:updates:install', (event) => {
  if (!isTrustedSender(event) || !updater) return false;
  return updater.install();
});
ipcMain.handle('mkw:window:action', (event, action) => {
  if (!mainWindow || event.sender.id !== mainWindow.webContents.id) return false;
  if (action === 'minimize') mainWindow.minimize();
  else if (action === 'maximize') mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
  else if (action === 'fullscreen') mainWindow.setFullScreen(!mainWindow.isFullScreen());
  else if (action === 'close') mainWindow.close();
  else return false;
  return true;
});

const allowedPermissions = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'fullscreen']);
app.whenReady().then(async () => {
  loadDesktopSettings();
  const ses = session.defaultSession;
  await restoreConnectionRoute(ses);
  updater = createUpdater({
    app,
    Notification,
    onState: (state) => {
      for (const win of [mainWindow]) {
        if (win && !win.isDestroyed()) win.webContents.send('mkw:updates:state', state);
      }
    }
  });
  discordPresence = createDiscordPresence({
    clientId: DISCORD_APPLICATION_ID,
    pid: process.pid,
    onStatus: (status) => {
      discordStatus = status;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('mkw:discord:state', status);
    }
  });
  updater.setEnabled(desktopSettings.autoUpdate);
  discordPresence.setEnabled(desktopSettings.discordEnabled);
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    let origin = '';
    try { origin = new URL(details.requestingUrl || '').origin; }
    catch { callback(false); return; }
    callback(origin === APP_ORIGIN && allowedPermissions.has(permission));
  });
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    let origin = '';
    try { origin = new URL(requestingOrigin || '').origin; }
    catch { return false; }
    return origin === APP_ORIGIN && allowedPermissions.has(permission);
  });

  createMainWindow();
  createIslandWindow();
  createTray();
  registerGlobalShortcuts();
  screen.on('display-metrics-changed', updateIslandVisibility);
  screen.on('display-added', updateIslandVisibility);
  screen.on('display-removed', updateIslandVisibility);
  app.on('activate', showMainWindow);
});

app.on('before-quit', () => {
  quitting = true;
  if (windowStateTimer) { clearTimeout(windowStateTimer); windowStateTimer = null; }
  saveWindowState();
  if (updater) updater.close();
  if (discordPresence) discordPresence.close();
  globalShortcut.unregisterAll();
  if (tray) { tray.destroy(); tray = null; }
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !quitting) app.quit();
});
