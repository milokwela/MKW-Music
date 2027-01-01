import { jsonp } from './jsonp.js';
// Каталог треков: iTunes Search API с параллельным поиском и резервным прокси MKW.
import { ITUNES_COUNTRIES } from './config.js';
import { RECOGNIZE_URL } from './shazam-config.js';
import { leanNetworkMode, searchCountryLimit, recordNetworkLatency } from './android-network.js';

const worker = () => String(RECOGNIZE_URL || '').replace(/\/$/, '');

// Результаты каталога кэшируются локально: повторный поиск показывает карточки без ожидания сети.
const SEARCH_CACHE_KEY = 'mkw.catalog.search.v1';
const SEARCH_CACHE_TTL = 30 * 24 * 60 * 60 * 1000;
const SEARCH_REFRESH_AGE = 12 * 60 * 60 * 1000;
let searchCache = null;
const searchRefreshes = new Map();
function readSearchCache() {
  if (searchCache) return searchCache;
  try { searchCache = JSON.parse(localStorage.getItem(SEARCH_CACHE_KEY) || '{}'); } catch { searchCache = {}; }
  if (!searchCache || typeof searchCache !== 'object' || Array.isArray(searchCache)) searchCache = {};
  return searchCache;
}
function queryKey(q) { return q.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim(); }
let saveTimer;
function flushSearchCache() {
  saveTimer = null;
  try { localStorage.setItem(SEARCH_CACHE_KEY, JSON.stringify(searchCache)); } catch {}
}
function rememberSearch(q, tracks) {
  if (!tracks || !tracks.length) return;
  const cache = readSearchCache();
  if (queryKey(q) === '__proto__' || q.length > 600) return;
  cache[queryKey(q)] = { at: Date.now(), tracks: tracks.slice(0, 30) };
  try {
    const entries = Object.entries(cache).sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, 40);
    searchCache = Object.fromEntries(entries);
    // A burst of similar recommendations should not serialise the whole catalogue per result.
    if (saveTimer == null) saveTimer = setTimeout(flushSearchCache, 500);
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
    releaseDate: String(r.releaseDate || '').slice(0,10),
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

// A fast response cancels the backup before it sends a second request.
function stagger(delay, signal, task) {
  return new Promise((resolve,reject) => {
    if (signal.aborted) { reject(new DOMException('aborted','AbortError')); return; }
    const abort = () => { clearTimeout(timer); reject(new DOMException('aborted','AbortError')); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort',abort);
      task().then(resolve,reject);
    }, delay);
    signal.addEventListener('abort',abort,{once:true});
  });
}
async function itunesJson(url, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  const routes = [timedJson(url, controller.signal, leanNetworkMode() ? 4200 : 5000)];
  if (worker()) routes.push(stagger(320,controller.signal,()=>timedJson(worker() + '/proxy?u=' + encodeURIComponent(url), controller.signal, 5200)));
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
  const countries = (ITUNES_COUNTRIES || []).filter(Boolean);
  const batchSize = Math.max(1, searchCountryLimit());
  const itunesController = new AbortController();
  const deezerController = new AbortController();
  const abortItunes = () => itunesController.abort();
  const abortDeezer = () => deezerController.abort();
  if (signal) {
    if (signal.aborted) { itunesController.abort(); deezerController.abort(); }
    else {
      signal.addEventListener('abort', abortItunes, { once: true });
      signal.addEventListener('abort', abortDeezer, { once: true });
    }
  }
  const itunesTask = (async () => {
    let lastError = null;
    for (let offset = 0; offset < countries.length; offset += batchSize) {
      if (itunesController.signal.aborted) throw new DOMException('aborted', 'AbortError');
      const group = countries.slice(offset, offset + batchSize);
      try {
        return await Promise.any(group.map(async (country,i) => {
          const url = 'https://itunes.apple.com/search?term=' + encodeURIComponent(q)
            + '&media=music&entity=song&limit=30&country=' + country;
          const load = () => itunesJson(url, itunesController.signal);
          const out = unpackItunes(await (i ? stagger(220*i,itunesController.signal,load) : load()));
          if (!out.length) throw new Error('iTunes ' + country + ': пусто');
          return out;
        }));
      } catch (e) {
        lastError = e;
        if (itunesController.signal.aborted) throw e;
      }
    }
    throw lastError || new Error('iTunes недоступен');
  })().then((tracks) => ({ source: 'itunes', tracks }));
  let timer = null;
  const deezerTask = new Promise((resolve, reject) => {
    const delay = leanNetworkMode() ? 300 : 520;
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('aborted', 'AbortError'));
    };
    if (deezerController.signal.aborted) { onAbort(); return; }
    deezerController.signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      deezerController.signal.removeEventListener('abort', onAbort);
      searchDeezer(q, deezerController.signal).then((tracks) => {
        if (tracks.length) resolve({ source: 'deezer', tracks });
        else reject(new Error('Deezer: пусто'));
      }, reject);
    }, delay);
  });
  try {
    const winner = await Promise.any([itunesTask, deezerTask]);
    clearTimeout(timer);
    if (winner.source === 'deezer') itunesController.abort();
    else deezerController.abort();
    return winner.tracks;
  } catch (e) {
    clearTimeout(timer);
    if (signal && signal.aborted) throw new DOMException('aborted', 'AbortError');
    throw e;
  } finally {
    itunesController.abort();
    deezerController.abort();
    if (signal) {
      signal.removeEventListener('abort', abortItunes);
      signal.removeEventListener('abort', abortDeezer);
    }
  }
}

function refreshSearchCache(q, signal) {
  const key = queryKey(q);
  let job = searchRefreshes.get(key);
  if (!job) {
    const controller = new AbortController();
    job = { controller, readers: 0, keep: false };
    job.task = fetchTracksFresh(q, controller.signal).then(tracks => {
      if (!controller.signal.aborted) rememberSearch(q, tracks);
      return tracks;
    }).finally(() => {
      if (searchRefreshes.get(key) === job) searchRefreshes.delete(key);
    });
    searchRefreshes.set(key, job);
  }
  // Recommendations and cache refreshes have no cancellation signal.
  if (!signal) { job.keep = true; return job.task; }
  job.readers++;
  return new Promise((resolve, reject) => {
    const cancel = () => {
      reject(new DOMException('aborted','AbortError'));
      job.readers--;
      // Enter cancels live search before subscribing again in the same turn.
      queueMicrotask(() => {
        if (job.readers || job.keep || searchRefreshes.get(key) !== job) return;
        searchRefreshes.delete(key);
        job.controller.abort();
      });
    };
    signal.addEventListener('abort',cancel,{once:true});
    job.task.then(resolve,reject).finally(() => signal.removeEventListener('abort',cancel));
  });
}
export async function searchTracks(term, signal) {
  if (signal?.aborted) throw new DOMException('aborted','AbortError');
  const q = String(term).trim();
  if (!q) return [];
  const cached = readSearchCache()[queryKey(q)];
  if (cached && Array.isArray(cached.tracks) && cached.tracks.length && Date.now() - Number(cached.at || 0) < SEARCH_CACHE_TTL) {
    if (Date.now() - Number(cached.at || 0) > SEARCH_REFRESH_AGE) refreshSearchCache(q).catch(()=>{});
    return cached.tracks;
  }
  return refreshSearchCache(q, signal);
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
    year: String(r.release_date||'').slice(0,4),
    releaseDate: String(r.release_date||'').slice(0,10),
    ...(r.rank ? { pop: Math.round(Number(r.rank) / 1000) } : {}),
  };
}

async function searchDeezer(q, signal) {
  const url = 'https://api.deezer.com/search?q=' + encodeURIComponent(q) + '&limit=30';
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  const direct = jsonp(url, 4500, controller.signal).then((data) => {
    if (!data || data.error) throw new Error('Deezer недоступен напрямую');
    return data;
  });
  const routes = [direct];
  if (worker()) {
    routes.push(new Promise((resolve, reject) => {
      let timer = null;
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('aborted', 'AbortError'));
      };
      if (controller.signal.aborted) { onAbort(); return; }
      controller.signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        controller.signal.removeEventListener('abort', onAbort);
        timedJson(worker() + '/proxy?u=' + encodeURIComponent(url), controller.signal, 5200).then((data) => {
          if (!data || data.error) throw new Error('Deezer proxy недоступен');
          resolve(data);
        }, reject);
      }, 240);
    }));
  }
  try {
    const data = await Promise.any(routes);
    const seen = new Set(), out = [];
    for (const r of data.data || []) {
      if (!r.id || !r.preview) continue;
      const t = mapDeezer(r);
      if (!seen.has(t.id)) { seen.add(t.id); out.push(t); }
    }
    return out;
  } finally {
    controller.abort();
    if (signal) signal.removeEventListener('abort', abort);
  }
}


const detailCache=new Map();
// Metadata only. Look up the exact catalog ID; a similar song or video date
// is not a release date for this recording.
export async function trackDetails(track){
  const key=String(track.id||'');
  if(track.releaseDate)return track;
  const cached=detailCache.get(key);
  if(cached&&Date.now()-cached.at<3600000)return {...track,...cached.fields};
  let hit;
  try{
    if(/^\d+$/.test(key)){
      const data=await itunesJson('https://itunes.apple.com/lookup?'+new URLSearchParams({id:key,entity:'song',country:ITUNES_COUNTRIES[0]||'US'}));
      hit=(data?.results||[]).find(r=>String(r.trackId)===key);
      if(hit)hit=mapItunes(hit);
    }else if(/^dz\d+$/.test(key)){
      const data=await timedJson('https://api.deezer.com/track/'+key.slice(2),undefined,3500);
      if(String(data?.id)===key.slice(2))hit=mapDeezer(data);
    }
  }catch{}
  if(!hit)return track;
  const fields=Object.fromEntries(['releaseDate','year','album','genre','duration'].filter(k=>hit[k]).map(k=>[k,hit[k]]));
  detailCache.set(key,{at:Date.now(),fields});
  if(detailCache.size>100)detailCache.delete(detailCache.keys().next().value);
  return {...track,...fields};
}
