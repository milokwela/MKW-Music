// Поиск видео на YouTube для трека и загрузка IFrame Player API.
import { YOUTUBE_API_KEY } from './config.js';
import { RECOGNIZE_URL } from './shazam-config.js';
import { mirrorLimit, mirrorDelayMs, recordNetworkLatency } from './android-network.js';

import { searchBlock, noteSearchError, searchProblem } from './youtube-quota.js';

async function apiJSON(url, parent, search = true) {
  if (search && searchBlock()) throw new Error(searchProblem());
  if (parent?.aborted) throw new DOMException('aborted','AbortError');
  const c = new AbortController();
  const abort = () => c.abort();
  parent?.addEventListener('abort', abort, {once:true});
  const timer = setTimeout(abort, search ? 4700 : 1700);
  try {
    const res = await fetch(url, {signal:c.signal});
    const data = await res.json().catch(() => null);
    if (c.signal.aborted) throw new DOMException('aborted','AbortError');
    if (!res.ok || !data) {
      if (search) noteSearchError(res.status, data, res.headers?.get('Retry-After'));
      throw new Error(searchProblem() || 'YouTube не ответил');
    }
    return data;
  } finally { clearTimeout(timer); parent?.removeEventListener('abort', abort); }
}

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
export const youtubeQuotaOut = () => searchBlock() === 'daily';
let memo = null;

function loadMemo() {
  if (memo) return memo;
  try { memo = JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch { memo = {}; }
  if (!memo || typeof memo !== 'object' || Array.isArray(memo)) memo = {};
  // Записи старого формата без даты мигрируют один раз.
  let migrated = false;
  for (const [key, entry] of Object.entries(memo)) {
    if (typeof entry === 'string') {
      memo[key] = {vid:entry, ts:Date.now()};
      migrated = true;
    }
  }
  if (migrated) saveMemo();
  return memo;
}
function saveMemo() {
  try {
    const keys = Object.keys(memo);
    if (keys.length > 500) keys.slice(0, keys.length - 500).forEach((k) => delete memo[k]);
    localStorage.setItem(LS_KEY, JSON.stringify(memo));
  } catch { /* хранилище недоступно, не страшно */ }
}

const nk = s => String(s || '').normalize('NFKC').toLowerCase().replace(/ё/g,'е').trim().replace(/\s+/g,' ');
const validId = id => typeof id === 'string' && /^[\w-]{11}$/.test(id);
function fnv(str, seed) { let h = seed >>> 0; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193) >>> 0; return h.toString(36); }
export function canonKey(track) {
  if (!nk(track.artist) || !nk(track.title)) return '';
  const k = JSON.stringify([nk(track.artist), nk(track.title)]);
  return `k_${fnv(k, 0x811c9dc5)}${fnv(k, 0x2b992ddf)}`;
}
const findPending = new Map();
const misses = new Map();
// A transient failure belongs to the old connection. Keep the actual API
// cooldown and successful matches in place when connectivity returns.
globalThis.window?.addEventListener('online', () => misses.clear());
export function peekYouTubeId(track) {
  if (!track) return null;
  if (validId(track.ytId)) return track.ytId;
  const direct = /^yt_([\w-]{11})$/.exec(String(track.id));
  if (direct) return direct[1];
  const memo = loadMemo();
  for (const key of [track.id, canonKey(track)]) {
    const entry = key && memo[key];
    if (!validId(entry?.vid) || !(Date.now() - entry.ts < 29 * 86400000)) continue;
    if (entry.duration && track.duration && Math.abs(track.duration - entry.duration) > 5) continue;
    return entry.vid;
  }
  return null;
}
export async function findYouTubeId(track, wanted = () => true) {
  const hit = peekYouTubeId(track);
  if (hit) return hit;
  if (!track?.id || !track.title || !track.artist || track.noYt) return null;
  const canonical = canonKey(track);
  const pendingKey = (canonical || String(track.id)) + ':' + Math.round(track.duration || 0);
  const pending = findPending.get(pendingKey);
  if (pending) { pending.callers.add(wanted); return pending.task; }
  const callers = new Set([wanted]);
  if (Date.now() < misses.get(pendingKey)) return null;
  const task = (async () => {
    const q = `${track.artist} - ${track.title}`;
    const freeItems = (await searchFree(q).catch(() => [])).filter(x => validId(x.id));
    let vid = freeItems.length ? pickFree(freeItems, track) : null;
    // A quick skip or pause must not spend quota on an obsolete fallback.
    if (!vid && ![...callers].some(isCurrent => isCurrent())) return null;
    if (!vid && YOUTUBE_API_KEY && !searchBlock()) {
      const url = 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10'
        + `&videoEmbeddable=true&maxResults=6&q=${encodeURIComponent(q)}&key=${YOUTUBE_API_KEY}`;
      const data = await apiJSON(url).catch(() => null);
      const items = (data?.items || []).filter(x => validId(x.id?.videoId));
      if (items.length) vid = await pickBest(items, track);
    }
    if (!validId(vid)) {
      if (misses.size >= 100) misses.delete(misses.keys().next().value);
      if (!searchBlock()) misses.set(pendingKey, Date.now() + 12000);
      return null;
    }
    const entry = {vid, duration:Number(track.duration)||0, ts:Date.now()};
    const memo = loadMemo();
    memo[track.id] = entry;
    if (canonical) memo[canonical] = entry;
    saveMemo();
    return vid;
  })();
  findPending.set(pendingKey, {task,callers});
  try { return await task; } finally { findPending.delete(pendingKey); }
}

const ISO = (d) => { const m = String(d || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };
async function pickBest(items, track) {
  let durs = {};
  try {
    const r = await apiJSON(`https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${items.map((i) => i.id.videoId).join(',')}&key=${YOUTUBE_API_KEY}`, null, false);
    for (const v of r.items || []) durs[v.id] = ISO(v.contentDetails && v.contentDetails.duration);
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
    const s = document.createElement('script');
    const done = () => {
      clearTimeout(timeout);
      s.onerror = null;
      if (window.onYouTubeIframeAPIReady === ready) window.onYouTubeIframeAPIReady = prev;
      if (window.YT?.Player) resolve(window.YT);
      else { s.remove(); apiPromise = null; reject(new Error('YouTube не загрузился')); }
    };
    const ready = () => { try { prev?.(); } finally { done(); } };
    const timeout = setTimeout(done, 6000);
    window.onYouTubeIframeAPIReady = ready;
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = done;
    document.head.appendChild(s);
  });
  return apiPromise;
}

function decodeHtml(s) {
  const t = document.createElement('textarea');
  t.innerHTML = s;
  return t.value;
}

// Поиск прямо по YouTube (для того, чего нет в iTunes). Только по явному запросу слушателя.
export async function searchYouTube(term, signal) {
  term = term.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (!term) return [];
  const ckey = `mkw.ytsearch.${term.toLowerCase()}`;
  try {
    const c = sessionStorage.getItem(ckey);
    if (c) return JSON.parse(c);
  } catch { /* ignore */ }
  if (signal && signal.aborted) throw new DOMException('aborted', 'AbortError');
  const free = (await searchFree(term, signal)).filter(x=>validId(x.id));
  if (signal?.aborted) throw new DOMException('aborted','AbortError');
  if (free.length) {
    const out = free.map((i) => ({ id: `yt_${i.id}`, ytId: i.id, title: i.title, artist: String(i.channel).replace(/ - Topic$/, ''), album: '', artwork: `https://i.ytimg.com/vi/${i.id}/mqdefault.jpg`, previewUrl: '', duration: i.dur || 0, genre: '' }));
    try { sessionStorage.setItem(ckey, JSON.stringify(out)); } catch { /* ignore */ }
    return out;
  }
  if (!YOUTUBE_API_KEY) throw new Error('YouTube сейчас недоступен');
  if (searchBlock()) throw new Error(searchProblem());
  const url = 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10'
    + `&videoEmbeddable=true&maxResults=15&q=${encodeURIComponent(term)}&key=${YOUTUBE_API_KEY}`;
  const data = await apiJSON(url, signal);
  const out = (data.items || []).filter(i=>validId(i.id?.videoId)).map((i) => ({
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
