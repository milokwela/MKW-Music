import { hasDeviceFile, setDeviceFile } from './device-files.js';
import { validRecordingDuration } from './media-valid.js';
// Меню действий над треком и выбор плейлиста.
import { h, icon, openSheet, closeSheet, sheetItem, askText, toast } from './ui.js';
import { safeUrl, artUrl, plural } from './utils.js';
import { trackDetails } from './catalog.js';
import { monthPlays } from './tplays.js';
import { openTrackPassport } from './passport.js';
import { openConnect } from './connect.js';
import * as store from './store.js';
import { shareTrack } from './share.js';
import { openArtistFor, openArtist } from './artist.js';
import { splitArtists } from './taste.js';
import * as player from './player.js';
import { pickFriendFor } from './chat.js';
import { pickSharedFor } from './sharedui.js';
import { startWave } from './wave.js';
import { setRingtone } from './ringtone.js';

function checkFile(file, track) {
  return new Promise(resolve => {
    const a = document.createElement('audio'), url = URL.createObjectURL(file);
    const finish = ok => {
      clearTimeout(timer); a.onloadedmetadata = a.onerror = null;
      a.removeAttribute('src'); a.load(); URL.revokeObjectURL(url); resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 7000);
    a.preload = 'metadata';
    a.onerror = () => finish(false);
    a.onloadedmetadata = () => finish(Number.isFinite(a.duration) && a.duration > 0 && validRecordingDuration(a.duration,track.duration));
    a.src = url;
  });
}
function openFileChoice(track) {
  const uid = store.state.uid;
  if (!uid) { toast('Войдите в профиль'); return; }
  const saved = hasDeviceFile(uid, track);
  const input = h('input', {type:'file', accept:'audio/*', hidden:''});
  const status = h('p',{class:'profile-note',role:'status'},'Выберите свою запись этой песни. Файл останется в хранилище MKW на этом устройстве. При очистке данных копия удалится.');
  const choose = h('button',{type:'button',class:'btn block',onclick:()=>input.click()}, saved?'Заменить файл':'Выбрать аудиофайл');
  const remove = h('button',{type:'button',class:'btn tonal block',onclick:()=>save(null)},'Убрать копию из MKW');
  const save = async file => {
    if (uid !== store.state.uid || choose.disabled) return;
    choose.disabled = remove.disabled = true;
    try {
      status.textContent = file?'Проверяем запись…':'Удаляем копию…';
      if (file && !(await checkFile(file,track))) {
        status.textContent = 'Не подходит формат или длительность. Выберите полную запись этой песни.'; return;
      }
      if (uid !== store.state.uid) return;
      await setDeviceFile(uid,track,file);
      if (uid !== store.state.uid || !status.isConnected) return;
      closeSheet();
      toast(file?'При запуске MKW возьмёт звук с устройства':'Копия удалена. Исходный файл остался на устройстве');
      if (file && player.queue.current?.id === track.id && player.st.canPreview && !player.st.playing && !player.st.loading) player.jumpTo(player.queue.index);
    } catch (e) {
      status.textContent = e.name === 'QuotaExceededError' ? 'Не хватает места на устройстве.' : 'Хранилище недоступно. Проверьте формат файла и свободное место.';
    } finally { choose.disabled = remove.disabled = false; input.value = ''; }
  };
  input.addEventListener('change',()=>{ if (input.files?.[0]) save(input.files[0]); });
  openSheet('Звук с устройства',h('div',{class:'device-choice'},h('b',{text:track.title+' · '+track.artist}),status,input,choose,...(saved?[remove]:[])));
}

function fail(e) {
  console.error(e);
  const code = e && e.code ? ` (${e.code})` : '';
  toast(code.includes('permission-denied')
    ? 'Нет доступа к базе: опубликуйте правила Firestore (permission-denied)'
    : `Не получилось сохранить${code}`);
}

export async function likeToggle(track) {
  try {
    const liked = await store.toggleLike(track);
    toast(liked ? 'Добавлено в лайки' : 'Убрано из лайков');
    return liked;
  } catch (e) { fail(e); return null; }
}

export function pickPlaylist(track) {
  const box = h('div');
  box.appendChild(sheetItem('plus', 'Новый плейлист', async () => {
    const name = await askText('Новый плейлист', 'Название');
    if (!name) return;
    try {
      await store.createPlaylist(name, track);
      toast(`Создан «${name}»`);
    } catch (e) { fail(e); }
  }));
  for (const pl of store.state.playlists) {
    box.appendChild(sheetItem('library', `${pl.name} · ${pl.tracks.length}`, async () => {
      closeSheet();
      try {
        const r = await store.addToPlaylist(pl.pid, track);
        toast(r === 'added' ? `Добавлено в «${pl.name}»` : r === 'exists' ? 'Этот трек уже там' : 'Плейлист заполнен (300 треков)');
      } catch (e) { fail(e); }
    }));
  }
  openSheet('В плейлист', box);
}

// ctx: { playlistId } — если трек открыт из плейлиста, появляется пункт «Убрать из плейлиста».
// Вид: карточка трека с обложкой, четыре крупные быстрые кнопки и остальные действия списком.
export function openTrackMenu(track, ctx = {}) {
  const liked = store.isLiked(track.id);
  const art = safeUrl(track.artwork);
  const stat = h('small', { class: 'tm-stat', hidden: '' });
  monthPlays(track).then((n) => { if (n === null || n === undefined) return; stat.hidden = false; stat.textContent = n ? `На MKW в этом месяце: ${n} ${plural(n, 'прослушивание', 'прослушивания', 'прослушиваний')}` : 'На MKW в этом месяце ещё не слушали'; });
  const head = h('div', { class: 'tm-head' },
    h('span', { class: 'tm-art', style: art ? `background-image:url("${artUrl(art, 200)}")` : '' }, art ? null : icon('music')),
    h('span', { class: 'tm-txt' }, h('b', { text: track.title }), h('em', { text: track.artist }), stat));
  const tile = (cls, ic, text, fn) => h('button', { type: 'button', class: `tm-tile ${cls}`, onclick: fn }, icon(ic), h('span', { text }));
  const tiles = h('div', { class: 'tm-tiles' },
    tile(`pink${liked ? ' on' : ''}`, liked ? 'heart-fill' : 'heart', liked ? 'В лайках' : 'Лайк', () => { closeSheet(); likeToggle(track); }),
    tile('blue', 'next-up', 'Следующим', () => { closeSheet(); player.playNext(track); toast('Сыграет следующим'); }),
    tile('mint', 'queue', 'В очередь', () => { closeSheet(); player.addToQueue(track); toast('Добавлено в очередь'); }),
    tile('peach', 'share', 'Поделиться', () => { closeSheet(); shareTrack(track); }));
  const info=h('div',{class:'tm-info'});
  const formatDate=t=>{
    const d=String(t.releaseDate||'');
    if(/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d)))return new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(d));
    return /^\d{4}$/.test(t.year||'')?t.year:'Не указана';
  };
  const cell=(name,value)=>h('div',{class:'tm-info-cell'},h('small',{text:name}),h('b',{text:value}));
  const paintInfo=t=>{
    const duration=Number(t.duration)||0;
    info.replaceChildren(cell('Релиз записи',formatDate(t)),cell('Длительность',duration>0?Math.floor(duration/60)+':'+String(Math.round(duration)%60).padStart(2,'0'):'Не указана'),
      ...(t.album?[cell('Альбом',t.album)]:[]),...(t.genre?[cell('Жанр',t.genre)]:[]));
  };
  paintInfo(track);
  const details=h('details',{class:'tm-details'},h('summary',{},icon('music'),h('span',{text:'Информация о треке'}),h('span',{class:'tm-chevron',text:'⌄'})),info);
  let loaded=false;details.addEventListener('toggle',()=>{if(details.open&&!loaded){loaded=true;trackDetails(track).then(t=>{if(details.isConnected)paintInfo(t);});}});
  const names = splitArtists(track.artist);
  const list = h('div', { class: 'tm-list' },
    sheetItem('music', 'Моя история с треком', () => openTrackPassport(track)),
    ...(player.queue.current?.id===track.id?[sheetItem('music','MKW Connect · перенести воспроизведение',openConnect)]:[]),
    sheetItem('shuffle', 'Волна по этому треку', () => { closeSheet(); startWave(track); toast('Волна по треку: дальше — похожее'); }),
    ...(globalThis.indexedDB ? [sheetItem('music',hasDeviceFile(store.state.uid,track)?'Звук с устройства · изменить':'Выбрать свой аудиофайл',()=>openFileChoice(track))] : []),
    sheetItem('plus', 'В плейлист…', () => pickPlaylist(track)),
    sheetItem('library', 'В общий плейлист с друзьями…', () => pickSharedFor(track)),
    sheetItem('chat', 'Отправить другу', () => { closeSheet(); setTimeout(() => pickFriendFor(track), 250); }),
    sheetItem('music', 'Поставить на звонок', () => { closeSheet(); setRingtone(track); }),
    ...(names.length > 1
      ? names.map((n) => sheetItem('user', `Исполнитель: ${n}`, () => { closeSheet(); openArtist(n); }))
      : [sheetItem('user', 'Перейти к исполнителю', () => { closeSheet(); openArtistFor(track.artist); })]));
  if (player.st.canPreview && player.queue.current?.id === track.id) {
    list.prepend(sheetItem('play', 'Слушать фрагмент · 30 с', () => {
      closeSheet(); if (player.queue.current?.id === track.id) player.playExcerpt();
    }));
  }
  if (ctx.playlistId) {
    list.appendChild(sheetItem('trash', 'Убрать из плейлиста', async () => {
      closeSheet();
      try { await store.removeFromPlaylist(ctx.playlistId, track.id); toast('Убрано'); } catch (e) { fail(e); }
    }, true));
  }
  openSheet('', h('div', { class: 'tm' }, head, tiles, details, list));
}
