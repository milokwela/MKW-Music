'use strict';

const path = require('node:path');
const fs = require('node:fs');
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  nativeImage,
  ipcMain,
  globalShortcut,
  shell,
  session
} = require('electron');

const APP_URL = 'https://mkwmusic.ru/';
const APP_HOSTS = new Set(['mkwmusic.ru', 'www.mkwmusic.ru']);
const APP_ORIGIN = 'https://mkwmusic.ru';
const WINDOW_MIN_WIDTH = 900;
const WINDOW_MIN_HEIGHT = 620;

let mainWindow = null;
let tray = null;
let quitting = false;

app.setAppUserModelId('ru.mkwmusic.desktop');

const hasSingleInstance = app.requestSingleInstanceLock();
if (!hasSingleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

function isAppUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === 'https:' && APP_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function getIcon() {
  const iconPath = path.join(__dirname, 'icon.png');
  if (fs.existsSync(iconPath)) return nativeImage.createFromPath(iconPath);
  return nativeImage.createFromDataURL(
    'data:image/svg+xml;base64,' +
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="18" fill="#17121c"/><path d="M32 9 38 25 55 32 38 39 32 55 25 39 9 32 25 25Z" fill="#ed78b3"/></svg>').toString('base64')
  );
}

function sendMediaAction(action) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('mkw:media-control', action);
}

function updateWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('mkw:window-state', {
    maximized: mainWindow.isMaximized(),
    fullscreen: mainWindow.isFullScreen()
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: WINDOW_MIN_WIDTH,
    minHeight: WINDOW_MIN_HEIGHT,
    show: false,
    frame: false,
    thickFrame: true,
    backgroundColor: '#09080c',
    autoHideMenuBar: true,
    title: 'MKW Music',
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
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) {
      setImmediate(() => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(url);
      });
    } else {
      try {
        const parsed = new URL(url);
        if (['https:', 'http:', 'mailto:'].includes(parsed.protocol)) {
          void shell.openExternal(url);
        }
      } catch {
        // Ignore unsupported or malformed URLs.
      }
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    try {
      const parsed = new URL(url);
      if (['https:', 'http:', 'mailto:'].includes(parsed.protocol)) {
        void shell.openExternal(url);
      }
    } catch {
      // Ignore unsupported or malformed URLs.
    }
  });

  mainWindow.on('maximize', updateWindowState);
  mainWindow.on('unmaximize', updateWindowState);
  mainWindow.on('enter-full-screen', updateWindowState);
  mainWindow.on('leave-full-screen', updateWindowState);
  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.show();
    mainWindow.focus();
    updateWindowState();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(APP_URL).catch((error) => {
    console.error('Не удалось открыть MKW Music:', error);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });
}

function createTray() {
  if (tray) return;
  tray = new Tray(getIcon().resize({ width: 16, height: 16 }));
  tray.setToolTip('MKW Music');

  const rebuildMenu = () => {
    const startupEnabled = Boolean(app.getLoginItemSettings().openAtLogin);
    tray.setContextMenu(Menu.buildFromTemplate([
      {
        label: 'Открыть MKW Music',
        click: () => {
          if (!mainWindow) createWindow();
          else {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
          }
        }
      },
      { type: 'separator' },
      { label: 'Предыдущий трек', click: () => sendMediaAction('previous') },
      { label: 'Воспроизвести / пауза', click: () => sendMediaAction('toggle') },
      { label: 'Следующий трек', click: () => sendMediaAction('next') },
      { type: 'separator' },
      {
        label: 'Запускать вместе с Windows',
        type: 'checkbox',
        checked: startupEnabled,
        click: (item) => {
          app.setLoginItemSettings({ openAtLogin: item.checked });
          rebuildMenu();
        }
      },
      { type: 'separator' },
      {
        label: 'Выйти',
        click: () => {
          quitting = true;
          app.quit();
        }
      }
    ]));
  };

  rebuildMenu();
  tray.on('double-click', () => {
    if (!mainWindow) createWindow();
    else {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

ipcMain.on('mkw:window', (event, command) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return;
  switch (command) {
    case 'minimize':
      mainWindow.minimize();
      break;
    case 'maximize':
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
      break;
    case 'close':
      mainWindow.close();
      break;
    case 'fullscreen':
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      break;
    default:
      break;
  }
});

ipcMain.handle('mkw:startup:get', (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;
  return Boolean(app.getLoginItemSettings().openAtLogin);
});

ipcMain.handle('mkw:startup:set', (event, enabled) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;
  app.setLoginItemSettings({ openAtLogin: enabled === true });
  return Boolean(app.getLoginItemSettings().openAtLogin);
});

const allowedPermissions = new Set([
  'media',
  'notifications',
  'clipboard-sanitized-write',
  'fullscreen'
]);

app.whenReady().then(() => {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    let origin = '';
    try {
      origin = new URL(details.requestingUrl || '').origin;
    } catch {
      callback(false);
      return;
    }
    callback(origin === APP_ORIGIN && allowedPermissions.has(permission));
  });

  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    let origin = '';
    try {
      origin = new URL(requestingOrigin || '').origin;
    } catch {
      return false;
    }
    return origin === APP_ORIGIN && allowedPermissions.has(permission);
  });

  createWindow();
  createTray();

  globalShortcut.register('MediaPlayPause', () => sendMediaAction('toggle'));
  globalShortcut.register('MediaNextTrack', () => sendMediaAction('next'));
  globalShortcut.register('MediaPreviousTrack', () => sendMediaAction('previous'));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
});

app.on('before-quit', () => {
  quitting = true;
  globalShortcut.unregisterAll();
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !quitting) app.quit();
});
