'use strict';

const { autoUpdater } = require('electron-updater');

function createUpdater({ app, Notification, onState } = {}) {
  let enabled = false;
  let interval = null;
  let checking = false;
  let downloaded = false;
  let state = {
    status: 'idle',
    message: 'Автообновление готово к проверке',
    currentVersion: app && app.getVersion ? app.getVersion() : '—',
    version: '',
    progress: 0
  };

  const emit = (patch) => {
    state = { ...state, ...patch, currentVersion: app && app.getVersion ? app.getVersion() : state.currentVersion };
    try { if (typeof onState === 'function') onState({ ...state }); } catch { /* optional UI */ }
  };

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = console;

  autoUpdater.on('checking-for-update', () => {
    emit({ status: 'checking', message: 'Проверяем наличие обновлений…', progress: 0, version: '' });
  });
  autoUpdater.on('update-available', (info) => {
    emit({
      status: 'downloading',
      message: 'Найдена версия ' + info.version + '. Скачиваем автоматически…',
      version: info.version,
      progress: 0
    });
  });
  autoUpdater.on('update-not-available', (info) => {
    downloaded = false;
    emit({
      status: 'latest',
      message: 'Установлена последняя версия Windows-приложения',
      version: (info && info.version) || '',
      progress: 100
    });
  });
  autoUpdater.on('download-progress', (progress) => {
    emit({
      status: 'downloading',
      message: 'Скачиваем обновление… ' + Math.round(progress.percent || 0) + '%',
      progress: Math.max(0, Math.min(100, Number(progress.percent) || 0)),
      bytesPerSecond: Number(progress.bytesPerSecond) || 0
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    downloaded = true;
    emit({
      status: 'ready',
      message: 'Версия ' + info.version + ' загружена. Перезапустите MKW Music для установки.',
      version: info.version,
      progress: 100
    });
    try {
      if (Notification && Notification.isSupported && Notification.isSupported()) {
        new Notification({
          title: 'MKW Music обновлён',
          body: 'Версия ' + info.version + ' готова. Перезапустите приложение для установки.'
        }).show();
      }
    } catch { /* Windows notifications may be disabled */ }
  });
  autoUpdater.on('error', (error) => {
    emit({
      status: 'error',
      message: error && error.message ? 'Ошибка обновления: ' + String(error.message).slice(0, 180) : 'Не удалось проверить обновления',
      progress: 0
    });
  });

  async function check(manual = false) {
    if (!app || !app.isPackaged) {
      if (manual) emit({ status: 'error', message: 'Проверка обновлений доступна в установленной версии', progress: 0 });
      return state;
    }
    if (!enabled && !manual) return state;
    if (checking) return state;
    checking = true;
    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      emit({
        status: 'error',
        message: error && error.message ? 'Ошибка обновления: ' + String(error.message).slice(0, 180) : 'Не удалось проверить обновления',
        progress: 0
      });
    } finally {
      checking = false;
    }
    return { ...state };
  }

  function setEnabled(value) {
    enabled = value === true;
    if (interval) { clearInterval(interval); interval = null; }
    if (enabled && app && app.isPackaged) {
      const initial = setTimeout(() => check(false), 12000);
      if (initial.unref) initial.unref();
      interval = setInterval(() => check(false), 4 * 60 * 60 * 1000);
      if (interval.unref) interval.unref();
    }
  }

  function install() {
    if (!downloaded) return false;
    autoUpdater.quitAndInstall(false, true);
    return true;
  }

  function close() {
    if (interval) clearInterval(interval);
    interval = null;
  }

  return {
    check: () => check(true),
    install,
    setEnabled,
    getState: () => ({ ...state }),
    close
  };
}

module.exports = { createUpdater };
