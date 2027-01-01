// Полный трек обычным аудиопотоком вместо видеоплеера YouTube.
// Зачем: видео браузер ставит на паузу, когда экран выключен или приложение свёрнуто, а обычный звук играет дальше.
// Откуда: ваш Cloudflare Worker (/bg: YouTube напрямую, SoundCloud, зеркала) и открытые зеркала YouTube (Invidious, Piped).
import { RECOGNIZE_URL } from './shazam-config.js';
import { leanNetworkMode, mirrorLimit, mirrorDelayMs, recordNetworkLatency, networkLatencyMs, networkInfo } from './android-network.js';

const KEY = 'mkw.bgplay'; // «Слушать в фоне с выключенным экраном»: телефон — по умолчанию включено
const GKEY = 'mkw.stream.good';
const INV = [
  'https://inv.nadeko.net', 'https://invidious.nerdvpn.de', 'https://yewtu.be', 'https://invidious.f5.si',
  'https://iv.melmac.space', 'https://invidious.privacyredirect.com', 'https://inv.tux.pizza', 'https://invidious.jing.rocks',
  'https://yt.artemislena.eu', 'https://invidious.materialio.us', 'https://iv.datura.network', 'https://invidious.reallyaweso.me',
];
const PIPED = ['https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de', 'https://api.piped.private.coffee', 'https://pipedapi.reallyaweso.me'];

const memo = new Map();   // id видео → Promise<string[]>
const meta = new Map();   // ссылка → { src, label, id } — откуда звук и что за запись
const done = new Map();
const resolvedAt=new Map();   // id видео → string[] (уже найдено)
let lastOk = (() => { try { return localStorage.getItem(GKEY) || ''; } catch { return ''; } })();

// На телефоне «Слушать в фоне» включено по умолчанию (выключить можно в Настройках), на компьютере — по желанию
const touch = () => { try { return matchMedia('(pointer: coarse)').matches; } catch { return false; } };
const inApp = /MKWApp\//.test((typeof navigator !== 'undefined' && navigator.userAgent) || '');
// только в приложении: в браузере фоновый звук работал нестабильно, там музыка играет обычным плеером
export const streamsOn = () => { if (!inApp) return false; try { const v = localStorage.getItem(KEY); if (v === '1') return true; if (v === '0') return false; } catch { /* ignore */ } return touch(); };
export function setStreams(v) { try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* ignore */ } }
export const peekStream = vid=>{
  const urls=done.get(vid);if(!urls)return null;
  if(Date.now()-(resolvedAt.get(vid)||0)>25*60000){done.delete(vid);resolvedAt.delete(vid);return null;}
  const fresh=urls.filter(u=>{try{const expires=Number(new URL(u).searchParams.get('expire'));return !expires||expires*1000>Date.now()+30000;}catch{return true;}});
  if(!fresh.length){done.delete(vid);resolvedAt.delete(vid);return null;}
  return fresh;
};

async function getJson(url, ms, signal) {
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

// Сначала m4a (играет везде, включая iPhone), потом opus/webm; внутри — по битрейту
// В приложении и в Chrome играет и opus — он на YouTube звучит лучше (≈160 кбит/с против ≈128 у m4a), поэтому там берём самый качественный поток.
const opusOk = (() => { try { const ua = navigator.userAgent || ''; if (/iPhone|iPad|iPod/.test(ua) || (/Safari/.test(ua) && !/Chrome|Chromium|Android/.test(ua))) return false; return new Audio().canPlayType('audio/webm; codecs="opus"') !== ''; } catch { return false; } })();
function networkBudget() {
  const latency = networkLatencyMs();
  const net = networkInfo();
  if (leanNetworkMode() || latency > 2200) return 'low';
  // Пока нет замеров, VPN и мобильную сеть считаем средним каналом,
  // чтобы первый трек не пытался сразу скачать самый тяжёлый поток.
  if (latency > 1200 || (!latency && (net.vpn || net.mobile))) return 'medium';
  return 'high';
}
function rank(list) {
  const budget = networkBudget();
  const target = budget === 'low' ? 72000 : budget === 'medium' ? 120000 : (opusOk ? 160000 : 128000);
  const score = (f) => {
    const bitrate = Number(f.bitrate) || 0;
    const codec = opusOk ? /opus|webm/.test(f.type) : /mp4|m4a/.test(f.type);
    return -Math.abs((bitrate || target) - target) + (codec ? 24000 : -24000);
  };
  return list.sort((a, b) => score(b) - score(a)).map((f) => f.url);
}

async function fromInvidious(inst, vid, signal) {
  const j = await getJson(inst + '/api/v1/videos/' + vid + '?local=true&fields=adaptiveFormats', 6200, signal);
  const fm = (j.adaptiveFormats || []).filter((f) => String(f.type || '').startsWith('audio/') && f.url)
    .map((f) => ({ type: f.type, bitrate: f.bitrate, url: f.url.startsWith('http') ? f.url : `${inst}${f.url}` }));
  if (!fm.length) throw new Error('нет звука');
  return { urls: rank(fm), src: inst, label: 'зеркало YouTube', id: `yt${vid}` };
}

async function fromPiped(api, vid, signal) {
  const j = await getJson(api + '/streams/' + vid, 6200, signal);
  const fm = (j.audioStreams || []).filter((f) => f.url).map((f) => ({ type: f.mimeType || '', bitrate: f.bitrate, url: f.url }));
  if (!fm.length) throw new Error('нет звука');
  return { urls: rank(fm), src: api, label: 'зеркало YouTube', id: `yt${vid}` };
}

const W = () => RECOGNIZE_URL.replace(/\/$/, '');
// Worker ищет сразу везде: YouTube напрямую, SoundCloud, зеркала. Старый Worker без /bg — пробуем /yt.
async function fromWorker(vid, t, signal) {
  if (!RECOGNIZE_URL) throw new Error('нет Worker');
  let j = null;
  if (vid) {
    // Для известного YouTube ID используем быстрый endpoint; quality выбирается по реальной задержке сети.
    j = await getJson(W() + '/yt?id=' + encodeURIComponent(vid) + '&quality=' + networkBudget(), 7000, signal);
    if (j) j.src = 'mirror';
  } else {
    const q = new URLSearchParams({ yt: '', artist: (t && t.artist) || '', title: (t && t.title) || '', dur: String(Math.round((t && t.duration) || 0)) });
    j = await getJson(W() + '/bg?' + q, 8500, signal);
  }
  if (!j || !Array.isArray(j.urls) || !j.urls.length) throw new Error('пусто');
  // новый Worker отдаёт несколько кандидатов с уверенностью; убираем те, что вы пометили «не та песня»
  const bad = new Set(wrongFor(t && t.id));
  const cands = (Array.isArray(j.cands) && j.cands.length ? j.cands : [{ urls: j.urls, src: j.src || 'worker', label: '', id: j.src || 'w' }]).filter((c) => !bad.has(c.id));
  if (!cands.length) throw new Error('все варианты отклонены');
  const urls = [];
  // ссылки YouTube внутри варианта: лучший по качеству поток первым (itag 251 — opus 160, 140 — m4a 128, 250/249 — opus пониже)
  const budget = networkBudget();
  const itagRank = (u) => {
    const m = /[?&]itag=(\d+)/.exec(u);
    const tag = m ? m[1] : '';
    if (!opusOk) return ({ 140: 4, 251: 1, 250: 0, 249: 0 }[tag] || 0);
    if (budget === 'low') return ({ 250: 4, 249: 3, 140: 2, 251: 1 }[tag] || 0);
    if (budget === 'medium') return ({ 140: 4, 250: 3, 251: 2, 249: 1 }[tag] || 0);
    return ({ 251: 4, 140: 3, 250: 2, 249: 1 }[tag] || 0);
  };
  for (const c of cands) {
    const list = [...c.urls].map((u, i) => ({ u, i })).sort((a, b) => (itagRank(b.u) - itagRank(a.u)) || (a.i - b.i)).map((x) => x.u);
    for (const u of list) { urls.push(u); meta.set(u, { src: c.src, label: c.label || '', id: c.id }); }
  }
  return { urls, src: cands[0].src, label: cands[0].label, id: cands[0].id, worker: true };
}

// «Не та песня»: запоминаем отклонённую запись для этого трека
const WKEY = 'mkw.bg.wrong';
const wrongAll = () => { try { return JSON.parse(localStorage.getItem(WKEY) || '{}'); } catch { return {}; } };
const wrongFor = (tid) => (tid && wrongAll()[tid]) || [];
export const streamInfo = (url) => meta.get(url) || null;
export function markWrong(tid, vid, url) {
  const m = meta.get(url);
  const cid = m ? m.id : url;
  if (tid) { const all = wrongAll(); all[tid] = [...new Set([...(all[tid] || []), cid])].slice(-10); try { localStorage.setItem(WKEY, JSON.stringify(all)); } catch { /* ignore */ } }
  const l = done.get(vid) || [];
  const rest = l.filter((u) => (meta.get(u) ? meta.get(u).id !== cid : u !== url));
  if (rest.length) done.set(vid, rest); else done.delete(vid);
  return rest;
}

// Список ссылок на звук (лучшая первой) или null. Повторные вызовы для одного видео не делают новых запросов.
export const streamSource = new Map(); // id видео → откуда звук (youtube / soundcloud / mirror)
export function resolveStream(vid, t, force) {
  if (!vid || (!streamsOn() && !force)) return Promise.resolve(null);
  const cached=peekStream(vid);if(cached)return Promise.resolve(cached);
  if (memo.has(vid)) return memo.get(vid);
  const isYt = /^[\w-]{11}$/.test(vid); // валидный 11-символьный YouTube ID; sc:… ищем по названию
  const orderedInv = [...INV].sort((a, b) => (b === lastOk) - (a === lastOk));
  const firstInv = orderedInv.slice(0, mirrorLimit());
  const firstPiped = leanNetworkMode() ? [] : PIPED.slice(0, 1);
  const controller = new AbortController();
  const primary = [fromWorker(isYt ? vid : '', t, controller.signal)];
  let mirrorsStarted = false;
  if (isYt) {
    primary.push(new Promise((resolve, reject) => {
      let timer = null;
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('aborted', 'AbortError'));
      };
      if (controller.signal.aborted) { onAbort(); return; }
      controller.signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        mirrorsStarted = true;
        controller.signal.removeEventListener('abort', onAbort);
        Promise.any([
          ...firstInv.map((host) => fromInvidious(host, vid, controller.signal)),
          ...firstPiped.map((host) => fromPiped(host, vid, controller.signal)),
        ]).then(resolve, reject);
      }, RECOGNIZE_URL ? mirrorDelayMs() : 0);
    }));
  }
  const p = (async () => {
    let r;
    try { r = await Promise.any(primary); }
    catch (firstError) {
      controller.abort();
      if (!isYt) throw firstError;
      const fallbackController = new AbortController();
      const invOffset = mirrorsStarted ? firstInv.length : 0;
      const pipedOffset = mirrorsStarted ? firstPiped.length : 0;
      const restInv = orderedInv.slice(invOffset, invOffset + 2);
      const restPiped = PIPED.slice(pipedOffset, pipedOffset + 1);
      try {
        r = await Promise.any([
          ...restInv.map((host) => fromInvidious(host, vid, fallbackController.signal)),
          ...restPiped.map((host) => fromPiped(host, vid, fallbackController.signal)),
        ]);
      } finally { fallbackController.abort(); }
    }
    controller.abort();
    return r;
  })().then((r) => {
    if (!r.worker) for (const u of r.urls) meta.set(u, { src: 'mirror', label: r.label || 'зеркало YouTube', id: r.id || 'yt' + vid });
    done.set(vid,r.urls);resolvedAt.set(vid,Date.now());
    streamSource.set(vid, /^https?:/.test(r.src) ? 'mirror' : r.src);
    if (r.src !== 'worker') { lastOk = r.src; try { localStorage.setItem(GKEY, r.src); } catch { /* ignore */ } }
    if(done.size>60){const oldest=done.keys().next().value;done.delete(oldest);resolvedAt.delete(oldest);}
    return r.urls;
  }).catch(() => null).finally(() => { controller.abort(); memo.delete(vid); });
  memo.set(vid, p);
  return p;
}

export function dropStream(vid, url) {
  const l = done.get(vid);
  if (!l) return;
  const rest = l.filter((u) => u !== url);
  if (rest.length) done.set(vid, rest); else done.delete(vid);
}

// Проверка «работает ли фон у меня»: что доступно с этого телефона и этой сети
export async function checkBackground(vid, t) {
  const out = [];
  const add = (ok, text) => out.push({ ok, text });
  if (!RECOGNIZE_URL) add(false, 'Сервер MKW (Worker) не указан');
  else {
    try {
      const p = await getJson(`${W()}/ping`, 7000);
      add(true, 'Сервер MKW доступен');
      add(Boolean(p && p.bg >= 3), p && p.bg >= 3 ? 'Сервер обновлён (YouTube, SoundCloud, Audius, точная сверка версии)' : 'Сервер старый: вставьте новый recognize-worker.js в Cloudflare и нажмите Deploy');
    } catch { add(false, 'Сервер MKW недоступен из этой сети (включите VPN)'); }
  }
  const t0 = performance.now();
  const urls = await Promise.race([resolveStream(vid, t, true), new Promise((r) => setTimeout(() => r(null), 20000))]);
  if (urls && urls.length) {
    const m = meta.get(urls[0]) || {};
    const names = { youtube: 'YouTube', soundcloud: 'SoundCloud', audius: 'Audius', cobalt: 'YouTube через cobalt', mirror: 'зеркало YouTube' };
    add(true, `Звук найден за ${((performance.now() - t0) / 1000).toFixed(1)} с: ${names[m.src] || 'зеркало YouTube'}${m.label && m.src !== 'youtube' ? ` · ${m.label}` : ''}`);
    const ok = await new Promise((res) => {
      const a = new Audio(); a.muted = true; a.preload = 'auto';
      const end = (v) => { clearTimeout(tm); a.src = ''; res(v); };
      const tm = setTimeout(() => end(false), 12000);
      a.addEventListener('canplay', () => end(true), { once: true });
      a.addEventListener('error', () => end(false), { once: true });
      a.src = urls[0];
    });
    add(ok, ok ? 'Телефон может играть этот звук — фон должен работать' : 'Звук нашёлся, но не открывается в этой сети (попробуйте с VPN)');
  } else add(false, 'Звук для этого трека не нашёлся ни на одном источнике');
  return out;
}

