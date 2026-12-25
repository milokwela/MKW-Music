'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mkwDesktop', {
  isDesktop: true,
  openSettings: () => ipcRenderer.send('mkw:open-settings'),
  onSettingsChanged: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, settings) => callback(settings);
    ipcRenderer.on('mkw:settings:changed', listener);
    return () => ipcRenderer.removeListener('mkw:settings:changed', listener);
  },
  sendMediaAction: (action) => ipcRenderer.send('mkw:media-control', action),
  reportPlayback: (state) => ipcRenderer.send('mkw:track-state', state),
  onMediaVolume: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, delta) => callback(delta);
    ipcRenderer.on('mkw:media-volume', listener);
    return () => ipcRenderer.removeListener('mkw:media-volume', listener);
  },
  onMediaSeek: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, seconds) => callback(seconds);
    ipcRenderer.on('mkw:media-seek', listener);
    return () => ipcRenderer.removeListener('mkw:media-seek', listener);
  },
  onMediaControl: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('mkw:media-control', listener);
    return () => ipcRenderer.removeListener('mkw:media-control', listener);
  },
  toggleFullscreen: () => ipcRenderer.invoke('mkw:window:action', 'fullscreen')
});

function clickFirst(selectors) {
  for (const selector of selectors) {
    const element = document.querySelector(selector);
    if (element && !element.disabled) {
      element.click();
      return true;
    }
  }
  return false;
}
function performMediaAction(action) {
  if (action === 'toggle') clickFirst(['#mini-toggle', '#fp-toggle']);
  if (action === 'next') clickFirst(['#mini-next', '#fp-next']);
  if (action === 'previous') clickFirst(['#fp-prev']);
}

function mountDesktopMode() {
  if (!document.body || document.documentElement.classList.contains('mkw-desktop-app')) return;
  document.documentElement.classList.add('mkw-desktop-app');
  const style = document.createElement('style');
  style.id = 'mkw-desktop-app-style';
  style.textContent = [
    'html.mkw-desktop-app { min-height:100% !important; height:auto !important; overflow-x:hidden !important; overflow-y:auto !important; scrollbar-gutter:stable; }',
    'html.mkw-desktop-app body { box-sizing:border-box !important; min-height:100vh !important; height:auto !important; overflow-x:hidden !important; overflow-y:auto !important; padding:0 !important; overscroll-behavior-y:contain; }',
    'html.mkw-desktop-app #app { width:min(100% - 64px,1480px) !important; max-width:1480px !important; min-height:calc(100vh - 24px) !important; margin:0 auto !important; padding-bottom:28px; }',
    'html.mkw-desktop-app #auth-screen { min-height:calc(100vh - 32px) !important; }',
    'html.mkw-desktop-app #dock { left:50% !important; right:auto !important; width:min(1120px,calc(100vw - 80px)) !important; transform:translateX(-50%); padding-bottom:14px !important; }',
    'html.mkw-desktop-app #bottom-nav, html.mkw-desktop-app #bottom-nav .nav-inner { max-width:1120px !important; }',
    'html.mkw-desktop-app #mini-player { max-width:720px !important; }',
    'html.mkw-desktop-app #sheet { max-width:min(980px,calc(100vw - 48px)) !important; max-height:88vh !important; }',
    'html.mkw-desktop-app #view-search, html.mkw-desktop-app #view-library, html.mkw-desktop-app #view-chats, html.mkw-desktop-app #view-profile { min-height:calc(100vh - 100px); }',
    '@media (max-width:1040px) { html.mkw-desktop-app #app { width:calc(100% - 32px) !important; } html.mkw-desktop-app #dock { width:calc(100% - 32px) !important; } }'
  ].join('\n');
  document.head.appendChild(style);

  const emitTrackState = () => {
    const mini = document.querySelector('#mini-player');
    const title = document.querySelector('#mini-title')?.textContent?.trim() || '';
    const artist = document.querySelector('#mini-artist')?.textContent?.trim() || '';
    const art = document.querySelector('#mini-art img');
    ipcRenderer.send('mkw:track-state', {
      hasTrack: Boolean(title && mini && !mini.hidden),
      playing: document.body.classList.contains('is-playing'),
      title,
      artist,
      artwork: art?.src || '',
      time: Number(document.querySelector('#preview-player')?.currentTime) || 0,
      duration: Number(document.querySelector('#preview-player')?.duration) || 0
    });
  };
  const nodes = [
    document.querySelector('#mini-player'),
    document.querySelector('#mini-title'),
    document.querySelector('#mini-artist'),
    document.querySelector('#mini-art')
  ].filter(Boolean);
  if (window.MutationObserver) {
    // Не наблюдаем весь body с subtree: анимированные элементы сайта создавали
    // тысячи лишних callback'ов и со временем забивали главный поток (в т.ч. wheel).
    const playerObserver = new MutationObserver(emitTrackState);
    for (const node of nodes) playerObserver.observe(node, {
      subtree: true, childList: true, characterData: true, attributes: true
    });
    const bodyObserver = new MutationObserver(emitTrackState);
    bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'F11') {
      event.preventDefault();
      window.mkwDesktop?.toggleFullscreen();
    }
  });
  window.mkwDesktop?.onSettingsChanged(emitTrackState);
  window.mkwDesktop?.onMediaControl(performMediaAction);
  emitTrackState();
  window.setInterval(emitTrackState, 850);
}
window.addEventListener('DOMContentLoaded', mountDesktopMode, { once: true });
