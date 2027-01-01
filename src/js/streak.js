// MKW Огонёк: общайтесь с другом каждый день — и огонёк растёт.
// Огонёк заводится кнопкой «Завести MKW огонёк» в чате. День засчитывается, когда за день написали ОБА.
// Хранится в документе чата в поле read (там можно хранить любые ключи — правила базы менять не нужно):
//   read.g_<uid> — последний день, когда этот человек писал;  read.gs — день, когда завели огонёк;
//   read.gx — огонёк потушен вручную (день);  read.gl — сколько дней было у погасшего огонька; read.gld — день, когда погас.
// (0.30: старые огоньки на ключах f_/fs сброшены у всех — заводятся заново кнопкой)
import { db } from './firebase.js';
import { doc, setDoc } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { h, toast, openSheet, closeSheet } from './ui.js';
import { srvNow } from './clock.js';
import { fireState, firePatch, fireEvent, groupNeed } from './fire-core.js';
import { tr, isEnglish } from './i18n.js';
export { groupNeed };

// День огонька — общий для всех, по московскому времени и по часам сервера.
// Раньше считали по часам и поясу каждого телефона: у друзей в разных часовых поясах «сегодня» не совпадало,
// и огонёк оставался серым, хотя вы переписывались весь день.
export const today = () => Math.floor((srvNow() + 3 * 3600000) / 864e5);
const FIRE = '<path class="fire-shell" d="M12.4 1.4c.4 4.7-5.8 6.4-5.8 11.1 0 .7.2 1.2.5 1.7C3.9 12.8 4 9.5 4 9.5 1.4 12.7 2 17.6 5.3 20.1c4.2 3.2 11.4 2.4 14.5-2.2 2.9-4.4.4-9.8-3.1-12.4.7 3.1-.6 4.6-1.6 5.4 0-3.9-1.3-7.5-2.7-9.5Z"/><path class="fire-heart" d="M12.9 9.8c.2 3.6-4.6 5-4.6 7.6a3.7 3.7 0 0 0 7.4 0c0-2-1.1-4-2.8-7.6Z"/><circle class="fire-spark" cx="19.4" cy="3.5" r="1.6"/>';
export const LEVELS = [
  { from: 1, l: 1, name: 'Искра', hint: '1–2 дня' },
  { from: 3, l: 2, name: 'Пламя', hint: '3–6 дней' },
  { from: 7, l: 3, name: 'Жар', hint: 'неделя' },
  { from: 14, l: 4, name: 'Пожар', hint: '2 недели' },
  { from: 21, l: 5, name: 'Синий огонь', hint: '3 недели' },
  { from: 30, l: 6, name: 'Чёрное пламя', hint: 'месяц и больше' },
];
const levelOf = (n) => [...LEVELS].reverse().find((x) => n >= x.from) || LEVELS[0];
const levelOfN = (n) => levelOf(Math.max(1, Number(n) || 1)).l;

// Read the same shared calendar for direct and group conversations.
const withLevel = st => ({...st,level:levelOf(Math.max(1,st.n||0))});
export function streakOf(chat,me,other){return withLevel(fireState(chat?.read||{},today(),me,other));}
export function groupStreak(chat,me){return withLevel(fireState(chat?.read||{},today(),me,null,chat?.members||[]));}
export const streakAny=(chat,me,other)=>chat?.group?groupStreak(chat,me):streakOf(chat,me,other);
export const groupPatch=(chat,me)=>firePatch(chat?.read||{},today(),me,null,chat?.members||[]);
export function fireIcon(st, big) {
  const el = h('span', { class: `fire${st.state === 'grey' ? ' grey' : st.state === 'lost' ? ' lost' : ` l${(st.level || LEVELS[0]).l}`}${big ? ' big' : ''}`, title: tr('MKW Огонёк') });
  el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${FIRE}</svg>`;
  if (!big && st.n) el.appendChild(h('b',{class:'fire-count',text:String(st.n)}));
  return el;
}

// при отправке сообщения: только отмечаем свой день (огонёк сам не заводится — для этого кнопка)
export function streakPatch(chat, me, other) { return firePatch(chat?.read||{},today(),me,other); }

// завести огонёк (или завести заново после того, как погас)
export async function startStreak(cid, me, group) {
  const t = today();
  if (group) await setDoc(doc(db, 'chats', cid), { read: { gs: t, gx: 0, gdead: 0, gl: 0, gld: 0, gd: 0, [`g_${me}`]: t } }, { merge: true });
  else await setDoc(doc(db, 'chats', cid), { members: cid.split('_'), read: { gs: t, gx: 0, gdead: 0, gl: 0, gld: 0, gd: 0, [`g_${me}`]: t } }, { merge: true });
}

// восстановить погасший огонёк: 5 раз в месяц
export const RESTORE_MAX = 5;
const RKEY = () => `mkw.fire.restore.${new Date().toISOString().slice(0, 7)}`;
export const restoresLeft = () => { try { return Math.max(0, RESTORE_MAX - Number(localStorage.getItem(RKEY()) || 0)); } catch { return 0; } };
async function restore(cid, chat, me, other) {
  if (restoresLeft() <= 0) { toast('В этом месяце восстановления закончились'); return false; }
  const r = chat.read || {};
  const y = today() - 1;
  // счёт дней остаётся ровно тем, что был до разрыва: начало огонька сдвигаем так, чтобы вчера был «последний день»
  const was = streakAny(chat, me, other);
  const keep = Math.max(1, Number(was.lost || was.n) || 1);
  const gs = y - keep + 1;
  const used = () => { try { localStorage.setItem(RKEY(), String(RESTORE_MAX - restoresLeft() + 1)); } catch { /* ignore */ } };
  if (chat.group) await setDoc(doc(db, 'chats', cid), { read: { gd: y, gs, gx: 0, gdead: 0, gl: 0, gld: 0 } }, { merge: true });
  else await setDoc(doc(db, 'chats', cid), { read: { [`g_${me}`]: Math.max(Number(r[`g_${me}`]) || 0, y), [`g_${other}`]: Math.max(Number(r[`g_${other}`]) || 0, y), gd: y, gs, gx: 0, gdead: 0, gl: 0, gld: 0 } }, { merge: true });
  used();
  try { localStorage.setItem(`mkw.fire.anim.${cid}`, JSON.stringify({ gs, lvl: 0, started: 1, restored: 1 })); } catch { /* ignore */ }
  toast(chat.group ? `Огонёк группы восстановлен: ${keep} дн. Напишите сегодня` : `Огонёк восстановлен: ${keep} дн. Напишите друг другу сегодня`);
  return true;
}
async function stop(cid, n) {
  await setDoc(doc(db, 'chats', cid), { read: { gx: today(), gl: n || 0, gld: today() } }, { merge: true });
  toast('Огонёк потушен. Завести новый можно кнопкой в чате');
}

export function openStreak(cid, chat, me, other, nick) {
  const st = streakAny(chat, me, other);
  const grp = Boolean(chat && chat.group);
  const lvl = st.level || LEVELS[0];
  const head = isEnglish()&&st.state==='grey'?(grp?st.wrote+' of '+st.need+' members today':st.mineToday?'Waiting for '+nick:'Message today to keep your Flame') : st.state === 'none' ? 'Огонька пока нет'
    : st.state === 'lost' ? 'Огонёк погас'
    : st.state === 'grey' ? (grp ? `Сегодня написали ${st.wrote} из ${st.need} нужных` : st.mineToday ? `Ждём ответ от ${nick}` : 'Огонёк гаснет — напишите сегодня')
    : 'Сегодня огонёк горит';
  const sub = isEnglish() ? (st.state==='none'?'Start a Flame and message each other every day.':st.state==='lost'?'Previous streak: '+(st.lost||st.n||0)+' days. Restore it or start again.':tr(lvl.name)+' · '+st.n+' days in a row. '+(grp?'At least half the group must message.':'Both friends must message.')) : st.state === 'none' ? `Заведите огонёк с ${nick} и общайтесь каждый день — он будет расти и менять цвет`
    : st.state === 'lost' ? `Было дней: ${st.lost || st.n || 0}. Его можно вернуть — счёт дней сохранится — или завести заново с нуля`
    : `${lvl.name} · дней подряд: ${st.n}. ${grp ? 'День засчитывается, когда за день пишет хотя бы половина группы' : 'День засчитывается, когда пишете оба'}`;
  const btns = [];
  if (st.state === 'none' || st.state === 'lost') btns.push(h('button', { class: 'btn', type: 'button', onclick: async () => { await startStreak(cid, me, grp); closeSheet(); } }, tr(st.state === 'lost' ? 'Завести заново' : 'Завести MKW огонёк')));
  if (st.state === 'lost' && (st.lost || st.n)) btns.push(h('button', { class: 'btn', type: 'button', onclick: async () => { if (await restore(cid, chat, me, other)) closeSheet(); } }, tr(restoresLeft() ? 'Восстановить огонёк' : 'Восстановления закончились')));
  if (st.state === 'lit' || st.state === 'grey') btns.push(h('button', { class: 'btn tonal', type: 'button', onclick: async () => { if (!confirmStop.dataset.ok) { confirmStop.dataset.ok = '1'; confirmStop.textContent = 'Точно потушить? Нажмите ещё раз'; return; } await stop(cid, st.n); closeSheet(); } }, tr('Потушить огонёк')));
  const confirmStop = btns[btns.length - 1] || h('i');
  const big = fireIcon(st.state === 'none' ? { state: 'grey' } : st, true);
  openSheet(tr("MKW Огонёк"), h('div', { class: 'fs-sheet' },
    h('div', { class: 'fs-big' }, big, st.n ? h('b', { text: String(st.n) }) : null, h('div', { text: tr(head), style: 'font-weight:800' }), h('small', { text: sub }), (st.state==='lit'||st.state==='grey') ? h('div',{class:'fs-today'}, ...(grp ? Array.from({length:st.need},(_,i)=>h('i',{class:i<st.wrote?'done':'',text:i<st.wrote?'✓':'·'})) : [h('i',{class:st.mineToday?'done':'',text:st.mineToday?'✓':'·'}),h('i',{class:st.theirToday?'done':'',text:st.theirToday?'✓':'·'})])) : null),
    h('div', { class: 'fs-lvls' }, ...LEVELS.map((x) => h('div', { class: `fs-lvl${st.n >= x.from && (st.level || {}).l === x.l ? ' on' : ''}` }, fireIcon({ state: 'lit', level: x }, true), h('span', { text: tr(x.name) }), h('small', { text: isEnglish()?'Day '+x.from+'+':`с ${x.from} ${x.from === 1 ? 'дня' : 'дней'}` })))),
    st.state === 'lost' && (st.lost || st.n) ? h('div', { class: 'fs-rest' }, h('span', { text: tr("Восстановлений в этом месяце") }), h('div', { class: 'fs-dots' }, ...Array.from({ length: RESTORE_MAX }, (_, i) => h('i', { class: i < restoresLeft() ? 'on' : '' }))), h('b', { text: `${restoresLeft()} из ${RESTORE_MAX}` })) : null,
    h('div', { class: 'fs-btns' }, ...btns)));
}

// напоминание: огонёк серый (вы сегодня ещё не писали), один раз в день на чат
export function greyReminders(list, me, otherOf, nickOf, notify) {
  const t = today();
  for (const c of list) {
    const o = otherOf(c); if (!o || c.group) continue;
    const st = streakOf(c, me, o);
    if (st.state !== 'grey' || st.mineToday || st.n < 1) continue;
    const k = `mkw.fire.grey.${c.id}`;
    if (new Date().getHours() < 12) continue; // напоминаем во второй половине дня
    try { if (localStorage.getItem(k) === String(t)) continue; localStorage.setItem(k, String(t)); } catch { continue; }
    nickOf(o).then((nick) => notify(`Огонёк с ${nick} гаснет`, `Напишите ${nick} сегодня, чтобы сохранить ${st.n} ${st.n === 1 ? 'день' : 'дней'}`, `fire-${c.id}`));
  }
}

// анимация: огонёк зажёгся / стал ярче. Видят оба — каждый у себя, когда открывает чат (один раз на событие)
export function fireEventKey(st, chat) {
  if (!st || (st.state !== 'lit' && st.state !== 'grey')) return '';
  const gs = Number(((chat && chat.read) || {}).gs) || 0;
  return `${gs}:${st.state === 'lit' ? (st.level || LEVELS[0]).l : 0}`;
}
// Анимацию показываем только по настоящему поводу и один раз: огонёк завели, он впервые загорелся, вырос уровень
// или его восстановили. Раньше она повторялась каждый день (огонёк утром серый, вечером горит — «новое событие»).
export function playFire(host, cid, st, chat, nick) {
  if (!host || !st || (st.state !== 'lit' && st.state !== 'grey')) return;
  const gs = Number(((chat && chat.read) || {}).gs) || 0;
  const k = `mkw.fire.anim.${cid}`;
  let mem = null;
  try { const raw = localStorage.getItem(k) || ''; mem = raw.startsWith('{') ? JSON.parse(raw) : null; if (!mem && raw) { const [g, l] = raw.split(':').map(Number); mem = { gs: g, lvl: l || 0, started: 1 }; } } catch { return; }
  const lvl = st.level || LEVELS[0];
  const event=fireEvent(mem,gs,st,lvl.l); mem=event.mem; const kind=event.kind;
  try { localStorage.setItem(k, JSON.stringify(mem)); } catch { return; }
  if (!kind || host.querySelector('.fire-pop')) return;
  const days = `${st.n} ${st.n % 10 === 1 && st.n % 100 !== 11 ? 'день' : st.n % 10 >= 2 && st.n % 10 <= 4 && (st.n % 100 < 10 || st.n % 100 >= 20) ? 'дня' : 'дней'}`;
  const title = kind === 'start' ? 'MKW огонёк заведён!' : kind === 'first' ? 'Огонёк зажёгся!' : kind === 'restored' ? 'Огонёк вернулся!' : kind === 'daily' ? (isEnglish() ? 'Another day together!' : 'Ещё один день вместе!') : (isEnglish() ? 'New level: '+tr(lvl.name) : 'Новый уровень: '+lvl.name);
  const sub = isEnglish()?(kind==='start'?'Message each other today to light your Flame':st.n+' days together · '+nick): kind === 'start' ? 'Напишите друг другу сегодня — и он загорится' : kind === 'first' ? `Вы с ${nick} общались весь день` : kind === 'restored' ? `${days} снова с вами. Напишите сегодня` : `${days} подряд с ${nick}`;
  const showLvl = kind === 'start' ? LEVELS[0] : (st.level || LEVELS[0]);
  const ic = fireIcon({ state: 'lit', level: showLvl }, true);
  const box = h('div', { class: `fire-pop l${showLvl.l}${kind === 'start' ? ' start' : ''}`, role: 'status' },
    h('div', { class: 'fp-glow' }), h('div', { class: 'fp-sparks' }, ...Array.from({ length: 12 }, (_, i) => h('i', { style: `--a:${i * 30}deg;--d:${(i % 3) * 0.06}s` }))),
    h('div', { class: 'fp-ic' }, ic), st.n ? h('strong',{class:'fp-days',text:String(st.n)}) : null, h('b', { text: tr(title) }), h('small', { text: sub }));
  host.appendChild(box);
  const end = () => { if (box.classList.contains('out')) return; box.classList.add('out'); setTimeout(() => box.remove(), 500); };
  box.addEventListener('click', end);
  setTimeout(end, 2300);
}
