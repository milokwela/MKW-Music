'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mkwDesktop', {
  minimize: () => ipcRenderer.send('mkw:window', 'minimize'),
  toggleMaximize: () => ipcRenderer.send('mkw:window', 'maximize'),
  close: () => ipcRenderer.send('mkw:window', 'close'),
  toggleFullscreen: () => ipcRenderer.send('mkw:window', 'fullscreen'),
  getStartup: () => ipcRenderer.invoke('mkw:startup:get'),
  setStartup: (enabled) => ipcRenderer.invoke('mkw:startup:set', enabled),
  onWindowState: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('mkw:window-state', listener);
    return () => ipcRenderer.removeListener('mkw:window-state', listener);
  },
  onMediaControl: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('mkw:media-control', listener);
    return () => ipcRenderer.removeListener('mkw:media-control', listener);
  }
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

function mountDesktopChrome() {
  if (!document.body || document.getElementById('mkw-desktop-bar')) return;

  document.documentElement.classList.add('mkw-desktop-app');

  const style = document.createElement('style');
  style.id = 'mkw-desktop-styles';
  style.textContent = `
    html.mkw-desktop-app, html.mkw-desktop-app body {
      height: 100% !important;
      min-height: 100% !important;
      overflow: hidden !important;
    }
    html.mkw-desktop-app body {
      box-sizing: border-box !important;
      padding-top: 46px !important;
    }
    html.mkw-desktop-app #auth-screen {
      min-height: calc(100vh - 46px) !important;
    }
    @media (min-width: 900px) {
      html.mkw-desktop-app #app {
        width: min(100%, calc(100vw - 52px)) !important;
        max-width: 1240px !important;
      }
      html.mkw-desktop-app #bottom-nav .nav-inner {
        max-width: min(1100px, 100%) !important;
      }
      html.mkw-desktop-app #sheet {
        max-width: min(1000px, calc(100vw - 40px)) !important;
      }
    }
    #mkw-desktop-bar {
      position: fixed; z-index: 999999; inset: 0 0 auto; height: 46px;
      display: flex; align-items: center; justify-content: space-between;
      padding: 0 8px 0 14px; box-sizing: border-box;
      background: rgba(8,7,11,.96); color: #fff;
      border-bottom: 1px solid rgba(255,255,255,.07);
      -webkit-app-region: drag; user-select: none;
      font: 600 12px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    #mkw-desktop-bar * { box-sizing: border-box; }
    #mkw-desktop-bar button { -webkit-app-region: no-drag; }
    #mkw-desktop-brand {
      width: 170px; min-width: 140px; display: flex; align-items: center; gap: 9px;
      color: rgba(255,255,255,.88); letter-spacing: .12em; font-weight: 800;
      font-size: 11px; white-space: nowrap; -webkit-app-region: no-drag;
    }
    #mkw-desktop-brand img {
      width: 25px; height: 25px; border-radius: 8px; object-fit: cover;
      box-shadow: 0 0 16px rgba(230,110,170,.16);
    }
    #mkw-desktop-island {
      position: absolute; left: 50%; top: 5px; transform: translateX(-50%);
      width: min(430px, 43vw); height: 36px; padding: 3px 8px 3px 5px;
      display: flex; align-items: center; gap: 8px;
      border: 1px solid rgba(255,255,255,.1); border-radius: 999px;
      background: #050507; color: #fff;
      box-shadow: 0 4px 18px rgba(0,0,0,.38), inset 0 1px 0 rgba(255,255,255,.05);
      -webkit-app-region: no-drag; overflow: hidden;
    }
    #mkw-desktop-cover {
      width: 28px; height: 28px; flex: none; border-radius: 50%;
      background: linear-gradient(135deg,#402238,#15121b);
      background-size: cover; background-position: center; overflow: hidden;
      display: grid; place-items: center; color: #f5b5d3;
    }
    #mkw-desktop-cover svg { width: 16px; height: 16px; }
    #mkw-desktop-song {
      flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px;
      line-height: 1.12; pointer-events: none;
    }
    #mkw-desktop-title, #mkw-desktop-artist {
      overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
    }
    #mkw-desktop-title { font-size: 11px; font-weight: 750; color: #fff; }
    #mkw-desktop-artist { font-size: 9px; font-weight: 500; color: rgba(255,255,255,.53); }
    #mkw-desktop-actions { display: flex; align-items: center; gap: 2px; flex: none; }
    #mkw-desktop-actions button {
      width: 27px; height: 27px; display: grid; place-items: center;
      border: 0; border-radius: 50%; background: transparent; color: #fff;
      cursor: pointer; padding: 0; transition: background .16s, transform .16s;
    }
    #mkw-desktop-actions button:hover { background: rgba(255,255,255,.12); }
    #mkw-desktop-actions button:active { transform: scale(.9); }
    #mkw-desktop-actions svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
    #mkw-desktop-toggle { background: rgba(242,125,183,.2) !important; color: #ffadd1 !important; }
    #mkw-desktop-toggle svg { width: 13px; height: 13px; }
    #mkw-desktop-controls {
      width: 150px; flex: none; display: flex; justify-content: flex-end; align-items: center;
      gap: 2px; -webkit-app-region: no-drag;
    }
    #mkw-desktop-controls button {
      width: 42px; height: 34px; display: grid; place-items: center;
      border: 0; border-radius: 8px; background: transparent;
      color: rgba(255,255,255,.78); cursor: pointer; padding: 0;
      transition: background .14s, color .14s;
    }
    #mkw-desktop-controls button:hover { background: rgba(255,255,255,.1); color: #fff; }
    #mkw-desktop-controls button[data-win="close"]:hover { background: #c42b49; color: #fff; }
    #mkw-desktop-controls svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.55; stroke-linecap: round; stroke-linejoin: round; }
    #mkw-desktop-open { cursor: pointer; }
    #mkw-desktop-island.is-playing #mkw-desktop-cover::after {
      content: ""; width: 4px; height: 4px; border-radius: 50%;
      background: #ff9fca; box-shadow: 0 0 9px rgba(255,159,202,.7);
    }
    @media (max-width: 1080px) {
      #mkw-desktop-brand { width: 115px; min-width: 115px; letter-spacing: .06em; }
      #mkw-desktop-island { width: min(380px, 44vw); }
      #mkw-desktop-controls { width: 132px; }
      #mkw-desktop-controls button { width: 38px; }
    }
    @media (max-width: 940px) {
      #mkw-desktop-brand span { display: none; }
      #mkw-desktop-brand { width: 34px; min-width: 34px; }
      #mkw-desktop-island { width: min(360px, 52vw); }
    }
  `;
  document.head.appendChild(style);

  const bar = document.createElement('header');
  bar.id = 'mkw-desktop-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Панель MKW Music для Windows');
  bar.innerHTML = `
    <div id="mkw-desktop-brand">
      <img src="https://mkwmusic.ru/ic5-512.png" alt="">
      <span>MKW MUSIC</span>
    </div>
    <div id="mkw-desktop-island" aria-label="Мини-плеер">
      <button id="mkw-desktop-open" type="button" aria-label="Открыть плеер" title="Открыть плеер" style="border:0;background:none;color:inherit;padding:0;display:flex;align-items:center;gap:8px;min-width:0;flex:1;text-align:left">
        <span id="mkw-desktop-cover">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 14.7 9.3 21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7Z" fill="currentColor"/></svg>
        </span>
        <span id="mkw-desktop-song">
          <b id="mkw-desktop-title">MKW Music</b>
          <small id="mkw-desktop-artist">Твоя музыка на Windows</small>
        </span>
      </button>
      <span id="mkw-desktop-actions">
        <button id="mkw-desktop-prev" type="button" title="Предыдущий трек" aria-label="Предыдущий трек">
          <svg viewBox="0 0 24 24"><path d="M6 5v14M19 5 8 12l11 7Z"/></svg>
        </button>
        <button id="mkw-desktop-toggle" type="button" title="Играть / пауза" aria-label="Играть / пауза">
          <svg viewBox="0 0 24 24"><path d="m8 5 11 7-11 7Z" fill="currentColor" stroke="none"/></svg>
        </button>
        <button id="mkw-desktop-next" type="button" title="Следующий трек" aria-label="Следующий трек">
          <svg viewBox="0 0 24 24"><path d="M18 5v14M5 5l11 7-11 7Z"/></svg>
        </button>
      </span>
    </div>
    <div id="mkw-desktop-controls">
      <button type="button" data-win="minimize" title="Свернуть" aria-label="Свернуть">
        <svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>
      </button>
      <button type="button" data-win="maximize" title="Развернуть" aria-label="Развернуть">
        <svg viewBox="0 0 24 24"><rect x="5.5" y="5.5" width="13" height="13" rx="1"/></svg>
      </button>
      <button type="button" data-win="close" title="Закрыть" aria-label="Закрыть">
        <svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg>
      </button>
    </div>
  `;
  document.body.prepend(bar);

  bar.querySelector('[data-win="minimize"]').addEventListener('click', () => window.mkwDesktop?.minimize());
  bar.querySelector('[data-win="maximize"]').addEventListener('click', () => window.mkwDesktop?.toggleMaximize());
  bar.querySelector('[data-win="close"]').addEventListener('click', () => window.mkwDesktop?.close());
  document.getElementById('mkw-desktop-open').addEventListener('click', () => clickFirst(['#mini-open', '#fp-toggle']));
  document.getElementById('mkw-desktop-prev').addEventListener('click', () => performMediaAction('previous'));
  document.getElementById('mkw-desktop-toggle').addEventListener('click', () => performMediaAction('toggle'));
  document.getElementById('mkw-desktop-next').addEventListener('click', () => performMediaAction('next'));

  function syncIsland() {
    const title = document.querySelector('#mini-title')?.textContent?.trim() || '';
    const artist = document.querySelector('#mini-artist')?.textContent?.trim() || '';
    const mini = document.querySelector('#mini-player');
    const toggle = document.querySelector('#mini-toggle');
    const iconRef = toggle?.querySelector('use')?.getAttribute('href') || '';
    const playing = Boolean(mini && !mini.hidden && iconRef.includes('pause'));
    const titleNode = document.getElementById('mkw-desktop-title');
    const artistNode = document.getElementById('mkw-desktop-artist');
    const island = document.getElementById('mkw-desktop-island');
    const playButton = document.getElementById('mkw-desktop-toggle');
    const coverNode = document.getElementById('mkw-desktop-cover');
    if (!titleNode || !artistNode || !island || !playButton || !coverNode) return;

    titleNode.textContent = title || 'MKW Music';
    artistNode.textContent = artist || 'Твоя музыка на Windows';
    island.classList.toggle('is-playing', playing);
    playButton.innerHTML = playing
      ? '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM14 5h4v14h-4z" fill="currentColor" stroke="none"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="m8 5 11 7-11 7Z" fill="currentColor" stroke="none"/></svg>';
    playButton.title = playing ? 'Пауза' : 'Играть';
    playButton.setAttribute('aria-label', playButton.title);

    const image = document.querySelector('#mini-art img');
    if (image?.src) {
      coverNode.style.backgroundImage = 'url("' + image.src.replace(/["\\]/g, '') + '")';
      coverNode.innerHTML = '';
    } else {
      coverNode.style.backgroundImage = '';
      coverNode.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 14.7 9.3 21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7Z" fill="currentColor"/></svg>';
    }
  }

  const watched = [
    document.querySelector('#mini-title'),
    document.querySelector('#mini-artist'),
    document.querySelector('#mini-art'),
    document.querySelector('#mini-player')
  ].filter(Boolean);
  if (window.MutationObserver) {
    const observer = new MutationObserver(syncIsland);
    watched.forEach((element) => observer.observe(element, {
      subtree: true, childList: true, characterData: true, attributes: true
    }));
  }
  window.setInterval(syncIsland, 1200);
  syncIsland();

  window.mkwDesktop?.onMediaControl((action) => performMediaAction(action));
  window.mkwDesktop?.onWindowState((state) => {
    const button = bar.querySelector('[data-win="maximize"]');
    if (!button) return;
    button.title = state.maximized ? 'Восстановить' : 'Развернуть';
    button.setAttribute('aria-label', button.title);
    button.innerHTML = state.maximized
      ? '<svg viewBox="0 0 24 24"><rect x="8" y="4.5" width="11.5" height="11.5" rx="1"/><path d="M5 8v11h11"/></svg>'
      : '<svg viewBox="0 0 24 24"><rect x="5.5" y="5.5" width="13" height="13" rx="1"/></svg>';
  });
}

window.addEventListener('DOMContentLoaded', mountDesktopChrome, { once: true });
