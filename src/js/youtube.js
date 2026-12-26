// Поиск видео на YouTube для трека и загрузка IFrame Player API.
import { YOUTUBE_API_KEY } from './config.js';
import { RECOGNIZE_URL } from './shazam-config.js';
import { mirrorLimit, mirrorDelayMs, leanNetworkMode, isAndroidApp, recordNetworkLatency } from './android-network.js';

// Полные треки ищем без ключа и без дневного лимита: через сервер MKW (Worker) и открытые зеркала YouTube.
// Ключ YouTube Data API — запасной путь, если всё остальное недоступно.
export const youtubeEnabled = () => true;
const WK = () => String(RECOGNIZE_URL || '').replace(/\/$/, '');
const MIRRORS = ['https://inv.nadeko.net', 'https://invidious.nerdvpn.de', 'https://yewtu.be', 'https://invidious.f5.si', 'https://iv.melmac.space', 'https://inv.tux.pizza'];
async function getJ(url, ms = 8000, signal) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  const abort = () => c.abort(); const started = performance.now();
  if (signal) { if (signal.aborted) c.abort(); else signal.addEventListener('abort', abort, { once: true }); }
  try {
    const r = await fetch(url, { signal: c.signal }); if (!r.ok) throw new Error(String(r.status));
    const data = await r.json(); recordNetworkLatency(performance.now() - started); return data;
  } catch (e) {
    if (!signal || !signal.aborted) recordNetworkLatency(ms);
    throw e;
  } finally { clearTimeout(t); if (signal) signal.removeEventListener('abort', abort); }
}
// Сервер MKW и небольшая группа зеркал работают с коротким разносом.
// При медленном VPN не ждём полный тайм-аут сервера, но не опрашиваем все зеркала сразу.
async function searchFree(q, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  let timer = null;
  const tasks = [];
  if (WK()) tasks.push(getJ(WK() + '/ytsearch?q=' + encodeURIComponent(q), 4200, controller.signal).then((j) => {
    const items = (j.items || []).filter((x) => x.id);
    if (!items.length) throw new Error('пусто');
    return items;
  }));
  const mirrors = new Promise((resolve, reject) => {
    const delay = WK() ? mirrorDelayMs() : 0;
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('aborted', 'AbortError'));
    };
    if (controller.signal.aborted) { onAbort(); return; }
    controller.signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      controller.signal.removeEventListener('abort', onAbort);
      searchMirrors(q, controller.signal).then((items) => {
        if (items.length) resolve(items);
        else reject(new Error('зеркала пусты'));
      }, reject);
    }, delay);
  });
  tasks.push(mirrors);
  try { return await Promise.any(tasks); }
  catch (e) {
    if (signal && signal.aborted) throw new DOMException('aborted', 'AbortError');
    return [];
  } finally {
    clearTimeout(timer);
    controller.abort();
    if (signal) signal.removeEventListener('abort', abort);
  }
}
async function searchMirrors(q, signal) {
  const tries = MIRRORS.slice(0, mirrorLimit()).map((m) => getJ(m + '/api/v1/search?q=' + encodeURIComponent(q) + '&type=video&fields=videoId,title,author,lengthSeconds', 5600, signal).then((j) => {
    const items = (Array.isArray(j) ? j : []).filter((x) => x.videoId).map((x) => ({ id: x.videoId, title: x.title || '', channel: x.author || '', dur: Number(x.lengthSeconds) || 0 }));
    if (!items.length) throw new Error('пусто'); return items;
  }));
  return Promise.any(tries).catch(() => []);
}

function pickFree(items, track) {
  const want = Number(track.duration) || 0, tl = String(track.title || '').toLowerCase(), al = String(track.artist || '').toLowerCase().split(/[,&]/)[0].trim();
  const score = (it, idx) => {
    const t = `${it.title} ${it.channel}`.toLowerCase();
    let s = -idx * 0.6;
    if (want > 0 && it.dur > 0) { const diff = Math.abs(it.dur - want); s += diff <= 2 ? 6 : diff <= 5 ? 4 : diff <= 12 ? 1 : diff > 60 ? -4 : -1; }
    if (/ - topic$/.test(String(it.channel).toLowerCase())) s += 3;
    if (al && t.includes(al)) s += 1.5;
    if (/official audio|audio|аудио|lyric|текст/.test(t)) s += 1.5;
    for (const w of ['live', 'cover', 'remix', 'slowed', 'sped up', 'speed up', 'nightcore', 'karaoke', 'караоке', 'кавер', 'ремикс', 'reaction', 'реакция']) if (t.includes(w) && !tl.includes(w)) s -= 3;
    return s;
  };
  return items.slice(0, 10).map((it, i) => ({ id: it.id, s: score(it, i) })).sort((a, b) => b.s - a.s)[0].id;
}

const LS_KEY = 'mkw.ytcache';
let quotaOut = false;
export const youtubeQuotaOut = () => quotaOut;
let memo = null;

function loadMemo() {
  if (memo) return memo;
  try { memo = JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch { memo = {}; }
  return memo;
}
function saveMemo() {
  try {
    const keys = Object.keys(memo);
    if (keys.length > 500) keys.slice(0, keys.length - 500).forEach((k) => delete memo[k]);
    localStorage.setItem(LS_KEY, JSON.stringify(memo));
  } catch { /* хранилище недоступно, не страшно */ }
}

// Общий ключ песни для всех: «исполнитель|название» без регистра и знаков. Один и тот же трек в разных
// странах iTunes и в Deezer имеет разные id — по ключу все слушатели получают одно и то же видео.
const nk = (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s*[([]\s*(feat|ft|при уч)\.?[^)\]]*[)\]]/g, '').replace(/\s(feat|ft)\.?\s.*$/, '').replace(/[^a-zа-я0-9]+/g, '');
const firstArtist = (a) => String(a || '').split(/,|&| feat\.? | ft\.? | x | и /i)[0];
function fnv(str, seed) { let h = seed >>> 0; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193) >>> 0; return h.toString(36); }
export function canonKey(track) {
  const k = `${nk(firstArtist(track.artist))}|${nk(track.title)}`;
  if (k.length < 3) return '';
  return `k_${fnv(k, 0x811c9dc5)}${fnv(k, 0x2b992ddf)}`;
}
// YouTube ID кэшируется локально. Предварительная загрузка больше не обращается к Firestore.
const findPending = new Map();
export async function findYouTubeId(track) {
  if (!track || !track.id || !track.title || !track.artist) return null;
  const memo = loadMemo();
  const canonical = canonKey(track);
  const cached = (canonical && memo[canonical]) || memo[track.id];
  if (cached) {
    memo[track.id] = cached;
    if (canonical) memo[canonical] = cached;
    return cached;
  }
  const pendingKey = canonical || String(track.id);
  if (findPending.has(pendingKey)) return findPending.get(pendingKey);
  const task = (async () => {
    const q = `${track.artist} - ${track.title}`;
    const freeItems = await searchFree(q).catch(() => []);
    if (freeItems.length) {
      const id = pickFree(freeItems, track);
      memo[track.id] = id;
      if (canonical) memo[canonical] = id;
      saveMemo();
      return id;
    }
    if (!YOUTUBE_API_KEY || quotaOut) return null;
    const url = 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10'
      + `&videoEmbeddable=true&maxResults=6&q=${encodeURIComponent(q)}&key=${YOUTUBE_API_KEY}`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        if (res.status === 403 || res.status === 429) quotaOut = true;
        return null;
      }
      const data = await res.json();
      const items = (data.items || []).filter((item) => item.id && item.id.videoId);
      if (!items.length) return null;
      const id = await pickBest(items, track);
      memo[track.id] = id;
      if (canonical) memo[canonical] = id;
      saveMemo();
      return id;
    } catch { return null; }
  })();
  findPending.set(pendingKey, task);
  try { return await task; }
  finally { findPending.delete(pendingKey); }
}

export async function prefetchYouTubeIds(tracks) {
  const limited = isAndroidApp() && leanNetworkMode();
  const todo = (tracks || []).filter((track) => track && track.id && track.title && track.artist && !track.ytId && !peekYouTubeId(track))
    .slice(0, limited ? 2 : isAndroidApp() ? 4 : 6);
  const batch = limited ? 1 : 2;
  for (let i = 0; i < todo.length; i += batch) {
    await Promise.allSettled(todo.slice(i, i + batch).map(findYouTubeId));
  }
}

const ISO = (d) => { const m = String(d || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };
async function pickBest(items, track) {
  let durs = {};
  try {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${items.map((i) => i.id.videoId).join(',')}&key=${YOUTUBE_API_KEY}`);
    if (r.ok) for (const v of (await r.json()).items || []) durs[v.id] = ISO(v.contentDetails && v.contentDetails.duration);
  } catch { /* без длительностей */ }
  const want = Number(track.duration) || 0;
  const tl = String(track.title || '').toLowerCase();
  const score = (it, idx) => {
    const t = `${it.snippet.title} ${it.snippet.channelTitle}`.toLowerCase();
    let s = -idx * 0.6;
    const d = durs[it.id.videoId] || 0;
    if (want > 0 && d > 0) { const diff = Math.abs(d - want); s += diff <= 2 ? 6 : diff <= 5 ? 4 : diff <= 12 ? 1 : diff > 60 ? -4 : -1; }
    if (/ - topic$/.test(it.snippet.channelTitle.toLowerCase())) s += 3;
    if (/official audio|audio|аудио|lyric|текст/.test(t)) s += 1.5;
    if (/official (music )?video|клип|mv\b/.test(t)) s -= 0.5;
    for (const w of ['live', 'cover', 'remix', 'slowed', 'sped up', 'speed up', 'nightcore', 'karaoke', 'караоке', 'кавер', 'ремикс', 'reaction', 'реакция']) if (t.includes(w) && !tl.includes(w)) s -= 3;
    return s;
  };
  return items.map((it, i) => ({ id: it.id.videoId, s: score(it, i) })).sort((a, b) => b.s - a.s)[0].id;
}

let apiPromise = null;
export function loadYouTubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { if (prev) prev(); resolve(window.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiPromise = null; reject(new Error('YouTube не загрузился')); };
    document.head.appendChild(s);
  });
  return apiPromise;
}

function decodeHtml(s) {
  const t = document.createElement('textarea');
  t.innerHTML = s;
  return t.value;
}

// Поиск прямо по YouTube (для того, чего нет в iTunes). Один запрос = 100 единиц дневной квоты.
export async function searchYouTube(term, signal) {
  const ckey = `mkw.ytsearch.${term.toLowerCase()}`;
  try {
    const c = sessionStorage.getItem(ckey);
    if (c) return JSON.parse(c);
  } catch { /* ignore */ }
  if (signal && signal.aborted) throw new DOMException('aborted', 'AbortError');
  const free = await searchFree(term, signal);
  if (free.length) {
    const out = free.map((i) => ({ id: `yt_${i.id}`, ytId: i.id, title: i.title, artist: String(i.channel).replace(/ - Topic$/, ''), album: '', artwork: `https://i.ytimg.com/vi/${i.id}/mqdefault.jpg`, previewUrl: '', duration: i.dur || 0, genre: '' }));
    try { sessionStorage.setItem(ckey, JSON.stringify(out)); } catch { /* ignore */ }
    return out;
  }
  if (!YOUTUBE_API_KEY) throw new Error('YouTube сейчас недоступен');
  if (quotaOut) throw new Error('Лимит YouTube на сегодня закончился');
  const url = 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10'
    + `&videoEmbeddable=true&maxResults=15&q=${encodeURIComponent(term)}&key=${YOUTUBE_API_KEY}`;
  const res = await fetch(url, signal ? { signal } : undefined);
  if (!res.ok) {
    if (res.status === 403 || res.status === 429) quotaOut = true;
    throw new Error(`YouTube ${res.status}`);
  }
  const data = await res.json();
  const out = (data.items || []).filter((i) => i.id && i.id.videoId).map((i) => ({
    id: `yt_${i.id.videoId}`,
    ytId: i.id.videoId,
    title: decodeHtml(i.snippet.title),
    artist: decodeHtml(i.snippet.channelTitle).replace(/ - Topic$/, ''),
    album: '',
    artwork: i.snippet.thumbnails?.medium?.url || '',
    previewUrl: '',
    duration: 0,
    genre: '',
  }));
  try { sessionStorage.setItem(ckey, JSON.stringify(out)); } catch { /* ignore */ }
  return out;
}

// Id видео из памяти (мгновенно, без сети). Нужен, чтобы запустить трек сразу по нажатию.
export function peekYouTubeId(track) {
  const m = loadMemo(); const ck = canonKey(track);
  return (ck && m[ck]) || m[track.id] || null;
}

// Заранее подтягиваем из общего кэша id видео для показанных треков (дешёвое чтение, без квоты YouTube).

// Настройка: при отправке поиска сразу искать и на YouTube (быстрый старт, но тратит дневной лимит).
export function autoYouTube() {
  try { return localStorage.getItem('mkw.autoyt3') !== '0'; } catch { return true; }
}
export function setAutoYouTube(on) {
  try { localStorage.setItem('mkw.autoyt3', on ? '1' : '0'); } catch { /* ignore */ }
}
