// Cloudflare Worker для распознавания музыки (как Shazam). Ключи хранятся ТОЛЬКО здесь, в настройках Cloudflare.
// Settings -> Variables and secrets:
//   ALLOWED_ORIGIN  (Text)    адреса сайта через запятую, например: https://mkwmusic.ru,https://www.mkwmusic.ru
// Вариант 1: ACRCloud (14 дней бесплатно после регистрации на console.acrcloud.com)
//   ACR_HOST    (Text)    например identify-eu-west-1.acrcloud.com
//   ACR_KEY     (Secret)  access_key проекта
//   ACR_SECRET  (Secret)  access_secret проекта
// Вариант 2: AudD (платный после пробного периода)
//   AUDD_TOKEN  (Secret)
// Если заданы ACR_*, используется ACRCloud, иначе AudD. Ответ приводится к одному виду.
// GET /lyrics?artist=&title=&dur=  — тексты песен (NetEase с таймингами, Genius без), кэш на сутки.
// GET /artist?name=  — фото исполнителя и число слушателей (Deezer), кэш на неделю.
// POST /stt   — голосовые команды для браузеров без своего распознавания. Нужна привязка Workers AI с именем AI.
// POST /push  — уведомления о звонках и сообщениях. Нужен секрет VAPID_SEED (любая длинная случайная строка).
// GET /vapid  — публичный ключ для подписки на уведомления.
const json = (obj, status, cors) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function hmacSha1Base64(secret, data) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
  let s = '';
  sig.forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s);
}

async function viaAcr(file, env) {
  const ts = String(Math.floor(Date.now() / 1000));
  const sign = await hmacSha1Base64(env.ACR_SECRET, ['POST', '/v1/identify', env.ACR_KEY, 'audio', '1', ts].join('\n'));
  const out = new FormData();
  out.append('sample', file, 'clip.wav');
  out.append('sample_bytes', String(file.size));
  out.append('access_key', env.ACR_KEY);
  out.append('data_type', 'audio');
  out.append('signature_version', '1');
  out.append('signature', sign);
  out.append('timestamp', ts);
  const res = await fetch(`https://${env.ACR_HOST}/v1/identify`, { method: 'POST', body: out });
  const data = await res.json();
  const code = data.status && data.status.code;
  if (code === 0) {
    const m = data.metadata && data.metadata.music && data.metadata.music[0];
    return { status: 'success', result: m ? { title: m.title, artist: (m.artists || []).map((a) => a.name).join(', ') } : null };
  }
  if (code === 1001) return { status: 'success', result: null };   // песня не найдена
  return { status: 'error', error: { error_message: `ACRCloud ${code}: ${(data.status && data.status.msg) || 'ошибка'}` } };
}

async function viaAudd(file, env) {
  const out = new FormData();
  out.append('api_token', env.AUDD_TOKEN);
  out.append('file', file, 'clip');
  const res = await fetch('https://api.audd.io/', { method: 'POST', body: out });
  return res.json();
}

// Прокси для «Обхода РФ»: только превью и обложки с iTunes и Deezer. Любые другие адреса запрещены.
const PROXY_HOSTS = /(^|\.)(mzstatic\.com|itunes\.apple\.com|dzcdn\.net|deezer\.com|sndcdn\.com|audius\.co|audius\.org)$/i;
async function proxy(request, env) {
  const list = String(env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ref = request.headers.get('Referer') || request.headers.get('Origin') || '';
  const refOk = list.some((o) => ref === o || ref.startsWith(`${o}/`)) || ref.startsWith('http://localhost');
  if (!refOk) return new Response('forbidden', { status: 403 });
  let target;
  try { target = new URL(new URL(request.url).searchParams.get('u') || ''); } catch { return new Response('bad url', { status: 400 }); }
  if (target.protocol !== 'https:' || !PROXY_HOSTS.test(target.hostname)) return new Response('host not allowed', { status: 403 });
  const headers = {};
  const range = request.headers.get('Range');
  if (range) headers.Range = range;
  const up = await fetch(target.toString(), { headers, cf: { cacheEverything: true, cacheTtl: 3600 } });
  const out = new Headers();
  for (const h of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges']) { const v = up.headers.get(h); if (v) out.set(h, v); }
  out.set('Access-Control-Allow-Origin', '*');
  out.set('Cache-Control', 'public, max-age=3600');
  return new Response(up.body, { status: up.status, headers: out });
}


// ---------- Текст песен: NetEase (с таймингами) и Genius (без таймингов) ----------
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const TRL = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const nrm = (s) => String(s || '').toLowerCase().replace(/[а-яё]/g, (c) => TRL[c] ?? c).replace(/[^a-z0-9]+/g, '');
const like = (a, b) => { const x = nrm(a), y = nrm(b); return Boolean(x && y && x === y); };
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unent = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m));

async function netease(artist, title, dur) {
  const hdr = { 'User-Agent': UA, Referer: 'https://music.163.com/' };
  const s = await (await fetch(`https://music.163.com/api/search/get/web?type=1&limit=10&s=${encodeURIComponent(`${artist} ${title}`)}`, { headers: hdr })).json();
  const songs = (s && s.result && s.result.songs) || [];
  const ok = songs.filter((x) => like(x.name, title) && (x.artists || []).some((a) => like(a.name, artist)));
  ok.sort((a, b) => Math.abs(a.duration / 1000 - dur) - Math.abs(b.duration / 1000 - dur));
  for (const song of ok.slice(0, 3)) {
    if (dur && Math.abs(song.duration / 1000 - dur) > Math.max(3, dur * .025)) continue;
    const l = await (await fetch(`https://music.163.com/api/song/lyric?id=${song.id}&lv=1&kv=1&tv=-1&yv=1`, { headers: hdr })).json();
    const lrc = l && l.lrc && l.lrc.lyric;
    const yrc = l && l.yrc && l.yrc.lyric;
    const hasLrc = typeof lrc === 'string' && lrc.split('\n').some((line) => {
      const row = line.trimStart();
      return row.startsWith('[') && row.includes(':') && row.includes(']');
    });
    const hasYrc = typeof yrc === 'string' && yrc.split('\n').some((line) => {
      const row = line.trimStart();
      return row.startsWith('[') && row.includes(',') && row.includes('](');
    });
    if ((hasLrc || hasYrc) && !/纯音乐|instrumental/i.test(lrc || yrc)) {
      // YRC содержит отдельное время для каждого слова; LRC остаётся запасным вариантом.
      const clean = lrc ? lrc.split('\n').filter((row) => {
        const line = row.trimStart();
        const close = line.indexOf(']');
        if (!line.startsWith('[') || close < 0) return true;
        const body = line.slice(close + 1).trimStart();
        return !['作词', '作曲', '编曲', '制作', '词', '曲'].some((prefix) => body.startsWith(prefix));
      }).join('\n') : '';
      return { synced: clean, wordSynced: hasYrc ? yrc : '', source: 'NetEase', dur: song.duration / 1000, trackName: song.name, artistName: (song.artists || []).map(a=>a.name).join(', ') };
    }
  }
  return null;
}

async function genius(artist, title) {
  const s = await (await fetch(`https://genius.com/api/search/multi?per_page=5&q=${encodeURIComponent(`${artist} ${title}`)}`, { headers: { 'User-Agent': UA } })).json();
  const hits = [];
  for (const sec of (s && s.response && s.response.sections) || []) for (const hit of sec.hits || []) if (hit.type === 'song') hits.push(hit.result);
  const song = hits.find((r) => like(r.title, title) && like(r.primary_artist && r.primary_artist.name, artist));
  if (!song || !song.url) return null;
  const page = await fetch(song.url, { headers: { 'User-Agent': UA } });
  let out = '';
  await new HTMLRewriter()
    .on('div[data-lyrics-container="true"]', { text(t) { out += t.text; } })
    .on('div[data-lyrics-container="true"] br', { element() { out += '\n'; } })
    .on('div[data-lyrics-container="true"] [data-exclude-from-selection="true"]', { element(e) { e.remove(); } })
    .transform(page).text();
  const plain = unent(out).split('\n').map((x) => x.trim()).filter((x, i, a) => !(x === '' && a[i - 1] === '')).join('\n').trim();
  return plain.length > 20 ? { plain, source: 'Genius', trackName: song.title, artistName: song.primary_artist?.name } : null;
}

async function lyrics(request) {
  const u = new URL(request.url);
  const artist = u.searchParams.get('artist') || '', title = u.searchParams.get('title') || '', dur = Number(u.searchParams.get('dur') || 0);
  const head = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=86400' };
  if (!title) return new Response('{}', { status: 400, headers: head });
  const cache = caches.default, key = new Request(`https://lyrics-v3.cache/${encodeURIComponent(`${artist}|${title}|${Math.round(dur / 5)}`)}`);
  const hit = await cache.match(key);
  if (hit) return hit;
  let res = null;
  try { res = await netease(artist, title, dur); } catch { /* дальше */ }
  if (!res) { try { res = await genius(artist, title); } catch { /* дальше */ } }
  const out = new Response(JSON.stringify(res || {}), { headers: head });
  await cache.put(key, out.clone());
  return out;
}

// ---------- Фото исполнителя (Deezer), кэш на неделю ----------
async function artist(request) {
  const name = new URL(request.url).searchParams.get('name') || '';
  const head = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=604800' };
  if (!name) return new Response('{}', { status: 400, headers: head });
  const cache = caches.default, key = new Request(`https://artist.cache/${encodeURIComponent(name.toLowerCase())}`);
  const hit = await cache.match(key);
  if (hit) return hit;
  let res = {};
  try {
    const d = await (await fetch(`https://api.deezer.com/search/artist?limit=5&q=${encodeURIComponent(name)}`, { headers: { 'User-Agent': UA } })).json();
    const list = (d && d.data) || [];
    const a = list.find((x) => nrm(x.name) === nrm(name)) || list.find((x) => like(x.name, name));
    if (a) res = { name: a.name, picture: a.picture_xl || a.picture_big || '', fans: a.nb_fan || 0, albums: a.nb_album || 0, link: a.link || '' };
  } catch { /* пусто */ }
  const out = new Response(JSON.stringify(res), { headers: head });
  await cache.put(key, out.clone());
  return out;
}

// ---------- Полный трек звуком (для фона): ищем рабочее зеркало YouTube ----------
const INV_FALLBACK = ['https://inv.nadeko.net', 'https://invidious.nerdvpn.de', 'https://yewtu.be', 'https://invidious.f5.si', 'https://iv.melmac.space', 'https://invidious.privacyredirect.com', 'https://inv.tux.pizza', 'https://invidious.jing.rocks'];
const PIPED_API = ['https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de', 'https://api.piped.private.coffee'];
async function invInstances() {
  const cache = caches.default, key = new Request('https://yt.cache/instances');
  const hit = await cache.match(key);
  if (hit) return hit.json();
  let list = INV_FALLBACK;
  try {
    const j = await (await fetch('https://api.invidious.io/instances.json?sort_by=health', { headers: { 'User-Agent': UA } })).json();
    const fresh = j.filter(([, i]) => i && i.type === 'https' && i.api && (!i.monitor || !i.monitor.down)).map(([, i]) => i.uri).slice(0, 14);
    if (fresh.length) list = [...new Set([...fresh, ...INV_FALLBACK])];
  } catch { /* берём запасной список */ }
  await cache.put(key, new Response(JSON.stringify(list), { headers: { 'Cache-Control': 'max-age=21600' } }));
  return list;
}
const timed = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), ms))]);
async function playable(url) {
  const r = await timed(fetch(url, { headers: { Range: 'bytes=0-1', 'User-Agent': UA } }), 5000);
  if (!(r.status === 206 || r.status === 200)) throw new Error(String(r.status));
  return url;
}

// Прямой запрос к плееру YouTube из Worker (клиенты без «подписи» ссылок). Ссылки привязаны к IP Worker,
// поэтому звук отдаём через /ytp (Worker пересылает байты, поддерживает перемотку Range).
const YT_CLIENTS = [
  { name: 'ANDROID_VR', id: 28, version: '1.60.19', ua: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip', extra: { deviceMake: 'Oculus', deviceModel: 'Quest 3', androidSdkVersion: 32, osName: 'Android', osVersion: '12L' } },
  { name: 'IOS', id: 5, version: '20.10.4', ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)', extra: { deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.2.22D82' } },
  { name: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER', id: 85, version: '2.0', ua: 'Mozilla/5.0 (PlayStation; PlayStation 4/12.00) AppleWebKit/605.1.15 (KHTML, like Gecko)', extra: {}, embed: true },
];
async function innertube(id, origin, quality = 'high') {
  for (const c of YT_CLIENTS) {
    try {
      const body = { context: { client: { clientName: c.name, clientVersion: c.version, hl: 'ru', gl: 'US', ...c.extra }, ...(c.embed ? { thirdParty: { embedUrl: 'https://www.youtube.com/' } } : {}) }, videoId: id, contentCheckOk: true, racyCheckOk: true };
      const r = await timed(fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': c.ua, 'X-Youtube-Client-Name': String(c.id), 'X-Youtube-Client-Version': c.version, Origin: 'https://www.youtube.com' }, body: JSON.stringify(body),
      }), 7000);
      const j = await r.json();
      if (!j.playabilityStatus || j.playabilityStatus.status !== 'OK') continue;
      const fm = ((j.streamingData && j.streamingData.adaptiveFormats) || []).filter((f) => f.url && String(f.mimeType || '').startsWith('audio/'));
      if (!fm.length) continue;
      const target = quality === 'low' ? 72000 : quality === 'medium' ? 120000 : 160000;
      const score = (f) => -Math.abs((Number(f.bitrate) || target) - target) + (/webm|opus/i.test(f.mimeType || '') ? 12000 : -12000);
      fm.sort((a, b) => score(b) - score(a));
      // проверяем, что ссылка правда отдаёт звук (иначе YouTube требует токен — пробуем следующий клиент)
      const t = await timed(fetch(fm[0].url, { headers: { Range: 'bytes=0-1', 'User-Agent': c.ua } }), 5000);
      if (!(t.status === 206 || t.status === 200)) continue;
      return fm.slice(0, 3).map((f) => `${origin}/ytp?c=${encodeURIComponent(c.name)}&u=${encodeURIComponent(f.url)}`);
    } catch { /* следующий клиент */ }
  }
  return [];
}
async function ytProxy(request) {
  const u = new URL(request.url);
  let target;
  try { target = new URL(u.searchParams.get('u') || ''); } catch { return new Response('bad url', { status: 400 }); }
  if (target.protocol !== 'https:' || !/(^|\.)googlevideo\.com$/.test(target.hostname)) return new Response('host not allowed', { status: 403 });
  const c = YT_CLIENTS.find((x) => x.name === u.searchParams.get('c')) || YT_CLIENTS[0];
  const headers = { 'User-Agent': c.ua };
  const range = request.headers.get('Range');
  headers.Range = range || 'bytes=0-';
  const up = await fetch(target.toString(), { headers });
  const out = new Headers();
  for (const h of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges']) { const v = up.headers.get(h); if (v) out.set(h, v); }
  if (!out.get('Accept-Ranges')) out.set('Accept-Ranges', 'bytes');
  out.set('Access-Control-Allow-Origin', '*');
  out.set('Cache-Control', 'private, max-age=3600');
  return new Response(up.body, { status: up.status, headers: out });
}

async function ytAudio(request) {
  const u = new URL(request.url);
  const id = u.searchParams.get('id') || '';
  const quality = ['low', 'medium', 'high'].includes(u.searchParams.get('quality')) ? u.searchParams.get('quality') : 'high';
  const onlyMirrors = u.searchParams.get('mirrors') === '1';
  const head = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=1800' };
  if (!/^[\w-]{11}$/.test(id)) return new Response('{}', { status: 400, headers: head });
  const cache = caches.default;
  const key = new Request(`https://yt.cache/a/${id}${onlyMirrors ? 'm' : ''}|${quality}`);
  const hit = await cache.match(key);
  if (hit) return hit;
  const target = quality === 'low' ? 72000 : quality === 'medium' ? 120000 : 160000;
  const rank = (fm) => fm.sort((a, b) => {
    const score = (f) => -Math.abs((Number(f.b) || target) - target) + (/webm|opus/i.test(f.t || '') ? 12000 : -12000);
    return score(b) - score(a);
  }).map((f) => f.u);
  const makeInv = (inst) => timed((async () => {
    const j = await (await fetch(`${inst}/api/v1/videos/${id}?local=true&fields=adaptiveFormats`, { headers: { 'User-Agent': UA } })).json();
    const fm = (j.adaptiveFormats || []).filter((f) => String(f.type || '').startsWith('audio/') && f.url).map((f) => ({ t: f.type, b: Number(f.bitrate) || 0, u: f.url.startsWith('http') ? f.url : `${inst}${f.url}` }));
    if (!fm.length) throw new Error('нет');
    const urls = rank(fm);
    await playable(urls[0]);
    return urls;
  })(), 8000);
  const makePiped = (api) => timed((async () => {
    const j = await (await fetch(`${api}/streams/${id}`, { headers: { 'User-Agent': UA } })).json();
    const fm = (j.audioStreams || []).filter((f) => f.url).map((f) => ({ t: f.mimeType || '', b: Number(f.bitrate) || 0, u: f.url }));
    if (!fm.length) throw new Error('нет');
    const urls = rank(fm);
    await playable(urls[0]);
    return urls;
  })(), 8000);

  // YouTube через /ytp идёт через MKW Worker и лучше подходит сетям, где прямые CDN-маршруты нестабильны.
  // Запускаем его сразу; список зеркал загружаем параллельно, но не блокируем им прямой маршрут.
  const direct = onlyMirrors ? null : timed(innertube(id, u.origin, quality), 9000).then((urls) => {
    if (!urls.length) throw new Error('нет');
    return urls;
  });
  const list = timed(invInstances(), 2500).catch(() => INV_FALLBACK);
  const mirrors = list.then((instances) => Promise.any([
    ...(instances || INV_FALLBACK).slice(0, 5).map(makeInv),
    ...PIPED_API.slice(0, 2).map(makePiped),
  ]));
  let urls = [];
  try { urls = await Promise.any([...(direct ? [direct] : []), mirrors]); } catch { /* ничего не нашлось */ }
  const out = new Response(JSON.stringify({ urls }), { headers: head });
  if (urls.length) await cache.put(key, out.clone());
  return out;
}


// ---------- SoundCloud: полные треки обычным mp3 (огромный каталог, в т.ч. русский рэп и фонк) ----------
async function scClientId(force) {
  const cache = caches.default, key = new Request('https://sc.cache/cid');
  if (!force) { const hit = await cache.match(key); if (hit) return hit.text(); }
  const html = await (await fetch('https://soundcloud.com/', { headers: { 'User-Agent': UA } })).text();
  const scripts = [...html.matchAll(/<script crossorigin src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map((m) => m[1]).reverse();
  for (const src of scripts.slice(0, 8)) {
    const js = await (await fetch(src, { headers: { 'User-Agent': UA } })).text();
    const m = js.match(/client_id\s*[:=]\s*"([a-zA-Z0-9]{32})"/);
    if (m) { await cache.put(key, new Response(m[1], { headers: { 'Cache-Control': 'max-age=43200' } })); return m[1]; }
  }
  return '';
}
// Эталон трека из Deezer: точная длительность и ISRC (международный код записи) — по нему находим ту самую версию
async function deezerRef(artist, title) {
  try {
    const q = `artist:"${artist}" track:"${title}"`;
    const j = await (await timed(fetch(`https://api.deezer.com/search?limit=5&q=${encodeURIComponent(q)}`), 5000)).json();
    const hit = ((j && j.data) || []).find((t) => like(t.title, title) && like(t.artist && t.artist.name, artist));
    if (!hit) return null;
    const t = await (await timed(fetch(`https://api.deezer.com/track/${hit.id}`), 5000)).json();
    return { isrc: String(t.isrc || '').toUpperCase(), dur: Number(t.duration) || 0 };
  } catch { return null; }
}

const VARIANT = /remix|ремикс|cover|кавер|live|лайв|slowed|sped|speed ?up|nightcore|reverb|караоке|karaoke|minus|минус|instrumental|инструментал|bass ?boost|mashup|мэшап|edit|version|версия|phonk|фонк|type beat|prod\.?|акустик|acoustic|8d|tiktok/i;
const words = (s) => nrm(String(s || '').replace(/\s*[(\[].*?[)\]]/g, ''));
// насколько уверенно кандидат — это та же песня (0…100)
function confidence({ title: ct, by, dur: cd, isrc: ci }, want) {
  if (want.isrc && ci && want.isrc === ci) return 100;
  const T = words(want.title), C = words(ct);
  if (!T || !C) return 0;
  let sc = 0;
  if (C === T || C.endsWith(T) || C.startsWith(T)) sc += 45; else if (C.includes(T)) sc += 30; else return 0;
  const A = nrm(want.artist);
  if (A && (nrm(by).includes(A) || A.includes(nrm(by)) || nrm(ct).includes(A))) sc += 30;
  const wantVar = VARIANT.test(want.title);
  if (!wantVar && VARIANT.test(ct)) sc -= 50;
  const D = want.refDur || want.dur;
  if (D && cd) { const d = Math.abs(cd - D); sc += d <= 2 ? 25 : d <= 5 ? 15 : d <= 9 ? 0 : -60; }
  return sc;
}

async function soundcloud(want, origin) {
  if (!want.title) return [];
  let cid = await scClientId();
  if (!cid) return [];
  const search = async (q) => {
    let r = await fetch(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&client_id=${cid}&limit=20`, { headers: { 'User-Agent': UA } });
    if (r.status === 401 || r.status === 403) { cid = await scClientId(true); r = await fetch(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&client_id=${cid}&limit=20`, { headers: { 'User-Agent': UA } }); }
    return ((await r.json()).collection) || [];
  };
  const qs = [`${want.artist} ${want.title}`.trim()];
  if (want.isrc) qs.unshift(want.isrc);
  const seen = new Set(), all = [];
  for (const q of qs) for (const t of await search(q).catch(() => [])) if (!seen.has(t.id)) { seen.add(t.id); all.push(t); }
  const cands = all.filter((t) => t.streamable !== false && t.policy !== 'SNIP' && t.policy !== 'BLOCK' && (t.full_duration || t.duration) > 40000)
    .map((t) => {
      const pm = t.publisher_metadata || {};
      const c = { title: t.title, by: pm.artist || (t.user && t.user.username) || '', dur: Math.round((t.full_duration || t.duration) / 1000), isrc: String(pm.isrc || '').toUpperCase() };
      let conf = confidence(c, want);
      if (pm.artist && like(pm.artist, want.artist)) conf += 5;           // официальная загрузка от лейбла
      return { t, c, conf: Math.min(100, conf) };
    }).filter((x) => x.conf >= 70).sort((a, b) => b.conf - a.conf || (b.t.playback_count || 0) - (a.t.playback_count || 0));
  const out = [];
  for (const { t, c, conf } of cands.slice(0, 3)) {
    const tr = ((t.media && t.media.transcodings) || []).find((x) => x.format && x.format.protocol === 'progressive');
    if (!tr) continue;
    const auth = t.track_authorization ? `&track_authorization=${t.track_authorization}` : '';
    try {
      const s = await (await fetch(`${tr.url}?client_id=${cid}${auth}`, { headers: { 'User-Agent': UA } })).json();
      if (s && s.url) out.push({ urls: [s.url, `${origin}/proxy?u=${encodeURIComponent(s.url)}`], src: 'soundcloud', conf, label: `${c.by} — ${c.title}`, id: `sc${t.id}` });
    } catch { /* следующий */ }
  }
  return out;
}

// Audius: открытая музыкальная сеть с полными треками (без ключа)
async function audiusSearch(want) {
  try {
    const host = (await (await timed(fetch('https://api.audius.co'), 4000)).json()).data[0];
    const j = await (await timed(fetch(`${host}/v1/tracks/search?query=${encodeURIComponent(`${want.artist} ${want.title}`)}&app_name=MKW`), 6000)).json();
    return ((j && j.data) || []).map((t) => ({ t, conf: confidence({ title: t.title, by: t.user && t.user.name, dur: t.duration }, want) }))
      .filter((x) => x.conf >= 75).slice(0, 2)
      .map(({ t, conf }) => ({ urls: [`${host}/v1/tracks/${t.id}/stream?app_name=MKW`], src: 'audius', conf, label: `${t.user && t.user.name} — ${t.title}`, id: `au${t.id}` }));
  } catch { return []; }
}

// cobalt: открытые сервисы скачивания звука с YouTube (запасной путь, если YouTube не отвечает Worker)
const COBALT = ['https://cobalt-api.meowing.de', 'https://cobalt-backend.canine.tools', 'https://capi.3kh0.net', 'https://cobalt-api.kwiatekmiki.com'];
async function cobalt(id) {
  const tries = COBALT.map((api) => timed((async () => {
    const r = await fetch(`${api}/`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': UA }, body: JSON.stringify({ url: `https://www.youtube.com/watch?v=${id}`, downloadMode: 'audio', audioFormat: 'mp3' }) });
    const j = await r.json();
    if (!j || !j.url || !/tunnel|redirect/.test(j.status)) throw new Error('нет');
    return j.url;
  })(), 9000));
  try { return [await Promise.any(tries)]; } catch { return []; }
}

// Всё сразу: YouTube напрямую, SoundCloud, Audius, зеркала, cobalt. Выбираем не первого, а самого точного.
async function bgAudio(request) {
  const u = new URL(request.url);
  const id = u.searchParams.get('yt') || '', artist = u.searchParams.get('artist') || '', title = u.searchParams.get('title') || '', dur = Number(u.searchParams.get('dur') || 0);
  const head = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=1800' };
  const cache = caches.default, key = new Request(`https://bg3.cache/${encodeURIComponent(`${id}|${artist}|${title}|${dur}`)}`);
  const hit = await cache.match(key);
  if (hit) return hit;
  const origin = u.origin;
  const yt = /^[\w-]{11}$/.test(id);
  // Если ID уже найден на YouTube, не тратим время на Deezer/SoundCloud/Audius:
  // параллельно проверяем проксируемый YouTube-поток и резервные источники.
  if (yt) {
    const direct = timed(innertube(id, origin), 10000).then((urls) => {
      if (!urls.length) throw new Error('YouTube direct unavailable');
      return { urls, src: 'youtube', conf: 100, label: 'YouTube через MKW', id: `yt${id}` };
    });
    const mirrors = new Promise((resolve) => setTimeout(resolve, 450)).then(() =>
      timed(ytAudio(new Request(`${origin}/yt?id=${id}&mirrors=1`)).then((r) => r.json()), 10000).then((j) => {
        if (!j.urls || !j.urls.length) throw new Error('YouTube mirrors unavailable');
        return { urls: j.urls, src: 'mirror', conf: 94, label: 'зеркало YouTube', id: `yt${id}` };
      })
    );
    const cobaltJob = new Promise((resolve) => setTimeout(resolve, 900)).then(() =>
      timed(cobalt(id), 10000).then((urls) => {
        if (!urls.length) throw new Error('Cobalt unavailable');
        return { urls, src: 'cobalt', conf: 93, label: 'YouTube (cobalt)', id: `yt${id}` };
      })
    );
    let best = null;
    try { best = await Promise.any([direct, mirrors, cobaltJob]); } catch { /* все источники недоступны */ }
    const cands = best ? [best] : [];
    const res = { urls: best ? best.urls : [], src: best ? best.src : '', cands, isrc: '' };
    const out = new Response(JSON.stringify(res), { headers: head });
    if (cands.length) await cache.put(key, out.clone());
    return out;
  }

  // Для треков без YouTube ID используем каталог как ориентир и ищем альтернативные источники.
  const ref = await deezerRef(artist, title);
  const want = { artist, title, dur, refDur: ref && ref.dur, isrc: ref && ref.isrc };
  const jobs = [
    timed(soundcloud(want, origin), 13000).catch(() => []),
    timed(audiusSearch(want), 10000).catch(() => []),
  ];
  const cands = (await Promise.all(jobs)).flat().sort((a, b) => b.conf - a.conf);
  const res = { urls: cands.length ? cands[0].urls : [], src: cands.length ? cands[0].src : '', cands, isrc: want.isrc || '' };
  const out = new Response(JSON.stringify(res), { headers: head });
  if (cands.length) await cache.put(key, out.clone());
  return out;
}

// ---------- /ytsearch: поиск видео на YouTube без ключа и без дневного лимита ----------
// Берём внутренний API сайта youtube.com (как браузер). Ответ кэшируется на сутки.
const toSec = (t) => String(t || '').split(':').map(Number).reduce((a, x) => a * 60 + (x || 0), 0);
async function ytSearch(request) {
  const head = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=86400' };
  const q = (new URL(request.url).searchParams.get('q') || '').trim().slice(0, 200);
  if (!q) return new Response(JSON.stringify({ items: [] }), { headers: head });
  const cache = caches.default, key = new Request(`https://mkw.cache/ytsearch?q=${encodeURIComponent(q.toLowerCase())}`);
  const hit = await cache.match(key); if (hit) return hit;
  let items = [];
  try {
    const r = await timed(fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', Origin: 'https://www.youtube.com' },
      body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.20241101.00.00', hl: 'ru', gl: 'RU' } }, query: q, params: 'EgIQAQ%3D%3D' }),
    }), 8000);
    const j = await r.json();
    const walk = (o) => { if (!o || typeof o !== 'object') return; if (o.videoRenderer) { const v = o.videoRenderer; items.push({ id: v.videoId, title: (v.title && v.title.runs && v.title.runs.map((x) => x.text).join('')) || '', channel: (v.ownerText && v.ownerText.runs && v.ownerText.runs[0].text) || '', dur: toSec(v.lengthText && v.lengthText.simpleText) }); return; } for (const k in o) walk(o[k]); };
    walk(j && j.contents);
  } catch { /* YouTube не ответил */ }
  items = items.filter((x) => x.id && x.id.length === 11 && x.dur > 0).slice(0, 15);
  const out = new Response(JSON.stringify({ items }), { headers: head });
  if (items.length) await cache.put(key, out.clone());
  return out;
}

// ---------- /turn: серверы для звонков (STUN всегда, TURN — если в Cloudflare заданы TURN_KEY_ID и TURN_KEY_TOKEN) ----------
async function turn(env) {
  const head = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  const ice = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
  if (env.TURN_KEY_ID && env.TURN_KEY_TOKEN) {
    try {
      const r = await timed(fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate`, {
        method: 'POST', headers: { Authorization: `Bearer ${env.TURN_KEY_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 86400 }),
      }), 6000);
      const j = await r.json();
      if (j && j.iceServers) ice.push(...[].concat(j.iceServers));
    } catch { /* без TURN */ }
  }
  // запасной бесплатный TURN без карты: Metered (metered.ca) — METERED_APP (имя приложения) и METERED_KEY (API key)
  if (env.METERED_APP && env.METERED_KEY && ice.length === 1) {
    try {
      const r = await timed(fetch(`https://${env.METERED_APP}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(env.METERED_KEY)}`), 6000);
      const j = await r.json();
      if (Array.isArray(j)) ice.push(...j);
    } catch { /* без TURN */ }
  }
  return new Response(JSON.stringify({ iceServers: ice }), { headers: head });
}

// ---------- Голосовое управление для браузеров без своего распознавания (Яндекс Браузер, Opera, Firefox) ----------
// Нужна привязка Workers AI: Settings -> Bindings -> Add -> Workers AI, имя AI. Бесплатно — несколько тысяч фраз в день.
async function stt(request, env, cors) {
  if (!env.AI) return json({ error: 'no-ai' }, 501, cors);
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.length < 2000 || buf.length > 700000) return json({ error: 'size' }, 400, cors);
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  try {
    const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
      audio: btoa(bin), task: 'transcribe', language: 'ru',
      initial_prompt: 'МКВ, следующая. Музыка, громче. МКВ, включить Баста. МКВ, позвони Лере. Пауза. Лайк. Второй.',
    });
    return json({ text: String((r && r.text) || '').trim() }, 200, cors);
  } catch (e) {
    return json({ error: 'ai', detail: String(e && e.message || e).slice(0, 200) }, 502, cors);
  }
}

// ---------- Web Push: звонки и сообщения приходят уведомлением, даже когда MKW закрыт ----------
// Нужен секрет VAPID_SEED — любая длинная случайная строка (придумайте сами, 30+ символов).
// Из неё здесь вычисляется пара ключей VAPID; публичный ключ отдаёт GET /vapid.
const b64u = (u8) => { let s = ''; u8.forEach((b) => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const b64uDec = (str) => { const s = atob(String(str).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(str).length + 3) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const EC = {
  p: 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn,
  n: 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n,
  gx: 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n,
  gy: 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n,
};
const md = (a) => ((a % EC.p) + EC.p) % EC.p;
function inv(a) { let r0 = md(a), r1 = EC.p, s0 = 1n, s1 = 0n; while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; } return md(s0); }
function padd(P, Q) {
  if (!P) return Q; if (!Q) return P;
  const [x1, y1] = P, [x2, y2] = Q;
  let l;
  if (x1 === x2) { if (md(y1 + y2) === 0n) return null; l = md(md(3n * x1 * x1 - 3n) * inv(2n * y1)); }
  else l = md(md(y2 - y1) * inv(x2 - x1));
  const x3 = md(l * l - x1 - x2);
  return [x3, md(l * (x1 - x3) - y1)];
}
function pmul(k, P) { let R = null, A = P; while (k > 0n) { if (k & 1n) R = padd(R, A); A = padd(A, A); k >>= 1n; } return R; }
const big32 = (v) => { const o = new Uint8Array(32); for (let i = 31; i >= 0; i--) { o[i] = Number(v & 0xffn); v >>= 8n; } return o; };
let vapidCache = null;
async function vapidKeys(env) {
  const seed = String(env.VAPID_SEED || '');
  if (seed.length < 16) return null;
  if (vapidCache && vapidCache.seed === seed) return vapidCache;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`mkw-vapid:${seed}`)));
  const d = BigInt(`0x${[...h].map((b) => b.toString(16).padStart(2, '0')).join('')}`) % (EC.n - 1n) + 1n;
  const [x, y] = pmul(d, [EC.gx, EC.gy]);
  const X = big32(x), Y = big32(y);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64u(X), y: b64u(Y), d: b64u(big32(d)), ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  vapidCache = { seed, key, pub: b64u(cat(new Uint8Array([4]), X, Y)) };
  return vapidCache;
}
async function vapidHeader(endpoint, v) {
  const te = new TextEncoder();
  const enc = (o) => b64u(te.encode(JSON.stringify(o)));
  const unsigned = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:push@mkwmusic.ru' })}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, v.key, te.encode(unsigned)));
  return `vapid t=${unsigned}.${b64u(sig)}, k=${v.pub}`;
}
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}
// шифрование по RFC 8291 (aes128gcm): прочитать уведомление может только устройство получателя
async function encryptPush(sub, text) {
  const te = new TextEncoder();
  const uaPub = b64uDec(sub.p256dh), authSecret = b64uDec(sub.auth);
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, kp.privateKey, 256));
  const prkKey = await hmac(authSecret, shared);
  const ikm = (await hmac(prkKey, cat(te.encode('WebPush: info\0'), uaPub, asPub, new Uint8Array([1])))).slice(0, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(te.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(te.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, cat(te.encode(text), new Uint8Array([2]))));
  const head = new Uint8Array(21);
  head.set(salt, 0); new DataView(head.buffer).setUint32(16, 4096); head[20] = 65;
  return cat(head, asPub, ct);
}
// только настоящие сервисы уведомлений браузеров
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
const fsStr = (f, k) => (f && f[k] && f[k].stringValue) || '';

// ---- Firebase Cloud Messaging: уведомления в Android-приложение, даже когда оно закрыто ----
// Нужен секрет FCM_KEY — JSON-ключ сервисного аккаунта Firebase (Настройки проекта → Сервисные аккаунты → Создать ключ).
let fcmAuth = null;
async function fcmAccess(env) {
  if (!env.FCM_KEY) return null;
  if (fcmAuth && fcmAuth.exp > Date.now() + 60000) return fcmAuth;
  let sa; try { sa = JSON.parse(env.FCM_KEY); } catch { return null; }
  if (!sa.private_key || !sa.client_email) return null;
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${unsigned}.${b64u(sig)}` });
  if (!r.ok) return null;
  const j = await r.json();
  fcmAuth = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000, project: sa.project_id };
  return fcmAuth;
}
async function fcmSend(env, token, data, kind) {
  const a = await fcmAccess(env);
  if (!a) return false;
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${a.project}/messages:send`, {
    method: 'POST', headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token, data, android: { priority: 'HIGH', ttl: kind === 'call' ? '45s' : '86400s' } } }),
  });
  return r.ok;
}

async function push(request, env, cors) {
  const v = await vapidKeys(env);
  if (!v && !env.FCM_KEY) return json({ error: 'no-vapid' }, 501, cors);
  const tok = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  let b;
  try { b = await request.json(); } catch { return json({ error: 'bad' }, 400, cors); }
  const to = String(b.to || ''), project = String(b.project || '');
  if (!tok || !/^[A-Za-z0-9]{10,64}$/.test(to) || !/^[a-z0-9-]{4,40}$/.test(project)) return json({ error: 'bad' }, 400, cors);
  // подписки получателя читаем от имени отправителя — правила Firestore пускают только взаимных друзей
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/push/${to}`, { headers: { Authorization: `Bearer ${tok}` } });
  if (r.status === 404) return json({ sent: 0 }, 200, cors);
  if (!r.ok) return json({ error: 'denied' }, 403, cors);
  const d = await r.json();
  const vals = (((d.fields || {}).subs || {}).arrayValue || {}).values || [];
  const all = vals.map((x) => { const f = (x.mapValue || {}).fields || {}; return { endpoint: fsStr(f, 'endpoint'), p256dh: fsStr(f, 'p256dh'), auth: fsStr(f, 'auth'), fcm: fsStr(f, 'fcm') }; });
  const fcms = all.map((s) => s.fcm).filter((t) => /^[\w:-]{20,300}$/.test(t)).slice(0, 6);
  const subs = (v ? all : [])
    .filter((s) => { try { const u = new URL(s.endpoint); return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname) && s.p256dh && s.auth; } catch { return false; } })
    .slice(0, 6);
  const kind = ['call', 'missed', 'msg'].includes(b.kind) ? b.kind : 'msg';
  const text = JSON.stringify({ kind, title: String(b.title || 'MKW Music').slice(0, 60), body: String(b.body || '').slice(0, 160), tag: String(b.tag || kind).slice(0, 80), url: String(b.url || './').slice(0, 200), at: Date.now() });
  let sent = 0;
  const data = JSON.parse(text); data.at = String(data.at);
  await Promise.all(fcms.map(async (t) => { try { if (await fcmSend(env, t, data, kind)) sent += 1; } catch { /* устройство недоступно */ } }));
  await Promise.all(subs.map(async (s) => {
    try {
      const res = await fetch(s.endpoint, {
        method: 'POST',
        headers: { Authorization: await vapidHeader(s.endpoint, v), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: kind === 'call' ? '45' : '86400', Urgency: kind === 'msg' ? 'normal' : 'high' },
        body: await encryptPush(s, text),
      });
      if (res.ok) sent += 1;
    } catch { /* устройство недоступно */ }
  }));
  return json({ sent, of: subs.length + fcms.length }, 200, cors);
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && path === '/ping') return new Response(JSON.stringify({ ok: true, proxy: true, lyrics: true, bg: 3, ytsearch: 1, turn: 1, stt: env.AI ? 1 : 0, push: env.VAPID_SEED ? 1 : 0, fcm: env.FCM_KEY ? 1 : 0 }), { headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } });
    if (request.method === 'GET' && path === '/geo') return new Response(JSON.stringify({ country: (request.cf && request.cf.country) || '' }), { headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
    if (request.method === 'GET' && path === '/proxy') return proxy(request, env);
    if (request.method === 'GET' && path === '/lyrics') return lyrics(request);
    if (request.method === 'GET' && path === '/artist') return artist(request);
    if (request.method === 'GET' && path === '/yt') return ytAudio(request);
    if (request.method === 'GET' && path === '/ytp') return ytProxy(request);
    if (request.method === 'GET' && path === '/bg') return bgAudio(request);
    if (request.method === 'GET' && path === '/ytsearch') return ytSearch(request);
    if (request.method === 'GET' && path === '/turn') return turn(env);
    if (request.method === 'GET' && path === '/vapid') { const v = await vapidKeys(env); return new Response(JSON.stringify(v ? { key: v.pub } : { key: '' }), { status: v ? 200 : 501, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=3600' } }); }
    const origin = request.headers.get('Origin') || '';
    const list = String(env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
    const ok = list.includes(origin) || origin.startsWith('http://localhost');
    const cors = {
      'Access-Control-Allow-Origin': ok ? origin : (list[0] || ''),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Vary': 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST' || !ok) return new Response('forbidden', { status: 403, headers: cors });
    if (path === '/stt') return stt(request, env, cors);
    if (path === '/push') return push(request, env, cors);
    const acr = env.ACR_HOST && env.ACR_KEY && env.ACR_SECRET;
    if (!acr && !env.AUDD_TOKEN) return json({ status: 'error', error: { error_message: 'на сервере не задан ключ' } }, 500, cors);
    if (Number(request.headers.get('Content-Length') || 0) > 8 * 1024 * 1024) return json({ status: 'error', error: { error_message: 'файл слишком большой' } }, 413, cors);

    let incoming;
    try { incoming = await request.formData(); } catch { return new Response('bad form', { status: 400, headers: cors }); }
    const file = incoming.get('file');
    if (!file) return new Response('no file', { status: 400, headers: cors });
    try { return json(acr ? await viaAcr(file, env) : await viaAudd(file, env), 200, cors); }
    catch (e) { return json({ status: 'error', error: { error_message: 'сервис распознавания недоступен' } }, 502, cors); }
  },
};

