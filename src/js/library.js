import {tr,isEnglish} from './i18n.js';
import {mi} from './icons2.js';
import { deviceTracks } from './device-files.js';
// Экран «Библиотека»: лайки, плейлисты, история.
import { openImport } from './import.js';
import { openExport } from './export.js';
import { $, $$, h, icon, trackRow, emptyState, askText, toast, openSheet, closeSheet, sheetItem, animateIn, setKids } from './ui.js';
import * as store from './store.js';
import * as player from './player.js';
import { openTrackMenu } from './menu.js';
import { plural, tracksWord, timeAgo, artUrl } from './utils.js';
import { sharedList, onShared, watchShared } from './shared.js';
import { openSharedSheet } from './sharedui.js';
import { offlineCard } from './offui.js';
import { offlineSupported, downloadedTracks } from './offline.js';

let tab = 'likes';
let openPid = null;

function playButtons(tracks) {
  return h('div', { class: 'lib-actions' },
    h('button', { class: 'btn', type: 'button', onclick: () => player.playTracks(tracks, 0) }, icon('play', 'filled'), 'Играть'),
    h('button', { class: 'btn tonal', type: 'button', onclick: () => {
      if (!player.queue.shuffle) player.toggleShuffle();
      player.playTracks(tracks, Math.floor(Math.random() * tracks.length));
    } }, icon('shuffle'), 'Вперемешку'));
}

function rows(tracks, ctx = {}, subFn) {
  const cur = player.queue.current?.id;
  return h('div', { class: 'list' }, tracks.map((t, i) => trackRow(t, {
    onPlay: () => player.playTracks(tracks, i),
    onMore: () => openTrackMenu(t, ctx),
    current: cur === t.id,
    sub: subFn ? subFn(t) : undefined,
  })));
}

function transferActions(scope) {
  const t=(ru,en)=>isEnglish()?en:ru;
  const card=(label,sub,kind,handler)=>h('button',{class:'lib-transfer-card '+kind,type:'button',onclick:handler},
    h('span',{class:'lib-transfer-symbol'},mi('download')),h('span',{class:'lib-transfer-copy'},h('b',{text:label}),h('small',{text:sub})),h('span',{class:'lib-transfer-chevron','aria-hidden':'true',text:'›'}));
  return h('div',{class:'lib-transfer'},
    card(t('Импорт','Import'),t('В MKW','Into MKW'),'in',openImport),
    card(t('Экспорт','Export'),t('Ваши списки','Your lists'),'out',()=>openExport(scope)));
}
function pendingLibrary(key){if(store.state.ready[key])return null;return h('div',{class:'lib-sync',role:'status'},store.state.errors[key]?'Не удалось обновить библиотеку. Проверьте соединение.':'Загружаем библиотеку…');}
function renderLikes(box) {
  const list = store.state.likes;
  if (!list.length) {
    // без интернета лайки могут не загрузиться — тогда показываем скачанное
    const dl = offlineSupported() ? downloadedTracks() : [];
    if (dl.length) { box.replaceChildren(...[transferActions('likes'),offlineCard(), h('div', { class: 'section-title', text: `Скачано · ${tracksWord(dl.length)}` }), playButtons(dl), rows(dl)].filter(Boolean)); return; }
    box.replaceChildren(...[transferActions('likes'),offlineCard(), pendingLibrary('likes')||emptyState('heart', 'Пока нет лайков. Нажмите ⋮ у трека → «В лайки»')].filter(Boolean)); return;
  }
  box.replaceChildren(...[transferActions('likes'),offlineCard(), h('div', { class: 'section-title', text: tracksWord(list.length) }), playButtons(list), rows(list)].filter(Boolean));
}

function renderHistory(box) {
  const list = store.state.history;
  if (!list.length) { box.replaceChildren(pendingLibrary('history')||emptyState('clock', 'История пуста. Включите что-нибудь')); return; }
  box.replaceChildren(rows(list, {}, (t) => `${t.artist} · ${timeAgo(t.playedAt)}`));
}

function cover(pl) {
  const art = pl.tracks[0]?.artwork;
  return h('div', { class: 'pl-cover' }, art ? h('img', { src: artUrl(art, 200), alt: '', loading: 'lazy' }) : icon('music'));
}

async function showDeviceTracks() {
  const uid = store.state.uid;
  const body = h('div',{class:'device-choice'},h('p',{class:'profile-note',text:'Загрузка…'}));
  openSheet('На устройстве',body);
  try {
    const tracks = await deviceTracks(uid);
    if (!body.isConnected || store.state.uid !== uid) return;
    body.replaceChildren(h('p',{class:'profile-note',text:'Для своей записи откройте меню трека «⋮» и нажмите «Выбрать свой аудиофайл». Звук будет играть без сети после входа в MKW.'}),
      ...tracks.map((t,i)=>trackRow(t,{
        onPlay:()=>{closeSheet();player.playTracks(tracks,i);},
        onMore:()=>openTrackMenu(t),current:player.queue.current?.id===t.id
      })));
  } catch { body.textContent = 'Нет доступа к хранилищу устройства.'; }
}

function renderPlaylists(box) {
  const pls = store.state.playlists;
  const create = h('button', { class: 'btn tonal', type: 'button', onclick: async () => {
    const name = await askText('Новый плейлист', 'Название');
    if (!name) return;
    try { await store.createPlaylist(name); toast('Плейлист создан'); } catch (e) { console.error(e); toast('Не получилось создать'); }
  } }, icon('plus'), 'Новый плейлист');
  const files = globalThis.indexedDB ? [sheetItem('music','На устройстве',showDeviceTracks)] : [];
  watchShared();
  const sh = sharedList();
  const shared = sh.length ? [h('div', { class: 'section-title', text: 'Общие с друзьями' }), ...sh.map((pl) => h('button', { class: 'pl-card shared', type: 'button', onclick: () => openSharedSheet(pl.id) },
    cover({ tracks: pl.tracks || [] }),
    h('div', { class: 'track-info' }, h('div', { class: 'track-title', text: pl.name || 'Общий плейлист' }), h('div', { class: 'track-sub', text: `${tracksWord((pl.tracks || []).length)} · ${(pl.members || []).length} ${plural((pl.members || []).length, 'участник', 'участника', 'участников')}` }))))] : [];
  if (!pls.length) { box.replaceChildren(transferActions('playlists'), h('div', { class: 'lib-actions' }, create), ...files, pendingLibrary('playlists')||emptyState('library', 'Плейлистов нет'), ...shared); return; }
  box.replaceChildren(
    transferActions('playlists'), h('div', { class: 'lib-actions' }, create), ...files,
    ...pls.map((pl) => h('button', { class: 'pl-card', type: 'button', onclick: () => { openPid = pl.pid; render(); } },
      cover(pl),
      h('div', { class: 'track-info' }, h('div', { class: 'track-title', text: pl.name }), h('div', { class: 'track-sub', text: tracksWord(pl.tracks.length) })))),
    ...shared);
}

function renderPlaylistPage(box) {
  const pl = store.getPlaylist(openPid);
  if (!pl) { openPid = null; render(); return; }
  const more = () => openSheet(pl.name, h('div',
    sheetItem('share', isEnglish()?'Export playlist':'Экспорт плейлиста',()=>openExport('playlist',pl.pid)),
    sheetItem('edit', 'Переименовать', async () => {
      const name = await askText('Переименовать', 'Название', pl.name, 'Сохранить');
      if (name) store.renamePlaylist(pl.pid, name).catch(() => toast('Не получилось'));
    }),
    sheetItem('trash', 'Удалить плейлист', () => {
      closeSheet();
      store.deletePlaylist(pl.pid).then(() => { openPid = null; toast('Плейлист удалён'); }).catch(() => toast('Не получилось'));
    }, true)));
  box.replaceChildren(
    h('div', { class: 'pl-head' },
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': tr("Назад"), onclick: () => { openPid = null; render(); } }, icon('back')),
      h('h2', { text: pl.name }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Ещё', onclick: more }, icon('more'))),
    h('div', { class: 'section-title', text: tracksWord(pl.tracks.length) }),
    ...(pl.tracks.length ? [playButtons(pl.tracks), rows(pl.tracks, { playlistId: pl.pid })] : [emptyState('music', 'Пусто. Добавляйте треки через ⋮ → «В плейлист»')]));
}

let lastKey = '';
export function render() {
  const box = $('#lib-content');
  const key = `${tab}:${openPid || ''}`;
  const tabs = ['likes', 'playlists', 'history'];
  $('#lib-tabs').style.setProperty('--i', String(tabs.indexOf(tab)));
  $$('#lib-tabs [data-tab]').forEach((c) => c.classList.toggle('active', c.dataset.tab === tab));
  const lc = $('#lib-tabs [data-cnt="likes"]'), pc = $('#lib-tabs [data-cnt="playlists"]');
  try { if (lc) lc.textContent = store.state.likes.length || ''; if (pc) pc.textContent = store.state.playlists.length || ''; } catch { /* ignore */ }
  // собираем экран в стороне и подменяем, только если что-то изменилось (см. setKids)
  const tmp = document.createElement('div');
  const pidWas = openPid;
  if (tab === 'likes') renderLikes(tmp);
  else if (tab === 'history') renderHistory(tmp);
  else if (openPid) renderPlaylistPage(tmp);
  else renderPlaylists(tmp);
  if (pidWas && !openPid) return; // плейлист пропал — экран уже перерисован заново
  setKids(box, [...tmp.childNodes]);
  if (key !== lastKey) { lastKey = key; animateIn(box); }
}

function initSegDrag() {
  const seg = $('#lib-tabs');
  const tabs = ['likes', 'playlists', 'history'];
  let drag = false, moved = false, sx = 0, pid = 0, just = false;
  const idx = (e) => { const r = seg.getBoundingClientRect(); return Math.min(2, Math.max(0, (e.clientX - r.left) / r.width * 3 - 0.5)); };
  seg.addEventListener('pointerdown', (e) => { drag = true; moved = false; sx = e.clientX; pid = e.pointerId; });
  seg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    // мышь: двигаем «таблетку», только пока кнопка зажата (иначе на компьютере она ездила за курсором)
    if (e.pointerType === 'mouse' && !e.buttons) { drag = false; moved = false; seg.classList.remove('drag'); render(); return; }
    if (!moved && Math.abs(e.clientX - sx) > 14) { moved = true; seg.classList.add('drag'); try { seg.setPointerCapture(pid); } catch { /* ignore */ } }
    if (moved) seg.style.setProperty('--i', String(idx(e)));
  });
  const end = (e) => {
    if (!drag) return;
    drag = false; seg.classList.remove('drag');
    if (!moved) return;
    const i = Math.round(idx(e));
    tab = tabs[i]; openPid = null; render();
    just = true; setTimeout(() => { just = false; }, 300);
    if (navigator.vibrate) navigator.vibrate(8);
  };
  seg.addEventListener('pointerup', end);
  window.addEventListener('pointerup', () => { if (drag && !moved) drag = false; });
  seg.addEventListener('pointercancel', () => { drag = false; moved = false; seg.classList.remove('drag'); render(); });
  seg.addEventListener('click', (e) => { if (just) { e.stopPropagation(); e.preventDefault(); } }, true);
}

export function initLibrary() {
  initSegDrag();
  $('#lib-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    tab = b.dataset.tab;
    openPid = null;
    render();
  });
  store.onStore(what => {
    if ($('#view-library').hidden) return;
    if (what === tab || (tab === 'playlists' && openPid && what === 'likes')) { render(); return; }
    if (what === 'likes' || what === 'playlists') {
      const count = $('#lib-tabs [data-cnt="'+what+'"]');
      if (count) count.textContent = store.state[what].length || '';
    }
  });
  onShared(() => { if (!$('#view-library').hidden && tab === 'playlists' && !openPid) render(); });
}

export function resetLibrary() { tab = 'likes'; openPid = null; }
