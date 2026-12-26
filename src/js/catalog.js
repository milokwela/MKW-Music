import { jsonp } from './jsonp.js';
// Каталог треков: iTunes Search API с параллельным поиском и резервным прокси MKW.
import { ITUNES_COUNTRIES } from './config.js';
import { RECOGNIZE_URL } from './shazam-config.js';
import { leanNetworkMode, searchCountryLimit, recordNetworkLatency } from './android-network.js';

const worker = () => String(RECOGNIZE_URL || '').replace(/\/$/, '');

// Результаты каталога кэшируются локально: повторный поиск показывает карточки без ожидания сети.
const SEARCH_CACHE_KEY = 'mkw.catalog.search.v1';
const SEARCH_CACHE_TTL = 180 * 24 * 60 * 60 * 1000;
const SEARCH_REFRESH_AGE = 12 * 60 * 60 * 1000;
let searchCache = null;
const searchRefreshes = new Map();
function readSearchCache() {
  if (searchCache) return searchCache;
  try { searchCache = JSON.parse(localStorage.getItem(SEARCH_CACHE_KEY) || '{}'); } catch { searchCache = {}; }
  if (!searchCache || typeof searchCache !== 'object' || Array.isArray(searchCache)) searchCache = {};
  return searchCache;
}
function queryKey(q) { return q.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 100); }
function rememberSearch(q, tracks) {
  if (!tracks || !tracks.length) return;
  const cache = readSearchCache();
  cache[queryKey(q)] = { at: Date.now(), tracks: tracks.slice(0, 30) };
  try {
    const entries = Object.entries(cache).sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, 40);
    searchCache = Object.fromEntries(entries);
    localStorage.setItem(SEARCH_CACHE_KEY, JSON.stringify(searchCache));
  } catch { /* если хранилище заполнено, поиск всё равно работает */ }
}

export function mapItunes(r) {
  return {
    id: String(r.trackId),
    title: r.trackName || '',
    artist: r.artistName || '',
    album: r.collectionName || '',
    artwork: r.artworkUrl100 || '',
    previewUrl: r.previewUrl || '',
    duration: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : 0,
    genre: r.primaryGenreName || '',
    year: String(r.releaseDate || '').slice(0, 4),
  };
}

async function timedJson(url, signal, ms = 6500) {
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(), ms);
  const abort = () => c.abort();
  const started = performance.now();
  if (signal) {
    if (signal.aborted) c.abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  try {
    const res = await fetch(url, { signal: c.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    recordNetworkLatency(performance.now() - started);
    return data;
  } catch (e) {
    if (!signal || !signal.aborted) recordNetworkLatency(ms);
    throw e;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', abort);
  }
}

// Прямой iTunes и Worker MKW стартуют одновременно: при плохом VPN не ждём
// полный тайм-аут одного маршрута, чтобы только потом попробовать второй.
async function itunesJson(url, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  const routes = [timedJson(url, controller.signal, leanNetworkMode() ? 4200 : 5000)];
  if (worker()) routes.push(timedJson(worker() + '/proxy?u=' + encodeURIComponent(url), controller.signal, 5200));
  try { return await Promise.any(routes); }
  finally {
    controller.abort();
    if (signal) signal.removeEventListener('abort', abort);
  }
}

function unpackItunes(data) {
  const seen = new Set(), out = [];
  for (const r of data.results || []) {
    if ((r.wrapperType && r.wrapperType !== 'track') || !r.trackId) continue;
    const t = mapItunes(r);
    if (!seen.has(t.id)) { seen.add(t.id); out.push(t); }
  }
  return out;
}

async function fetchTracksFresh(q, signal) {
  const countries = (ITUNES_COUNTRIES || []).slice(0, searchCountryLimit());
  const itunesController = new AbortController();
  const abortItunes = () => itunesController.abort();
  if (signal) {
    if (signal.aborted) itunesController.abort();
    else signal.addEventListener('abort', abortItunes, { once: true });
  }
  const itunesTask = Promise.any(countries.map(async (country) => {
    const url = 'https://itunes.apple.com/search?term=' + encodeURIComponent(q) + '&media=music&entity=song&limit=30&country=' + country;
    const out = unpackItunes(await itunesJson(url, itunesController.signal));
    if (!out.length) throw new Error('iTunes ' + country + ': пусто');
    return out;
  })).then((tracks) => ({ source: 'itunes', tracks }));
  let timer = null;
  const deezerTask = new Promise((resolve, reject) => {
    const delay = leanNetworkMode() ? 1600 : 900;
    timer = setTimeout(() => searchDeezer(q, signal).then((tracks) => {
      if (tracks.length) resolve({ source: 'deezer', tracks });
      else reject(new Error('Deezer: пусто'));
    }, reject), delay);
    if (signal) signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new DOMException('aborted', 'AbortError'));
    }, { once: true });
  });
  try {
    const winner = await Promise.any([itunesTask, deezerTask]);
    clearTimeout(timer);
    if (winner.source === 'deezer') itunesController.abort();
    return winner.tracks;
  } catch (e) {
    clearTimeout(timer);
    if (signal && signal.aborted) throw new DOMException('aborted', 'AbortError');
    throw e;
  } finally {
    itunesController.abort();
    if (signal) signal.removeEventListener('abort', abortItunes);
  }
}

function refreshSearchCache(q) {
  const key = queryKey(q);
  if (searchRefreshes.has(key)) return searchRefreshes.get(key);
  const task = fetchTracksFresh(q).then((tracks) => { rememberSearch(q, tracks); return tracks; }).catch(() => []).finally(() => searchRefreshes.delete(key));
  searchRefreshes.set(key, task);
  return task;
}
export async function searchTracks(term, signal) {
  const q = String(term).trim();
  if (!q) return [];
  const cached = readSearchCache()[queryKey(q)];
  if (cached && Array.isArray(cached.tracks) && cached.tracks.length && Date.now() - Number(cached.at || 0) < SEARCH_CACHE_TTL) {
    if (Date.now() - Number(cached.at || 0) > SEARCH_REFRESH_AGE) refreshSearchCache(q);
    return cached.tracks;
  }
  const tracks = await fetchTracksFresh(q, signal);
  rememberSearch(q, tracks);
  return tracks;
}

export function mapDeezer(r) {
  return {
    id: `dz${r.id}`,
    title: r.title || '',
    artist: (r.artist && r.artist.name) || '',
    album: (r.album && r.album.title) || '',
    artwork: (r.album && (r.album.cover_big || r.album.cover_medium || r.album.cover)) || '',
    previewUrl: r.preview || '',
    duration: Number(r.duration) || 0,
    genre: '',
    year: '',
    ...(r.rank ? { pop: Math.round(Number(r.rank) / 1000) } : {}),
  };
}

async function searchDeezer(q, signal) {
  const data = await jsonp('https://api.deezer.com/search?q=' + encodeURIComponent(q) + '&limit=30', 7000, signal);
  if (signal && signal.aborted) throw new DOMException('aborted', 'AbortError');
  if (!data || data.error) throw new Error('Deezer недоступен');
  const seen = new Set(), out = [];
  for (const r of data.data || []) {
    if (!r.id || !r.preview) continue;
    const t = mapDeezer(r);
    if (!seen.has(t.id)) { seen.add(t.id); out.push(t); }
  }
  return out;
}
