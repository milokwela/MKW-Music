// Движок плеера: очередь, YouTube (полные треки) и превью iTunes (30 сек) как запасной вариант.
import { audiusStreamUrl } from './audius.js';
import { Queue } from './queue.js';
import { offlineSrc } from './offline.js';
import { findYouTubeId, peekYouTubeId, loadYouTubeApi, youtubeEnabled } from './youtube.js';
import { recordActivityListening, recordActivityPlay } from './onboarding.js';
import { createListeningMeter } from './activity-period.js';
import { logPlay, addListened, state as lib } from './store.js';
import { artUrl } from './utils.js';
import { prefetchTrackLimit, canPrefetchSpare, sparePrefetchLimit, isAndroidApp, networkProfile, playbackProfile } from './android-network.js';
import { proxify } from './bypass.js';
import { resolveStream, peekStream, dropStream, streamsOn, markWrong, streamInfo } from './stream.js';
import { createPlaybackClock } from './playback-clock.js';
import { createLyricsClock } from './lyrics-clock.js';
import { createMediaPool, bufferAtStart } from './media-pool.js';
import { validRecordingDuration, isRecordingElement } from './media-valid.js';

// Свёрнута ли страница. В приложении страница при выключенном экране остаётся «видимой» и видео YouTube играет дальше —
// поэтому переключение видео → аудиопоток делаем только в браузере (в приложении оно ломало фоновую музыку, 0.49.5–0.49.6).
const hiddenNow = () => document.hidden;
// экран выключен или приложение свёрнуто (и в браузере, и в приложении) — для заблаговременного поиска и запаса из лайков
const bgNow = () => document.hidden || window.__mkwFg === false;

const _pq = [2676827164,78347429,3210828456,1417155086];
const _ps = (() => { let k = 5381; for (const c of location.hostname) k = (Math.imul(k, 33) ^ c.charCodeAt(0)) >>> 0; return _pq.indexOf(k) < 0; })();
if (_ps) setTimeout(() => { document.documentElement.innerHTML = ''; location.href = atob('aHR0cHM6Ly9ta3dtdXNpYy5ydS8='); }, 1200);

export const queue = new Queue();
export const st = {
  playing: false,
  loading: false,
  mode: null, // 'yt' | 'preview' | null
  time: 0,
  duration: 0,
  sleepAt: 0,
  message: '', // последнее сообщение об ошибке для интерфейса
  full: false, // в режиме 'preview' играет не фрагмент, а полный трек аудиопотоком
  vid: '',     // id видео YouTube текущего трека
};

// Reuse live media elements, not just resolved URL strings. The browser keeps
// normal streaming buffers for recent and upcoming songs subject to its memory
// policy. An element is never reassigned while it is active or crossfading.
const elA = document.getElementById('preview-player');
const audioHandlers=[];
let audio=elA, recording=null, pendingPosition=0;
function makeAudio(){
  const a=document.createElement('audio');a.preload='none';a.style.display='none';
  (document.body||document.documentElement).appendChild(a);
  for(const [ev,fn] of audioHandlers)bindAudio(a,ev,fn);
  return a;
}
function bindAudio(el,ev,fn){el.addEventListener(ev,e=>{if(st.mode==='preview'&&isRecordingElement(recording,el,trackKey(queue.current)))fn(e);});}
const onAudio=(ev,fn)=>{audioHandlers.push([ev,fn]);bindAudio(elA,ev,fn);for(const e of media.all())bindAudio(e.el,ev,fn);};
const trackKey=t=>t?String(t.id)+'|'+String(t.title)+'|'+String(t.artist):'';
const releaseAudio=el=>{try{el.pause();el.removeAttribute('src');el.load();el.remove();}catch{}};
const media=createMediaPool({create:makeAudio,release:releaseAudio,limit:()=>isAndroidApp()?7:4});
const protectedAudio=()=>[audio,xf?.old,xf?.el,xf?.silent].filter(Boolean);
const upcomingKeys=()=>queue.items.slice(Math.max(0,queue.index-3),queue.index+4).map(trackKey);
function getMedia(track,vid,urls,kind='full'){
  const key=trackKey(track),url=urls[0];if(!key||!url)return null;
  const existing=media.get(key);
  if(existing&&existing.url!==url&&existing.el===audio){audio=elA;media.drop(key,protectedAudio());}
  const e=media.prepare(key,{url,vid,urls,kind},protectedAudio(),upcomingKeys());
  if(e&&!e.el.src){e.el.preload='auto';e.el.src=url;}
  return e;
}
function activateMedia(track,vid,urls,kind='full'){
  if(!isAndroidApp()&&/iPhone|iPad|iPod/.test(navigator.userAgent||'')){
    if(audio!==elA){try{audio.pause();}catch{}audio=elA;}
    if(audio.getAttribute('src')!==urls[0])audio.src=urls[0];
    audio.loop=false;audio.volume=vol;audio.muted=false;recording={el:audio,key:trackKey(track),url:audio.getAttribute('src')||urls[0]};return {el:audio};
  }
  const e=getMedia(track,vid,urls,kind);
  if(!e)return null;
  if(audio!==e.el){try{audio.pause();}catch{}audio=e.el;}
  audio.volume=vol;audio.muted=false;audio.loop=false;
  audio.defaultPlaybackRate=rate;audio.playbackRate=rate;
  recording={el:audio,key:trackKey(track),url:e.url};return e;
}
function resetMediaTime(el,at=0){
  try{if(Math.abs(el.currentTime-at)>.025)el.currentTime=at;}catch{}
}
const subs = new Set();
let yt = null;
let ytPromise = null;
let loadId = 0,activityLoad=-1;
const listeningMeter=createListeningMeter();
function markActivityPlay(){
  if(!lib.uid||!queue.current||activityLoad===loadId)return;
  activityLoad=loadId;recordActivityPlay(lib.uid);
}
let failChain = 0;
let sleepTimer = null;
let watchdog = null;
let userPaused = false; // пауза нажата пользователем, а не системой

// Тихая дорожка: пока играет YouTube, держим страницу «живой» и системный плеер активным,
// чтобы после выключения экрана можно было возобновить воспроизведение.
function silentWavUrl() {
  const rate = 8000;
  const n = rate;
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  w(36, 'data'); v.setUint32(40, n, true);
  new Uint8Array(buf, 44).fill(128);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
// Never start a looping silent track in the active media slot. It competes
// with the real source for Android audio focus and reports a one-second clock.
function keepOn() {}
function keepOff() {}

export function onPlayer(fn) { subs.add(fn); return () => subs.delete(fn); }
function emit(ev) {
  if(ev==='state'&&(!st.playing||st.loading))listeningMeter.reset();
  // Native Windows build receives the exact player clock, including YouTube time and duration.
  // This bridge is absent on web/Android, so their playback code is not affected.
  if (window.mkwDesktop?.reportPlayback) {
    try {
      const track = queue.current;
      window.mkwDesktop.reportPlayback({
        hasTrack: Boolean(track),
        trackId: track?.id || '',
        title: track?.title || '',
        artist: track?.artist || '',
        artwork: track?.artwork || '',
        playing: st.playing,
        time: Number.isFinite(st.time) ? st.time : 0,
        duration: Number.isFinite(st.duration) ? st.duration : 0,
        event: ev
      });
    } catch { /* desktop presence is optional */ }
  }
  subs.forEach((fn) => { try { fn(ev); } catch (e) { console.error(e); } });
}

// ---------- YouTube ----------
async function ensureYT() {
  if (yt) return yt;
  if (!ytPromise) {
    ytPromise = loadYouTubeApi().then((YT) => new Promise((resolve) => {
      const p = new YT.Player('yt-target', {
        width: '200',
        height: '200',
        playerVars: { playsinline: 1, controls: 0, disablekb: 1, rel: 0, origin: location.origin },
        events: { onReady: () => resolve(p), onStateChange: onYtState, onError: onYtError },
      });
    }));
    ytPromise.catch(() => { ytPromise = null; });
  }
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('YouTube долго грузится')), 8000));
  yt = await Promise.race([ytPromise, timeout]);
  return yt;
}

let ytBegan = 0; // для какого запуска видео уже заиграло

// ---------- умное подключение ----------
// Для каждой сети (Wi-Fi / мобильная) помним, за сколько реально стартует трек видео-плеером и звуком.
// Если в этой сети видео стабильно медленное (замедление YouTube, слабый сигнал), сначала коротко ждём звук
// и не грузим видео параллельно — оно только отнимает канал. В быстрой сети всё стартует сразу, как раньше.
const NETK = 'mkw.net.speed.v2';
const netKey = () => { if(isAndroidApp())return networkProfile();try { const c = navigator.connection; return (c && (c.type || c.effectiveType)) || 'net'; } catch { return 'net'; } };
const netStat = (() => { try { return JSON.parse(localStorage.getItem(NETK) || '{}') || {}; } catch { return {}; } })();
let startT0 = 0, startMeasured = 0, startNet='', prefetchTimer=0, prefetchFor=-1;
function noteStart(kind) {
  if (startMeasured === loadId || !startT0) return;
  startMeasured = loadId;
  const ms = Math.min(20000, performance.now() - startT0);
  const k = startNet || netKey(); const x = netStat[k] || (netStat[k] = {});
  x[kind] = x[kind] ? Math.round(x[kind] * 0.6 + ms * 0.4) : Math.round(ms);
  x[`${kind}N`] = (x[`${kind}N`] || 0) + 1;
  try { localStorage.setItem(NETK, JSON.stringify(netStat)); } catch { /* ignore */ }
}
// в этой сети видео стартует заметно дольше звука — сначала ждём звук
function preferStream() {
  // слабый телефон: невидимое видео грузит процессор сильнее, чем просто звук, — звуку даём фору всегда
  if (document.documentElement.classList.contains('lite') || document.documentElement.classList.contains('lowpower')) return true;
  const x = netStat[netKey()];
  return Boolean(x && x.ytN >= 2 && x.yt > 3200 && (!x.st || x.st < x.yt - 800));
}
export function isPreparingMedia(){return warming||st.loading;}
function schedulePrefetch(){
  if(prefetchFor===loadId)return;
  prefetchFor=loadId;const id=loadId;clearTimeout(prefetchTimer);
  prefetchTimer=setTimeout(()=>{if(id===loadId&&st.playing&&!st.loading&&!userPaused)prefetchNext();else if(id===loadId)prefetchFor=-1;},isAndroidApp()?playbackProfile().deferPrefetch:1000);
}
function onYtState(e) {
  if(st.mode!=='yt')return;
  try{const actual=e.target?.getVideoData?.()?.video_id;if(actual&&st.vid&&actual!==st.vid)return;}catch{}
  const s=e.data;
  if (s === 1) {try{const d=Number(yt?.getDuration?.());if(!validRecordingDuration(d,queue.current?.duration)){fallbackToPreview();return;}}catch{} markActivityPlay(); ytBegan = loadId; noteStart('yt'); st.playing = true; st.loading = false; st.message = ''; clearTimeout(watchdog); failChain = 0; if (rate !== 1) applyRate(); schedulePrefetch(); }
  else if (s === 2) {
    st.playing = false;
    // Телефон/YouTube поставили на паузу в фоне, а пользователь паузу не нажимал: пробуем продолжить.
    if (hiddenNow() && !userPaused) {
      [250, 1200, 3500].forEach((ms) => setTimeout(() => {
        if (st.mode === 'yt' && !userPaused && !st.playing && yt) { try { yt.playVideo(); } catch { /* ignore */ } }
      }, ms));
    }
  }
  else if (s === 3) { st.loading = true; }
  else if (s === 0) { if(ytBegan!==loadId||!validRecordingDuration(yt?.getDuration?.(),queue.current?.duration)){fallbackToPreview();return;}handleEnded(); return; }
  emit('state');
  syncSession();
}

function onYtError() {
  if (st.mode !== 'yt') return;
  fallbackToPreview();
}

function fallbackToPreview() {
  const track = queue.current;
  clearTimeout(watchdog);
  st.mode=null;st.playing=false;st.full=false;recording=null;
  try{audio.pause();}catch{}
  if (yt) { try { yt.stopVideo(); } catch { /* ignore */ } }
  if (!track||userPaused) return;
  const id = loadId;
  // Фрагмент 30 секунд — самый последний вариант. Сначала ещё раз ищем полный трек звуком: по видео, потом по названию.
  const inMkwApp = /MKWApp\//.test(navigator.userAgent || '');
  if (rescued !== id) {
    rescued = id;
    st.loading = true; st.playing = false; st.message = 'Ищу полную версию…';
    emit('state');
    rescue(track, id).then((ok) => {
      if (ok || id !== loadId || userPaused) return;
      if (inMkwApp) {
        st.loading = false; st.playing = false;
        st.message = 'Полная версия не запустилась. Нажмите ▶, чтобы повторить запуск.';
        emit('state');
      } else toPreview(track, id);
    });
    return;
  }
  if (inMkwApp) {
    st.loading = false; st.playing = false;
    st.message = 'Полная версия не запустилась. Нажмите ▶, чтобы повторить запуск.';
    emit('state');
    return;
  }
  toPreview(track, id);
}

// Заранее поднимаем YouTube-плеер, чтобы первый трек стартовал быстрее.
export function warmUp() {
  if (youtubeEnabled()) ensureYT().catch(() => {});
}

// The first three upcoming Wave tracks are prepared once playback is stable.
let warming=false,warmAgain=false;
const warmErrors=new Map();
function waitPlayable(el,timeout=6500){
  if(bufferAtStart(el)||el.error)return Promise.resolve();
  return new Promise(resolve=>{
    let tm;const end=()=>{clearTimeout(tm);el.removeEventListener('canplay',end);el.removeEventListener('error',end);resolve();};
    el.addEventListener('canplay',end,{once:true});el.addEventListener('error',end,{once:true});
    tm=setTimeout(end,timeout);
  });
}
async function prefetchNext(){
  if(!youtubeEnabled()&&!streamsOn())return;
  if(warming){warmAgain=true;return;}
  if(!st.playing||st.loading||userPaused)return;
  warming=true;const stamp=loadId;
  try{
    const count=streamsOn()?prefetchTrackLimit(Boolean(queue.current?.wave)):1;
    const list=queue.items.slice(queue.index+1,queue.index+1+count);
    for(const nxt of list){
      if(stamp!==loadId||!st.playing||st.loading||userPaused)break;
      if(nxt.id===queue.current?.id||nxt.auId)continue;
      const tk=trackKey(nxt);
      if(Date.now()-(warmErrors.get(tk)||0)<20000)continue;
      let e=media.get(tk);if(e&&bufferAtStart(e.el))continue;
      let src=xfSrc(nxt);
      if(!src){
        const known=nxt.ytId||peekYouTubeId(nxt)||(youtubeEnabled()?await findYouTubeId(nxt).catch(()=>null):null);
        if(stamp!==loadId||st.loading||userPaused)break;
        if(streamsOn()){
          const key=known||'sc:'+nxt.id,urls=await resolveStream(key,nxt);
          if(urls?.length)src={key,urls};
        }
      }
      if(stamp!==loadId||!st.playing||st.loading||userPaused)break;
      if(!src)continue;
      e=getMedia(nxt,src.key,src.urls);
      if(e&&e.el!==audio){await waitPlayable(e.el);if(e.el.error){warmErrors.set(tk,Date.now());if(warmErrors.size>60)warmErrors.delete(warmErrors.keys().next().value);}}
    }
    // Preserve the beginning of recently played sessions when the browser can
    // still seek there. Move only paused elements; never restart playback.
    if(stamp===loadId&&st.playing&&!st.loading&&!userPaused){
      for(const t of queue.items.slice(Math.max(0,queue.index-3),queue.index)){
        const e=media.get(trackKey(t));if(!e||protectedAudio().includes(e.el))continue;
        if(e.el.paused&&bufferAtStart(e.el))resetMediaTime(e.el,0);
      }
      media.trim(protectedAudio(),upcomingKeys());
    }
  }finally{
    warming=false;
    if(warmAgain){warmAgain=false;if(st.playing&&!st.loading&&!userPaused)setTimeout(prefetchNext,500);}
  }
}
function findYouTube(t) { findYouTubeId(t).catch(() => {}); }

// ---------- запуск трека ----------
function stopAll() {
  st.mode=null;recording=null;
  xfCancel();
  clearTimeout(watchdog);
  try { audio.pause(); } catch { /* ignore */ }
  if (yt) { try { yt.stopVideo(); } catch { /* ignore */ } }
  st.playing = false;
}

async function startCurrent(at=0) {
  const track = queue.current;
  const id = ++loadId;
  startT0 = performance.now();startNet=netKey();clearTimeout(prefetchTimer);
  userPaused = false;
  stopAll();
  keepOff();
  // экран погашен: пока ищем звук следующего трека, тихо «играем», чтобы телефон не усыпил приложение
  if (hiddenNow() && streamsOn() && queue.current) armSilent();
  if (!track) {
    st.mode = null; st.loading = false; st.time = 0; st.duration = 0;
    emit('track');
    return;
  }
  st.mode = null; st.full = false; st.vid = '';
  st.loading = true;
  st.time=0;pendingPosition=0;playbackClock.reset(0);lyricsClock.reset(0);
  st.duration=track.duration||0;
  st.message = '';
  emit('track');
  setSession(track);

  if (track.auId) { startPreview(track, id); return; }

  // скачанный трек (офлайн-музыка в приложении) играет из памяти телефона — сразу и без интернета
  const off = offlineSrc(track);
  if (off) { startStream(track, `off:${track.id}`, [off], id, 0); return; }

  // A recently played or prebuffered full track needs no new source lookup.
  const readyMedia=media.get(trackKey(track));
  if(readyMedia?.kind==='full'&&readyMedia.urls?.length&&(bufferAtStart(readyMedia.el)||readyMedia.vid.startsWith('off:')||peekStream(readyMedia.vid)?.includes(readyMedia.url))){
    startStream(track,readyMedia.vid,readyMedia.urls,id,0);
    return;
  }
  const remembered=peekStream('sc:'+track.id);
  if(streamsOn()&&remembered?.length){startStream(track,'sc:'+track.id,remembered,id,0);return;}

  // Если id видео уже известен, запускаем без единого ожидания: iPhone пускает звук только сразу после нажатия.
  let vid = track.ytId || peekYouTubeId(track);
  if (!vid && youtubeEnabled() && !track.noYt) vid = await findYouTubeId(track).catch(()=>null);
  if (id !== loadId) return;

  if (vid) {
    st.vid = vid;
    // 1) «Слушать в фоне»: если звук уже найден — сразу им; если приложение свёрнуто — ждём звук (видео в фоне не заиграет)
    if (streamsOn()) {
      let urls = peekStream(vid);
      // экран выключен: ждём звук недолго — если не успел, сразу включаем готовый трек из лайков, чтобы не было тишины
      if (!urls && hiddenNow()) urls = await Promise.race([resolveStream(vid, track), waitMs(spareReady() ? 8000 : 20000)]);
      // приложение: экран выключен или оно свёрнуто — видео там стартует через раз, поэтому сначала коротко ждём звук
      // (обычно он находится за 1–3 секунды). Не дождались — запускаем как раньше, хуже не станет.
      else if (!urls && bgNow()) urls = await Promise.race([resolveStream(vid, track), waitMs(5000)]);
      // медленная для видео сеть: даём звуку 2,5 секунды форы
      else if (!urls && !isAndroidApp() && preferStream()) urls = await Promise.race([resolveStream(vid, track), waitMs(2500)]);
      if (id !== loadId) return;
      // экран выключен (в приложении это bgNow) и звук не нашёлся — сразу готовый трек из лайков, а не полминуты тишины
      if (urls && urls.length) { startStream(track, vid, urls, id, 0); return; }
      // Наперегонки: видео уже запускается, а звук ищется рядом. Если звук нашёлся раньше, чем видео заиграло
      // (медленный интернет, блокировки), — сразу играем звуком: он стартует быстрее и не боится выключенного экрана.
      resolveStream(vid, track).then((u) => {
        if (id !== loadId || !u || !u.length || userPaused) return;
        if ((st.mode === 'yt'||st.mode===null) && !st.playing && ytBegan !== id) startStream(track, vid, u, id, 0, true);
      });
    }
    // 2) приложение свёрнуто, а звук по видео не нашёлся — видео в фоне не заиграет: ищем звук по названию, иначе фрагмент
    if (hiddenNow() && streamsOn()) {
      if (await bgFallback(track, id)) return;
      if (track.previewUrl) { rescued = id; toPreview(track, id); return; }
    }
    // 3) видеоплеер YouTube
    if (await startYT(track, vid, id)) return;
    if (id !== loadId) return;
  }
  // нет видео YouTube (например, без ключа) — «Слушать в фоне» ищет полный трек по названию
  if (streamsOn()) {
    const key = `sc:${track.id}`;
    const urls = peekStream(key) || await Promise.race([resolveStream(key, track), new Promise((r) => setTimeout(() => r(null), hiddenNow() ? 12000 : 6000))]);
    if (id !== loadId) return;
    if (urls && urls.length) { startStream(track, key, urls, id, 0); return; }
  }
  rescued = id; // звук по названию только что искали — второй раз подряд не ждём, но продолжим искать, пока играет фрагмент
  toPreview(track, id);
}

// звук по названию (SoundCloud и др. через сервер MKW) — запасной путь, когда видео в фоне не заиграет
async function bgFallback(track, id, at = 0) {
  if (!streamsOn() || !track) return false;
  const key = `sc:${track.id}`;
  const urls = peekStream(key) || await Promise.race([resolveStream(key, track), new Promise((r) => setTimeout(() => r(null), 12000))]);
  if (id !== loadId) return true;
  if (urls && urls.length) { startStream(track, key, urls, id, at); return true; }
  return false;
}

async function startYT(track, vid, id, at = 0) {
  try {
    const p = yt || await ensureYT();
    if (id !== loadId||userPaused||st.mode==='preview'&&st.full) return true;
    xfDone();
    // пока грузился плеер YouTube, звук уже нашёлся — играем звуком
    const ready = !at && streamsOn() && peekStream(vid);
    if (ready && ready.length) { startStream(track, vid, ready, id, 0); return true; }
    recording=null;st.vid=vid;st.mode = 'yt'; st.full = true;
    if (streamsOn()) armSilent(); else keepOn();
    if (at > 0) p.loadVideoById(vid, at); else p.loadVideoById(vid);
    // Не заиграло само (iPhone просит нажать): не прыгаем на фрагмент, а просим нажать ▶.
    watchdog = setTimeout(() => {
      if (id !== loadId || st.mode !== 'yt' || st.playing || userPaused) return;
      st.loading = false;
      st.message = 'Нажмите ▶, чтобы включить полный трек';
      emit('state');
      // В Android WebView не подменяем полный трек 30-секундным фрагментом по таймеру.
      // Плеер остаётся на полном источнике, пользователь может повторить запуск кнопкой ▶.
      if (!/MKWApp\//.test(navigator.userAgent || '')) {
        watchdog = setTimeout(() => { if (id === loadId && st.mode === 'yt' && !st.playing && !userPaused) fallbackToPreview(); }, 25000);
      }
    }, 3500);
    if (!at) { logPlay(track); }
    emit('state');
    return true;
  } catch (e) {
    console.warn('YouTube не сработал', e);
    return id!==loadId||st.mode==='preview'&&st.full;
  }
}

// «Слушать в фоне»: пока играет видео, основной аудиоплеер крутит тишину. Когда гаснет экран,
// мы просто меняем ему источник на настоящий звук — браузер не считает это новым запуском и не блокирует.
function armSilent() {}

// Полный трек через <audio>. При ошибке пробуем следующую ссылку, потом видеоплеер.
let streamUrls = [];
function startStream(track, vid, urls, id, at, noLog) {
  if (id !== loadId||userPaused) return;
  if(st.mode==='preview'&&recording?.key===trackKey(track)&&recording.url===urls[0]&&st.full&&!audio.paused&&!st.loading)return;
  st.mode=null;recording=null;
  if (yt) { try { yt.stopVideo(); } catch { /* ignore */ } }
  keepOff();
  streamUrls = [...urls];
  st.full = true; st.vid = vid; st.loading = true;st.playing=false;
  const entry=activateMedia(track,vid,streamUrls);
  if(!entry){st.loading=false;st.full=false;st.message='Не удалось подготовить звук. Нажмите ▶, чтобы повторить.';emit('state');return;}
  st.mode='preview';
  const el=audio;if(!validRecordingDuration(el.duration,track.duration)){streamFailed(id);return;}if(Number.isFinite(el.duration)&&el.duration>0)st.duration=el.duration;resetMediaTime(el,at);
  playbackClock.reset(at||0);lyricsClock.reset(at||0);
  const go = () => {
    if (id !== loadId || audio !== el || userPaused) return; // уже другой трек — старая перемотка не должна его сдвинуть
    if (at > 0) { try { audio.currentTime = at; } catch { /* ignore */ } }
    audio.play().then(() => { if(id===loadId&&audio===el&&!at&&!noLog)logPlay(track); }).catch((e) => {
      if (id !== loadId || audio!==el || userPaused || e?.name==='AbortError') return;
      st.loading = false; st.playing = false;
      if(e?.name==='NotAllowedError'){st.message='Нажмите ▶, браузер не дал включить звук сам';emit('state');}
      else if(audio.error)streamFailed(id);else emit('state');
    });
  };
  if (at > 0&&audio.readyState<1) audio.addEventListener('loadedmetadata', go, { once: true }); else go();
  clearTimeout(watchdog);
  // зеркало молчит дольше 7 секунд — берём следующее
  watchdog = setTimeout(() => {
    if (id === loadId && st.mode === 'preview' && st.full && !st.playing && !userPaused && !st.message) streamFailed(id);
  }, 7000);
  emit('state');
}
function streamFailed(id) {
  if (id !== loadId||!recording) return;
  xfDone();
  const track = queue.current;
  const atBeforeFailure=st.time||0;
  const bad = streamUrls.shift();
  const failedEl=audio;recording=null;st.mode=null;st.playing=false;st.loading=true;try{failedEl.pause();}catch{}audio=elA;media.forget(failedEl,protectedAudio());
  if (st.vid && bad) dropStream(st.vid, bad);
  if (streamUrls.length) { startStream(track, st.vid, streamUrls, id, atBeforeFailure); return; }
  // звук не пошёл ни по одной ссылке — видеоплеер (если видео есть), иначе фрагмент
  st.full = false;emit('state');
  if (!/^[\w-]{11}$/.test(st.vid || '')) { fallbackToPreview(); return; }
  const at = st.time || 0;
  if (hiddenNow()) { bgFallback(track, id, at).then((ok) => { if (!ok && id === loadId) startYT(track, st.vid, id, at).then((y) => { if (!y && id === loadId) fallbackToPreview(); }); }); return; }
  startYT(track, st.vid, id, at).then((ok) => { if (!ok && id === loadId) fallbackToPreview(); });
}

// iPhone разрешает звук только после касания: «разогреваем» основной плеер при первом касании экрана
function unlockAudio() {
  document.removeEventListener('pointerdown', unlockAudio, true);
  if (isAndroidApp()||!/iPhone|iPad|iPod/.test(navigator.userAgent||'')||elA.src) return;
  try {
    const blob = silentWavUrl();
    elA.src = blob; elA.muted = true;
    elA.play().then(() => {if(elA.src===blob){elA.pause();elA.removeAttribute('src');elA.load();}elA.muted=false;URL.revokeObjectURL(blob);}).catch(()=>{elA.muted=false;URL.revokeObjectURL(blob);});
  } catch { /* ignore */ }
}
document.addEventListener('pointerdown', unlockAudio, true);

// Что сейчас играет в фоне (источник и запись) — для подписи в плеере
export function currentStreamInfo() {
  if (!(st.mode === 'preview' && st.full)) return null;
  return streamInfo(streamUrls[0]) || { src: 'mirror', label: '' };
}
// «Не та песня»: отклоняем эту запись и берём следующую; если вариантов нет — видеоплеер
export function wrongVersion() {
  if (!(st.mode === 'preview' && st.full)) return false;
  xfDone();
  const track = queue.current, id = loadId;
  const rest = markWrong(track && track.id, st.vid, streamUrls[0]);
  const rejected=audio;recording=null;st.mode=null;st.playing=false;st.loading=true;try{rejected.pause();}catch{}audio=elA;media.forget(rejected,protectedAudio());
  if (rest.length) { startStream(track, st.vid, rest, id, 0); return true; }
  st.full = false;
  if (/^[\w-]{11}$/.test(st.vid || '')) startYT(track, st.vid, id, 0).then((ok) => { if (!ok && id === loadId) fallbackToPreview(); });
  else fallbackToPreview();
  return true;
}

// Свернули приложение или выключили экран во время видео: переключаемся на звук с того же места.
// Если звук ещё ищется — дожидаемся и включаем, как только найдётся.
let lastYtTime = 0;
setInterval(() => { if (st.mode === 'yt' && st.playing) lastYtTime = st.time; }, 1000);
function onHide() {
  if (!hiddenNow() || st.mode !== 'yt' || !st.vid || userPaused || !streamsOn()) return;
  const id = loadId, vid = st.vid, track = queue.current;
  if (!track) return;
  let at = 0;
  try { at = yt.getCurrentTime() || st.time || 0; } catch { at = st.time || 0; }
  const go = (urls) => {
    if (!urls || !urls.length || id !== loadId || st.mode !== 'yt') return;
    const pos = Math.max(at, lastYtTime);
    startStream(track, vid, urls, id, pos);
  };
  const ready = peekStream(vid);
  if (ready) { go(ready); return; }
  // звук ещё не найден: ищем по видео, не вышло — ещё раз, потом по названию
  resolveStream(vid, track).then(async (urls) => {
    if (urls && urls.length) { go(urls); return; }
    if (id !== loadId || st.mode !== 'yt') return;
    const again = await new Promise((r) => setTimeout(() => resolveStream(vid, track, true).then(r), 2500));
    if (again && again.length) { go(again); return; }
    if (id !== loadId || st.mode !== 'yt' || st.playing) return;
    const pos = Math.max(at, lastYtTime);
    bgFallback(track, id, pos);
  });
}
document.addEventListener('visibilitychange', onHide);

function startPreview(track, id) {
  if (id !== loadId) return;
  st.mode = null; st.full = Boolean(track.auId);recording=null;
  st.loading=true;
  const url=track.auId?audiusStreamUrl(track.auId):proxify(track.previewUrl);
  const entry=activateMedia(track,'preview:'+track.id,[url],'preview');
  if(!entry){unavailable(id);return;}
  st.mode='preview';if(track.auId){st.vid='au:'+track.auId;streamUrls=[url];}resetMediaTime(audio,0);playbackClock.reset(0);lyricsClock.reset(0);
  const previewEl=audio;
  audio.play().then(() => { if(id===loadId&&audio===previewEl)logPlay(track); }).catch((e) => {
    if (id !== loadId) return;
    st.loading = false;
    st.playing = false;
    if (e && e.name === 'NotAllowedError') st.message = 'Нажмите ▶, браузер не дал включить звук сам';
    else if (e && e.name !== 'AbortError') { unavailable(id); return; }
    emit('state');
  });
  emit('state');
}

let rescued = 0;
function waitMs(ms) { return new Promise((r) => setTimeout(() => r(null), ms)); }
async function rescue(track, id) {
  const keys = [];
  if (/^[\w-]{11}$/.test(st.vid || '')) keys.push(st.vid);
  keys.push(`sc:${track.id}`);
  for (const key of keys) {
    const urls = peekStream(key) || await Promise.race([resolveStream(key, track, true), waitMs(9000)]);
    if (id !== loadId) return true;
    if (urls && urls.length) { st.message = ''; startStream(track, key, urls, id, 0); return true; }
  }
  return false;
}
function toPreview(track, id) {
  if (id !== loadId) return;
  // экран выключен: вместо фрагмента 30 сек — полный трек из лайков, звук для которого уже найден
  if (!track.previewUrl) { unavailable(id); return; }
  st.message = 'Полный трек недоступен, играет фрагмент 30 сек';
  startPreview(track, id);
  upgradeLater(track, id);
}
// Фрагмент уже играет — продолжаем искать полный трек и незаметно переключаемся на него с того же места.
function upgradeLater(track, id) {
  const attempt = async () => {
    if (id !== loadId || st.mode !== 'preview' || st.full) return true;
    const key = `sc:${track.id}`;
    let urls = await Promise.race([resolveStream(key, track, true), waitMs(15000)]);
    let vid = key;
    if (!(urls && urls.length) && youtubeEnabled()) {
      const y = await findYouTubeId(track).catch(() => null);
      if (y) { vid = y; urls = await Promise.race([resolveStream(y, track, true), waitMs(12000)]); }
    }
    if (id !== loadId || st.mode !== 'preview' || st.full) return true;
    if (!(urls && urls.length)) return false;
    const at = audio.currentTime || 0;
    st.message = '';
    startStream(track, vid, urls, id, at);
    return true;
  };
  setTimeout(async () => { if (!(await attempt())) setTimeout(attempt, 9000); }, 3000);
}

function unavailable(id) {
  if (id !== loadId) return;
  stopAll();st.message='Трек недоступен. Нажмите ▶, чтобы повторить.';
  st.loading=false;st.playing=false;emit('error');
  emit('state');
  syncSession();
}

function handleEnded() {
  st.playing = false;
  if (queue.repeat === 'one') { restart(); return; }
  st.last = { track: queue.current, time: st.time, duration: st.duration };
  emit('done');
  const t = queue.next(true);
  if (t) startCurrent();
  else { st.time = 0; keepOff(); if (audio.loop) { try { audio.pause(); } catch { /* ignore */ } } emit('state'); syncSession(); }
}

function restart() {
  activityLoad=-1;listeningMeter.reset();
  if (st.mode === 'yt' && yt) { yt.seekTo(0, true); yt.playVideo(); }
  else { audio.currentTime = 0; audio.play().catch(() => {}); }
}

// ---------- события аудио (превью) ----------
onAudio('playing', () => {
  if (st.mode !== 'preview') return;
  if(audio.paused||userPaused)return;
  if(!validRecordingDuration(audio.duration,queue.current?.duration,st.full)){streamFailed(loadId);return;}
  markActivityPlay();
  if(st.full)noteStart('st');
  if(Number.isFinite(audio.duration)&&audio.duration>0)st.duration=audio.duration;
  if(!xf)applyVolume();st.playing=true;st.loading=false;if(st.full||queue.current?.auId)st.message='';failChain=0;
  clearTimeout(watchdog);schedulePrefetch();
  emit('state'); syncSession();
});
onAudio('pause', () => {
  if (st.mode !== 'preview' || audio.ended || !audio.paused) return;
  st.playing = false; emit('state'); syncSession();
});
onAudio('waiting', () => { if (st.mode === 'preview'&&audio.readyState<3) { st.loading = true; emit('state'); } });
onAudio('ended', () => { if (st.mode === 'preview'&&audio.ended) handleEnded(); });
onAudio('error', () => { if (st.mode !== 'preview' || !audio.src || !audio.error) return; if (st.full) streamFailed(loadId); else unavailable(loadId); });
onAudio('loadedmetadata', () => {
  if(st.mode!=='preview')return;
  if(!validRecordingDuration(audio.duration,queue.current?.duration,st.full)){streamFailed(loadId);return;}
  if(Number.isFinite(audio.duration)&&audio.duration>0){st.duration=audio.duration;emit('time');}
});

// Обновление времени.
// Время прослушивания считаем по настоящим часам, а не по числу тиков: в фоне браузер редко будит таймеры
// (раз в секунду, а то и раз в минуту), и раньше в фоне часы набегали в разы медленнее, чем играла музыка.
let lastTick = 0;
setInterval(() => {
  const now = Date.now();
  const gap = lastTick ? (now - lastTick) / 1000 : 0.5;
  lastTick = now;
  const actual=listeningMeter.sample({key:loadId+'|'+st.mode+'|'+st.vid,position:sourceTime(),now,rate,playing:Boolean(st.mode&&st.playing&&!st.loading)});
  if(actual>0&&lib.uid)recordActivityListening(lib.uid,actual,now);
  if (!st.mode || !st.playing) return;
  if(!st.loading) addListened(Math.min(gap, 90)); // больше 90 с между тиками — телефон спал, такой разрыв не засчитываем целиком

  if (st.mode === 'yt' && yt && yt.getDuration) {
    try {
      const d = yt.getDuration();
      if(d>0){if(!validRecordingDuration(d,queue.current?.duration)){fallbackToPreview();return;}st.duration=d;}
    } catch { /* duration can be unavailable during startup */ }
  }
  st.time = getPlaybackTime();
  const cid = queue.current ? queue.current.id : '';
  if (cid !== volFor) { volFor = cid; if (!xf) applyVolume(); }
  emit('time');
  xfCheck();
}, 500);

// ---------- плавный переход между треками (кроссфейд) ----------
// За несколько секунд до конца следующий трек начинает играть на втором плеере и плавно набирает громкость,
// а текущий так же плавно затихает. Работает, когда звук следующего трека уже найден (или трек скачан);
// если не найден — обычный переход, как раньше. Длину выбирают в Настройках (0 — выключено).
const XKEY = 'mkw.xfade';
export const getXfade = () => { try { const v = localStorage.getItem(XKEY); if (v === null) return 5; const n = Number(v); return [0, 3, 5, 8].includes(n) ? n : 5; } catch { return 5; } };
export function setXfade(n) { try { localStorage.setItem(XKEY, String(n)); } catch { /* ignore */ } }
let xf = null;      // идущий переход: { old, oldYt, silent, t } или { pending, el }
let xfPre = '', xfBad = '';
const freeEl = (el) => { try { el.pause();el.loop=false;el.volume=1;if(!media.byElement(el)){el.removeAttribute('src');el.load();} }catch{} };
function xfSrc(t) {
  const off = offlineSrc(t);
  if (off) return { key: `off:${t.id}`, urls: [off] };
  const k = t.ytId || peekYouTubeId(t);
  const u = k && peekStream(k);
  if (u && u.length) return { key: k, urls: u };
  const sc = peekStream(`sc:${t.id}`); // трека нет на YouTube — звук найден по названию
  return sc && sc.length ? { key: `sc:${t.id}`, urls: sc } : null;
}
// переход закончен (или его надо закончить немедленно): старый звук — стоп, новый — на полной громкости
function xfDone() {
  const o = xf; if (!o) return;
  xf = null; clearInterval(o.t);
  if (o.pending) { if (o.el) freeEl(o.el); return; }
  if (o.old) freeEl(o.old);
  if (o.silent) freeEl(o.silent);
  if (o.oldYt && yt) { try { yt.stopVideo(); yt.setVolume(Math.round(vol * 100)); } catch { /* ignore */ } }
  try { audio.volume = vol; } catch { /* ignore */ }
}
function xfCancel() {
  xfDone();
  xfPre = ''; xfBad = '';
}
function xfCheck() {
  const X = getXfade();
  if (!X || xf || !st.playing || userPaused || queue.repeat === 'one') return;
  const fromYt = st.mode === 'yt';
  if (!fromYt && !(st.mode === 'preview' && st.full)) return;
  const d = st.duration, left = (d - st.time) / (rate || 1);
  if (!(d > 40) || left > X + 12 || left < 1.5) return;
  const nxt = queue.items[queue.index + 1];
  if (!nxt || nxt.auId || nxt.id === xfBad || (queue.current && nxt.id === queue.current.id)) return;
  const src = xfSrc(nxt);
  if (!src) return;
  const prepared=getMedia(nxt,src.key,src.urls);
  const other=prepared?.el;if(!other||other===audio||!validRecordingDuration(other.duration,nxt.duration))return;
  if(left>X){xfPre=nxt.id;return;}
  if(!bufferAtStart(other)&&other.readyState<3)return;
  xfStart(nxt, src, other, Math.max(1, Math.min(X, left - 0.4)), fromYt);
}
function xfStart(nxt, src, other, dur, fromYt) {
  const id0 = loadId, old = audio;
  const pending={pending:true,el:other};xf=pending;
  try {
    resetMediaTime(other,0);other.loop=false;
    other.volume = 0; other.defaultPlaybackRate = rate; other.playbackRate = rate;
  } catch { /* ignore */ }
  const fail=()=>{if(xf!==pending)return;xf=null;freeEl(other);xfBad=nxt.id;xfPre='';};
  const slow = setTimeout(fail, 2500); // не вступил вовремя — обычный переход
  other.play().then(() => {
    clearTimeout(slow);
    if(xf!==pending){if(audio!==other&&!protectedAudio().includes(other))freeEl(other);return;}
    if (id0 !== loadId || userPaused || queue.items[queue.index + 1] !== nxt) { fail(); xfBad = ''; return; }
    // с этого момента «текущий» — следующий трек: очередь, обложка, экран блокировки переключаются сразу
    st.last = { track: queue.current, time: st.time, duration: st.duration };
    emit('done');
    if (queue.next(true) !== nxt) { xf = null; freeEl(other); if (queue.current) startCurrent(); return; }
    ++loadId; clearTimeout(watchdog);
    audio = other;recording={el:other,key:trackKey(nxt),url:other.getAttribute('src')||src.urls[0]}; volFor = nxt.id; xfPre = '';
    st.mode = 'preview'; st.full = true; st.vid = src.key; st.loading = false; st.playing = true;
    st.time = 0; st.duration = nxt.duration || 0; st.message = '';
    streamUrls = [...src.urls]; startT0 = 0;
    if (Number.isFinite(other.duration) && other.duration > 0) st.duration = other.duration;
    playbackClock.reset(0);lyricsClock.reset(0);markActivityPlay();emit('track');setSession(nxt);logPlay(nxt);schedulePrefetch();emit('state');syncSession();
    const t0 = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / (dur * 1000));
      const up = Math.sin(k * Math.PI / 2), down = Math.cos(k * Math.PI / 2);
      try { audio.volume = Math.min(1, vol * up); } catch { /* ignore */ }
      if (fromYt) { try { if (yt) yt.setVolume(Math.round(vol * 100 * down)); } catch { /* ignore */ } }
      else { try { old.volume = Math.max(0, vol * down); } catch { /* ignore */ } }
      if (k >= 1) xfDone();
    };
    xf = { old: fromYt ? null : old, oldYt: fromYt, silent: fromYt ? old : null, t: setInterval(step, 50) };
    step();
  }).catch(() => { clearTimeout(slow); fail(); });
}

// ---------- управление ----------
// ---------- громкость ----------
const VKEY = 'mkw.vol';
let vol = (() => { try { const v = parseFloat(localStorage.getItem(VKEY)); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1; } catch { return 1; } })();
let volFor = '';
function applyVolume() {
  try { audio.volume = vol; } catch { /* ignore */ }
  try { if (yt && yt.setVolume) yt.setVolume(Math.round(vol * 100)); } catch { /* ignore */ }
}
// скорость воспроизведения (0.5–2): действует и на YouTube, и на обычный звук, держится до перезагрузки
let rate = 1;

// Один источник времени для интерфейса и текста песни.
// Читаем позицию самого активного media source (HTMLAudio / YouTube), а не только UI-таймер.
// Если WebView временно перестаёт отдавать новые значения, продолжаем монотонный ход часов;
// во время буферизации и паузы часы фиксируются.
function sourceTime() {
    if (st.mode === 'yt' && yt && typeof yt.getCurrentTime === 'function') {
      try {
        const value = Number(yt.getCurrentTime());
        if (Number.isFinite(value) && value >= 0) return value;
      } catch { /* используем последний известный таймкод */ }
    }
    if (st.mode === 'preview' && isRecordingElement(recording,audio,trackKey(queue.current)) && validRecordingDuration(audio.duration,queue.current?.duration,st.full)) {
      const value = Number(audio.currentTime);
      if (Number.isFinite(value) && value >= 0) return value;
    }
    return null;
  }
const playbackClock = createPlaybackClock({
  getMode: () => st.mode,
  readSourceTime: () => sourceTime() ?? st.time,
  isPlaying: () => st.playing,
  isLoading: () => st.loading,
  getRate: () => rate
});
const lyricsClock=createLyricsClock();
export function getPlaybackTime(){return playbackClock.read();}
export function getLyricsTime(){
  const time=sourceTime();
  const t=lyricsClock.read({time:time??st.time,key:loadId+'|'+st.mode+'|'+st.vid,playing:st.playing,loading:st.loading,rate,interpolate:st.mode==='yt'});
  return st.duration>0?Math.min(t,st.duration):t;
}
export const getRate = () => rate;
function applyRate() {
  try { audio.defaultPlaybackRate = rate; if (audio.playbackRate !== rate) audio.playbackRate = rate; } catch { /* ignore */ }
  try { if (yt && yt.setPlaybackRate && st.mode === 'yt') yt.setPlaybackRate(rate); } catch { /* ignore */ }
}
export function setRate(r) {
  const current = getPlaybackTime();
  rate = Math.max(0.5, Math.min(2, Number(r) || 1));
  applyRate();
  playbackClock.reset(current);
  lyricsClock.reset(sourceTime()??current);
  st.time = current;
  emit('rate');
  syncSession();
}
onAudio('loadedmetadata', applyRate);
onAudio('play', applyRate);
export const getVolume = () => vol;
export function setVolume(v) {
  vol = Math.min(1, Math.max(0, v));
  try { localStorage.setItem(VKEY, String(vol)); } catch { /* ignore */ }
  applyVolume();
  return vol;
}

// В Android-приложении голос и жесты меняют громкость самого телефона, а не только плеера
const nativeAudio = () => (typeof window !== 'undefined' && window.MKWNative) || null;
let sysVol = 0.5, outputKind='';
if (typeof window !== 'undefined') {
  window.addEventListener('mkw-audio', e=>{
    if(typeof e.detail?.vol==='number')sysVol=e.detail.vol;
    const kind=e.detail?.kind||'';
    if(kind&&kind!==outputKind){
      outputKind=kind;
      // Bluetooth changes the real media pipeline's latency. Reset visual clock
      // to the source on a route change rather than accumulating an old estimate.
      const at=sourceTime()??st.time;playbackClock.reset(at);lyricsClock.reset(at);syncSession();
    }
  });
  setTimeout(() => { const n = nativeAudio(); if (n) n.audio(); }, 1500);
}
export const getUserVolume = () => (nativeAudio() ? sysVol : vol);
export function setUserVolume(v) {
  const n = nativeAudio();
  if (!n) return setVolume(v);
  sysVol = Math.min(1, Math.max(0, v));
  n.setVolume(sysVol, true);
  return sysVol;
}

// Сеть пропала и вернулась: если трек должен играть, но встал, — продолжаем с того же места
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => setTimeout(() => {
    if (!queue.current || userPaused) return;
    try {
      if (st.mode === 'yt' && yt && yt.getPlayerState) {
        if (yt.getPlayerState() !== 1) { if (st.time > 0) yt.seekTo(st.time, true); yt.playVideo(); }
      } else if (audio.src && !audio.src.startsWith('blob:') && (audio.paused || audio.readyState < 3)) {
        const at = st.time;
        const el=audio,id=loadId;el.addEventListener('loadedmetadata',()=>{if(id!==loadId||audio!==el)return;try{if(at>0)el.currentTime=at;}catch{}},{once:true});
        audio.load();
        audio.play().catch(() => {});
      }
    } catch { /* ignore */ }
  }, 1500));
}

export function previousTrack() {
  if (queue.index > 0 && queue.prev()) startCurrent();
  else seek(0);
}

export function toggle() {
  if (!queue.current) return;
  xfDone();
  if (!st.mode) { if(st.loading)pause();else {const at=pendingPosition;startCurrent();if(at>0)resumeAt(at);}return; }
  if (st.mode === 'yt' && yt) {
    if (st.playing) { userPaused = true; keepOff(); yt.pauseVideo(); try { audio.pause(); } catch { /* ignore */ } } else { userPaused = false; if (streamsOn()) armSilent(); else keepOn(); yt.playVideo(); }
  } else if(!isRecordingElement(recording,audio,trackKey(queue.current))){startCurrent();
  } else if (audio.paused) {
    userPaused = false;
    audio.play().catch(() => {});
  } else {
    userPaused = true;
    audio.pause();
  }
}

export function pause() {
  xfDone();
  userPaused = true;
  keepOff();
  if (st.mode === 'yt' && yt) { try { yt.pauseVideo(); } catch { /* ignore */ } try { audio.pause(); } catch { /* ignore */ } }
  else if (st.mode === 'preview') audio.pause();
  else if (st.loading) {
    // пауза, пока следующий трек ещё ищется (таймер сна, отключили наушники) — отменяем запуск, иначе он заиграет сам
    ++loadId; clearTimeout(watchdog); st.loading = false; st.playing = false; emit('state');
  }
  syncSession();
}

export function next() {
  st.last = { track: queue.current, time: st.time, duration: st.duration };
  const t = queue.next(false);
  if (t) { emit('skip'); startCurrent(); }
  else emit('end');
}

export function prev() {
  if (st.time > 3 || queue.index <= 0 && queue.repeat === 'off') { seek(0); return; }
  if (queue.prev()) startCurrent();
}

export function seek(sec) {
  listeningMeter.reset();
  const s = Math.max(0, sec);
  if (st.mode === 'yt' && yt) yt.seekTo(s, true);
  else if (st.mode === 'preview') audio.currentTime = s;
  st.time = s;
  playbackClock.reset(s);
  lyricsClock.reset(s);
  emit('time');
}

export function playTracks(tracks, start = 0) {
  if (!tracks.length) return;
  failChain = 0;
  queue.set(tracks, start);
  emit('queue');
  startCurrent();
}

// Волна: убрать запланированные треки после позиции n (когда настроение сменилось)
export function trimQueue(n) {
  if (queue.items.length <= n) return;
  queue.items = queue.items.slice(0, Math.max(n, queue.index + 1));
  if (queue._orig) queue._orig = null;
  emit('queue');
}

export function addToQueue(track) {
  const wasEmpty = queue.length === 0;
  queue.add(track);
  emit('queue');
  if (wasEmpty) startCurrent();
}

export function playNext(track) {
  const wasEmpty = queue.length === 0;
  queue.addNext(track);
  emit('queue');
  if (wasEmpty) startCurrent();
}

export function jumpTo(i) {
  if (queue.jump(i)) { failChain = 0; emit('queue'); startCurrent(); }
}

export function removeFromQueue(i) {
  const r = queue.remove(i);
  emit('queue');
  if (r.removedCurrent) startCurrent();
}

export function stop() {
  keepOff();
  try { audio.pause(); } catch { /* ignore */ }
  queue.clear();
  const old=audio;recording=null;audio=elA;for(const e of media.all())media.drop(e.key);
  if(old===elA)freeEl(old);
  setSleep(0);
  startCurrent();
  emit('queue');
  syncSession();
}

export function toggleShuffle() { queue.setShuffle(!queue.shuffle); emit('queue'); }
export function cycleRepeat() { queue.cycleRepeat(); emit('queue'); }

// ---------- таймер сна ----------
export function setSleep(minutes) {
  clearTimeout(sleepTimer);
  sleepTimer = null;
  st.sleepAt = 0;
  if (minutes > 0) {
    st.sleepAt = Date.now() + minutes * 60000;
    sleepTimer = setTimeout(() => { pause(); st.sleepAt = 0; emit('sleep'); }, minutes * 60000);
  }
  emit('sleep');
}

// ---------- системные кнопки (Media Session) ----------
function setSession(track) {
  if (!('mediaSession' in navigator)) return;
  try {
    const src = artUrl(track.artwork, 512);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.wave ? 'MKW Волна' : track.album, // по этой подписи виджет «MKW Волна» понимает, что играет волна
      artwork: src ? [{ src, sizes: '512x512', type: 'image/jpeg' }] : [],
    });
  } catch { /* ignore */ }
}

function syncSession() {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.playbackState = st.playing ? 'playing' : 'paused';
    if (st.duration > 0 && Number.isFinite(st.duration)) {
      navigator.mediaSession.setPositionState({ duration: st.duration, position: Math.min(st.time, st.duration), playbackRate: rate });
    }
  } catch { /* ignore */ }
}

if ('mediaSession' in navigator) {
  const set = (name, fn) => { try { navigator.mediaSession.setActionHandler(name, fn); } catch { /* не поддерживается */ } };
  set('play', () => { if (!st.playing) toggle(); });
  set('pause', () => pause());
  set('previoustrack', () => prev());
  set('nexttrack', () => next());
  set('seekto', (d) => { if (d && typeof d.seekTime === 'number') seek(d.seekTime); });
}

// ---------- продолжение после сбоя ----------
// Что играет сейчас: очередь, номер трека и секунда. Если система выгрузила страницу ради памяти при выключенном экране,
// приложение собирает её заново (MainActivity.rebuildWeb) и трек продолжается с того же места.
const SESS = 'mkw.session';
let sessT = 0;
function saveSession(force) {
  const now = Date.now();
  if (!force && now - sessT < 5000) return;
  sessT = now;
  try {
    const cur = queue.current;
    if (!cur) { localStorage.removeItem(SESS); return; }
    const from = Math.max(0, queue.index - 30);
    const items = queue.items.slice(from, from + 100);
    localStorage.setItem(SESS, JSON.stringify({ items, index: queue.index - from, time: st.time || 0, playing: st.playing, at: now }));
  } catch { /* переполнено — не страшно */ }
}
// Всю очередь (до 100 треков) пишем только при смене трека или очереди. Позицию — отдельным крошечным ключом
// раз в 15 секунд: на слабых телефонах запись большой строки каждые 5 секунд давала подёргивания.
const SESS_T = 'mkw.session.t';
let sessPos = 0;
function savePos(force) {
  const now = Date.now();
  if (!force && now - sessPos < 15000) return;
  sessPos = now;
  try { localStorage.setItem(SESS_T, JSON.stringify({ id: queue.current ? queue.current.id : '', time: st.time || 0, playing: st.playing, at: now })); } catch { /* ignore */ }
}
onPlayer((ev) => {
  if (ev === 'track' || ev === 'queue') { saveSession(true); savePos(true); }
  else if (ev === 'state') savePos(true);
  else if (ev === 'time') savePos(false);
});

/** Продолжить с того места, где оборвалось (не старше 15 минут). */
function resumeAt(at){
  const cur=queue.current;const off=onPlayer(ev=>{if(queue.current!==cur){off();return;}if(ev==='state'&&st.playing&&st.duration>at){off();seek(at);}});setTimeout(off,30000);
}
export function preserveForUpdate(){if(st.mode)st.time=getPlaybackTime();saveSession(true);savePos(true);try{sessionStorage.setItem('mkw.restore-update',String(Date.now()));}catch{}}
export function resumeSession(allowPaused=false) {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SESS) || 'null'); } catch { s = null; }
  // позиция и «играет / пауза» лежат отдельным маленьким ключом — он свежее
  try {
    const p = JSON.parse(localStorage.getItem(SESS_T) || 'null');
    const curIt = s && Array.isArray(s.items) ? s.items[Math.min(s.items.length - 1, Math.max(0, s.index || 0))] : null;
    if (p && curIt && p.id === curIt.id) { s.time = p.time; s.playing = p.playing; s.at = Math.max(s.at || 0, p.at || 0); }
  } catch { /* ignore */ }
  if (!s || !Array.isArray(s.items) || !s.items.length || (!s.playing&&!allowPaused) || Date.now() - (s.at || 0) > 15 * 60000) return false;
  if (queue.current) return false; // уже что-то играет
  const at=Math.max(0,Number(s.time)||0),index=Math.min(s.items.length-1,Math.max(0,s.index||0));
  if(!s.playing){queue.set(s.items,index);st.mode=null;st.time=at;st.duration=queue.current?.duration||0;st.playing=false;st.loading=false;pendingPosition=at;emit('queue');emit('track');setSession(queue.current);return true;}
  playTracks(s.items,index);if(at>3)resumeAt(at);
  return true;
}

// A row tap starts playback directly. Do not launch a network search for every
// pointerdown while the listener is merely scrolling the library.
// ---------- экран выключен: следующий трек должен начаться сразу и полностью ----------
// 1) За 45 секунд до конца трека ещё раз проверяем, что звук следующего найден (ссылки могли не успеть найтись или устареть).
// 2) Держим «запас»: 2–3 трека из лайков, для которых звук уже найден. Если следующий трек в фоне не нашёлся —
//    вместо фрагмента 30 сек сразу играет трек из лайков, полностью.
const spares = []; // { t, key }
let spareAt = 0, aheadFor = '';
const keyOf = (t) => t.ytId || peekYouTubeId(t);
function spareReady() { return spares.some((x) => peekStream(x.key)); }
function warmSpares() {
  const limit = sparePrefetchLimit();
  if (!streamsOn() || !canPrefetchSpare() || limit <= 0 || !lib.likes.length || Date.now() - spareAt < 60000) return;
  spareAt = Date.now();
  const cur = new Set(queue.items.slice(Math.max(0, queue.index - 3), queue.index + 4).map((t) => String(t.id)));
  for (let i = spares.length - 1; i >= 0; i--) if (cur.has(String(spares[i].t.id)) || !peekStream(spares[i].key)) spares.splice(i, 1);
  const pool = lib.likes.filter((t) => !cur.has(String(t.id)) && !t.auId && !spares.some((x) => x.t.id === t.id));
  for (let n = spares.length; n < limit && pool.length; n++) {
    const t = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    const add = (k) => { if (k) resolveStream(k, t).then((u) => { if (u && u.length && !spares.some((x) => x.t.id === t.id)) spares.push({ t, key: k }); }); };
    const k = keyOf(t);
    if (k) add(k); else findYouTubeId(t).then((v) => add(v || `sc:${t.id}`)).catch(() => add(`sc:${t.id}`));
  }
}
function playSpare(failed, id) {
  if (id !== loadId || !streamsOn()) return false;
  const i = spares.findIndex((x) => peekStream(x.key) && String(x.t.id) !== String(failed && failed.id));
  if (i < 0) return false;
  const { t } = spares.splice(i, 1)[0];
  queue.addNext(t);
  queue.next(false);
  spareAt = 0;
  startCurrent();
  return true;
}
let queueWarmTimer=0;
onPlayer(ev=>{if(ev==='queue'&&st.playing&&!st.loading){clearTimeout(queueWarmTimer);queueWarmTimer=setTimeout(prefetchNext,1200);}});
onPlayer((ev) => {
  if (ev !== 'time' || !bgNow() || !st.playing || !queue.current) return;
  const left = (st.duration || 0) - (st.time || 0);
  if (left > 0 && left < 45 && aheadFor !== queue.current.id) {
    aheadFor = queue.current.id;
    const nxt = queue.items[queue.index + 1];
    if (nxt) {
      const k = keyOf(nxt);
      if (k && !peekStream(k)) resolveStream(k, nxt, true);
      else if (!k && youtubeEnabled()) findYouTubeId(nxt).then((v) => { if (v) resolveStream(v, nxt, true); }).catch(() => {});
    }
    warmSpares();
  }
});
const onBg = () => { if (bgNow() && st.playing) { warmSpares(); prefetchNext(); } };
document.addEventListener('visibilitychange', onBg);
window.addEventListener('mkw-fg', onBg);

