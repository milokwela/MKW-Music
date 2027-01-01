// Экран поиска: iTunes, поиск по YouTube и рекомендации.
import { searchTracks } from './catalog.js';
import { searchYouTube, youtubeEnabled } from './youtube.js';
import { $, h, trackRow, emptyState, toast, skeleton, animateIn } from './ui.js';
import { openTrackMenu } from './menu.js';
import * as player from './player.js';
import * as store from './store.js';
import { debounce, shuffled } from './utils.js';
import { isArtistBlocked } from './taste.js';
import { searchAudius, audiusEnabled } from './audius.js';
import { getSourceMode } from './sources.js';
import { searchProblem } from './youtube-quota.js';
import { initShazam } from './shazam.js';
import { looksLikeUrl, resolveLink } from './links.js';

let currentUser = null;
let results = [];
let recs = [];
let recsLoaded = false;
let recsShown = 20;
let controller = null;
let seq = 0;

const histKey = () => `mkw.searchhist.${currentUser || 'anon'}`;
function getHistory() {
  try { return JSON.parse(localStorage.getItem(histKey()) || '[]'); } catch { return []; }
}
function pushHistory(term) {
  const list = [term, ...getHistory().filter((x) => x.toLowerCase() !== term.toLowerCase())].slice(0, 8);
  try { localStorage.setItem(histKey(), JSON.stringify(list)); } catch { /* ignore */ }
}
function clearHistory() {
  try { localStorage.removeItem(histKey()); } catch { /* ignore */ }
}

const inputEmpty = () => !$('#search-input').value.trim();
const syncWave = () => { const b = $('#wave-btn'); if (b) b.hidden = !inputEmpty(); };

function renderHistory() {
  const box = $('#search-history');
  const list = getHistory();
  if (!list.length || !inputEmpty()) { box.replaceChildren(); return; }
  box.replaceChildren(
    ...list.slice(0, 4).map((term) => h('button', { class: 'chip', type: 'button', onclick: () => { $('#search-input').value = term; $('#search-clear').hidden = false; run(term, true); } }, term)),
    h('button', { class: 'chip', type: 'button', onclick: () => { clearHistory(); renderHistory(); } }, 'Очистить'));
}

function renderRecs() {
  const box = $('#search-recs');
  if (!recs.length || !inputEmpty()) { box.replaceChildren(); return; }
  animateIn(box);
  box.replaceChildren(
    h('div', { class: 'section-title', text: 'Для вас' }),
    h('div', { class: 'list' }, recs.slice(0, recsShown).map((t, i) => trackRow(t, {
      onPlay: () => player.playTracks(recs, i),
      onMore: () => openTrackMenu(t),
      current: player.queue.current?.id === t.id,
    }))),
    recsShown < recs.length ? h('div', { style: 'text-align:center;margin:14px 0' }, h('button', { class: 'chip', type: 'button', onclick: () => { recsShown += 20; renderRecs(); } }, `Показать ещё (${recs.length - recsShown})`)) : null);
}

// Рекомендации: берём исполнителей из лайков и истории и ищем их другие треки.
async function loadRecs() {
  if (recsLoaded) return;
  const seen = [...store.state.likes, ...store.state.history];
  if (!seen.length) return;
  recsLoaded = true;
  const owner = currentUser;
  const artists = shuffled([...new Set(seen.map((t) => t.artist).filter((a) => a && !isArtistBlocked(a)))]).slice(0, 4);
  const batches = [];
  for (let i = 0; i < artists.length; i += 2) {
    batches.push(...await Promise.allSettled(artists.slice(i, i + 2).map(a => searchTracks(a))));
    if (currentUser !== owner) return;
  }
  const known = new Set(seen.map((t) => t.id));
  const pool = [];
  const ids = new Set();
  for (const b of batches) {
    if (b.status !== 'fulfilled') continue;
    for (const t of b.value) {
      if (known.has(t.id) || ids.has(t.id) || isArtistBlocked(t.artist)) continue;
      ids.add(t.id);
      pool.push(t);
    }
  }
  recs = shuffled(pool).slice(0, 60);
  recsShown = 20;
  renderRecs();
}

function renderResults() {
  const box = $('#search-results');
  box.replaceChildren(...results.map((t, i) => trackRow(t, {
    onPlay: () => player.playTracks(results, i),
    onMore: () => openTrackMenu(t),
    current: player.queue.current?.id === t.id,
  })));
  if (results.length) { animateIn(box); }
}

function renderMore(term) {
  const box = $('#search-more');
  if (!term || !youtubeEnabled()) { box.replaceChildren(); return; }
  const btn = h('button', { class: 'btn tonal', type: 'button' }, 'Не нашли? Искать на YouTube');
  btn.addEventListener('click', async () => {
    const mine = seq;
    btn.disabled = true;
    btn.textContent = 'Ищу на YouTube…';
    try {
      const found = await searchYouTube(term, controller.signal);
      if (mine !== seq) return;
      const have = new Set(results.map((t) => t.id));
      results = [...results, ...found.filter((t) => !have.has(t.id))];
      renderResults();
      box.replaceChildren();
      if (!found.length) toast('На YouTube тоже пусто');
    } catch (e) {
      if (mine !== seq || e.name === 'AbortError') return;
      btn.disabled = false;
      btn.textContent = 'Не получилось. Попробовать снова';
      toast(searchProblem() || 'YouTube не ответил');
    }
  });
  box.replaceChildren(btn);
}

async function run(term, explicit = false) {
  const q = term.trim();
  syncWave();
  const status = $('#search-status');
  $('#view-search').classList.toggle('searching', Boolean(q));
  controller?.abort();
  controller = new AbortController();
  const mine = ++seq;
  if (!q) {
    results = [];
    renderResults();
    status.replaceChildren();
    renderMore('');
    renderHistory();
    renderRecs();
    return;
  }
  if (looksLikeUrl(q)) {
    results = []; renderResults(); renderMore('');
    status.replaceChildren(); $('#search-history').replaceChildren(); $('#search-recs').replaceChildren();
    if (!explicit) { status.textContent='Нажмите Enter, чтобы открыть ссылку'; return; }
    status.replaceChildren(skeleton(3));
    const r = await resolveLink(q);
    if (mine !== seq) return;
    status.replaceChildren();
    if (r.track) { results = [r.track]; renderResults(); renderMore(''); toast('Трек найден по ссылке'); return; }
    if (r.query) { $('#search-input').value = r.query; return run(r.query, true); }
    results = []; renderResults(); status.textContent = r.error; return;
  }
  $('#search-history').replaceChildren();
  $('#search-recs').replaceChildren();
  renderMore('');
  status.replaceChildren(skeleton(6));
  results = [];
  renderResults();

  const mode = getSourceMode();
  const useItunes = mode === 'all' || mode === 'itunes';
  const useAudius = false;
  const wantYt = youtubeEnabled() && mode === 'youtube' && explicit;
  if (mode === 'youtube' && !explicit) { status.replaceChildren(); status.textContent = 'Нажмите Enter, чтобы искать на YouTube'; return; }

  let ytError = '';
  let failed = false;
  const merge = (items) => {
    if (mine !== seq || !Array.isArray(items) || !items.length) return;
    const have = new Set(results.map((t) => t.id));
    const added = items.filter((t) => !have.has(t.id));
    if (!added.length) return;
    results = [...results, ...added];
    status.replaceChildren();
    renderResults();
  };

  // Результаты рисуются сразу по мере ответа источников. Медленный каталог Apple
  // больше не блокирует уже найденные YouTube-треки (и наоборот).
  const itunesPromise = useItunes ? searchTracks(q, controller.signal).then((items) => { merge(items); return items; }).catch((e) => {
    if (e.name === 'AbortError' || mine !== seq) return [];
    console.error(e); failed = true; return [];
  }) : Promise.resolve([]);
  const ytPromise = wantYt ? searchYouTube(q, controller.signal).then((items) => { merge(items); return items; }).catch((e) => {
    ytError = String(e.message || e); return [];
  }) : Promise.resolve([]);
  const auPromise = (audiusEnabled() && useAudius) ? searchAudius(q, controller.signal).then((items) => { merge(items); return items; }).catch(() => []) : Promise.resolve([]);

  await Promise.all([itunesPromise, ytPromise, auPromise]);
  if (mine !== seq) return;
  status.replaceChildren();
  if (ytError && !results.length) status.textContent = ytError.includes('Лимит') ? 'Лимит поиска YouTube исчерпан. Выберите другой источник в профиле' : 'YouTube не ответил';
  else if (ytError) toast(ytError.includes('Лимит') ? 'Лимит YouTube закончился: показаны остальные источники' : 'YouTube не ответил');
  if (!results.length && !ytError) {
    if (failed) status.textContent = 'Каталог не ответил. Проверьте интернет';
    else status.replaceChildren(emptyState('search', 'Ничего не нашлось'));
  } else if (results.length) {
    pushHistory(q);
  }
  renderMore(wantYt || mode !== 'all' ? '' : q);
}

export function initSearch() {
  const input = $('#search-input');
  const clear = $('#search-clear');
  const live = debounce(() => run(input.value), /MKWApp\//.test(navigator.userAgent) ? 260 : 360);
  input.addEventListener('input', () => {
    ++seq; controller?.abort(); renderMore('');
    clear.hidden = !input.value; syncWave();
    if (input.value.trim()) live(); else { live.cancel(); run(''); }
  });
  $('#search-form').addEventListener('submit', (e) => { e.preventDefault(); live.cancel(); run(input.value, true); input.blur(); });
  initShazam((term) => { input.value = term; clear.hidden = false; run(term, true); });
  clear.addEventListener('click', () => { input.value = ''; clear.hidden = true; live.cancel(); run(''); input.focus(); });
  store.onStore((what) => { if (what === 'likes' || what === 'history') loadRecs(); });
}

export function setSearchUser(nick) {
  currentUser = nick;
  let hr = new Date().getHours();
  try { hr = Number(new Intl.DateTimeFormat('ru-RU', { hour: 'numeric', hour12: false, timeZone: 'Asia/Barnaul' }).format(new Date())) % 24; } catch { /* локальное время */ }
  const hi = hr < 5 ? 'Доброй ночи' : hr < 12 ? 'Доброе утро' : hr < 18 ? 'Добрый день' : 'Добрый вечер';
  $('#search-hello').textContent = `${hi}, ${nick}`;
  results = [];
  recs = [];
  recsLoaded = false;
  seq += 1;
  if (controller) controller.abort();
  renderResults();
  renderMore('');
  $('#search-input').value = '';
  $('#search-clear').hidden = true;
  $('#search-status').replaceChildren();
  $('#search-recs').replaceChildren();
  renderHistory();
}

