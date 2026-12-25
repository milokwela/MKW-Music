// MKW New Year event + personal Wrapped 2026.
// Loaded beside the main bundle so the seasonal feature can ship without rewriting MKW's app core.
import { getApps, initializeApp } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js';
import { getAuth, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js';
import {
  getFirestore, collection, query, where, orderBy, limit, startAfter, getDocs,
  doc, getDoc, setDoc, serverTimestamp, getCountFromServer,
} from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js?v=0.55.1';

import { RECOGNIZE_URL } from './shazam-config.js?v=0.55.1';

const app = getApps().find((item) => item.name === '[DEFAULT]') || initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// iTunes search can be unavailable on some routes/VPNs. Reuse identical lookups,
// and retry a failed direct GET through the MKW Worker proxy (same allowlist as the player).
const nativeFetch = window.fetch.bind(window);
const mkwSearchCache = new Map();
const mkwSearchPending = new Map();
const mkwWorker = String(RECOGNIZE_URL || '').replace(/\/$/, '');
const DEVICE_OPEN = (() => {
  const nativeApp = /MKWApp\//.test(navigator.userAgent || '');
  const place = nativeApp ? 'приложение' : 'сайт';
  const key = nativeApp ? 'mkw.opens.native.v1' : 'mkw.opens.site.v1';
  try {
    const count = Math.max(0, Number(localStorage.getItem(key)) || 0) + 1;
    localStorage.setItem(key, String(count));
    return { count, place };
  } catch { return { count: null, place }; }
})();

window.fetch = async (input, init = {}) => {
  const rawUrl = typeof input === 'string' ? input : input?.url || '';
  const method = String(init.method || input?.method || 'GET').toUpperCase();
  if (method !== 'GET' || !/^https:\/\/itunes\.apple\.com\/search\?/i.test(rawUrl)) {
    return nativeFetch(input, init);
  }
  const signal = init.signal || input?.signal;
  if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
  const cached = mkwSearchCache.get(rawUrl);
  if (cached && cached.until > Date.now()) return cached.response.clone();
  if (cached) mkwSearchCache.delete(rawUrl);
  if (mkwSearchPending.has(rawUrl)) return (await mkwSearchPending.get(rawUrl)).clone();
  const task = (async () => {
    let response;
    try {
      response = await nativeFetch(input, init);
      if (!response.ok) throw new Error(`iTunes ${response.status}`);
    } catch (error) {
      if (signal?.aborted || !mkwWorker) throw error;
      response = await nativeFetch(`${mkwWorker}/proxy?u=${encodeURIComponent(rawUrl)}`, { signal });
      if (!response.ok) throw new Error(`MKW proxy ${response.status}`);
    }
    if (response.ok && !signal?.aborted) {
      mkwSearchCache.set(rawUrl, { until: Date.now() + 90000, response: response.clone() });
      if (mkwSearchCache.size > 80) mkwSearchCache.delete(mkwSearchCache.keys().next().value);
    }
    return response;
  })();
  mkwSearchPending.set(rawUrl, task);
  try { return (await task).clone(); }
  finally { mkwSearchPending.delete(rawUrl); }
};

const YEAR = 2026;
const EVENT_ID = 'mkw-future-2027';
const EVENT_START = Date.parse('2026-12-31T23:00:00Z'); // 00:00 1 Jan in Europe/Warsaw
const EVENT_END = Date.parse('2027-01-01T23:00:00Z');   // 00:00 2 Jan in Europe/Warsaw
const PASS_COLLECTION = 'futurePasses';
const TIMER_KEY = 'mkw.newyear.timer.home';
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const safeText = (v, max = 120) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
const plural = (n, one, few, many) => {
  const v = Math.abs(n) % 100, a = v % 10;
  return v > 10 && v < 20 ? many : a > 1 && a < 5 ? few : a === 1 ? one : many;
};
const isHolidayWindow = (now = new Date()) => {
  const m = now.getMonth(), d = now.getDate();
  return (m === 11 && d >= 20) || (m === 0 && d < 3);
};

function applyHolidayMode() {
  const enabled = localStorage.getItem('mkw.winter') !== '0';
  if (enabled && isHolidayWindow()) document.documentElement.dataset.newyear = '1';
  else delete document.documentElement.dataset.newyear;
}

function nextNewYearUtc() {
  // This release is the 2026 → 2027 event; don't silently turn its timer into a 2028 countdown.
  return EVENT_START;
}
function countdownParts(target) {
  const ms = Math.max(0, target - Date.now());
  const s = Math.floor(ms / 1000);
  return { days: Math.floor(s / 86400), hours: Math.floor(s % 86400 / 3600), mins: Math.floor(s % 3600 / 60), secs: s % 60 };
}
const two = (n) => String(n).padStart(2, '0');
function timerLabel(target = nextNewYearUtc()) {
  if (Date.now() >= target) return 'С Новым годом!';
  const p = countdownParts(target);
  return `${p.days} дн. ${two(p.hours)}:${two(p.mins)}:${two(p.secs)}`;
}

let signedUser = null;
let ticketState = 'unknown';
let lastTicketCheck = 0;
let homeObserver = null;

function makeHomeCard(kind, title, subtitle, actionText, action) {
  const card = el('section', `mkw-event-card mkw-event-${kind}`);
  const copy = el('div', 'mkw-event-copy');
  copy.append(el('span', 'mkw-event-kicker', kind === 'wrapped' ? 'MKW · YEAR RECAP' : 'MKW · W'));
  copy.append(el('b', 'mkw-event-title', title));
  copy.append(el('small', 'mkw-event-subtitle', subtitle));
  const btn = el('button', 'mkw-event-action', actionText);
  btn.type = 'button';
  btn.addEventListener('click', action);
  card.append(copy, btn);
  return card;
}
function makeHomeEvents() {
  // The Wrapped entry must not depend on the legacy recap card: that card is hidden
  // until enough listening history is loaded. The Wave button is always present.
  const anchor = $('#wave-btn') || $('#recap-entry') || $('#wave-moods');
  if (!anchor || !anchor.parentNode) return;
  let wrap = $('#mkw-year-events');
  if (!wrap) {
    wrap = el('div', 'mkw-year-events');
    wrap.id = 'mkw-year-events';
    anchor.insertAdjacentElement('afterend', wrap);
  } else if (wrap.previousElementSibling !== anchor) {
    anchor.insertAdjacentElement('afterend', wrap);
  }
  if (!$('#mkw-wrapped-open', wrap)) {
    const wrapped = makeHomeCard('wrapped', 'Итоги года 2026', 'Твои треки, исполнители и музыка за весь год', 'Открыть итоги', openWrapped);
    wrapped.querySelector('button').id = 'mkw-wrapped-open';
    wrap.append(wrapped);
  }
  if (!$('#mkw-future-open', wrap)) {
    const pass = makeHomeCard('future', 'Билет MKW W', passSubtitle(), 'О билете', openFuturePass);
    pass.querySelector('button').id = 'mkw-future-open';
    wrap.append(pass);
  }
  renderPassCard();
  renderPinnedTimer();
}
function passSubtitle() {
  return '??? · Скоро узнаешь, что скрывает MKW W';
}
function renderPassCard() {
  const card = $('.mkw-event-future', $('#mkw-year-events') || document);
  if (!card) return;
  const sub = $('.mkw-event-subtitle', card);
  const btn = $('button', card);
  if (sub && sub.textContent !== passSubtitle()) sub.textContent = passSubtitle();
  if (btn && btn.textContent !== 'Открыть загадку') btn.textContent = 'Открыть загадку';
}

function renderPinnedTimer() {
  const wrap = $('#mkw-year-events');
  if (!wrap) return;
  const localNow = new Date();
  if (localNow.getFullYear() === 2027 && localNow.getMonth() === 0 && localNow.getDate() >= 3) { $('#mkw-home-countdown', wrap)?.remove(); return; }
  const pinned = localStorage.getItem(TIMER_KEY) === '1';
  let card = $('#mkw-home-countdown', wrap);
  if (!pinned) { if (card) card.remove(); return; }
  if (!card) {
    card = el('section', 'mkw-event-card mkw-event-countdown');
    card.id = 'mkw-home-countdown';
    card.append(el('div', 'mkw-event-copy', 'ДО НОВОГО ГОДА'));
    const value = el('b', 'mkw-countdown-value', timerLabel());
    card.append(value);
    const open = el('button', 'mkw-event-action', 'Настроить');
    open.type = 'button'; open.addEventListener('click', openCountdown);
    card.append(open); wrap.append(card);
  }
  const value = $('.mkw-countdown-value', card);
  const nextValue = timerLabel();
  if (value && value.textContent !== nextValue) value.textContent = nextValue;
}

function mountSettings() {
  const groups = [...document.querySelectorAll('.set-group')];
  const appearance = groups.find((g) => safeText($('.set-gt', g)?.textContent).includes('Внешний вид'));
  const account = groups.find((g) => safeText($('.set-gt', g)?.textContent).includes('Аккаунт'));
  if (appearance) {
    const card = $('.set-card', appearance);
    const now = new Date();
    const timerEnded = now.getFullYear() === 2027 && now.getMonth() === 0 && now.getDate() >= 3;
    if (timerEnded) $('.mkw-newyear-setting', card)?.remove();
    else if (card && !$('.mkw-newyear-setting', card)) {
      card.append(settingRow('Обратный отсчёт до Нового года', 'Таймер на 31 декабря и запуск на главной', '◷', openCountdown, 'mkw-newyear-setting'));
    }
  }
  if (account) {
    const card = $('.set-card', account);
    if (card && !$('.mkw-wrapped-setting', card)) {
      card.append(settingRow('Итоги года MKW Wrapped 2026', 'Твои треки, исполнители и музыкальные моменты года', '✦', openWrapped, 'mkw-wrapped-setting'));
    }
    if (card && !$('.mkw-future-setting', card)) {
      card.append(settingRow('Билет MKW W', passSubtitle(), '✦', openFuturePass, 'mkw-future-setting'));
    }
  }
}
function settingRow(title, subtitle, glyph, click, cls) {
  const row = el('div', `set-row tap ${cls}`);
  const ic = el('span', 'set-ic', glyph);
  const txt = el('div', 'set-txt');
  txt.append(el('b', '', title), el('small', '', subtitle));
  const right = el('span', 'chev', '›');
  row.append(ic, txt, right);
  row.addEventListener('click', click);
  return row;
}
function openSheet(title, content) {
  const sheet = $('#sheet'), overlay = $('#sheet-overlay');
  if (!sheet || !overlay) return false;
  sheet.replaceChildren(el('div', 'sheet-handle'), el('h2', 'sheet-title', title), content);
  sheet.scrollTop = 0;
  overlay.classList.add('open');
  sheet.classList.add('open');
  return true;
}
function closeSheet() {
  $('#sheet')?.classList.remove('open');
  $('#sheet-overlay')?.classList.remove('open');
}
function openCountdown() {
  const target = nextNewYearUtc();
  const content = el('div', 'mkw-countdown-sheet');
  content.append(el('div', 'mkw-countdown-eyebrow', 'MKW · НОВЫЙ ГОД 2027'));
  const value = el('div', 'mkw-countdown-big', timerLabel(target));
  content.append(value);
  content.append(el('p', 'mkw-countdown-note', 'Таймер считает до полуночи 1 января по времени события MKW.'));
  const pinned = localStorage.getItem(TIMER_KEY) === '1';
  const pin = el('button', 'btn mkw-countdown-pin', pinned ? 'Убрать таймер с главной' : 'Показывать таймер на главной');
  pin.type = 'button';
  pin.addEventListener('click', () => {
    const next = localStorage.getItem(TIMER_KEY) !== '1';
    localStorage.setItem(TIMER_KEY, next ? '1' : '0');
    pin.textContent = next ? 'Убрать таймер с главной' : 'Показывать таймер на главной';
    renderPinnedTimer();
  });
  const close = el('button', 'btn tonal', 'Закрыть');
  close.type = 'button'; close.addEventListener('click', closeSheet);
  content.append(pin, close);
  openSheet('Обратный отсчёт', content);
  const tick = setInterval(() => {
    if (!$('#sheet')?.classList.contains('open') || !value.isConnected) { clearInterval(tick); return; }
    const p = countdownParts(target);
    value.textContent = p.days === 0 && p.hours === 0 && p.mins === 0 && p.secs === 0 ? 'С Новым годом!' : timerLabel(target);
  }, 1000);
}
function openFuturePass() {
  const content = el('div', 'mkw-future-sheet mkw-future-mystery');
  const ticket = el('div', 'mkw-future-ticket mkw-future-mystery-ticket');
  ticket.append(el('span', 'mkw-future-ticket-kicker', 'MKW · ЗАСЕКРЕЧЕНО'));
  ticket.append(el('b', 'mkw-future-ticket-name', '?'));
  ticket.append(el('span', 'mkw-future-ticket-status', '??? · СКОРО…'));
  content.append(ticket);
  content.append(el('p', 'mkw-future-description', 'Не всё должно раскрываться сразу. У MKW W есть своя тайна — и однажды ты узнаешь, что за ней скрывается.'));
  const close = el('button', 'btn tonal', 'Ждать разгадки');
  close.type = 'button'; close.addEventListener('click', closeSheet);
  content.append(close);
  openSheet('Одна маленькая загадка', content);
}

async function checkTicket(force = false) {
  if (!signedUser) return;
  if (!force && Date.now() - lastTicketCheck < 60000) return;
  lastTicketCheck = Date.now();
  const ref = doc(db, PASS_COLLECTION, signedUser.uid);
  try {
    let snap = await getDoc(ref);
    if (!snap.exists() && Date.now() >= EVENT_START && Date.now() < EVENT_END) {
      try {
        await setDoc(ref, { eventId: EVENT_ID, claimedAt: serverTimestamp() });
      } catch {
        // A second device may have claimed at the same time; read once more.
      }
      snap = await getDoc(ref);
    }
    ticketState = snap.exists() && snap.data().eventId === EVENT_ID ? 'claimed' : (Date.now() >= EVENT_END ? 'closed' : 'none');
  } catch (e) {
    console.warn('MKW W pass check', e);
    ticketState = 'unavailable';
  }
  renderPassCard();
  mountSettings();
}

async function collectYear(uid) {
  const start = new Date(YEAR, 0, 1).getTime();
  const end = Math.min(Date.now(), new Date(YEAR + 1, 0, 1).getTime());
  const col = collection(db, 'users', uid, 'history');
  const rows = [];
  let cursor = null, rounds = 0;
  while (rounds++ < 10) {
    const clauses = [where('playedAt', '>=', start), where('playedAt', '<', end), orderBy('playedAt', 'asc')];
    if (cursor) clauses.push(startAfter(cursor));
    clauses.push(limit(1000));
    const snap = await getDocs(query(col, ...clauses));
    if (snap.empty) break;
    rows.push(...snap.docs.map((d) => ({ ...d.data(), _docId: d.id })));
    cursor = snap.docs[snap.docs.length - 1];
    if (snap.size < 1000) break;
  }
  const clean = rows.filter((t) => Number.isFinite(Number(t.playedAt)) && t.title && t.artist);
  const tracks = new Map(), artists = new Map(), months = Array(12).fill(0), parts = [0, 0, 0, 0];
  for (const t of clean) {
    const key = safeText(t.artist, 120) + '|' + safeText(t.title, 160);
    const track = tracks.get(key) || { count: 0, sample: t };
    track.count += 1;
    if (!track.sample?.artwork && t.artwork) track.sample = t;
    tracks.set(key, track);
    const artistParts = safeText(t.artist, 160).split(/\s*(?:,|;| feat\.? | ft\.? | & | x )\s*/i).filter(Boolean);
    for (const a of artistParts) {
      const artist = artists.get(a) || { name: a, count: 0 };
      artist.count += 1;
      artists.set(a, artist);
    }
    const d = new Date(Number(t.playedAt));
    months[d.getMonth()] += 1;
    const h = d.getHours();
    parts[h < 6 ? 0 : h < 12 ? 1 : h < 18 ? 2 : 3] += 1;
  }
  const topTracks = [...tracks.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 5)
    .map(([key, item]) => ({
      key,
      count: item.count,
      title: safeText(item.sample?.title || key.split('|').slice(1).join('|'), 160),
      artist: safeText(item.sample?.artist || key.split('|')[0], 120),
      artwork: typeof item.sample?.artwork === 'string' ? item.sample.artwork : '',
    }));
  const topArtists = [...artists.values()].sort((a, b) => b.count - a.count).slice(0, 5);
  const topTrack = topTracks[0] || null;
  const topArtist = topArtists[0] || null;
  const monthNames = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
  const bestMonth = months.indexOf(Math.max(0, ...months));
  const partNames = ['ночью', 'утром', 'днём', 'вечером'];
  let localSeconds = 0;
  try {
    const diary = JSON.parse(localStorage.getItem('mkw.diary') || '{}');
    for (const [day, sec] of Object.entries(diary)) {
      if (day >= YEAR + '-01-01' && day <= YEAR + '-12-31') localSeconds += Math.max(0, Number(sec) || 0);
    }
  } catch { /* local listening diary is optional */ }
  return {
    year: YEAR, plays: clean.length, uniqueTracks: tracks.size, uniqueArtists: artists.size,
    topTrack, topTracks, topArtist, topArtists, months, parts,
    bestMonth: clean.length ? monthNames[bestMonth] : '—',
    bestPart: clean.length ? partNames[parts.indexOf(Math.max(...parts))] : '—',
    localSeconds, start, end,
  };
}

async function loadWrappedArtistImages(data) {
  if (!mkwWorker || !data?.topArtists?.length) return;
  await Promise.all(data.topArtists.slice(0, 5).map(async (artist) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6500);
    try {
      const response = await nativeFetch(mkwWorker + '/artist?name=' + encodeURIComponent(artist.name), { signal: controller.signal });
      if (!response.ok) return;
      const info = await response.json();
      const picture = info && (info.picture || info.picture_xl);
      if (typeof picture === 'string' && /^https?:\/\//i.test(picture)) artist.picture = picture;
    } catch { /* album art remains as a visual fallback */ }
    finally { clearTimeout(timeout); }
  }));
}

async function registrationPosition(uid) {
  try {
    const snap = await getDoc(doc(db, 'joined', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    if (Number.isInteger(data.number) && data.number > 0) {
      return { exact: true, from: data.number, to: data.number, month: data.month || '' };
    }
    const month = typeof data.month === 'string' ? data.month : '';
    if (!/^[0-9]{4}-[0-9]{2}$/.test(month)) return null;
    const col = collection(db, 'joined');
    const before = await getCountFromServer(query(col, where('month', '<', month)));
    const same = await getCountFromServer(query(col, where('month', '==', month)));
    const first = before.data().count + 1;
    const last = first + Math.max(0, same.data().count - 1);
    return { exact: first === last, from: first, to: last, month };
  } catch (e) { console.warn('MKW registration number', e); return null; }
}
function registrationLabel(r) {
  if (!r) return 'Пока нет данных';
  return r.from === r.to ? '№' + r.from : '№' + r.from + '–' + r.to;
}

function buildWrappedSlides(d) {
  const time = d.localSeconds > 0
    ? Math.floor(d.localSeconds / 3600) + ' ч ' + Math.floor(d.localSeconds % 3600 / 60) + ' мин'
    : 'пока нет данных';
  const topTrack = d.topTrack, topArtist = d.topArtist;
  const monthLabels = ['ЯНВ', 'ФЕВ', 'МАР', 'АПР', 'МАЙ', 'ИЮН', 'ИЮЛ', 'АВГ', 'СЕН', 'ОКТ', 'НОЯ', 'ДЕК'];
  const openCount = d.opens == null ? '—' : d.opens.toLocaleString('ru-RU');
  const reg = d.registration;
  const regNote = !reg ? 'Порядковый номер пока не найден в истории регистрации.' : reg.exact
    ? 'Ты зарегистрировался в MKW под этим номером.'
    : 'Для старых аккаунтов сохранился только месяц регистрации, поэтому показан диапазон.';
  return [
    { type: 'intro', images: (d.topTracks || []).map((t) => t.artwork).filter((u) => typeof u === 'string' && /^https?:\\/\\//i.test(u)).slice(0, 4),
      eyebrow: 'MKW MUSIC · 2026', title: 'Твой год звучал вот так', value: d.plays.toLocaleString('ru-RU'),
      caption: plural(d.plays, 'включение', 'включения', 'включений') + ' в истории MKW' },
    { type: 'track', image: topTrack && topTrack.artwork, eyebrow: 'ТВОЙ ТРЕК ГОДА',
      title: 'К этой песне ты возвращался чаще всего', value: topTrack ? topTrack.title : 'Пока без лидера',
      caption: topTrack ? topTrack.artist + ' · ' + topTrack.count + ' ' + plural(topTrack.count, 'раз', 'раза', 'раз') : 'В истории пока мало данных' },
    { type: 'artist', image: (topArtist && topArtist.picture) || (topTrack && topTrack.artwork), imageShape: 'circle',
      eyebrow: 'ТВОЙ ИСПОЛНИТЕЛЬ', title: 'Чаще всего звучал', value: topArtist ? topArtist.name : 'Пока без лидера',
      caption: topArtist ? topArtist.count + ' ' + plural(topArtist.count, 'включение', 'включения', 'включений') : 'В истории пока мало данных' },
    { type: 'tracks', eyebrow: 'ТВОЙ ПЛЕЙЛИСТ', title: 'Пять треков, которые ты выбирал чаще',
      value: (d.topTracks || []).length + ' любимых', caption: 'Твой личный топ по истории прослушиваний', tracks: d.topTracks || [] },
    { type: 'months', eyebrow: 'МУЗЫКАЛЬНЫЙ ГОД', title: 'Как звучали твои месяцы',
      value: d.plays.toLocaleString('ru-RU'), caption: 'Больше всего музыки — в ' + d.bestMonth + '.',
      chart: d.months || Array(12).fill(0), monthLabels },
    { type: 'discovery', images: (d.topArtists || []).slice(0, 3).map((a) => a.picture || (topTrack && topTrack.artwork)).filter(Boolean),
      eyebrow: 'ТВОИ ОТКРЫТИЯ', title: 'Сколько разной музыки было рядом', value: d.uniqueArtists.toLocaleString('ru-RU'),
      caption: plural(d.uniqueArtists, 'исполнитель', 'исполнителя', 'исполнителей') + ' и ' + d.uniqueTracks + ' разных треков в твоей истории.' },
    { type: 'opens', eyebrow: 'ТВОЙ MKW', title: 'Сколько раз ты открывал MKW', value: openCount,
      caption: d.opens == null ? 'Счётчик открытий недоступен на этом устройстве.' : 'Ты открывал ' + d.openPlace + ' MKW Music ' + plural(d.opens, 'раз', 'раза', 'раз') + '. Счётчик работает с этого обновления на текущем устройстве.' },
    { type: 'registration', eyebrow: 'ТВОЁ МЕСТО В ИСТОРИИ', title: 'Когда-то ты впервые открыл для себя MKW',
      value: registrationLabel(reg), caption: regNote + ' MKW появилась в октябре 2026 года.' },
    { type: 'final', images: (d.topTracks || []).slice(0, 3).map((t) => t.artwork).filter(Boolean),
      eyebrow: 'MKW · WRAPPED 2026', title: 'Спасибо, что был частью истории MKW Music',
      value: 'До новых музыкальных открытий', caption: 'Впереди ещё много музыки. Увидимся в MKW Music!' },
  ];
}

let storyTimer = 0, storyIndex = 0, currentSlides = [], storyRoot = null;
function closeWrapped() {
  clearInterval(storyTimer); storyTimer = 0;
  storyRoot?.remove(); storyRoot = null;
  document.removeEventListener('keydown', onStoryKey);
}
function onStoryKey(e) {
  if (e.key === 'Escape') closeWrapped();
  if (e.key === 'ArrowRight') showSlide(storyIndex + 1);
  if (e.key === 'ArrowLeft') showSlide(storyIndex - 1);
}
function openWrapped() {
  if (!signedUser) { toast('Войди в аккаунт, чтобы открыть персональные итоги'); return; }
  closeWrapped();
  storyRoot = el('div', 'mkw-wrapped-overlay');
  storyRoot.setAttribute('role', 'dialog');
  storyRoot.setAttribute('aria-modal', 'true');
  storyRoot.append(el('div', 'mkw-wrapped-loading', 'Собираем твой 2026 из истории MKW…'));
  const close = el('button', 'mkw-wrapped-close', '×');
  close.type = 'button'; close.addEventListener('click', closeWrapped);
  storyRoot.append(close);
  document.body.append(storyRoot);
  (async () => {
    try {
      const data = await collectYear(signedUser.uid);
      data.opens = DEVICE_OPEN.count;
      data.openPlace = DEVICE_OPEN.place;
      data.registration = await registrationPosition(signedUser.uid);
      await loadWrappedArtistImages(data);
      currentSlides = buildWrappedSlides(data);
      storyRoot.querySelector('.mkw-wrapped-loading')?.remove();
      const stage = el('div', 'mkw-wrapped-stage');
      const bars = el('div', 'mkw-wrapped-bars');
      currentSlides.forEach(() => bars.append(el('i')));
      storyRoot.append(bars, stage);
      let swipeX = 0;
      stage.addEventListener('pointerdown', (e) => { swipeX = e.clientX; });
      stage.addEventListener('pointerup', (e) => { const dx = e.clientX - swipeX; if (dx < -55) showSlide(storyIndex + 1); else if (dx > 55) showSlide(storyIndex - 1); });
      const controls = el('div', 'mkw-wrapped-controls');
      const prev = el('button', 'mkw-wrapped-control', '‹');
      const next = el('button', 'mkw-wrapped-control', '›');
      prev.type = next.type = 'button';
      prev.addEventListener('click', () => showSlide(storyIndex - 1));
      next.addEventListener('click', () => showSlide(storyIndex + 1));
      controls.append(prev, next);
      storyRoot.append(controls);
      const share = el('button', 'mkw-wrapped-share', 'Создать ссылку и поделиться');
      share.type = 'button'; share.hidden = true;
      share.addEventListener('click', () => shareWrapped(data));
      storyRoot.append(share);
      document.addEventListener('keydown', onStoryKey);
      storyRoot.addEventListener('click', (e) => {
        if (e.target === storyRoot) closeWrapped();
      });
      storyIndex = 0;
      showSlide(0);
      requestAnimationFrame(() => storyRoot && storyRoot.classList.add('is-visible'));
    } catch (e) {
      console.error('MKW Wrapped', e);
      storyRoot.querySelector('.mkw-wrapped-loading').textContent = 'Не удалось загрузить историю. Проверь подключение и попробуй ещё раз.';
    }
  })();
}
// The static home-page button calls this even before the mount observer runs.
window.MKWOpenWrapped = openWrapped;

function showSlide(index) {
  if (!storyRoot || !currentSlides.length) return;
  if (index >= currentSlides.length) index = 0;
  if (index < 0) index = currentSlides.length - 1;
  const direction = index >= storyIndex ? 'next' : 'prev';
  storyIndex = index;
  const stage = $('.mkw-wrapped-stage', storyRoot);
  if (!stage) return;
  const s = currentSlides[index];
  const content = [];
  const validImage = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
  const images = (s.images || []).filter(validImage).slice(0, 4);
  if (images.length) {
    const row = el('div', 'mkw-wrapped-art-row');
    images.forEach((src) => {
      const image = el('img', 'mkw-wrapped-art-tile');
      image.src = src; image.alt = ''; image.loading = 'eager'; image.referrerPolicy = 'no-referrer';
      row.append(image);
    });
    content.push(row);
  } else if (validImage(s.image)) {
    const image = el('img', 'mkw-wrapped-art' + (s.imageShape === 'circle' ? ' circle' : ''));
    image.src = s.image; image.alt = ''; image.loading = 'eager'; image.referrerPolicy = 'no-referrer';
    content.push(image);
  }
  content.push(el('div', 'mkw-wrapped-eyebrow', s.eyebrow), el('div', 'mkw-wrapped-title', s.title),
    el('div', 'mkw-wrapped-value', s.value), el('div', 'mkw-wrapped-caption', s.caption));
  if (Array.isArray(s.tracks) && s.tracks.length) {
    const list = el('div', 'mkw-wrapped-track-list');
    s.tracks.forEach((track, rank) => {
      const row = el('div', 'mkw-wrapped-track-row');
      if (validImage(track.artwork)) {
        const image = el('img', 'mkw-wrapped-track-cover'); image.src = track.artwork; image.alt = ''; image.loading = 'eager'; row.append(image);
      } else row.append(el('span', 'mkw-wrapped-track-rank', String(rank + 1)));
      const meta = el('span', 'mkw-wrapped-track-meta');
      meta.append(el('b', '', track.title), el('small', '', track.artist));
      row.append(meta, el('b', 'mkw-wrapped-track-count', track.count + '×')); list.append(row);
    });
    content.push(list);
  }
  if (Array.isArray(s.chart)) {
    const chart = el('div', 'mkw-wrapped-month-chart');
    const max = Math.max(1, ...s.chart);
    s.chart.forEach((count, i) => {
      const item = el('div', 'mkw-wrapped-month-item');
      const bar = el('i', 'mkw-wrapped-month-bar');
      bar.style.height = Math.max(5, Math.round((count / max) * 100)) + '%';
      item.append(bar, el('small', '', s.monthLabels && s.monthLabels[i] ? s.monthLabels[i] : '')); chart.append(item);
    });
    content.push(chart);
  }
  content.push(el('div', 'mkw-wrapped-brand', 'MKW ✦ 2026'));
  stage.dataset.kind = s.type || '';
  stage.dataset.direction = direction;
  stage.classList.remove('is-entering');
  stage.replaceChildren(...content);
  void stage.offsetWidth;
  stage.classList.add('is-entering');
  const share = $('.mkw-wrapped-share', storyRoot);
  if (share) share.hidden = index !== currentSlides.length - 1;
  [...$('.mkw-wrapped-bars', storyRoot).children].forEach((b, i) => {
    b.classList.toggle('done', i < index); b.classList.toggle('active', i === index);
  });
  clearTimeout(storyTimer);
  if (storyIndex < currentSlides.length - 1) storyTimer = setTimeout(() => showSlide(storyIndex + 1), 8000);
}

function loadWrappedCanvasImage(src) {
  return new Promise((resolve) => {
    if (typeof src !== 'string' || !/^https?:\/\//i.test(src)) { resolve(null); return; }
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
    setTimeout(() => resolve(null), 5000);
  });
}

function blobDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Не удалось подготовить изображение'));
    reader.readAsDataURL(blob);
  });
}
function newWrappedShareId() {
  const bytes = new Uint8Array(16);
  if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
function showWrappedShareResult(shareUrl, dataUrl, blob) {
  const panel = el('div', 'mkw-wrapped-share-result');
  panel.append(el('div', 'mkw-wrapped-share-kicker', 'MKW · ТВОИ ИТОГИ ГОТОВЫ'));
  panel.append(el('h2', '', shareUrl ? 'Ссылка создана' : 'Фото готово'));
  const preview = el('img', 'mkw-wrapped-share-preview'); preview.src = dataUrl; preview.alt = 'Общая карточка MKW Wrapped'; panel.append(preview);
  if (shareUrl) {
    const input = el('input', 'mkw-wrapped-share-link'); input.type = 'url'; input.readOnly = true; input.value = shareUrl; panel.append(input);
    const actions = el('div', 'mkw-wrapped-share-actions');
    const copy = el('button', 'btn tonal', 'Скопировать ссылку');
    copy.type = 'button'; copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(shareUrl); toast('Ссылка скопирована'); }
      catch { input.focus(); input.select(); try { document.execCommand('copy'); toast('Ссылка скопирована'); } catch { toast('Выдели и скопируй ссылку'); } }
    });
    const send = el('button', 'btn', 'Отправить ссылку');
    send.type = 'button'; send.addEventListener('click', async () => {
      try {
        if (navigator.share) await navigator.share({ title: 'MKW Wrapped 2026', text: 'Мои музыкальные итоги в MKW Music', url: shareUrl });
        else { await navigator.clipboard.writeText(shareUrl); toast('Ссылка скопирована'); }
      } catch (e) { if (e && e.name !== 'AbortError') toast('Скопируй ссылку из поля выше'); }
    });
    actions.append(copy, send); panel.append(actions);
    const open = el('a', 'mkw-wrapped-open-link', 'Открыть публичную страницу'); open.href = shareUrl; open.target = '_blank'; open.rel = 'noopener'; panel.append(open);
  } else panel.append(el('p', 'mkw-wrapped-share-note', 'Ссылку не удалось создать. Фото всё равно можно сохранить.'));
  const save = el('button', 'btn mkw-wrapped-save-photo', 'Сохранить общее фото');
  save.type = 'button'; save.addEventListener('click', () => {
    const url = URL.createObjectURL(blob); const a = el('a'); a.href = url; a.download = 'MKW-Wrapped-2026.jpg'; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
  panel.append(save);
  const close = el('button', 'mkw-wrapped-share-close', 'Готово'); close.type = 'button'; close.addEventListener('click', () => panel.remove()); panel.append(close);
  storyRoot.append(panel);
}
async function shareWrapped(d) {
  const canvas = document.createElement('canvas'); canvas.width = 1080; canvas.height = 1920;
  const ctx = canvas.getContext('2d'); if (!ctx) return;
  const cs = getComputedStyle(document.documentElement);
  const hueMatch = /hsl\(\s*([\d.]+)/i.exec(cs.getPropertyValue('--primary'));
  const hue = hueMatch ? Number(hueMatch[1]) : 330;
  const bg = ctx.createLinearGradient(0, 0, 1080, 1920);
  bg.addColorStop(0, 'hsl(' + hue + ' 24% 17%)'); bg.addColorStop(.58, 'hsl(' + hue + ' 23% 10%)'); bg.addColorStop(1, '#100b10');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 1080, 1920);
  const glow = ctx.createRadialGradient(540, 460, 40, 540, 460, 760);
  glow.addColorStop(0, 'hsla(' + hue + ', 90%, 68%, .33)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, 1080, 1920);
  ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
  ctx.font = '900 82px system-ui'; ctx.fillText('MKW', 540, 160);
  ctx.font = '700 52px system-ui'; ctx.fillText('WRAPPED 2026', 540, 250);
  const cover = await loadWrappedCanvasImage((d.topTrack && d.topTrack.artwork) || (d.topArtist && d.topArtist.picture));
  if (cover) { ctx.save(); ctx.beginPath(); ctx.roundRect(365, 290, 350, 350, 36); ctx.clip(); ctx.drawImage(cover, 365, 290, 350, 350); ctx.restore(); }
  const reg = d.registration;
  const regLabel = reg ? (reg.from === reg.to ? '№' + reg.from : '№' + reg.from + '–' + reg.to) : '—';
  const rows = [
    ['Включений', String(d.plays)],
    ['Разных треков', String(d.uniqueTracks)],
    ['Исполнителей', String(d.uniqueArtists)],
    ['Главный исполнитель', (d.topArtist && d.topArtist.name) || '—'],
    ['Трек года', (d.topTrack && d.topTrack.title) || '—'],
    ['Открытий ' + d.openPlace, d.opens == null ? '—' : String(d.opens)],
    ['Место регистрации', regLabel],
    ['Время на устройстве', d.localSeconds ? Math.floor(d.localSeconds / 3600) + ' ч' : 'нет данных'],
  ];
  rows.forEach(([label, val], i) => {
    const y = 710 + i * 128;
    ctx.fillStyle = 'rgba(255,255,255,.085)'; ctx.beginPath(); ctx.roundRect(110, y - 64, 860, 104, 26); ctx.fill();
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(255,255,255,.62)'; ctx.font = '500 30px system-ui'; ctx.fillText(label, 158, y - 8);
    ctx.textAlign = 'right'; ctx.fillStyle = '#fff'; ctx.font = '800 34px system-ui'; ctx.fillText(String(val).slice(0, 28), 920, y + 28);
  });
  ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.font = '700 34px system-ui'; ctx.fillText('Спасибо, что был частью MKW Music', 540, 1790);
  ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.font = '500 28px system-ui'; ctx.fillText('mkwmusic.ru', 540, 1840);
  let blob = null;
  for (const quality of [.86, .78, .70, .62]) {
    blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= 570000) break;
  }
  if (!blob) { toast('Не получилось подготовить фото'); return; }
  const dataUrl = await blobDataUrl(blob);
  let shareUrl = '';
  try {
    const id = newWrappedShareId();
    await setDoc(doc(db, 'wrappedShares', id), { uid: signedUser.uid, image: dataUrl, year: YEAR, createdAt: serverTimestamp() });
    shareUrl = location.origin + location.pathname + '?wrapped=' + id;
  } catch (e) { console.warn('MKW Wrapped share', e); }
  showWrappedShareResult(shareUrl, dataUrl, blob);
}

async function showSharedWrappedFromUrl() {
  const id = new URLSearchParams(location.search).get('wrapped');
  if (!id || !/^[a-f0-9]{32}$/.test(id)) return;
  const root = el('div', 'mkw-wrapped-public-overlay');
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true');
  root.append(el('div', 'mkw-wrapped-loading', 'Открываем общие итоги MKW…'));
  document.body.append(root);
  try {
    const snap = await getDoc(doc(db, 'wrappedShares', id));
    if (!snap.exists() || typeof snap.data().image !== 'string') throw new Error('share not found');
    const dataUrl = snap.data().image;
    root.replaceChildren();
    const card = el('section', 'mkw-wrapped-public-card');
    card.append(el('div', 'mkw-wrapped-share-kicker', 'MKW MUSIC · WRAPPED 2026'));
    card.append(el('h1', '', 'Музыкальные итоги года'));
    const image = el('img', 'mkw-wrapped-public-image'); image.src = dataUrl; image.alt = 'Общие итоги MKW Wrapped 2026';
    card.append(image);
    const save = el('a', 'btn mkw-wrapped-public-save', 'Сохранить фото'); save.href = dataUrl; save.download = 'MKW-Wrapped-2026.jpg'; card.append(save);
    const share = el('button', 'btn tonal', 'Поделиться ссылкой'); share.type = 'button';
    share.addEventListener('click', async () => {
      try {
        if (navigator.share) await navigator.share({ title: 'MKW Wrapped 2026', text: 'Музыкальные итоги года в MKW Music', url: location.href });
        else { await navigator.clipboard.writeText(location.href); toast('Ссылка скопирована'); }
      } catch (e) { if (e && e.name !== 'AbortError') toast('Не удалось поделиться ссылкой'); }
    });
    card.append(share);
    const home = el('a', 'mkw-wrapped-public-home', 'Открыть MKW Music'); home.href = location.origin + location.pathname; card.append(home);
    root.append(card); root.classList.add('is-visible');
  } catch (e) {
    console.warn('MKW shared Wrapped', e);
    root.replaceChildren(el('div', 'mkw-wrapped-loading', 'Эта ссылка не найдена или больше недоступна.'),
      Object.assign(el('a', 'mkw-wrapped-public-home', 'Открыть MKW Music'), { href: location.origin + location.pathname }));
    root.classList.add('is-visible');
  }
}

function checkAndMount() {
  applyHolidayMode();
  makeHomeEvents();
  if (signedUser) mountSettings();
}
// The entry exists in the HTML even if authentication/module callbacks are delayed.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', checkAndMount, { once: true });
} else {
  checkAndMount();
}
let mountCheckQueued = false;
const MOUNT_TARGETS = '#recap-entry, #wave-moods, #wave-btn, .set-group, .set-card';

function hasMountTarget(node) {
  if (!(node instanceof Element)) return false;
  return node.matches(MOUNT_TARGETS) || !!node.querySelector(MOUNT_TARGETS);
}

function scheduleMountCheck() {
  if (mountCheckQueued) return;
  mountCheckQueued = true;
  requestAnimationFrame(() => {
    mountCheckQueued = false;
    checkAndMount();
  });
}

function observeApp() {
  if (homeObserver || !document.body) return;
  homeObserver = new MutationObserver((records) => {
    const relevant = records.some((record) => {
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      // Ignore our own cards and their text updates. This breaks the observer -> render -> observer loop.
      if (target?.closest?.('#mkw-year-events, .mkw-newyear-setting, .mkw-future-setting, #mkw-home-countdown')) return false;
      return [...record.addedNodes, ...record.removedNodes].some(hasMountTarget);
    });
    if (relevant) scheduleMountCheck();
  });
  homeObserver.observe(document.body, { childList: true, subtree: true });
}
showSharedWrappedFromUrl();

onAuthStateChanged(auth, async (user) => {
  signedUser = user || null;
  checkAndMount();
  if (signedUser) await checkTicket(true);
  observeApp();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { applyHolidayMode(); checkTicket(); checkAndMount(); }
});
window.addEventListener('focus', () => { applyHolidayMode(); checkTicket(); checkAndMount(); });
setInterval(() => {
  applyHolidayMode();
  renderPinnedTimer();
  if (signedUser && Date.now() >= EVENT_START && Date.now() < EVENT_END) checkTicket();
}, 30000);
applyHolidayMode();
