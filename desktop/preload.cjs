'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Sandboxed Electron preload scripts can require only Electron itself.
// Keep these tiny bridges in this file instead of importing local CommonJS modules.
const ALLOWED_MEDIA_ACTIONS = new Set(['toggle', 'next', 'previous']);
const MEDIA_EVENT_NAME = 'mkw-desktop-media-control';

function attachMediaControlBridge(ipc, targetWindow) {
  const listener = (_event, action) => {
    if (!ALLOWED_MEDIA_ACTIONS.has(action)) return;
    if (!targetWindow || typeof targetWindow.dispatchEvent !== 'function' ||
        typeof targetWindow.CustomEvent !== 'function') return;
    targetWindow.dispatchEvent(new targetWindow.CustomEvent(MEDIA_EVENT_NAME, { detail: action }));
  };
  ipc.on('mkw:media-control', listener);
  return () => ipc.removeListener('mkw:media-control', listener);
}

const MODAL_SELECTOR = '#sheet.open, #artist-page, #user-page, #full-player, #mkw-windows-settings';
const FORM_SELECTOR = 'input, select, textarea, [contenteditable="true"]';

function getTargetElement(target) {
  if (!target) return null;
  if (target.nodeType === 1) return target;
  return target.parentElement || null;
}

function canScroll(node, delta, view) {
  if (!node || !node.clientHeight || node.scrollHeight <= node.clientHeight + 1) return false;
  const style = view.getComputedStyle(node);
  if (!/(auto|scroll|overlay)/.test(style.overflowY || style.overflow || '')) return false;
  const max = Math.max(0, node.scrollHeight - node.clientHeight);
  return delta < 0 ? node.scrollTop > 0 : node.scrollTop < max - 0.5;
}

function wheelDelta(event, target, view) {
  if (event.deltaMode === 1) {
    const lineHeight = parseFloat(view.getComputedStyle(target).lineHeight);
    return event.deltaY * (Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : 20);
  }
  if (event.deltaMode === 2) return event.deltaY * Math.max(1, view.innerHeight || 800);
  return event.deltaY;
}

function attachWheelScrollBridge(doc, view) {
  const listener = (event) => {
    if (!event || event.defaultPrevented || event.ctrlKey || !event.deltaY) return;
    const target = getTargetElement(event.target);
    if (!target) return;
    if (typeof target.closest === 'function' && target.closest(FORM_SELECTOR)) return;

    const delta = wheelDelta(event, target, view);
    if (!Number.isFinite(delta) || !delta) return;
    const modal = typeof target.closest === 'function' ? target.closest(MODAL_SELECTOR) : null;

    let scrollTarget = null;
    for (let node = target; node; node = node.parentElement) {
      if (canScroll(node, delta, view)) {
        scrollTarget = node;
        break;
      }
    }

    if (!scrollTarget && modal) return;

    if (!scrollTarget) {
      const app = doc.querySelector('#app');
      const page = app && !app.hidden
        ? doc.querySelector('#app > main')
        : doc.querySelector('#auth-screen');
      if (canScroll(page, delta, view)) scrollTarget = page;
    }
    if (!scrollTarget) return;

    const max = Math.max(0, scrollTarget.scrollHeight - scrollTarget.clientHeight);
    const next = Math.max(0, Math.min(max, scrollTarget.scrollTop + delta));
    if (next === scrollTarget.scrollTop) return;
    event.preventDefault();
    scrollTarget.scrollTop = next;
  };

  doc.addEventListener('wheel', listener, { capture: true, passive: false });
  return () => doc.removeEventListener('wheel', listener, { capture: true });
}



contextBridge.exposeInMainWorld('mkwDesktop', {
  isDesktop: true,
  version: '0.8.2', // Keep in sync with desktop/package.json; verified by preload-sandbox.test.cjs
  openSettings: () => ipcRenderer.send('mkw:open-settings'),
  openConnection: () => ipcRenderer.send('mkw:connection:open'),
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
          <section class="mkw-ws-group"><h3>ПОДКЛЮЧЕНИЕ</h3>
            <label><span><b>Доступ к плееру</b><small>Проверка соединения, обычный режим или доверенный прокси для YouTube.</small></span><button id="mkw-ws-connection" type="button">Настроить</button></label>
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
    @media(max-width:680px){.mkw-ws-layout{grid-template-columns:1fr}.mkw-ws-panel{max-height:94vh;border-radius:20px}}
    #mkw-windows-settings .mkw-ws-backdrop{background:radial-gradient(80% 65% at 10% 0%,rgba(224,112,171,.17),transparent 70%),radial-gradient(70% 70% at 100% 100%,rgba(143,111,205,.14),transparent 68%),rgba(6,5,10,.78)}
    #mkw-windows-settings .mkw-ws-panel{width:min(940px,100%);max-height:min(92vh,980px);border:1px solid rgba(255,255,255,.17);border-radius:30px;background:radial-gradient(90% 80% at 100% 0%,rgba(190,112,169,.13),transparent 65%),linear-gradient(145deg,#211b2a 0%,#17141e 54%,#121018 100%);box-shadow:0 34px 100px rgba(0,0,0,.62),inset 0 1px 0 rgba(255,255,255,.09);padding:clamp(20px,3vw,32px)}
    #mkw-windows-settings .mkw-ws-panel header{align-items:flex-start;padding-bottom:8px}
    #mkw-windows-settings .mkw-ws-panel header small{display:inline-flex;align-items:center;padding:5px 9px;border:1px solid rgba(242,151,195,.22);border-radius:999px;background:rgba(237,131,183,.09);letter-spacing:.16em}
    #mkw-windows-settings .mkw-ws-panel h2{font-size:clamp(24px,3vw,31px);letter-spacing:-.045em}
    #mkw-windows-settings .mkw-ws-close{width:42px;height:42px;border:1px solid rgba(255,255,255,.11);background:rgba(255,255,255,.065);transition:background .18s,transform .18s}
    #mkw-windows-settings .mkw-ws-close:hover{background:rgba(237,131,183,.18);transform:rotate(90deg)}
    #mkw-windows-settings .mkw-ws-status{padding:11px 15px;border:1px solid rgba(255,255,255,.08);border-radius:14px;background:rgba(255,255,255,.045);color:#e9dfeb}
    #mkw-windows-settings .mkw-ws-layout{gap:14px}
    #mkw-windows-settings .mkw-ws-group{padding:16px 18px;border:1px solid rgba(255,255,255,.09);border-radius:21px;background:linear-gradient(145deg,rgba(255,255,255,.055),rgba(255,255,255,.025));box-shadow:inset 0 1px 0 rgba(255,255,255,.04);transition:border-color .18s,background .18s}
    #mkw-windows-settings .mkw-ws-group:hover{border-color:rgba(237,131,183,.24);background:linear-gradient(145deg,rgba(237,131,183,.065),rgba(255,255,255,.025))}
    #mkw-windows-settings .mkw-ws-group h3{display:flex;align-items:center;gap:8px;margin-bottom:12px;color:#efa6ca;font-size:10px;font-weight:850;letter-spacing:.16em}
    #mkw-windows-settings .mkw-ws-group h3:before{content:"";width:6px;height:6px;border-radius:50%;background:#ed83b7;box-shadow:0 0 12px rgba(237,131,183,.7)}
    #mkw-windows-settings .mkw-ws-group label{padding:12px 0;border-top-color:rgba(255,255,255,.07)}
    #mkw-windows-settings .mkw-ws-group label b{font-size:13px;font-weight:720;color:#fbf6fc}
    #mkw-windows-settings .mkw-ws-group label small{font-size:11px;line-height:1.45;color:#aaa1b1}
    #mkw-windows-settings .mkw-ws-group input[type=checkbox]{appearance:none;-webkit-appearance:none;position:relative;width:44px;height:25px;border:1px solid rgba(255,255,255,.17);border-radius:99px;background:#403946;box-shadow:inset 0 1px 3px rgba(0,0,0,.32);transition:background .18s,border-color .18s;flex:none}
    #mkw-windows-settings .mkw-ws-group input[type=checkbox]:after{content:"";position:absolute;left:3px;top:3px;width:17px;height:17px;border-radius:50%;background:#e8e0ea;box-shadow:0 1px 3px rgba(0,0,0,.3);transition:transform .2s cubic-bezier(.2,.8,.2,1),background .18s}
    #mkw-windows-settings .mkw-ws-group input[type=checkbox]:checked{background:linear-gradient(100deg,#ce65a0,#f49bc4);border-color:rgba(248,168,208,.72)}
    #mkw-windows-settings .mkw-ws-group input[type=checkbox]:checked:after{transform:translateX(19px);background:#fff}
    #mkw-windows-settings .mkw-ws-group select{max-width:145px;padding:9px 34px 9px 12px;border:1px solid rgba(255,255,255,.13);border-radius:13px;background:#282330;color:#fff;box-shadow:inset 0 1px 0 rgba(255,255,255,.04);font:600 12px "Segoe UI",system-ui,sans-serif}
    #mkw-windows-settings .mkw-ws-discord{padding-top:12px;color:#c5b9c9}
    #mkw-windows-settings .mkw-ws-discord.ok{color:#9ee6c2}
    #mkw-windows-settings .mkw-ws-update{padding-top:12px}
    #mkw-windows-settings .mkw-ws-progress{height:7px;background:rgba(255,255,255,.09)}
    #mkw-windows-settings .mkw-ws-panel footer{padding-top:17px;border-top:1px solid rgba(255,255,255,.07);font-size:11px}
    #mkw-windows-settings .mkw-ws-panel footer button{min-height:40px;padding:0 17px;border:1px solid rgba(255,255,255,.1);border-radius:14px;background:rgba(255,255,255,.07);color:#f8edf5;transition:transform .16s,background .16s}
    #mkw-windows-settings .mkw-ws-panel footer button:hover{background:rgba(237,131,183,.17);transform:translateY(-1px)}
    #mkw-windows-settings .mkw-ws-panel footer button:disabled{transform:none}
    #mkw-windows-settings .mkw-ws-panel footer #mkw-ws-check{border:0;background:linear-gradient(110deg,#d86da8,#f19bc4);color:#241520;box-shadow:0 5px 18px rgba(216,109,168,.19)}
    #mkw-windows-settings .mkw-ws-panel footer #mkw-ws-install{border:0;background:linear-gradient(110deg,#95ddbb,#c4f1d8);color:#10251c}
    #mkw-windows-settings button:focus-visible,#mkw-windows-settings input:focus-visible,#mkw-windows-settings select:focus-visible{outline:2px solid #f29cc6;outline-offset:3px}
    @media(prefers-reduced-motion:reduce){#mkw-windows-settings *{transition:none!important}}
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
  root.querySelector('#mkw-ws-connection').addEventListener('click', () => window.mkwDesktop?.openConnection());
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
    'html.mkw-desktop-app, html.mkw-desktop-app body { width:100% !important; height:100% !important; min-height:0 !important; overflow:hidden !important; }',
    'html.mkw-desktop-app body { position:relative !important; box-sizing:border-box !important; padding:0 !important; overscroll-behavior:none; }',
    'html.mkw-desktop-app #app { display:block !important; width:min(100% - 64px,1480px) !important; max-width:1480px !important; height:100vh !important; min-height:0 !important; max-height:100vh !important; overflow:hidden !important; margin:0 auto !important; padding:0 !important; }',
    'html.mkw-desktop-app #app > main { display:block !important; width:100% !important; height:100% !important; min-height:0 !important; max-height:100% !important; overflow-x:hidden !important; overflow-y:auto !important; overscroll-behavior-y:contain; scrollbar-gutter:stable; scrollbar-width:thin; scrollbar-color:rgba(232,133,183,.55) transparent; padding:0 0 160px !important; scroll-behavior:auto !important; }',
    'html.mkw-desktop-app #auth-screen { min-height:100vh !important; max-height:100vh !important; overflow-y:auto !important; scrollbar-width:thin; }',
    'html.mkw-desktop-app #artist-page, html.mkw-desktop-app #user-page { scrollbar-width:thin; scrollbar-color:rgba(237,131,183,.55) transparent; overscroll-behavior:contain; }',
    'html.mkw-desktop-app #view-profile .about-top { gap:14px !important; align-items:center !important; }',
    'html.mkw-desktop-app #view-profile .about-top > div { display:flex !important; flex-direction:column !important; align-items:flex-start !important; gap:5px !important; min-width:0 !important; }',
    'html.mkw-desktop-app #view-profile .about-top .beta-badge { display:inline-flex !important; align-items:center; width:fit-content; white-space:nowrap; margin:0 !important; padding:5px 10px; border-radius:999px; }',
    'html.mkw-desktop-app #fp-lyrics { width:100% !important; max-width:none !important; height:100% !important; min-height:0 !important; max-height:none !important; margin:0 !important; -webkit-mask-image:none !important; mask-image:none !important; border-radius:26px; background:linear-gradient(145deg,rgba(33,27,42,.96),rgba(17,15,23,.94)); border:1px solid rgba(255,255,255,.11); }',
    'html.mkw-desktop-app #fp-lyrics .ly-scroll { width:100% !important; height:100% !important; min-height:0 !important; max-height:none !important; padding:clamp(24px,3vh,42px) clamp(28px,4vw,58px) !important; overflow-y:auto !important; scrollbar-width:thin !important; scrollbar-color:rgba(237,131,183,.72) rgba(255,255,255,.06) !important; scroll-behavior:auto !important; overscroll-behavior:contain; }',
    'html.mkw-desktop-app #fp-lyrics .ly-line { max-width:880px; margin-inline:auto; font-size:clamp(22px,1.85vw,34px) !important; line-height:1.55 !important; font-weight:720 !important; padding:11px 0 !important; overflow-wrap:anywhere; }',
    'html.mkw-desktop-app #fp-lyrics .ly-line.now { font-size:clamp(25px,2.05vw,38px) !important; transform:translateX(4px); }',
    'html.mkw-desktop-app #fp-lyrics .ly-line.static { font-size:clamp(18px,1.3vw,23px) !important; font-weight:550 !important; line-height:1.72 !important; opacity:.94 !important; }',
    'html.mkw-desktop-app #fp-lyrics .ly-msg { max-width:620px; margin:0 auto; padding:36px 12px; font-size:16px; line-height:1.6; }',
    'html.mkw-desktop-app #full-player.fp2.lyrics-on .fp-inner { display:grid !important; width:min(1440px,calc(100vw - 80px)) !important; max-width:1440px !important; height:calc(100vh - 48px) !important; min-height:0 !important; max-height:none !important; grid-template-columns:minmax(0,1.08fr) minmax(380px,.92fr) !important; grid-template-rows:54px minmax(0,1fr) auto auto auto auto !important; align-items:stretch !important; gap:clamp(12px,1.6vw,24px) !important; padding:18px !important; overflow:hidden !important; }',
    'html.mkw-desktop-app #full-player.fp2.lyrics-on .fp-top { grid-column:1 / -1 !important; grid-row:1 !important; }',
    'html.mkw-desktop-app #full-player.fp2.lyrics-on #fp-stage { position:relative !important; grid-column:1 !important; grid-row:2 / span 5 !important; width:100% !important; height:100% !important; min-height:0 !important; max-height:none !important; aspect-ratio:auto !important; margin:0 !important; align-self:stretch !important; }',
    'html.mkw-desktop-app #full-player.fp2.lyrics-on #fp-stage > #fp-art { display:none !important; }',
    'html.mkw-desktop-app #full-player.fp2.lyrics-on #fp-stage > #fp-lyrics { display:flex !important; position:absolute !important; inset:0 !important; width:100% !important; height:100% !important; min-height:0 !important; max-height:none !important; max-width:none !important; margin:0 !important; opacity:1 !important; transform:none !important; pointer-events:auto !important; z-index:2 !important; }',
    'html.mkw-desktop-app #full-player.fp2.lyrics-on .fp-meta { grid-column:2 !important; grid-row:2 !important; align-self:end !important; margin:0 !important; min-height:56px; }',
    'html.mkw-desktop-app #full-player.fp2.lyrics-on .fp-seek { grid-column:2 !important; grid-row:3 !important; align-self:center !important; }',
    'html.mkw-desktop-app #full-player.fp2.lyrics-on .fp-controls { grid-column:2 !important; grid-row:4 !important; align-self:center !important; }',
    'html.mkw-desktop-app #full-player.fp2.lyrics-on .fp-extra { grid-column:2 !important; grid-row:5 !important; align-self:center !important; }',
    'html.mkw-desktop-app #full-player.fp2.lyrics-on .fp-note, html.mkw-desktop-app #full-player.fp2.lyrics-on .fp-src { grid-column:2 !important; grid-row:6 !important; align-self:start !important; }',
    'html.mkw-desktop-app #full-player.lyrics-on:not(.fp2) #fp-lyrics { width:min(100%,1000px) !important; max-width:1000px !important; height:min(70vh,780px) !important; min-height:400px !important; max-height:78vh !important; margin:18px auto !important; }',
    'html.mkw-desktop-app #full-player.lyrics-on:not(.fp2) .fp-inner { overflow-y:auto !important; scrollbar-width:thin; }',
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
  // Deliver media commands to the page's player module without synthetic DOM clicks.
  attachMediaControlBridge(ipcRenderer, window);
  attachWheelScrollBridge(document, window);
}

window.addEventListener('DOMContentLoaded', mountDesktopMode, { once: true });
