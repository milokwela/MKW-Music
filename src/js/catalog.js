import { jsonp } from './jsonp.js';
// Каталог треков: iTunes Search API с параллельным поиском и резервным прокси MKW.
import { ITUNES_COUNTRIES } from './config.js';
import { RECOGNIZE_URL } from './shazam-config.js';

const worker = () => String(RECOGNIZE_URL || '').replace(/\/$/, '');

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
  if (signal) {
    if (signal.aborted) c.abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  try {
    const res = await fetch(url, { signal: c.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', abort);
  }
}

// Сначала прямое соединение, при сетевой ошибке — тот же запрос через Worker MKW.
// Это помогает на сетях, где VPN/оператор блокирует iTunes или его CDN.
async function itunesJson(url, signal) {
  try {
    return await timedJson(url, signal, 6500);
  } catch (e) {
    if (signal && signal.aborted) throw e;
    if (!worker()) throw e;
    return timedJson(`${worker()}/proxy?u=${encodeURIComponent(url)}`, signal, 5500);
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

export async function searchTracks(term, signal) {
  const q = String(term).trim();
  if (!q) return [];
  const countries = (ITUNES_COUNTRIES || []).slice(0, 4);
  const tries = countries.map(async (country) => {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=30&country=${country}`;
    const out = unpackItunes(await itunesJson(url, signal));
    if (!out.length) throw new Error(`iTunes ${country}: пусто`);
    return out;
  });
  // Берём первый непустой регион, не ждём медленный VPN-маршрут к остальным.
  try {
    return await Promise.any(tries);
  } catch (e) {
    if (signal && signal.aborted) throw new DOMException('aborted', 'AbortError');
    const out = await searchDeezer(q, signal).catch((err) => {
      if (err && err.name === 'AbortError') throw err;
      return [];
    });
    if (out.length) return out;
    throw e;
  }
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
  const data = await jsonp(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=30`, 9000);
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
