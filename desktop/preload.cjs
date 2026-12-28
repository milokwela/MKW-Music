'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mkwDesktop', {
  isDesktop: true,
  openSettings: () => ipcRenderer.send('mkw:open-settings'),
  getSettings: () => ipcRenderer.invoke('mkw:settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('mkw:settings:set', patch),
  checkUpdates: () => ipcRenderer.invoke('mkw:updates:check'),
  installUpdate: () => ipcRenderer.invoke('mkw:updates:install'),
  onDiscordState: (callback) => { const listener=(_event,state)=>callback(state); ipcRenderer.on('mkw:discord:state',listener); return ()=>ipcRenderer.removeListener('mkw:discord:state',listener); },
  onUpdateState: (callback) => { const listener=(_event,state)=>callback(state); ipcRenderer.on('mkw:updates:state',listener); return ()=>ipcRenderer.removeListener('mkw:updates:state',listener); },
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
    if (element && !element.disabled) { element.click(); return true; }
  }
  return false;
}
function performMediaAction(action) {
  if (action === 'toggle') clickFirst(['#mini-toggle', '#fp-toggle']);
  if (action === 'next') clickFirst(['#mini-next', '#fp-next']);
  if (action === 'previous') clickFirst(['#fp-prev']);
}
function openWindowsSettingsPanel() {
  let root = document.getElementById('mkw-windows-settings');
  if (root) { root.hidden = false; return; }
  root = document.createElement('section');
  root.id = 'mkw-windows-settings';
  root.innerHTML = `
    <div class="mkw-ws-backdrop">
      <article class="mkw-ws-panel" role="dialog" aria-modal="true" aria-label="Настройки Windows">
        <header><div><small>MK W · DESKTOP</small><h2>Настройки Windows</h2><p>Параметры только для приложения Windows</p></div><button class="mkw-ws-close" aria-label="Закрыть">×</button></header>
        <div class="mkw-ws-status" id="mkw-ws-status">Загружаем настройки…</div>
        <div class="mkw-ws-group"><h3>СИСТЕМНЫЙ ОСТРОВ</h3>
          <label><span><b>Показывать остров</b><small>Закреплён сверху по центру экрана</small></span><input type="checkbox" data-setting="islandEnabled"></label>
          <label><span><b>Предпросмотр острова</b><small>Показать пример без включённой музыки</small></span><input type="checkbox" data-setting="islandPreview"></label>
          <label><span><b>Показывать на паузе</b><small>Оставлять остров видимым при паузе</small></span><input type="checkbox" data-setting="showWhenPaused"></label>
          <label><span><b>Полоса воспроизведения</b><small>Показывать прогресс и время трека</small></span><input type="checkbox" data-setting="showProgress"></label>
        </div>
        <div class="mkw-ws-group"><h3>ЗАПУСК И ОБНОВЛЕНИЯ</h3>
          <label><span><b>Запуск вместе с Windows</b><small>Автоматически открывать MKW при входе</small></span><input type="checkbox" data-setting="autoStart"></label>
          <label><span><b>Запускать свёрнутым</b><small>Открывать приложение в системном трее</small></span><input type="checkbox" data-setting="startMinimized"></label>
          <label><span><b>Автообновление</b><small>Проверять и загружать обновления автоматически</small></span><input type="checkbox" data-setting="autoUpdate"></label>
          <label><span><b>Сворачивать в трей</b><small>Крестик скрывает приложение, а не закрывает его</small></span><input type="checkbox" data-setting="minimizeToTray"></label>
        </div>
        <div class="mkw-ws-group"><h3>DISCORD И УПРАВЛЕНИЕ</h3>
          <label><span><b>Discord Rich Presence</b><small>Трек и корректное время воспроизведения</small></span><input type="checkbox" data-setting="discordEnabled"></label>
          <label><span><b>Глобальные клавиши</b><small>Управление музыкой из любой программы</small></span><input type="checkbox" data-setting="globalHotkeys"></label>
          <label><span><b>Уведомления о треках</b><small>Системные уведомления Windows</small></span><input type="checkbox" data-setting="trackNotifications"></label>
          <label><span><b>Прогресс на панели задач</b><small>Полоса проигрывания на значке MKW</small></span><input type="checkbox" data-setting="taskbarProgress"></label>
        </div>
        <footer><span id="mkw-ws-version">Windows</span><div><button id="mkw-ws-check">Проверить обновления</button><button id="mkw-ws-install" hidden>Перезапустить и установить</button></div></footer>
      </article>
    </div>`;
  const style = document.createElement('style');
  style.id = 'mkw-windows-settings-style';
  style.textContent = `
    #mkw-windows-settings{position:fixed;inset:0;z-index:2147483000;font:14px/1.45 "Segoe UI",system-ui,sans-serif;color:#f8f4fa}
    .mkw-ws-backdrop{position:absolute;inset:0;display:grid;place-items:center;padding:24px;background:rgba(5,5,9,.72);backdrop-filter:blur(14px)}
    .mkw-ws-panel{width:min(760px,100%);max-height:min(88vh,900px);overflow:auto;border:1px solid rgba(255,255,255,.13);border-radius:24px;background:linear-gradient(145deg,#211e29,#111117);box-shadow:0 24px 80px #0009;padding:24px}
    .mkw-ws-panel header,.mkw-ws-panel footer{display:flex;align-items:center;justify-content:space-between;gap:16px}
    .mkw-ws-panel header small{color:#f39bc6;font-size:10px;font-weight:800;letter-spacing:.15em}
    .mkw-ws-panel h2{margin:4px 0;font-size:25px;letter-spacing:-.04em}
    .mkw-ws-panel header p,.mkw-ws-panel small{color:#aaa4b2}
    .mkw-ws-panel header p{margin:0 0 14px}
    .mkw-ws-close{width:38px;height:38px;border:0;border-radius:50%;background:#ffffff12;color:white;font-size:25px;cursor:pointer}
    .mkw-ws-status{padding:10px 13px;border-radius:12px;background:#ffffff0b;color:#cfc7d5;margin:8px 0 16px}
    .mkw-ws-group{margin:14px 0 0;padding:13px 15px;border:1px solid #ffffff12;border-radius:17px;background:#ffffff06}
    .mkw-ws-group h3{margin:0 0 8px;color:#d9a8c4;font-size:10px;letter-spacing:.14em}
    .mkw-ws-group label{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:10px 0;border-top:1px solid #ffffff0d;cursor:pointer}
    .mkw-ws-group label span{display:flex;flex-direction:column;gap:2px}.mkw-ws-group label b{font-size:13px}.mkw-ws-group label small{font-size:11px}
    .mkw-ws-group input{width:42px;height:23px;accent-color:#ed83b7;flex:none}
    .mkw-ws-panel footer{margin-top:18px;color:#aaa4b2;font-size:11px;flex-wrap:wrap}
    .mkw-ws-panel footer div{display:flex;gap:8px;flex-wrap:wrap}
    .mkw-ws-panel footer button{border:0;border-radius:12px;padding:10px 13px;background:#ed83b7;color:#20131b;font-weight:750;cursor:pointer}
    #mkw-ws-install{background:#9ee6c2}
    @media(max-width:640px){.mkw-ws-backdrop{padding:10px}.mkw-ws-panel{padding:16px;border-radius:18px;max-height:94vh}}
  `;
  document.head.appendChild(style); document.body.appendChild(root);
  const close=()=>{root.hidden=true;};
  root.querySelector('.mkw-ws-close').addEventListener('click',close);
  root.querySelector('.mkw-ws-backdrop').addEventListener('click',e=>{if(e.target===e.currentTarget)close();});
  const status=root.querySelector('#mkw-ws-status');
  const controls=[...root.querySelectorAll('[data-setting]')];
  window.mkwDesktop?.getSettings().then(data=>{
    controls.forEach(input=>{input.checked=data[input.dataset.setting]===true;input.addEventListener('change',()=>window.mkwDesktop?.setSettings({[input.dataset.setting]:input.checked}));});
    root.querySelector('#mkw-ws-version').textContent='Версия Windows '+(data.desktopVersion||'');
    const up=data.updateState||{}; status.textContent=up.message||'Настройки загружены';
    if(up.status==='ready')root.querySelector('#mkw-ws-install').hidden=false;
  }).catch(()=>{status.textContent='Не удалось загрузить настройки';});
  root.querySelector('#mkw-ws-check').addEventListener('click',async()=>{status.textContent='Проверяем обновления…';await window.mkwDesktop?.checkUpdates();});
  root.querySelector('#mkw-ws-install').addEventListener('click',()=>window.mkwDesktop?.installUpdate());
  window.mkwDesktop?.onSettingsChanged?.(data=>controls.forEach(input=>input.checked=data[input.dataset.setting]===true));
  window.mkwDesktop?.onUpdateState?.(state=>{status.textContent=state.message||'Статус обновления';root.querySelector('#mkw-ws-install').hidden=state.status!=='ready';});
  window.mkwDesktop?.onDiscordState?.(state=>{if(state.message)status.textContent=state.message;});
}
ipcRenderer.on('mkw:settings:open', openWindowsSettingsPanel);

function mountDesktopMode() {
  if (!document.body || document.documentElement.classList.contains('mkw-desktop-app')) return;
  document.documentElement.classList.add('mkw-desktop-app');
  const style = document.createElement('style');
  style.id = 'mkw-desktop-app-style';
  style.textContent = [
    'html.mkw-desktop-app { min-height:100% !important; height:auto !important; overflow-x:hidden !important; overflow-y:auto !important; scrollbar-gutter:stable; }',
    'html.mkw-desktop-app body { box-sizing:border-box !important; min-height:100vh !important; height:auto !important; overflow-x:hidden !important; overflow-y:auto !important; padding:0 !important; overscroll-behavior-y:contain; }',
    'html.mkw-desktop-app #app { width:min(100% - 64px,1480px) !important; max-width:1480px !important; min-height:calc(100vh - 24px) !important; height:auto !important; overflow:visible !important; margin:0 auto !important; padding-bottom:140px !important; }',
    'html.mkw-desktop-app #auth-screen { min-height:calc(100vh - 32px) !important; }',
    'html.mkw-desktop-app #dock { left:50% !important; right:auto !important; width:min(1120px,calc(100vw - 80px)) !important; transform:translateX(-50%); padding-bottom:14px !important; }',
    'html.mkw-desktop-app #bottom-nav, html.mkw-desktop-app #bottom-nav .nav-inner { max-width:1120px !important; }',
    'html.mkw-desktop-app #mini-player { max-width:720px !important; }',
    'html.mkw-desktop-app #sheet { max-width:min(980px,calc(100vw - 48px)) !important; max-height:88vh !important; }',
    'html.mkw-desktop-app #view-search, html.mkw-desktop-app #view-library, html.mkw-desktop-app #view-chats, html.mkw-desktop-app #view-profile { min-height:calc(100vh - 100px); }',
    '@media (max-width:1040px) { html.mkw-desktop-app #app { width:calc(100% - 32px) !important; } html.mkw-desktop-app #dock { width:calc(100% - 32px) !important; } }'
  ].join('\\n');
  document.head.appendChild(style);
  // Playback clock comes from src/js/player.js through reportPlayback(). Do not poll
  // DOM or #preview-player here: that used to overwrite YouTube/audio time with zero.
  window.mkwDesktop?.onMediaControl(performMediaAction);
}

window.addEventListener('DOMContentLoaded', mountDesktopMode, { once: true });
