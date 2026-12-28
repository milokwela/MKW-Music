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
  toggleFullscreen: () => ipcRenderer.invoke('mkw:window:action', 'fullscreen'),
  retryConnection: () => ipcRenderer.send('mkw:app:retry')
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
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', openWindowsSettingsPanel, { once: true });
    return;
  }
  let root = document.getElementById('mkw-windows-settings');
  if (root) { document.body.style.overflow = 'hidden'; root.hidden = false; root.querySelector('.mkw-ws-close')?.focus(); return; }

  const previousFocus = document.activeElement;
  const previousOverflow = document.body.style.overflow;
  root = document.createElement('section');
  root.id = 'mkw-windows-settings';
  root.innerHTML = `
    <div class="mkw-ws-backdrop">
      <article class="mkw-ws-panel" role="dialog" aria-modal="true" aria-labelledby="mkw-ws-title" tabindex="-1">
        <header><div><small>MKW MUSIC · WINDOWS</small><h2 id="mkw-ws-title">Настройки Windows</h2><p>Все параметры настольной версии — в одном месте.</p></div><button class="mkw-ws-close" type="button" aria-label="Закрыть">×</button></header>
        <div class="mkw-ws-status" id="mkw-ws-status" role="status" aria-live="polite">Загружаем настройки…</div>
        <div class="mkw-ws-layout">
          <section class="mkw-ws-group"><h3>СИСТЕМНЫЙ ОСТРОВ</h3>
            <label><span><b>Показывать остров</b><small>Закреплён в фиксированной позиции сверху экрана.</small></span><input type="checkbox" data-setting="islandEnabled"></label>
            <label><span><b>Предпросмотр</b><small>Показать демонстрацию без музыки.</small></span><input type="checkbox" data-setting="islandPreview"></label>
            <label><span><b>Показывать на паузе</b><small>Оставлять остров на экране во время паузы.</small></span><input type="checkbox" data-setting="showWhenPaused"></label>
            <label><span><b>Полоса времени</b><small>Время и прогресс воспроизведения.</small></span><input type="checkbox" data-setting="showProgress"></label>
            <label><span><b>Размер</b><select data-setting="islandSize"><option value="compact">Компактный</option><option value="regular">Обычный</option><option value="wide">Широкий</option></select></label>
            <label><span><b>Позиция</b><small>Фиксированная позиция, без перетаскивания.</small></span><select data-setting="islandPosition"><option value="left">Слева</option><option value="center">По центру</option><option value="right">Справа</option></select></label>
          </section>
          <section class="mkw-ws-group"><h3>ЗАПУСК И ПОВЕДЕНИЕ</h3>
            <label><span><b>Запуск вместе с Windows</b><small>Открывать MKW после входа в систему.</small></span><input type="checkbox" data-setting="autoStart"></label>
            <label><span><b>Запускать в фоне</b><small>Открывать сразу в системном трее.</small></span><input type="checkbox" data-setting="startMinimized"></label>
            <label><span><b>Сворачивать в трей</b><small>Крестик прячет окно, музыка продолжает играть.</small></span><input type="checkbox" data-setting="minimizeToTray"></label>
            <label><span><b>Уведомления о треках</b><small>Нативные уведомления Windows.</small></span><input type="checkbox" data-setting="trackNotifications"></label>
            <label><span><b>Прогресс на панели задач</b><small>Позиция трека на значке MKW.</small></span><input type="checkbox" data-setting="taskbarProgress"></label>
          </section>
          <section class="mkw-ws-group"><h3>DISCORD И УПРАВЛЕНИЕ</h3>
            <label><span><b>Discord Rich Presence</b><small>Трек, исполнитель и живая шкала времени.</small></span><input type="checkbox" data-setting="discordEnabled"></label>
            <label><span><b>Глобальные клавиши</b><small>Управление музыкой из других приложений.</small></span><input type="checkbox" data-setting="globalHotkeys"></label>
            <div class="mkw-ws-discord" id="mkw-ws-discord" role="status">Подключение к Discord…</div>
          </section>
          <section class="mkw-ws-group"><h3>ОБНОВЛЕНИЯ</h3>
            <label><span><b>Загружать автоматически</b><small>Проверять при запуске и затем раз в 4 часа.</small></span><input type="checkbox" data-setting="autoUpdate"></label>
            <div class="mkw-ws-update"><div><b id="mkw-ws-version">Windows</b><span id="mkw-ws-next"></span></div><div class="mkw-ws-progress"><i id="mkw-ws-progress"></i></div></div>
          </section>
        </div>
        <footer><span>Настройки сохраняются автоматически</span><div><button id="mkw-ws-check" type="button">Проверить обновления</button><button id="mkw-ws-install" type="button" hidden>Перезапустить и установить</button></div></footer>
      </article>
    </div>`;
  const style = document.createElement('style');
  style.id = 'mkw-windows-settings-style';
  style.textContent = `
    #mkw-windows-settings{position:fixed;inset:0;z-index:2147483000;font:14px/1.45 "Segoe UI",system-ui,sans-serif;color:#f8f4fa}
    #mkw-windows-settings[hidden]{display:none}
    .mkw-ws-backdrop{position:absolute;inset:0;display:grid;place-items:center;padding:clamp(10px,3vw,28px);background:rgba(5,5,9,.72);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}
    .mkw-ws-panel{width:min(820px,100%);max-height:min(90vh,920px);overflow:auto;overscroll-behavior:contain;border:1px solid rgba(255,255,255,.13);border-radius:24px;background:linear-gradient(145deg,#211e29,#111117);box-shadow:0 24px 80px #0009;padding:clamp(16px,2.4vw,26px);scrollbar-width:thin;scrollbar-color:#625363 transparent}
    .mkw-ws-panel header,.mkw-ws-panel footer{display:flex;align-items:center;justify-content:space-between;gap:16px}
    .mkw-ws-panel header small{color:#f39bc6;font-size:10px;font-weight:800;letter-spacing:.15em}
    .mkw-ws-panel h2{margin:4px 0;font-size:clamp(21px,3vw,27px);letter-spacing:-.04em}
    .mkw-ws-panel header p,.mkw-ws-panel small{color:#aaa4b2}
    .mkw-ws-panel header p{margin:0 0 14px}
    .mkw-ws-close{width:38px;height:38px;flex:none;border:0;border-radius:50%;background:#ffffff12;color:white;font-size:25px;cursor:pointer}
    .mkw-ws-status{padding:10px 13px;border-radius:12px;background:#ffffff0b;color:#ded6e4;margin:8px 0 14px;font-size:12px}
    .mkw-ws-layout{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
    .mkw-ws-group{min-width:0;margin:0;padding:13px 15px;border:1px solid #ffffff12;border-radius:17px;background:#ffffff06}
    .mkw-ws-group h3{margin:0 0 8px;color:#d9a8c4;font-size:10px;letter-spacing:.14em}
    .mkw-ws-group label{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid #ffffff0d;cursor:pointer}
    .mkw-ws-group label span{min-width:0;display:flex;flex-direction:column;gap:2px}.mkw-ws-group label b{font-size:12px}.mkw-ws-group label small{font-size:10px;line-height:1.35}
    .mkw-ws-group input[type=checkbox]{width:40px;height:22px;accent-color:#ed83b7;flex:none;cursor:pointer}
    .mkw-ws-group select{max-width:118px;padding:7px 8px;border:1px solid #ffffff18;border-radius:9px;background:#2b2632;color:#fff}
    .mkw-ws-discord{padding-top:10px;border-top:1px solid #ffffff0d;color:#bbb1c2;font-size:11px}.mkw-ws-discord.ok{color:#9ee6c2}
    .mkw-ws-update{padding-top:9px;border-top:1px solid #ffffff0d}.mkw-ws-update>div:first-child{display:flex;justify-content:space-between;gap:10px;color:#ddd5e2;font-size:11px}
    .mkw-ws-progress{height:5px;margin-top:10px;border-radius:99px;background:#ffffff16;overflow:hidden}.mkw-ws-progress i{display:block;width:0;height:100%;border-radius:99px;background:linear-gradient(90deg,#d96da8,#ffa3ce);transition:width .2s ease}
    .mkw-ws-panel footer{margin-top:15px;color:#aaa4b2;font-size:10px;flex-wrap:wrap}.mkw-ws-panel footer div{display:flex;gap:8px;flex-wrap:wrap}
    .mkw-ws-panel footer button{border:0;border-radius:12px;padding:10px 13px;background:#ed83b7;color:#20131b;font-weight:750;cursor:pointer}.mkw-ws-panel footer button:disabled{opacity:.55;cursor:wait}
    #mkw-ws-install{background:#9ee6c2}
    #mkw-windows-settings button:focus-visible,#mkw-windows-settings input:focus-visible,#mkw-windows-settings select:focus-visible{outline:2px solid #ed83b7;outline-offset:3px}
    @media(max-width:680px){.mkw-ws-layout{grid-template-columns:1fr}.mkw-ws-panel{max-height:94vh;border-radius:18px}}
  `;
  document.head.appendChild(style);
  document.body.appendChild(root);
  document.body.style.overflow = 'hidden';

  const close = () => {
    root.hidden = true;
    document.body.style.overflow = previousOverflow;
    if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
  };
  root.querySelector('.mkw-ws-close').addEventListener('click', close);
  root.querySelector('.mkw-ws-backdrop').addEventListener('click', event => {
    if (event.target === event.currentTarget) close();
  });
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    const items = [...root.querySelectorAll('button:not([hidden]):not(:disabled),input:not(:disabled),select:not(:disabled)')];
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });

  const status = root.querySelector('#mkw-ws-status');
  const discordStatus = root.querySelector('#mkw-ws-discord');
  const updateStatus = state => {
    if (!state) return;
    status.textContent = state.message || 'Статус обновления не получен';
    root.querySelector('#mkw-ws-version').textContent = 'Windows ' + (state.currentVersion || '');
    root.querySelector('#mkw-ws-next').textContent = state.version ? 'Доступна ' + state.version : '';
    root.querySelector('#mkw-ws-progress').style.width = Math.max(0, Math.min(100, Number(state.progress) || 0)) + '%';
    root.querySelector('#mkw-ws-install').hidden = state.status !== 'ready';
    root.querySelector('#mkw-ws-check').disabled = ['checking','downloading'].includes(state.status);
  };
  const controls = [...root.querySelectorAll('[data-setting]')];
  const applyValues = data => controls.forEach(control => {
    const value = data[control.dataset.setting];
    if (control.type === 'checkbox') control.checked = value === true;
    else if (typeof value === 'string') control.value = value;
  });
  window.mkwDesktop?.getSettings().then(data => {
    applyValues(data);
    root.querySelector('#mkw-ws-version').textContent = 'Windows ' + (data.desktopVersion || '');
    updateStatus(data.updateState);
    const state = data.discordState || {};
    discordStatus.textContent = state.message || 'Ожидание Discord';
    discordStatus.classList.toggle('ok', Boolean(state.connected));
  }).catch(() => { status.textContent = 'Не удалось загрузить настройки. Повторно откройте это окно.'; });
  controls.forEach(control => control.addEventListener('change', async () => {
    const key = control.dataset.setting;
    const value = control.type === 'checkbox' ? control.checked : control.value;
    control.disabled = true;
    try {
      const updated = await window.mkwDesktop?.setSettings({ [key]: value });
      if (updated) applyValues(updated);
      status.textContent = 'Сохранено';
    } catch { status.textContent = 'Не удалось сохранить настройку'; }
    finally { control.disabled = false; }
  }));
  root.querySelector('#mkw-ws-check').addEventListener('click', async () => {
    status.textContent = 'Проверяем обновления…';
    root.querySelector('#mkw-ws-check').disabled = true;
    try { await window.mkwDesktop?.checkUpdates(); }
    catch { status.textContent = 'Не удалось проверить обновления'; root.querySelector('#mkw-ws-check').disabled = false; }
  });
  root.querySelector('#mkw-ws-install').addEventListener('click', () => window.mkwDesktop?.installUpdate());
  window.mkwDesktop?.onSettingsChanged?.(applyValues);
  window.mkwDesktop?.onUpdateState?.(updateStatus);
  window.mkwDesktop?.onDiscordState?.(state => {
    discordStatus.textContent = state.message || 'Ожидание Discord';
    discordStatus.classList.toggle('ok', Boolean(state.connected));
  });
  requestAnimationFrame(() => root.querySelector('.mkw-ws-close')?.focus());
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
  ].join('\n');
  document.head.appendChild(style);
  // Playback clock comes from src/js/player.js through reportPlayback(). Do not poll
  // DOM or #preview-player here: that used to overwrite YouTube/audio time with zero.
  window.mkwDesktop?.onMediaControl(performMediaAction);
}

window.addEventListener('DOMContentLoaded', mountDesktopMode, { once: true });
