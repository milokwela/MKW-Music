// Текст песни: синхронный (LRCLIB), слова заливаются цветом акцента, соседние строки размыты. Работает и в «Волне».
// Если синхронного текста нет, берётся обычный (lyrics.ovh): строки идут равномерно по длине трека (приблизительно).
import { safeUrl } from './utils.js';
import { $, h, toast } from './ui.js';
import * as player from './player.js';
import { inBg, quality } from './quality.js';
import { RECOGNIZE_URL } from './shazam-config.js';
import { parseNeteaseYrc, estimateWordTimes, scaleTimedLyrics, wordProgress } from './lyrics-timing.js';
// 0.56.13: preserve the original per-character karaoke fill using word timestamps.

const API = 'https://lrclib.net/api';
const MKEY = 'mkw.lyrics.mode';
const cache = new Map();
let preT = 0;
let open = false, lines = [], rawPlain = '', approx = false, wordApprox = false, source = '', active = -2, token = 0, raf = 0, userScrollUntil = 0;
// для какого трека текст уже собран: повторное открытие показывает готовое, без поиска и пересборки строк
let shownFor = '';
let mode = (() => { try { return localStorage.getItem(MKEY) === 'static' ? 'static' : 'sync'; } catch { return 'sync'; } })();

const clean = (s) => String(s || '').replace(/\s*[(\[][^)\]]*(feat|ft\.|remaster|live|version|prod|из|from|official|video|audio|lyric)[^)\]]*[)\]]/gi, '').replace(/\s*[-–—]\s*(remaster(ed)?|single|radio edit|official.*)$/i, '').trim();
// «голое» название: без скобок и хвостов вроде «- Slowed», «(Remix)», «sped up»
const bare = (s) => String(s || '').replace(/\s*[(\[][^)\]]*[)\]]/g, '').replace(/\s*[-–—|]\s*(slowed|sped|speed|remix|reverb|nightcore|bass|ремикс|instrumental|cover|кавер|mood|edit|mix|version|official).*$/i, '').replace(/\s+(slowed|sped up|speed up)(\s*\+\s*reverb)?$/i, '').trim();
const firstArtist = (s) => String(s || '').split(/,|&|\+| feat\.? | ft\.? | x | и | with /i)[0].trim();
const TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const translit = (s) => String(s || '').toLowerCase().replace(/[а-яё]/g, (c) => TR[c] ?? c);
const norm = (s) => translit(s).replace(/[^a-z0-9]+/g, '');
const VARIANT = /slow|sped|speed|nightcore|ускор|замедл|daycore/i;
const isInstrumental = (t) => /instrumental|инструментал|минус|karaoke|караоке/i.test(`${t.title} ${t.album || ''}`);

// насколько найденный текст похож на нашу песню
function score(x, title, artist, dur) {
  const tn = norm(bare(x.trackName || x.name || '')), want = norm(bare(title));
  const an = norm(x.artistName || ''), wa = norm(firstArtist(artist));
  const tOk = tn && want && (tn === want || tn.includes(want) || want.includes(tn));
  const aOk = an && wa && (an.includes(wa) || wa.includes(an));
  if (!tOk) return -1;
  let sc = (x.syncedLyrics ? 3 : 0) + (aOk ? 4 : 0) + (tn === want ? 1 : 0);
  if (dur > 0 && x.duration) { const d = Math.abs(x.duration - dur); sc += d < 4 ? 2 : d < 12 ? 1 : -2; }
  return aOk || (dur > 0 && x.duration && Math.abs(x.duration - dur) < 3) ? sc : -1;
}

function parseLrc(text) {
  const out = [];
  for (const raw of text.split('\n')) {
    const m = raw.match(/^((?:\[\d+:\d+(?:\.\d+)?\])+)\s*(.*)$/);
    if (!m) continue;
    for (const tm of m[1].matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)) out.push({ t: Number(tm[1]) * 60 + Number(tm[2]), text: m[2] });
  }
  return out.sort((a, b) => a.t - b.t);
}

async function getJson(url) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 9000);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) return null; return await r.json(); } catch { return null; } finally { clearTimeout(to); }
}

// точное совпадение (быстрый запрос): оба варианта названия спрашиваем сразу, а не по очереди
async function lrclibGet(track, dur) {
  const T = clean(track.title), B = bare(track.title), A = firstArtist(track.artist);
  const gets = [[T, A]];
  if (B && B !== T) gets.push([B, A]);
  const out = await Promise.all(gets.map(([t, a]) => {
    const q = new URLSearchParams({ track_name: t, artist_name: a });
    if (dur > 0) q.set('duration', String(Math.round(dur)));
    return getJson(`${API}/get?${q}`);
  }));
  return out.find((r) => r && r.syncedLyrics) || out.find((r) => r && r.plainLyrics) || null;
}
// поиск по названию: все варианты запроса одновременно, берём самый похожий
async function lrclibSearch(track, dur) {
  const T = clean(track.title), B = bare(track.title), A = firstArtist(track.artist);
  const tries = [{ track_name: B || T, artist_name: A }, { q: `${A} ${B || T}` }, { q: `${translit(A)} ${translit(B || T)}` }, { track_name: B || T }];
  const seen = new Set();
  const lists = await Promise.all(tries.filter((p) => { const k = JSON.stringify(p); if (seen.has(k)) return false; seen.add(k); return true; }).map((p) => getJson(`${API}/search?${new URLSearchParams(p)}`)));
  let best = null, bs = -1;
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const x of list) { if (!x.syncedLyrics && !x.plainLyrics) continue; const sc = score(x, track.title, track.artist, dur); if (sc > bs) { bs = sc; best = x; } }
  }
  return best;
}

// Запасные источники через ваш Cloudflare Worker (NetEase с таймингами, Genius без таймингов)
async function viaWorker(track, dur) {
  if (!RECOGNIZE_URL) return null;
  const q = new URLSearchParams({ artist: firstArtist(track.artist), title: bare(track.title) || clean(track.title) });
  if (dur > 0) q.set('dur', String(Math.round(dur)));
  return getJson(`${RECOGNIZE_URL.replace(/\/$/, '')}/lyrics?${q}`);
}

// один поиск на трек: повторные вызовы (предзагрузка + открытие текста) ждут тот же ответ
const inflight = new Map();
function load(track, dur) {
  const key = track.id;
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  if (inflight.has(key)) return inflight.get(key);
  const p = loadNow(track, dur).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
async function loadNow(track, dur) {
  const key = track.id;
  let val = null;
  // Ищем пословные тайминги NetEase параллельно с обычными текстами.
  const wP = viaWorker(track, dur);
  let res = await lrclibGet(track, dur);
  const asVal = (r) => ({ synced: parseLrc(r.syncedLyrics), plain: r.plainLyrics || '', src: 'LRCLIB', dur: Number(r.duration) || 0 });
  let plainFallback = res && res.plainLyrics ? { plain: res.plainLyrics, approx: true, src: 'LRCLIB' } : null;
  const searchP = res && res.syncedLyrics ? null : lrclibSearch(track, dur);

  // Если LRCLIB уже вернул строки, даём Worker короткое окно на более точные word-level метки.
  // Если синхронных строк нет — ждём Worker полностью, как и раньше.
  const w = res && res.syncedLyrics
    ? await Promise.race([wP, new Promise((resolve) => setTimeout(() => resolve(null), 5000))])
    : await wP;

  if (w && w.wordSynced) {
    const wordLines = parseNeteaseYrc(w.wordSynced);
    if (wordLines.length) {
      val = {
        synced: wordLines,
        plain: w.plain || wordLines.map((line) => line.text).join('\n'),
        src: 'NetEase · по словам',
        dur: Number(w.dur) || 0
      };
    }
  }
  if (!val && res && res.syncedLyrics) val = asVal(res);
  if (!val && w && w.synced) val = { synced: parseLrc(w.synced), plain: w.plain || '', src: w.source || 'MKW', dur: Number(w.dur) || 0 };
  if (!val && searchP) {
    res = await searchP;
    if (res && res.syncedLyrics) val = asVal(res);
    else if (res && res.plainLyrics && !plainFallback) plainFallback = { plain: res.plainLyrics, approx: true, src: 'LRCLIB' };
    if (!val && w && w.plain && !plainFallback) plainFallback = { plain: w.plain, approx: true, src: w.source || 'MKW' };
  }
  if (!val && !plainFallback) {
    const A = firstArtist(track.artist), T = bare(track.title) || clean(track.title);
    const ov = await getJson(`https://api.lyrics.ovh/v1/${encodeURIComponent(A)}/${encodeURIComponent(T)}`);
    if (ov && ov.lyrics) plainFallback = { plain: String(ov.lyrics).replace(/\r/g, ''), approx: true, src: 'lyrics.ovh' };
  }
  if (!val) val = plainFallback;
  if (!val && isInstrumental(track)) val = { instrumental: true };
  if (val && val.synced && !val.synced.some((line) => line.text.trim())) val = null;
  cache.set(key, val);
  return val;
}

const box = () => $('#fp-lyrics .ly-scroll');
const tools = () => $('#fp-lyrics .ly-tools');

function message(txt) {
  lines = []; rawPlain = ''; active = -2;
  box().replaceChildren(h('div', { class: 'ly-msg', text: txt }));
  tools().hidden = true;
}

function wordsOf(text) { return String(text || '♪').split(/\s+/).filter(Boolean); }

// Для LRC сохраняем обычные слова строки, но не назначаем им вымышленные времена.
// Пословная подсветка включается только при реальных отметках word-level YRC.
function renderWords(line) {
  return Array.isArray(line.words) && line.words.length
    ? line.words
    : wordsOf(line.text).map((text) => ({ text }));
}

function wordSeparator(left, right) {
  const leftChars = Array.from(String(left || '').trim());
  const rightChars = Array.from(String(right || '').trim());
  const a = leftChars[leftChars.length - 1] || '';
  const b = rightChars[0] || '';
  if (!a || !b || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(a + b)) return '';
  if (/[.,!?;:…]$/.test(a) && /[\p{L}\p{N}]/u.test(b)) return ' ';
  if (/[([{«“]$/.test(a) || /^[,.;:!?…%)\]}»”]/.test(b)) return '';
  if (!/[\p{L}\p{N}]/u.test(a) || !/[\p{L}\p{N}]/u.test(b)) return '';
  return ' ';
}

function makeWordElement(word) {
  const el = h('span', { class: 'w' });
  const letters = Array.from(String(word.text || '').trim());
  for (const letter of letters) el.appendChild(h('span', { class: 'ly-char todo', text: letter }));
  return el;
}

function paintTools() {
  const t = tools();
  t.hidden = !(lines.length && rawPlain) && !lines.length;
  for (const b of t.querySelectorAll('button')) b.classList.toggle('on', b.dataset.m === mode);
  // кнопка «Текстом» нужна, только если есть что показать
  t.hidden = !lines.length && !rawPlain;
}

function renderBody() {
  const sc = box(); active = -2;
  const preview = player.st.mode === 'preview' && !player.st.full;
  if (mode === 'static' || !lines.length || preview) {
    const txt = rawPlain || lines.map((l) => l.text).join('\n');
    $('#fp-lyrics').classList.add('ly-static');
    sc.replaceChildren(
      ...(preview && lines.length ? [h('div', { class: 'ly-msg small', text: 'Сейчас играет 30-секундный фрагмент, поэтому текст показан целиком' })] : []),
      ...txt.split('\n').map((t) => h('div', { class: 'ly-line static', text: t || ' ' })));
    sc.scrollTop = 0;
  } else {
    $('#fp-lyrics').classList.remove('ly-static');
    sc.replaceChildren(...lines.map((l, i) => {
      const words = renderWords(l);
      const children = [];
      words.forEach((word, wi) => {
        children.push(makeWordElement(word));
        const gap = words[wi + 1] ? wordSeparator(word.text, words[wi + 1].text) : '';
        if (gap) children.push(gap);
      });
      return h('div', {
        class: 'ly-line',
        'data-i': String(i),
        onclick: () => player.seek(Math.max(0, l.t + curOffset()))
      }, ...children);
    }));
    if (approx) sc.appendChild(h('div', { class: 'ly-msg small', text: 'Тайминги приблизительные' }));
    else if (wordApprox) sc.appendChild(h('div', { class: 'ly-msg small ly-word-note', text: 'Пословная подсветка рассчитана по строковым таймингам' }));
    if (source) sc.appendChild(h('div', { class: 'ly-src', text: `Текст: ${source}` }));
  }
  paintTools();
  paintOffset();
  $('#fp-lyrics').classList.toggle('ly-synced', mode === 'sync' && lines.length > 0 && !preview);
}

function render(data) {
  if (!data) { message('Текст для этой песни пока не нашёлся. Мы ищем в LRCLIB, NetEase, Genius и lyrics.ovh'); return; }
  if (data.instrumental) { message('Похоже, это инструментал: слов нет ♪'); return; }
  approx = false; wordApprox = false; lines = []; rawPlain = ''; source = data.src || '';
  if (data.synced && data.synced.length) {
    lines = data.synced; rawPlain = data.plain || '';
    // «slowed / sped up»: текст от оригинала растягиваем или сжимаем под длину этой версии
    const cur = player.queue.current, D = player.st.duration;
    if (cur && data.dur > 0 && D > 0 && VARIANT.test(cur.title) && Math.abs(D / data.dur - 1) > 0.03) {
      const k = D / data.dur;
      lines = scaleTimedLyrics(lines, k);
    }
  }
  else if (data.approx && player.st.duration > 20) {
    // строки без таймингов: раскладываем по длине трека пропорционально длине строки
    const rows = String(data.plain).split('\n').map((s) => s.trim()).filter((s) => s && !/^\[.*\]$/.test(s));
    const start = Math.min(12, player.st.duration * .06), span = Math.max(10, player.st.duration - start - 10);
    const wts = rows.map((r) => 6 + r.length), sum = wts.reduce((x, y) => x + y, 0) || 1;
    let acc = start;
    lines = rows.map((text, n) => { const l = { t: acc, text }; acc += (wts[n] / sum) * span; return l; });
    rawPlain = String(data.plain); approx = true;
  } else { rawPlain = String(data.plain || ''); }
  if (lines.length) {
    const before = lines;
    lines = estimateWordTimes(lines, Number(data.dur) || Number(player.st.duration) || 0);
    wordApprox = lines.some((line, index) => line.wordTiming === 'estimated' || (!before[index]?.words?.length && line.words?.length));
  }
  renderBody();
}

async function refresh() {
  const t = player.queue.current;
  if (!open) return;
  const my = ++token;
  if (!t) { message('Включите песню, чтобы увидеть текст'); shownFor = ''; return; }
  if (shownFor === t.id) { active = -2; return; } // этот трек уже показан — ничего не перестраиваем
  message('Ищу текст…');
  const data = await load(t, player.st.duration);
  if (my !== token) return;
  render(data);
  shownFor = t.id;
}

// текущее время песни: между обновлениями плеера (раз в 0,5 с) досчитываем сами, но не дальше 0,6 с вперёд
function now() { return player.getPlaybackTime(); }

// ручная подстройка: «текст спешит / отстаёт», запоминается для каждого трека
const OKEY = 'mkw.lyrics.offset.v2'; // старые поправки сбрасываются: они были выставлены по неточным UI-часам
let offsets = (() => { try { return JSON.parse(localStorage.getItem(OKEY) || '{}'); } catch { return {}; } })();
const curOffset = () => { const c = player.queue.current; return c ? Number(offsets[c.id]) || 0 : 0; };
function shiftOffset(d) {
  const c = player.queue.current; if (!c) return;
  const v = Math.round((curOffset() + d) * 10) / 10;
  if (v) offsets[c.id] = v; else delete offsets[c.id];
  const keys = Object.keys(offsets); if (keys.length > 300) delete offsets[keys[0]];
  try { localStorage.setItem(OKEY, JSON.stringify(offsets)); } catch { /* ignore */ }
  paintOffset(); active = -2;
}
function paintOffset() {
  const el = $('#fp-lyrics .ly-off b'); if (!el) return;
  const v = curOffset();
  el.textContent = v === 0 ? 'синхронно' : v > 0 ? `+${v.toFixed(1)} с` : `${v.toFixed(1)} с`;
}

function updateWordHighlight(nodes, lineIndex, time) {
  for (let k = 0; k < lines.length; k++) {
    const node = nodes[k];
    if (!node || !node.classList.contains('ly-line')) continue;
    const words = Array.isArray(lines[k].words) ? lines[k].words : [];
    const spans = node.querySelectorAll('.w');
    spans.forEach((span, wi) => {
      const word = words[wi];
      const letters = span.querySelectorAll('.ly-char');
      if (!word || !letters.length) return;
      let progress = 0;
      if (k < lineIndex) progress = 1;
      else if (k === lineIndex) {
        const start = Number(word.t) || 0;
        progress = wordProgress(word, time);
      }
      const isDone = progress >= 1;
      const isActive = k === lineIndex && progress > 0 && !isDone;
      span.classList.toggle('on', isActive);
      span.classList.toggle('done', isDone || k < lineIndex);
      const fill = progress * letters.length;
      const whole = Math.floor(fill);
      const partial = fill - whole;
      letters.forEach((letter, ci) => {
        const isFilled = ci < whole || isDone;
        const isFilling = !isFilled && ci === whole && isActive;
        letter.classList.toggle('done', isFilled);
        letter.classList.toggle('on', isFilling);
        letter.classList.toggle('todo', !isFilled && !isFilling);
        letter.style.setProperty('--char-progress', isFilling ? `${Math.round(partial * 100)}%` : isFilled ? '100%' : '0%');
      });
    });
  }
}

function styleLines(nodes, i) {
  const base = Math.max(i, -1);
  // размытие соседних строк выключено везде: при каждой смене строки их перерисовка давала рывки даже на мощных телефонах
  const blurOk = false && quality() >= 3;
  for (let k = 0; k < nodes.length; k++) {
    const n = nodes[k];
    if (!n.classList.contains('ly-line')) continue;
    n.classList.toggle('past', k < i);
    n.classList.toggle('now', k === i);
    n.classList.toggle('next', k === i + 1);
    const d = Math.abs(k - base);
    // далёкие строки всё равно за краем экрана: размытие на них только грузит телефон
    if (d > 7 || !blurOk) { if (n.style.filter) n.style.filter = ''; n.style.opacity = d > 7 ? '.2' : k === i ? '' : String(Math.max(.22, (k < i ? .5 : .62) - d * .07).toFixed(2)); continue; }
    if (k === i) { n.style.filter = ''; n.style.opacity = ''; }
    else if (k < i) { n.style.filter = `blur(${Math.min(3, 1 + d * .5).toFixed(1)}px)`; n.style.opacity = String(Math.max(.22, .5 - d * .07).toFixed(2)); }
    else { n.style.filter = `blur(${Math.min(6, (i < 0 ? 0 : 1) + (d - 1) * 1.3).toFixed(1)}px)`; n.style.opacity = String(Math.max(.2, (d === 1 ? .7 : .55) - (d - 1) * .1).toFixed(2)); }
  }
}

// Подсветка строк и слов: проверяем 16 раз в секунду, а не на каждом кадре (на экране 120 Гц это было 120 проверок),
// на паузе и в свёрнутом приложении цикл стоит — его будят события плеера и возвращение на экран.
function frame() {
  raf = 0;
  if (!open || inBg()) return;
  if (document.getElementById('full-player').classList.contains('dragging')) { raf = -1; setTimeout(() => { if (raf === -1) raf = requestAnimationFrame(frame); }, 150); return; }
  if (lines.length && mode === 'sync') {
    const sc = box(), nodes = sc.children;
    // смещение > 0 — текст идёт позже (если раньше спешил)
    const t = now() - curOffset();
    let i = -1;
    for (let k = 0; k < lines.length; k++) { if (lines[k].t <= t) i = k; else break; }
    if (i !== active) {
      const first = active === -2; // текст только что открыли или перерисовали — встаём на текущую строку сразу, без проезда
      // Положение активной строки обновляется отдельно; заливка каждого целого слова — ниже.
      active = i;
      styleLines(nodes, i);
      const el = nodes[Math.max(i, 0)];
      if (el && Date.now() > userScrollUntil) {
        const top = el.offsetTop - sc.clientHeight * 0.38 + el.offsetHeight / 2;
        if (first) { sc.classList.add('ly-jump'); sc.scrollTop = top; requestAnimationFrame(() => requestAnimationFrame(() => sc.classList.remove('ly-jump'))); }
        else sc.scrollTo({ top, behavior: 'smooth' });
      }
    }
    // Слова обновляются независимо от смены строки — подсветка не ждёт следующего LRC-тега.
    updateWordHighlight(nodes, i, t);
  }
  if (player.st.playing) { raf = -1; setTimeout(() => { if (raf === -1) raf = requestAnimationFrame(frame); }, 55); }
}

function setOpen(v) {
  open = v;
  $('#full-player').classList.toggle('lyrics-on', v);
  $('#fp-lyrics').hidden = !v;
  $('#fp-lyrics-btn').classList.toggle('on', v);
  if (v) {
    const t = player.queue.current;
    const art = t && safeUrl(t.artwork) ? `url("${safeUrl(t.artwork)}")` : 'none';
    if ($('#fp-lyrics').style.getPropertyValue('--ly-art') !== art) $('#fp-lyrics').style.setProperty('--ly-art', art);
    refresh(); if (!raf) raf = requestAnimationFrame(frame);
  } else { token += 1; cancelAnimationFrame(raf); raf = 0; }
}

function setMode(m) {
  mode = m;
  try { localStorage.setItem(MKEY, m); } catch { /* ignore */ }
  if (lines.length || rawPlain) renderBody();
}

export function initLyrics() {
  const root = $('#fp-lyrics');
  const tl = h('div', { class: 'ly-tools', hidden: '' },
    h('button', { type: 'button', 'data-m': 'sync', onclick: () => setMode('sync') }, 'Синхронно'),
    h('button', { type: 'button', 'data-m': 'static', onclick: () => setMode('static') }, 'Текстом'),
    h('span', { class: 'ly-off', title: 'Если текст спешит или отстаёт' },
      h('button', { type: 'button', 'aria-label': 'Текст раньше', onclick: () => shiftOffset(-0.5) }, '−'),
      h('b', { text: 'синхронно' }),
      h('button', { type: 'button', 'aria-label': 'Текст позже', onclick: () => shiftOffset(0.5) }, '+')));
  root.prepend(tl);
  const sc = box();
  for (const ev of ['wheel', 'touchmove', 'pointerdown']) sc.addEventListener(ev, () => { userScrollUntil = Date.now() + 3500; }, { passive: true });
  window.addEventListener('mkw-vis', () => { if (open && !raf) raf = requestAnimationFrame(frame); });
  $('#fp-lyrics-btn').addEventListener('click', () => { if (!player.queue.current) { toast('Сначала включите песню'); return; } setOpen(!open); });
  player.onPlayer((ev) => {
    if ((ev === 'time' || ev === 'state') && open && !raf) raf = requestAnimationFrame(frame);
    if (ev === 'track') shownFor = '';
    // текст ищем заранее, как только включился трек: откроете — он уже готов
    if (ev === 'track') { clearTimeout(preT); const t0 = player.queue.current; if (t0 && !open) preT = setTimeout(() => { if (player.queue.current === t0 && !inBg()) load(t0, player.st.duration).catch(() => {}); }, 1500); }
    if (ev === 'track' && open) {
      if (!player.queue.current) { setOpen(false); return; }
      root.style.setProperty('--ly-art', safeUrl(player.queue.current.artwork) ? `url("${safeUrl(player.queue.current.artwork)}")` : 'none');
      refresh();
    }
  });
}
