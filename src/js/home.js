import {tr} from './i18n.js';
import { renderWeekly } from './weekly.js';
import { initVpnHint } from './vpn-hint.js';
// Главная: «Друзья в сети» и умные миксы, которые собираются из вашей музыки, времени суток и друзей.
import { $, h, toast } from './ui.js';
import * as store from './store.js';
import * as player from './player.js';
import { searchTracks } from './catalog.js';
import { shuffled } from './utils.js';
import { splitArtists, norm, dislikedTracks, blockedArtists } from './taste.js';
import { mi } from './icons2.js';
import { avSrc } from './avatar.js';
import { loadFriends, friendIds, friendCards, onFriends, friendsLoaded } from './friends.js';
import { getProfile, communityTaste, communityTracks } from './leaders.js';
import { openUserPage, isOnline } from './userpage.js';
import { dailyCard, onDaily, setFriendsCheck, initDaily } from './daily.js';
import { artistTop, artistRadio, relatedArtists, chartTracks } from './reco.js';

const part = () => { const hr = new Date().getHours(); return hr < 6 ? 0 : hr < 12 ? 1 : hr < 18 ? 2 : 3; };
const PARTS = [
  { title: 'Ночной вайб', icon: 'moon', hue: 255 },
  { title: 'Утренний заряд', icon: 'fire', hue: 35 },
  { title: 'Дневной поток', icon: 'headphones', hue: 190 },
  { title: 'Вечерний микс', icon: 'sparkle', hue: 300 },
];

function topArtists(n) {
  const c = new Map();
  const now=Date.now();
  for (const t of store.state.likes) for (const a of splitArtists(t.artist)) c.set(a,(c.get(a)||0)+3);
  for (const t of store.state.history) for (const a of splitArtists(t.artist)) {
    const age=Math.max(0,now-Number(t.playedAt||now))/86400000;
    c.set(a,(c.get(a)||0)+2/(1+age/7));
  }
  return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map((x) => x[0]);
}
function uniq(list) {
  const seen = new Set();
  const dislikes = dislikedTracks(), blocked = blockedArtists();
  return list.filter((t) => { if (!t || !t.id || dislikes.has(t.id) || splitArtists(t.artist).some(a => blocked.has(norm(a)))) return false; const k = `${norm(t.title)}|${norm(t.artist)}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
// перемешиваем так, чтобы один исполнитель не шёл подряд
function spread(list) {
  const out = [], rest = [...list];
  while (rest.length) { const last = out.length ? norm(out[out.length - 1].artist) : ''; let i = rest.findIndex((t) => norm(t.artist) !== last); if (i < 0) i = 0; out.push(rest.splice(i, 1)[0]); }
  return out;
}
// самые популярные песни исполнителей (Deezer), если не нашлось — поиск iTunes
async function byArtists(names, per) {
  const res = await Promise.all(names.map(async (a) => {
    const top = (await artistTop(a, per * 2).catch(() => [])).filter((t) => norm(t.artist).includes(norm(a)));
    if (top.length >= Math.min(per, 3)) return shuffled(top).slice(0, per);
    return (await searchTracks(a).catch(() => [])).filter((t) => norm(t.artist).includes(norm(a))).slice(0, per);
  }));
  return res.flat();
}
async function byArtistsItunes(names, per) {
  const res = await Promise.all(names.map((a) => searchTracks(a).then((f) => f.filter((t) => norm(t.artist).includes(norm(a))).slice(0, per)).catch(() => [])));
  return res.flat();
}

const MIXES = [
  { id: 'day', title: 'Микс дня', sub: 'Любимое вперемешку с новым', icon: 'sparkle', hue: 330,
    build: async () => {
      const liked = shuffled(store.state.likes).slice(0, 9);
      const arts = topArtists(5), known = new Set([...store.state.likes,...store.state.history].map(t=>t.id));
      const [familiar,discovery]=await Promise.all([byArtists(arts.slice(0,3),5),Promise.all(arts.slice(0,2).map(a=>artistRadio(a).catch(()=>[])))]);
      const novel=shuffled(uniq(discovery.flat()).filter(t=>!known.has(t.id))).slice(0,10);
      return spread(uniq(shuffled([...liked,...familiar,...novel]))).slice(0,25);
    } },
  { id: 'part', get title() { return PARTS[part()].title; }, sub: 'То, что вы слушаете в это время', get icon() { return PARTS[part()].icon; }, get hue() { return PARTS[part()].hue; },
    build: async () => {
      const now = part();
      const hist = store.state.history.filter((t) => t.playedAt && (() => { const hr = new Date(Number(t.playedAt)).getHours(); return (hr < 6 ? 0 : hr < 12 ? 1 : hr < 18 ? 2 : 3) === now; })());
      const arts = [...new Set(hist.flatMap((t) => splitArtists(t.artist)))].slice(0, 4);
      const more = await byArtists(arts.length ? arts : topArtists(3), 5);
      return spread(uniq(shuffled([...hist.slice(0, 10), ...more]))).slice(0, 25);
    } },
  { id: 'forgot', title: 'Забытые лайки', sub: 'Давно не включали', icon: 'heart', hue: 350,
    build: async () => { const recent = new Set(store.state.history.slice(0, 50).map((t) => t.id)); const f = store.state.likes.filter((t) => !recent.has(t.id)); return shuffled(f.length >= 5 ? f : store.state.likes).slice(0, 30); } },
  { id: 'friends', title: 'Друзья слушают', sub: 'Любимое ваших друзей', icon: 'group', hue: 200,
    build: async () => {
      let ids = friendIds(); if (!ids.length) ids = await loadFriends();
      const profs = await Promise.all(ids.slice(0, 12).map((u) => getProfile(u).catch(() => null)));
      let tracks = profs.flatMap((p) => (p && p.favTracks) || []);
      const arts = profs.flatMap((p) => (p && p.favArtists) || []);
      if (!tracks.length && !arts.length) { const com = await communityTaste().catch(() => []); arts.push(...shuffled(com.flat()).slice(0, 4)); }
      tracks = [...tracks, ...(await byArtists(shuffled([...new Set(arts)]).slice(0, 4), 4))];
      return spread(uniq(shuffled(tracks))).slice(0, 25);
    } },
  { id: 'like', title: tr("Похоже на любимое"), sub: 'Песни, похожие на ваших исполнителей', icon: 'heart-star', hue: 280,
    build: async () => {
      const arts = shuffled(topArtists(6)).slice(0, 3);
      const mine = new Set(store.state.likes.map((t) => t.id));
      const lists = await Promise.all(arts.map((a) => artistRadio(a).catch(() => [])));
      return spread(uniq(shuffled(lists.flat().filter((t) => !mine.has(t.id))))).slice(0, 30);
    } },
  { id: 'disc', title: tr("Открытия"), sub: 'Исполнители, которых вы ещё не слушали', icon: 'globe', hue: 170,
    build: async () => {
      const known = new Set([...store.state.likes, ...store.state.history].flatMap((t) => splitArtists(t.artist).map(norm)));
      const rel = (await Promise.all(shuffled(topArtists(8)).slice(0, 3).map((a) => relatedArtists(a).catch(() => [])))).flat().filter((x) => !known.has(norm(x.name)));
      const picks = shuffled([...new Map(rel.map((x) => [norm(x.name), x])).values()]).slice(0, 8).map((x) => x.name);
      return spread(uniq(await byArtists(picks, 3))).slice(0, 24);
    } },
  { id: 'fresh', title: tr("Новое от ваших"), sub: 'Свежие релизы любимых исполнителей', icon: 'rocket', hue: 150,
    build: async () => {
      const y = new Date().getFullYear();
      const all = await byArtistsItunes(topArtists(6), 30);
      const fresh = all.filter((t) => Number(t.year) >= y - 1).sort((a, b) => Number(b.year) - Number(a.year));
      return uniq(fresh.length >= 4 ? fresh : all.sort((a, b) => Number(b.year || 0) - Number(a.year || 0))).slice(0, 25);
    } },
];

let busy = false;
const mixCache = new Map();
async function getMix(m) {
  const key = [store.state.uid,m.id,new Date().toDateString(),m.id==='part'?part():'',store.state.likes.length,store.state.history[0]?.id].join('|');
  const old = mixCache.get(key); if (old && Date.now()-old.at < 15*60000) return old.list;
  let list=uniq(await m.build()); if(!list.length&&['day','part','friends'].includes(m.id)) list=spread(uniq(await chartTracks().catch(()=>[]))).slice(0,25);
  if (list.length) { mixCache.set(key,{list,at:Date.now()}); if(mixCache.size>24)mixCache.delete(mixCache.keys().next().value); }
  return list;
}
function renderMixes() {
  const box = $('#smart-mixes');
  if (!box) return;

  box.hidden = false;
  const covers = uniq([...store.state.likes, ...store.state.history]).filter(t => t.artwork);
  box.replaceChildren(
    h('div', { class: 'section-title', text: tr("Умные миксы") }),
    h('div', { class: 'mx-row' }, MIXES.map((m, i) => h('button', { type: 'button', class: 'mx-card', style: `--h:${m.hue}`, onclick: async (e) => {
      if (busy) return; busy = true;
      const card = e.currentTarget; card.classList.add('loading');
      toast(`Собираю «${m.title}»…`);
      try { const list = await getMix(m); if (list.length) { player.playTracks(list, 0); toast(`${m.title}: ${list.length} треков`); } else toast('Пока мало данных для этого микса — послушайте ещё'); }
      catch { toast('Не получилось собрать микс'); }
      finally { busy = false; card.classList.remove('loading'); }
    } },
    h('span', { class: 'mx-art' }, ...(covers.slice(i * 2, i * 2 + 2).map((t) => h('img', { src: t.artwork, alt: '', loading: 'lazy' })))),
    h('span', { class: 'mx-ic' }, mi(m.icon)),
    h('b', { text: m.title }), h('small', { text: m.sub })))));
}

// «Сейчас слушают в MKW»: любимые треки других слушателей. Новичку сразу есть что включить.
async function renderPopular() {
  const box = $('#popular');
  if (!box) return;
  const uid = store.state.uid;
  const key = 'mkw.popular.hidden.' + (uid || 'guest');
  try { if (localStorage.getItem(key) === '1') { box.hidden = true; return; } } catch {}
  const all = await communityTracks().catch(() => []);
  if (store.state.uid !== uid) return;
  try { if (localStorage.getItem(key) === '1') return; } catch {}
  const mineIds = new Set(store.state.likes.map((t) => t.id));
  const list = shuffled(uniq(all.filter((t) => !mineIds.has(t.id)))).slice(0, 16);
  if (list.length < 1) { box.hidden = true; return; }
  // Пока карточки уже видны, заранее находим видео для первых песен.
  const fresh = !store.state.likes.length && !store.state.history.length;
  box.hidden = false;
  box.replaceChildren(
    h('div', { class: 'mkw-section-row' }, h('div', { class: 'section-title', text: fresh ? 'Начните с того, что слушают в MKW' : 'Сейчас слушают в MKW' }), h('button', { class: 'mkw-section-close', type: 'button', 'aria-label': 'Скрыть популярное', onclick: () => { try { localStorage.setItem(key, '1'); } catch {} box.hidden = true; toast('Раздел скрыт. Вернуть его можно в настройках.'); } }, '×')),
    h('div', { class: 'pop-row' }, list.map((t, i) => h('button', { type: 'button', class: 'pop-card', style: `animation-delay:${Math.min(i, 8) * 45}ms`, onclick: () => player.playTracks(list, i) },
      h('span', { class: 'pop-art' }, h('img', { src: t.artwork || 'assets/mkw-logo.png', alt: '', loading: 'lazy' }), h('i', {}, mi('play-circle'))),
      h('b', { text: t.title }), h('small', { text: t.artist })))));

}

let stripTimer = 0;
async function renderStrip() {
  const box = $('#friends-strip');
  if (!box) return;
  if (!friendIds().length) await loadFriends();
  const ids = friendIds();
  if (!ids.length) { box.hidden = true; return; }
  const cards = (await friendCards(ids.slice(0, 40))).filter((u) => !u.hidden);
  const on = cards.filter((u) => isOnline(u.seen));
  if (!on.length) { box.hidden = true; return; }
  box.hidden = false;
  box.replaceChildren(h('div', { class: 'section-title', text: `Друзья в сети · ${on.length}` }),
    h('div', { class: 'fs-row' }, on.map((u) => h('button', { type: 'button', class: 'fs-item', onclick: () => openUserPage(u.uid, u) },
      h('span', { class: 'fs-av' }, h('img', { src: avSrc(u.avatar), alt: '' }), h('i', { class: 'online-dot' })),
      h('b', { text: u.nick }), h('small', { text: u.now ? u.now : 'в сети' })))));
}

let inited = false, mixT = 0;
// ежедневные задания — под итогами
let dailyInit = false;
// задания живут в профиле (Обзор) — здесь только обновляем карточку, если она есть
function renderDaily() {
  const box = $('#daily-entry');
  if (!box || !store.state.uid) return;
  box.replaceChildren(dailyCard());
}

export function initHome() {
  initVpnHint();
  if (!dailyInit) {
    dailyInit = true;
    setFriendsCheck(() => friendIds().length > 0, () => friendsLoaded());
    initDaily();
    onDaily(renderDaily);
    store.onStore((w) => { if (w === 'profile') renderDaily(); });
    setInterval(() => { if (!document.hidden && $('#view-profile') && !$('#view-profile').hidden) renderDaily(); }, 30000);
    window.addEventListener('mkw-daily-paint', renderDaily);
  }
  renderMixes();
  renderDaily();
  renderPopular();
  void renderWeekly();
  const greeting = document.querySelector('.mkw-holiday-greeting');
  const now = new Date();
  if (!greeting && now.getFullYear() === 2027 && now.getMonth() === 0 && now.getDate() <= 7) {
    const hello = document.querySelector('.hello'); if (hello) hello.append(h('p', { class: 'mkw-holiday-greeting', text: '✦ С Новым 2027 годом!' }));
  }
  if (!inited) {
    inited = true;
    window.addEventListener('mkw-show-popular', renderPopular);
    store.onStore((w) => { if (w === 'likes' || w === 'history') { clearTimeout(mixT); mixT = setTimeout(() => { renderMixes(); }, 1500); } });
    onFriends(() => { renderStrip(); renderDaily(); });
  }
  renderStrip();
  clearInterval(stripTimer);
  // друзья в сети обновляются раз в 2 минуты, пока открыта главная
  stripTimer = setInterval(() => { if (!document.hidden && !$('#view-search').hidden) { renderStrip(); void renderWeekly(); } }, 120000);
}

