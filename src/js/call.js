import { mixIndex, mixPosition, newerMixState } from './mix-sync.js';
// Звонки друзьям — до 4 человек, с демонстрацией экрана. Звук и видео идут напрямую между устройствами (WebRTC),
// а «договариваются» они через Firestore:
//   calls/{id}           — { host, members: [до 4 uid], in: [кто сейчас в звонке], muted: {uid: true}, ping: {uid: время}, declined: [uid], screen: uid, at }
//   calls/{id}/sig/{sid} — { from, to, kind: 'offer' | 'answer', sid, sdp, at } — описание соединения для конкретного человека
// Каждый с каждым соединяется напрямую (при 4 людях — 6 соединений).
// Чтобы звонок подключался сразу: звонящий готовит соединение заранее, пока у друга звонит телефон,
// поэтому после «Принять» остаётся один короткий ответ.
import { db } from './firebase.js';
import { doc, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, limit, onSnapshot, arrayUnion, arrayRemove } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { h, toast, openSheet, closeSheet } from './ui.js';
import { mi } from './icons2.js';
import { me, isFriend, friendIds, friendCards, cardOf } from './friends.js';
import { avSrc } from './avatar.js';
import { RECOGNIZE_URL } from './shazam-config.js';
import { pushTo, myNick } from './push.js';
import * as player from './player.js';
import { getRingtone } from './ringtone.js';
import { postCallEvent, isBlocked } from './chat.js';
import * as store from './store.js';
import { pickTrack } from './utils.js';
import { enablePush } from './push.js';
import { srvNow, seenOnline } from './clock.js';

const MAX = 4;
let ice = null, iceP = null;
function iceServers() {
  if (ice) return Promise.resolve(ice);
  if (iceP) return iceP;
  iceP = (async () => {
    let list = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.services.mozilla.com:3478'] }];
    const w = String(RECOGNIZE_URL || '').replace(/\/$/, '');
    if (w) {
      try {
        const c = new AbortController(); const t = setTimeout(() => c.abort(), 4000);
        const r = await fetch(`${w}/turn`, { signal: c.signal }); clearTimeout(t);
        if (r.ok) { const j = await r.json(); if (Array.isArray(j.iceServers) && j.iceServers.length) list = j.iceServers; }
      } catch { /* только STUN */ }
    }
    ice = list; iceP = null;
    return ice;
  })();
  return iceP;
}
const hasTurn = () => (ice || []).some((s) => [].concat(s.urls || []).some((u) => /^turns?:/.test(u)));
// заранее узнаём серверы для звонков — открыли чаты, значит, скоро могут позвонить
export function warmCalls() { iceServers().catch(() => {}); }

// ---------- состояние текущего звонка ----------
let cur = null;
export const inCall = () => Boolean(cur);
const canShare = () => Boolean(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && !/android|iphone|ipad|ipod/i.test(navigator.userAgent);

function setInCall(v) { document.documentElement.classList.toggle('in-call', v); }

// маршруты соединения собираем быстро: как только нашёлся внешний адрес (или TURN), через 250 мс отправляем
function gathered(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((res) => {
    let done = false, quick = 0;
    const fin = () => { if (done) return; done = true; clearTimeout(slow); clearTimeout(quick); res(); };
    const slow = setTimeout(fin, hasTurn() ? 2500 : 4000);
    const want = hasTurn() ? / typ relay / : / typ (srflx|relay) /;
    pc.addEventListener('icecandidate', (e) => { if (!e.candidate) fin(); else if (!quick && want.test(` ${e.candidate.candidate} `)) quick = setTimeout(fin, 250); });
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') fin(); });
  });
}

// кто начинает соединение в паре: звонящий, иначе тот, у кого uid «меньше»
function offerer(a, b) { const host = cur && cur.data && cur.data.host; if (a === host) return a; if (b === host) return b; return a < b ? a : b; }
const newSid = () => Math.random().toString(36).slice(2, 10);

async function newPeer(uid, sid) {
  dropPeer(uid);
  const pc = new RTCPeerConnection({ iceServers: await iceServers(), bundlePolicy: 'max-bundle' });
  const entry = { pc, sid: sid || newSid(), audio: null, an: null, micId: '', makingOffer: false, ready: false, offeredAt: 0, video: null, ss: [] };
  cur.pcs.set(uid, entry);
  cur.local.getTracks().forEach((t) => pc.addTrack(t, cur.local));
  if (cur.screen) entry.ss = cur.screen.getTracks().map((t) => pc.addTrack(t, cur.screen));
  pc.ontrack = (e) => {
    const s = e.streams[0] || new MediaStream([e.track]);
    if (e.track.kind === 'audio' && (!entry.micId || entry.micId === s.id)) {
      entry.micId = s.id;
      if (!entry.audio) { entry.audio = h('audio', { autoplay: '', playsinline: '' }); document.body.appendChild(entry.audio); }
      entry.audio.srcObject = s;
      entry.audio.play().catch(() => {
        // iPhone не дал включить звук сам — включим при первом касании экрана
        toast('Коснитесь экрана, чтобы включить звук');
        const go = () => { if (entry.audio) entry.audio.play().catch(() => {}); };
        document.addEventListener('pointerdown', go, { once: true, capture: true });
      });
      entry.an = levelMeter(s);
    } else {
      // демонстрация экрана (картинка и, если есть, звук вкладки)
      entry.video = s;
      s.onremovetrack = () => { if (!s.getVideoTracks().length) { entry.video = null; paintScreen(); paint(); } };
      e.track.addEventListener('ended', () => { if (entry.video === s && !s.getVideoTracks().some((t) => t.readyState === 'live')) entry.video = null; paintScreen(); paint(); });
      e.track.addEventListener('unmute', () => { paintScreen(); paint(); });
      paintScreen();
    }
    paint();
  };
  // нужно что-то поменять в соединении (включили или выключили показ экрана) — договариваемся заново
  pc.onnegotiationneeded = async () => {
    if (!entry.ready || !cur) return;
    try { entry.makingOffer = true; await pc.setLocalDescription(await pc.createOffer()); await gathered(pc); await sendSig(uid, 'offer', entry.sid, pc.localDescription.sdp); }
    catch (err) { console.warn('renegotiate', err); }
    finally { entry.makingOffer = false; }
  };
  pc.onconnectionstatechange = () => {
    if (!cur || cur.pcs.get(uid) !== entry) return;
    const st = pc.connectionState;
    if (st === 'connected') {
      clearTimeout(entry.lost);
      if (cur.tries) cur.tries[uid] = 0;
      if (!entry.ready) {
        entry.ready = true;
        if (cur.mix.length && offerer(me(), uid) === me()) {
          // Send complete JSON chunks, never a sliced/truncated document.
          for(let i=0;i<cur.mix.length;i+=10)sendMix(uid,{op:'add',list:cur.mix.slice(i,i+10)});
          if(cur.mixLeader===me()&&cur.mixPlaying>=0)publishMix(true,uid);
        }
        // показ экрана включили, пока соединялись, — досылаем
        if (pc.getTransceivers().some((t) => !t.mid && t.sender && t.sender.track)) pc.onnegotiationneeded();
      }
    }
    if (st === 'disconnected') { clearTimeout(entry.lost); entry.lost = setTimeout(() => { if (pc.connectionState !== 'connected') reconnect(uid); }, 4000); }
    if (st === 'failed') reconnect(uid);
    paint();
  };
  return entry;
}
// связь пропала — переподключаемся (начинает тот же, кто начинал)
function reconnect(uid) {
  if (!cur || !(cur.data.in || []).includes(uid)) return;
  cur.tries = cur.tries || {};
  const n = (cur.tries[uid] = (cur.tries[uid] || 0) + 1);
  if (n > 3) {
    // три попытки не помогли: напрямую между этими сетями не соединиться (мобильный интернет, строгий роутер)
    if (!cur.tooHard) { cur.tooHard = true; toast(hasTurn() ? 'Не получается соединиться. Проверьте интернет у обоих' : 'Не получается соединиться напрямую: ваши сети не пускают звонок. Попробуйте через Wi‑Fi'); }
    return;
  }
  if (offerer(me(), uid) === me()) { toast('Связь пропала — переподключаю…'); offerTo(uid, true).catch(() => {}); }
}
function dropPeer(uid) {
  const e = cur && cur.pcs.get(uid); if (!e) return;
  clearTimeout(e.lost);
  try { e.pc.close(); } catch { /* ignore */ }
  if (e.audio) { e.audio.srcObject = null; e.audio.remove(); }
  cur.pcs.delete(uid);
  paintScreen();
}

async function sendSig(to, kind, sid, sdp) {
  // номер соединения кладём прямо в kind («offer|abc»): так подходят и старые правила базы, где нет поля sid
  await addDoc(collection(db, 'calls', cur.id, 'sig'), { from: me(), to, kind: `${kind}|${sid}`, sdp, at: srvNow() });
}
async function offerTo(uid, fresh) {
  if (!cur || cur.offering.has(uid)) return;
  cur.offering.add(uid);
  try {
    let e = cur.pcs.get(uid);
    if (!e || fresh) e = await newPeer(uid);
    e.makingOffer = true;
    await e.pc.setLocalDescription(await e.pc.createOffer());
    await gathered(e.pc);
    if (!cur || cur.pcs.get(uid) !== e) return;
    e.offeredAt = srvNow();
    await sendSig(uid, 'offer', e.sid, e.pc.localDescription.sdp);
  } catch (err) { console.warn('offer', err); }
  finally { const e = cur && cur.pcs.get(uid); if (e) e.makingOffer = false; if (cur) cur.offering.delete(uid); }
}
async function onSig(m) {
  if (!cur || m.to !== me()) return;
  const [kind, sidK] = String(m.kind || '').split('|');
  m = { ...m, kind, sid: m.sid || sidK || '' };
  try {
    if (m.kind === 'offer') {
      let e = cur.pcs.get(m.from);
      if (!e || e.sid !== m.sid) e = await newPeer(m.from, m.sid); // новое соединение
      const pc = e.pc;
      const collision = e.makingOffer || pc.signalingState !== 'stable';
      const polite = offerer(me(), m.from) !== me();
      if (collision && !polite) return; // встречное предложение — уступает вежливая сторона
      if (collision) await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      if (cur && cur.pcs.get(m.from) === e) await sendSig(m.from, 'answer', e.sid, pc.localDescription.sdp);
    } else if (m.kind === 'mix') {
      try { onMix(JSON.parse(m.sdp), m.from); } catch { /* ignore */ }
    } else if (m.kind === 'answer') {
      const e = cur.pcs.get(m.from);
      if (e && (e.sid === m.sid || !m.sid) && e.pc.signalingState === 'have-local-offer') await e.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
    }
  } catch (err) { console.warn('call sig', err); }
}

// кто говорит — подсвечиваем
let actx = null;
function levelMeter(stream) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const src = actx.createMediaStreamSource(stream), an = actx.createAnalyser(); an.fftSize = 256;
    src.connect(an);
    return an;
  } catch { return null; }
}
const loud = (an) => { if (!an) return 0; const d = new Uint8Array(an.frequencyBinCount); an.getByteFrequencyData(d); return d.reduce((a, b) => a + b, 0) / d.length; };

// гудки, пока друг не взял трубку: 425 Гц, 1 секунда звука и 3 тишины (как в обычном телефоне)
let rbTimer = 0;
function ringback(on) {
  if (!on) { if (rbTimer) { clearInterval(rbTimer); rbTimer = 0; } return; }
  if (rbTimer) return;
  const beep = () => {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume().catch(() => {});
      const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = 425;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.03);
      g.gain.setValueAtTime(0.12, t + 0.97); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 1.02);
    } catch { /* ignore */ }
  };
  beep(); rbTimer = setInterval(beep, 4000);
}
// iPhone и некоторые Android: звук можно включить только сразу после нажатия — «будим» его заранее
function unlockAudio() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    const b = actx.createBuffer(1, 1, 22050), src = actx.createBufferSource(); src.buffer = b; src.connect(actx.destination); src.start(0);
  } catch { /* ignore */ }
}

// ---------- окно звонка ----------
const cards = new Map();
async function nickOf(uid) { if (!cards.has(uid)) cards.set(uid, await cardOf(uid).catch(() => ({ uid, nick: 'друг' }))); return cards.get(uid); }

function paint() {
  if (!cur || !cur.ui) return;
  const d = cur.data || {}, inn = d.in || [], members = d.members || [];
  const others = members.filter((x) => x !== me());
  const waiting = inn.length <= 1;
  const allDeclined = others.length && others.every((x) => (d.declined || []).includes(x));
  cur.ui.status.textContent = waiting ? (allDeclined ? 'Не отвечает' : 'Звоним…') : timer();
  ringback(waiting && !allDeclined && d.host === me());
  const owner = ownerOf(d), iOwn = owner === me();
  cur.ui.tiles.replaceChildren(...[me(), ...others].map((uid) => {
    const c = cards.get(uid) || { nick: '…' };
    const here = inn.includes(uid);
    const off = !here && (d.declined || []).includes(uid);
    const e = cur.pcs.get(uid);
    const st = e ? e.pc.connectionState : '';
    const shows = sharing(uid);
    const t = h('div', { class: `cl-tile${here ? ' here' : ''}${off ? ' off' : ''}${(d.muted || {})[uid] ? ' muted' : ''}${shows ? ' sharing' : ''}`, 'data-uid': uid },
      h('span', { class: 'cl-tav' }, h('img', { src: avSrc(c.avatar), alt: '' })),
      h('b', { text: uid === me() ? 'Вы' : c.nick || 'друг' }, uid === owner && members.length > 2 ? h('i', { class: 'cl-own', title: 'Владелец звонка' }, mi('star')) : null),
      h('small', { text: shows ? 'показывает экран' : (d.muted || {})[uid] ? 'микрофон выключен' : here ? (uid === me() || st === 'connected' ? 'в звонке' : st === 'failed' || st === 'disconnected' ? 'переподключение…' : 'соединение…') : off ? (cur.ever.has(uid) ? 'вышел(а)' : 'не взял(а) трубку') : 'звоним…' }),
      off && uid !== me() ? h('button', { type: 'button', class: 'cl-act', onclick: () => reinvite(uid) }, mi('phone'), h('span', { text: 'Позвать' })) : null,
      iOwn && uid !== me() && !off ? h('button', { type: 'button', class: 'cl-kick', title: here ? 'Убрать из звонка' : 'Отменить вызов', 'aria-label': here ? 'Убрать из звонка' : 'Отменить вызов', onclick: () => kick(uid) }, mi('close')) : null);
    if (!cards.has(uid)) nickOf(uid).then(paint);
    return t;
  }));
  cur.ui.mute.classList.toggle('off', cur.muted);
  cur.ui.mute.replaceChildren(mi(cur.muted ? 'mic-off' : 'mic'), h('span', { text: cur.muted ? 'Включить' : 'Микрофон' }));
  cur.ui.add.hidden = members.length >= MAX && !members.some((x) => x !== me() && !inn.includes(x) && (d.declined || []).includes(x));
  if (cur.ui.share) {
    cur.ui.share.classList.toggle('on', Boolean(cur.screen));
    cur.ui.share.lastChild.textContent = cur.screen ? 'Остановить' : 'Экран';
  }
  paintScreen();
}
// владелец звонка: кто позвонил (а если он вышел — кто дольше всех в звонке)
const ownerOf = (d) => { const inn = (d && d.in) || []; return d && inn.includes(d.host) ? d.host : inn[0] || (d && d.host); };
const sharing = (uid) => (uid === me() ? Boolean(cur && cur.screen) : liveVideo(cur && cur.pcs.get(uid)));
const liveVideo = (e) => Boolean(e && e.video && e.video.getVideoTracks().some((t) => t.readyState === 'live'));
async function kick(uid) {
  if (!cur || ownerOf(cur.data) !== me() || uid === me()) return;
  const here = (cur.data.in || []).includes(uid);
  try {
    await updateDoc(doc(db, 'calls', cur.id), { in: arrayRemove(uid), declined: arrayUnion(uid) });
    const c = await nickOf(uid); toast(here ? `${c.nick || 'Друг'} убран(а) из звонка` : `Вызов для ${c.nick || 'друга'} отменён`);
  } catch { toast('Не получилось'); }
}
// позвать снова того, кто не взял трубку, отклонил или вышел
async function reinvite(uid) {
  if (!cur || (cur.data.in || []).includes(uid)) return;
  try {
    await updateDoc(doc(db, 'calls', cur.id), { declined: arrayRemove(uid), [`ping.${me()}`]: srvNow() });
    pushTo(uid, 'call', 'Звонок MKW', `${myNick()} зовёт вас в звонок`, `call-${cur.id}`, `./#call=${cur.id}`);
    const c = await nickOf(uid); toast(`Звоним ${c.nick || 'другу'}…`);
  } catch { toast('Не получилось позвать'); }
}
const timer = () => { const s = Math.floor((srvNow() - (cur.t0 || srvNow())) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// показ экрана: видно всех, кто показывает (хоть двоих сразу); у показывающего — ещё плашка «Вы показываете экран»
function paintScreen() {
  if (!cur || !cur.ui) return;
  const area = cur.ui.screen;
  const shares = [...cur.pcs].filter(([, e]) => liveVideo(e)).map(([uid, e]) => ({ uid, stream: e.video }));
  const mine = Boolean(cur.screen);
  if (!shares.length && !mine) { area.hidden = true; area.replaceChildren(); cur.ui.box.classList.remove('has-screen', 'me-share'); return; }
  area.hidden = false;
  cur.ui.box.classList.add('has-screen');
  cur.ui.box.classList.toggle('me-share', mine && !shares.length);
  area.classList.toggle('multi', shares.length > 1);
  const keep = new Map([...area.querySelectorAll('.cs-item')].map((n) => [n.dataset.uid, n]));
  const kids = [];
  if (mine) kids.push(area.querySelector('.cs-mine') || h('div', { class: 'cs-mine' }, mi('screen'), h('span', { text: 'Вы показываете экран' }), h('button', { class: 'btn tonal', type: 'button', onclick: stopShare }, 'Остановить')));
  for (const { uid, stream } of shares) {
    let n = keep.get(uid);
    if (!n || n.querySelector('video').srcObject !== stream) {
      const v = h('video', { autoplay: '', playsinline: '' });
      v.srcObject = stream;
      v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
      const c = cards.get(uid) || { nick: 'друг' };
      n = h('div', { class: 'cs-item', 'data-uid': uid }, v,
        h('div', { class: 'cs-bar' }, h('span', { text: `${c.nick || 'Друг'} показывает экран` }),
          h('button', { class: 'cs-full', type: 'button', 'aria-label': 'На весь экран', title: 'На весь экран', onclick: () => { (v.requestFullscreen || v.webkitRequestFullscreen || v.webkitEnterFullscreen || (() => {})).call(v); } }, mi('fullscreen'))));
    }
    kids.push(n);
  }
  if (kids.length !== area.children.length || kids.some((k, i) => area.children[i] !== k)) area.replaceChildren(...kids);
}

async function startShare() {
  if (!cur || cur.screen) { stopShare(); return; }
  if (!canShare()) { toast('Показывать экран можно с компьютера'); return; }
  let s;
  try { s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 } }, audio: true }); }
  catch { return; } // передумали в окне выбора
  if (!cur) { s.getTracks().forEach((t) => t.stop()); return; }
  cur.screen = s;
  const v = s.getVideoTracks()[0];
  if (v) { v.contentHint = 'detail'; v.addEventListener('ended', stopShare); }
  cur.pcs.forEach((e) => { e.ss = s.getTracks().map((t) => e.pc.addTrack(t, s)); });
  try { await updateDoc(doc(db, 'calls', cur.id), { screen: me() }); } catch { /* ignore */ }
  paint();
  toast('Вы показываете экран');
}
async function stopShare() {
  if (!cur || !cur.screen) return;
  const s = cur.screen; cur.screen = null;
  cur.pcs.forEach((e) => { e.ss.forEach((sn) => { try { e.pc.removeTrack(sn); } catch { /* ignore */ } }); e.ss = []; });
  s.getTracks().forEach((t) => t.stop());
  try { if (cur.data.screen === me()) await updateDoc(doc(db, 'calls', cur.id), { screen: '' }); } catch { /* ignore */ }
  paint();
}

// окно звонка можно перетаскивать за верхнюю полосу (и свёрнутую плашку тоже)
const POS = 'mkw.call.pos';
function placeBox(box, x, y) {
  const w = box.offsetWidth, hgt = box.offsetHeight;
  const nx = Math.max(8, Math.min(window.innerWidth - w - 8, x)), ny = Math.max(8, Math.min(window.innerHeight - hgt - 8, y));
  box.style.left = `${nx}px`; box.style.top = `${ny}px`;
  box.classList.add('placed');
  return [nx, ny];
}
function dragBox(box, handle) {
  let sx = 0, sy = 0, bx = 0, by = 0, moved = false, id = null;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const r = box.getBoundingClientRect();
    sx = e.clientX; sy = e.clientY; bx = r.left; by = r.top; moved = false; id = e.pointerId;
    handle.setPointerCapture(id);
  });
  handle.addEventListener('pointermove', (e) => {
    if (id !== e.pointerId) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    moved = true; box.classList.add('dragging');
    placeBox(box, bx + dx, by + dy);
  });
  const up = (e) => {
    if (id !== e.pointerId) return;
    id = null; box.classList.remove('dragging');
    if (moved) {
      box.dataset.dragged = '1'; setTimeout(() => { delete box.dataset.dragged; }, 50);
      const r = box.getBoundingClientRect();
      try { localStorage.setItem(POS, JSON.stringify({ x: r.left / window.innerWidth, y: r.top / window.innerHeight })); } catch { /* ignore */ }
    }
  };
  handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
  handle.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) box.classList.toggle('mini'); });
  window.addEventListener('resize', () => { if (box.classList.contains('placed')) { const r = box.getBoundingClientRect(); placeBox(box, r.left, r.top); } });
}

function buildUi() {
  const status = h('div', { class: 'call-status', text: 'Звоним…' });
  const tiles = h('div', { class: 'call-tiles' });
  const screen = h('div', { class: 'call-screen', hidden: '' });
  const mute = h('button', { class: 'call-btn', type: 'button', onclick: toggleMute }, mi('mic'), h('span', { text: 'Микрофон' }));
  const share = canShare() ? h('button', { class: 'call-btn share', type: 'button', onclick: startShare }, mi('screen'), h('span', { text: 'Экран' })) : null;
  const add = h('button', { class: 'call-btn', type: 'button', onclick: addPeople }, mi('person-add'), h('span', { text: 'Добавить' }));
  const music = h('button', { class: 'call-btn mix', type: 'button', onclick: openMix }, mi('playlist'), h('span', { text: 'Музыка' }));
  const mixbar = h('button', { class: 'call-mixbar', type: 'button', hidden: '', onclick: openMix });
  const sec = h('div', { class: 'call-sec' }, mi('shield'), h('span', { text: 'Звонок зашифрован: голос и экран идут напрямую между вами' }));
  const end = h('button', { class: 'call-btn end', type: 'button', onclick: () => leave() }, mi('call-end'), h('span', { text: 'Завершить' }));
  const min = h('button', { class: 'call-min', type: 'button', 'aria-label': 'Свернуть', title: 'Свернуть', onclick: (e) => { e.stopPropagation(); box.classList.toggle('mini'); } }, h('i'));
  const top = h('div', { class: 'call-top', title: 'Перетащите, чтобы подвинуть окно' }, h('span', { class: 'call-grip' }), h('b', { text: 'Звонок MKW' }), status, min);
  const box = h('div', { class: 'call-ui' }, top, screen, tiles, mixbar, h('div', { class: 'call-bar' }, mute, share, music, add, end), sec);
  box.addEventListener('click', (e) => { if (box.dataset.dragged) return; if (box.classList.contains('mini') && !e.target.closest('.call-btn, .call-min')) box.classList.remove('mini'); });
  document.body.appendChild(box);
  dragBox(box, top);
  try {
    const p = JSON.parse(localStorage.getItem(POS) || 'null');
    if (p && window.innerWidth >= 700) requestAnimationFrame(() => placeBox(box, p.x * window.innerWidth, p.y * window.innerHeight));
  } catch { /* ignore */ }
  requestAnimationFrame(() => box.classList.add('show'));
  return { box, status, tiles, screen, mute, share, add, end, music, mixbar };
}

// «говорит» — обводка у плитки + таймер
let loop = 0;
function tick() {
  if (!cur) return;
  if (cur.ui && !document.hidden) {
    cur.ui.box.querySelectorAll('.cl-tile').forEach((t) => {
      const uid = t.dataset.uid; const e = cur.pcs.get(uid);
      const lv = uid === me() ? (cur.muted ? 0 : loud(cur.myAn)) : loud(e && e.an);
      t.classList.toggle('talk', lv > 18);
    });
    if ((cur.data.in || []).length > 1) cur.ui.status.textContent = timer();
  }
  // 7 раз в секунду хватает для обводки «говорит», а телефон не греется (раньше — каждый кадр)
  loop = setTimeout(tick, 140);
}

async function toggleMute() {
  if (!cur) return;
  cur.muted = !cur.muted;
  cur.local.getAudioTracks().forEach((t) => { t.enabled = !cur.muted; });
  paint();
  try { await updateDoc(doc(db, 'calls', cur.id), { [`muted.${me()}`]: cur.muted }); } catch { /* ignore */ }
}

async function addPeople() {
  if (!cur) return;
  const members = cur.data.members || [], inn = cur.data.in || [];
  const again = members.filter((x) => x !== me() && !inn.includes(x) && (cur.data.declined || []).includes(x));
  const ids = [...again, ...(members.length < MAX ? friendIds().filter((x) => !members.includes(x)) : [])];
  if (!ids.length) { toast(members.length >= MAX ? 'В звонке может быть до 4 человек' : 'Больше некого добавить — пригласите друзей в MKW'); return; }
  const list = h('div', { class: 'lb-list' }, h('p', { class: 'profile-note', text: 'Загрузка…' }));
  openSheet(members.length < MAX ? `Добавить в звонок (ещё ${MAX - members.length})` : 'Позвать снова', list);
  const cs = await friendCards(ids.slice(0, 60));
  list.replaceChildren(...cs.map((u) => h('button', { type: 'button', class: 'lb-row fr-pick', onclick: async () => {
    if (!cur) return;
    if ((cur.data.members || []).includes(u.uid)) { closeSheet(); reinvite(u.uid); return; }
    if ((cur.data.members || []).length >= MAX) { toast('В звонке может быть до 4 человек'); return; }
    try {
      await updateDoc(doc(db, 'calls', cur.id), { members: arrayUnion(u.uid) });
      closeSheet(); toast(`Звоним ${u.nick}…`);
      pushTo(u.uid, 'call', 'Звонок MKW', `${myNick()} зовёт вас в общий звонок`, `call-${cur.id}`, `./#call=${cur.id}`);
    } catch { toast('Не получилось. Админу нужно обновить правила Firestore'); }
  } }, h('span', { class: 'lb-av' }, h('img', { src: avSrc(u.avatar), alt: '' })), h('div', { class: 'lb-body' }, h('div', { class: 'lb-nick' }, h('span', { text: u.nick })), again.includes(u.uid) ? h('small', { class: 'lb-sub', text: 'позвать снова' }) : null), h('span', { class: 'fr-send' }, mi(again.includes(u.uid) ? 'phone' : 'add')))));
}

async function getMic() {
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
}

// подписки на документ звонка и на адресованные мне сообщения
function attach(id) {
  cur.unsubDoc = onSnapshot(doc(db, 'calls', id), (s) => {
    if (!cur) return;
    if (!s.exists()) { finish('Звонок завершён'); return; }
    const prevIn = (cur.data && cur.data.in) || [];
    cur.data = s.data();
    const inn = cur.data.in || [];
    inn.forEach((x) => cur.ever.add(x));
    if (inn.length > 1 && !cur.t0) cur.t0 = srvNow();
    prevIn.filter((x) => !inn.includes(x) && x !== me()).forEach((x) => { dropPeer(x); nickOf(x).then((c) => toast(`${c.nick} вышел(а) из звонка`)); });
    if (!inn.includes(me()) && cur.joined) { if (!cur.leaving) finish((cur.data.declined || []).includes(me()) ? 'Вас убрали из звонка' : 'Звонок завершён'); return; }
    // все остальные вышли — звонок закончен
    if (cur.t0 && inn.length <= 1) { leave('Звонок завершён'); return; }
    if (inn.includes(me())) {
      for (const x of (cur.data.members || [])) {
        if (x === me() || offerer(me(), x) !== me() || (cur.data.declined || []).includes(x)) continue;
        const e = cur.pcs.get(x);
        if (inn.includes(x)) {
          // друг взял трубку: если заготовка устарела (больше 25 с) — отправляем свежую
          if (!e) offerTo(x);
          else if (e.pc.signalingState === 'have-local-offer' && srvNow() - e.offeredAt > 25000) offerTo(x, true);
        } else if (!e && cur.data.host === me()) offerTo(x); // ещё звонит — готовим соединение заранее
      }
    }
    (cur.data.declined || []).forEach((x) => { if (!inn.includes(x) && cur.pcs.has(x)) dropPeer(x); });
    // если все, кому звонили, отклонили — завершаем
    const others = (cur.data.members || []).filter((x) => x !== me());
    if (inn.length <= 1 && others.length && others.every((x) => (cur.data.declined || []).includes(x))) { if (!cur.noAnsT) { const cid0 = cur.id; cur.noAnsT = setTimeout(() => { if (cur && cur.id === cid0) leave('Не отвечает'); }, 1500); } }
    paint();
  }, () => finish('Звонок завершён'));
  cur.unsubSig = onSnapshot(query(collection(db, 'calls', id, 'sig'), where('to', '==', me()), limit(60)), (s) => {
    const fresh = [];
    s.docChanges().forEach((ch) => {
      if (ch.type !== 'added') return;
      const m = ch.doc.data();
      if (srvNow() - (m.at || 0) < 120000 && !cur.seen.has(ch.doc.id)) { cur.seen.add(ch.doc.id); fresh.push(m); }
      deleteDoc(ch.doc.ref).catch(() => {});
    });
    // по порядку: сначала старые предложения, потом новые
    fresh.sort((a, b) => (a.at || 0) - (b.at || 0)).forEach((m) => { cur.sigQ = cur.sigQ.then(() => onSig(m)); });
  }, () => { /* ignore */ });
  // «я ещё тут» раз в 12 секунд — по этому видно, что звонок живой
  cur.alive = setInterval(() => { updateDoc(doc(db, 'calls', id), { [`ping.${me()}`]: srvNow() }).catch(() => {}); }, 12000);
}

async function begin(id, data) {
  cur = { id, data, local: null, pcs: new Map(), offering: new Set(), muted: false, t0: 0, seen: new Set(), ever: new Set(data.in || []), joined: false, screen: null, sigQ: Promise.resolve(), mix: [], mixPlaying: -1 };
  setInCall(true);
  cur.ui = buildUi();
  iceServers().catch(() => {});
  const c0 = cur;
  let mic;
  try { mic = await getMic(); }
  catch { if (cur === c0) finish('Нет доступа к микрофону. Разрешите его в настройках браузера'); return false; }
  // звонок закончился, пока спрашивали разрешение, — микрофон сразу выключаем
  if (cur !== c0) { mic.getTracks().forEach((t) => t.stop()); return false; }
  cur.local = mic;
  cur.myAn = levelMeter(cur.local);
  if (player.st.playing) { cur.resume = true; player.pause(); }
  attach(id);
  tick();
  return true;
}

// Позвонить одному другу (или нескольким — до 4 вместе с вами)
let starting = false, lastEnd = 0;
export async function startCall(uids) {
  uids = [...new Set(uids)].filter((x) => x && x !== me()).slice(0, MAX - 1);
  if (cur) { toast((cur.data.in || []).length > 1 ? 'Вы уже в звонке' : 'Вы уже звоните'); cur.ui && cur.ui.box.classList.remove('mini'); return; }
  if (starting) { toast('Вы уже звоните'); return; }
  if (ringing) { toast('Вам сейчас звонят — сначала ответьте или отклоните'); return; }
  // защита от «спама звонками»: между звонками — небольшая пауза
  if (Date.now() - lastEnd < 3000) { toast('Подождите пару секунд перед новым звонком'); return; }
  if (!uids.length || !uids.every(isFriend)) { toast('Звонить можно только друзьям'); return; }
  // с этими людьми звонок уже идёт (вы вышли или пропустили) — возвращаемся в него, а не создаём второй
  const live = liveCallFor(uids, uids.length > 1);
  if (live && live.count > 0) { joinLive(live.id); return; }
  if (uids.length === 1 && isBlocked(uids[0])) { toast('Звонки с этим человеком ограничены'); return; }
  if (!window.RTCPeerConnection || !navigator.mediaDevices) { toast('Этот браузер не умеет звонить'); return; }
  askNotify();
  unlockAudio();
  const id = `${me()}_${srvNow().toString(36)}`;
  const data = { host: me(), members: [me(), ...uids], in: [me()], muted: {}, ping: { [me()]: srvNow() }, declined: [], at: srvNow() };
  starting = true;
  try {
    try { await setDoc(doc(db, 'calls', id), data); }
    catch { toast('Звонок не начался. Админу нужно обновить правила Firestore'); return; }
    // пуш на телефон и компьютер — даже если у друга MKW закрыт
    uids.forEach((u) => pushTo(u, 'call', uids.length > 1 ? 'Общий звонок MKW' : 'Звонок MKW', `${myNick()} звонит вам`, `call-${id}`, `./#call=${id}`));
    if (!(await begin(id, data))) { deleteDoc(doc(db, 'calls', id)).catch(() => {}); return; }
  } finally { starting = false; }
  cur.joined = true;
  paint();
  // никто не взял трубку за 45 секунд — заканчиваем
  cur.noAnswer = setTimeout(() => { if (cur && cur.id === id && (cur.data.in || []).length <= 1) leave('Не отвечает'); }, 45000);
}

async function join(id, data) {
  unlockAudio();
  // не получилось ответить (нет микрофона, нет сети) — этот звонок больше не звонит по кругу
  if (!(await begin(id, data))) { setQuiet(id); return; }
  try { await updateDoc(doc(db, 'calls', id), { in: arrayUnion(me()), declined: arrayRemove(me()), [`ping.${me()}`]: srvNow() }); cur.joined = true; }
  catch { setQuiet(id); finish('Не получилось подключиться'); return; }
  paint();
}

export async function leave(reason) {
  if (!cur || cur.leaving) return; // двойное нажатие «Завершить» — не дублируем событие в чате и пуш
  const c = cur, id = c.id, last = (c.data.in || []).filter((x) => x !== me()).length === 0;
  c.leaving = true;
  // кто так и не взял трубку — получит «пропущенный звонок»
  if (c.data.host === me()) {
    (c.data.members || []).filter((x) => x !== me() && !c.ever.has(x) && !(c.data.declined || []).includes(x))
      .forEach((x) => pushTo(x, 'missed', 'Пропущенный звонок', `${myNick()} звонил(а) вам в MKW`, `call-${id}`, `./#chat=${me()}`));
  }
  // в переписку: «пропущенный», «отклонил», «звонок · N мин» (только звонок вдвоём)
  const mem = c.data.members || [];
  if (mem.length === 2) {
    const other = mem.find((x) => x !== me());
    if (c.t0 && !reason) postCallEvent(other, 'ended', Math.round((srvNow() - c.t0) / 1000));
    else if (!c.t0 && c.data.host === me()) {
      if ((c.data.declined || []).includes(other)) nickOf(other).then((u) => postCallEvent(other, 'declined', 0, u.nick || 'Друг'));
      else postCallEvent(other, 'missed');
    }
  }
  try {
    if (last) await deleteDoc(doc(db, 'calls', id));
    // «вышел» — в declined: иначе общий звонок тут же зазвонит снова (в нём же ещё есть люди)
    else await updateDoc(doc(db, 'calls', id), { in: arrayRemove(me()), declined: arrayUnion(me()), ...(c.data.screen === me() ? { screen: '' } : {}) });
  } catch { /* ignore */ }
  finish(reason || 'Звонок завершён');
}

function finish(text) {
  if (!cur) return;
  const c = cur; cur = null; lastEnd = Date.now();
  clearTimeout(loop); clearInterval(c.alive); clearInterval(c.mixTimer); clearTimeout(c.noAnswer); ringback(false);
  try { c.unsubDoc && c.unsubDoc(); c.unsubSig && c.unsubSig(); } catch { /* ignore */ }
  c.pcs.forEach((e) => { clearTimeout(e.lost); try { e.pc.close(); } catch { /* ignore */ } if (e.audio) e.audio.remove(); });
  if (c.local) c.local.getTracks().forEach((t) => t.stop());
  if (c.screen) c.screen.getTracks().forEach((t) => t.stop());
  if (c.ui) { c.ui.box.classList.remove('show'); setTimeout(() => c.ui.box.remove(), 350); }
  setInCall(false);
  if (text) toast(text);
  if (c.resume) player.toggle();
  setTimeout(evalCalls, 0);
}

// ---------- входящие звонки ----------
let unsubIn = null, ringing = null;
// звонки, которые уже прозвенели и их не взяли: снова звонят, только если позовут заново. Помним и после перезапуска.
const QK = 'mkw.calls.quiet';
const quiet = new Map((() => { try { return Object.entries(JSON.parse(localStorage.getItem(QK) || '{}')).filter(([, t]) => Date.now() - t < 3600000); } catch { return []; } })());
const setQuiet = (id) => { quiet.set(id, Date.now()); try { localStorage.setItem(QK, JSON.stringify(Object.fromEntries([...quiet].slice(-30)))); } catch { /* ignore */ } };
// Звонок «живой», если кто-то из тех, кто в нём, недавно подавал сигнал. Иначе это повисший звонок:
// человек закрыл приложение или пропала сеть — такой звонок не должен звонить снова и снова.
const FRESH = 40000;
const lastPing = (c) => Math.max(Number(c.at) || 0, ...(c.in || []).filter((x) => x !== me()).map((x) => Number((c.ping || {})[x]) || 0));
const liveCalls = new Map(); // id → данные идущего звонка, в котором я участник
const liveSubs = new Set();
let liveSig = '', lastDocs = [], onRingCb = null, liveT = 0;
export function onLiveCalls(cb) { liveSubs.add(cb); return () => liveSubs.delete(cb); }
/** Идущий звонок для чата: вдвоём — с этим человеком, группа — общий звонок её участников. */
export function liveCallFor(uids, group) {
  const set = new Set(uids);
  for (const [id, c] of liveCalls) {
    const others = (c.members || []).filter((x) => x !== me());
    const ok = group ? (others.length > 1 && others.every((x) => set.has(x))) : (others.length === 1 && set.has(others[0]));
    if (ok) return { id, data: c, mine: Boolean(cur && cur.id === id), count: (c.in || []).length, at: Number(c.at) || 0 };
  }
  return null;
}
/** Вернуться в идущий звонок (вышли сами или вас позвали снова). */
export function joinLive(id) {
  if (cur) { if (cur.id === id) cur.ui && cur.ui.box.classList.remove('mini'); else toast('Сначала завершите текущий звонок'); return; }
  const c = liveCalls.get(id);
  if (!c) { toast('Звонок уже завершён'); return; }
  if (ringing && ringing.id === id) stopRing();
  join(id, c);
}
function evalCalls() {
  const now = srvNow();
  const seen = new Set();
  lastDocs.forEach((d) => {
    const c = d.data();
    const inn = c.in || [];
    const last = lastPing(c);
    if (last < now - 600000) { deleteDoc(d.ref).catch(() => {}); return; } // давно повисший — убираем
    const mineNow = cur && cur.id === d.id;
    const fresh = mineNow || (inn.some((x) => x !== me()) && last > now - FRESH);
    if (!fresh) { if (ringing && ringing.id === d.id) { stopRing(); setQuiet(d.id); } return; }
    seen.add(d.id); liveCalls.set(d.id, c);
    if (mineNow) return;
    if (inn.includes(me()) || (c.declined || []).includes(me())) return;
    // звонок только от друзей (или от друга в общем звонке)
    if (!isFriend(c.host) && !inn.some((x) => x !== me() && isFriend(x))) return;
    if ((c.members || []).length === 2 && (isBlocked(c.host) || !inn.includes(c.host))) { if (ringing && ringing.id === d.id) stopRing('Звонок завершён'); return; }
    if (cur) { decline(d.id); return; } // уже в другом звонке — «занято»
    if (ringing && ringing.id === d.id) return;
    if (quiet.has(d.id)) return; // уже звонил и его не взяли — снова только если позовут заново
    if (ringing && ringing.id !== d.id) { decline(d.id); return; } // уже звонит другой — второму «занято»
    ring(d.id, c, onRingCb);
  });
  for (const id of [...liveCalls.keys()]) if (!seen.has(id)) liveCalls.delete(id);
  if (ringing && !seen.has(ringing.id)) stopRing('Звонок завершён');
  const sig = [...liveCalls].map(([id, c]) => `${id}:${(c.in || []).join(',')}:${cur && cur.id === id ? 1 : 0}`).join('|');
  if (sig !== liveSig) { liveSig = sig; liveSubs.forEach((f) => { try { f(); } catch { /* ignore */ } }); }
}
export function watchCalls(onRing) {
  if (unsubIn || !me()) return;
  onRingCb = onRing;
  try {
    unsubIn = onSnapshot(query(collection(db, 'calls'), where('members', 'array-contains', me()), limit(20)), (s) => { lastDocs = s.docs; evalCalls(); }, () => { /* старые правила */ });
    // «живость» звонка зависит от времени — сверяем раз в 5 секунд, даже если база молчит
    clearInterval(liveT); liveT = setInterval(() => { if (lastDocs.length || liveCalls.size) evalCalls(); }, 5000);
  } catch { /* ignore */ }
}
export function stopCalls() { if (unsubIn) { unsubIn(); unsubIn = null; } clearInterval(liveT); lastDocs = []; liveCalls.clear(); stopRing(); if (cur) leave(); }

// мелодия звонка без файлов: два коротких гудка каждые 2 секунды
let ringTimer = 0;
let ringAudio = null;
function ringtone(on) {
  clearInterval(ringTimer);
  if (ringAudio) { try { ringAudio.pause(); } catch { /* ignore */ } ringAudio = null; }
  if (!on) return;
  const rt = getRingtone();
  if (rt && rt.url) {
    ringAudio = new Audio(rt.url); ringAudio.loop = true; ringAudio.volume = 0.9;
    ringAudio.play().then(() => { if (navigator.vibrate) navigator.vibrate([300, 200, 300, 200, 300]); }).catch(() => { ringAudio = null; ringtoneBeep(); });
    return;
  }
  ringtoneBeep();
}
function ringtoneBeep() {
  const beep = () => {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume().catch(() => {});
      [0, 0.28].forEach((dt) => { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 660; g.gain.setValueAtTime(0.0001, actx.currentTime + dt); g.gain.exponentialRampToValueAtTime(0.18, actx.currentTime + dt + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dt + 0.22); o.connect(g).connect(actx.destination); o.start(actx.currentTime + dt); o.stop(actx.currentTime + dt + 0.25); });
    } catch { /* ignore */ }
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  };
  beep(); ringTimer = setInterval(beep, 2000);
}

async function ring(id, c, onRing) {
  stopRing();
  ringing = { id, box: null, t: 0 }; // сразу, чтобы не позвонить дважды
  iceServers().catch(() => {});
  const host = await nickOf(c.host);
  if (!ringing || ringing.id !== id) return;
  const many = (c.members || []).length > 2;
  const box = h('div', { class: 'call-in' },
    h('span', { class: 'ci-av' }, h('img', { src: avSrc(host.avatar), alt: '' })),
    h('div', { class: 'ci-txt' }, h('b', { text: host.nick || 'Друг' }), h('small', { text: many ? `Общий звонок · ${(c.members || []).length} человек` : 'Входящий звонок MKW' })),
    h('button', { class: 'ci-btn no', type: 'button', 'aria-label': 'Отклонить', onclick: () => decline(id) }, mi('call-end')),
    h('button', { class: 'ci-btn yes', type: 'button', 'aria-label': 'Принять', onclick: () => { stopRing(); join(id, c); } }, mi('phone')));
  document.body.appendChild(box);
  requestAnimationFrame(() => box.classList.add('show'));
  ringing.box = box;
  ringing.t = setTimeout(() => {
    stopRing();
    // не взяли трубку: в общем звонке помечаем «не взял(а)», чтобы не звонил по кругу, — позвать снова можно кнопкой
    if ((c.members || []).length > 2) decline(id); else setQuiet(id);
  }, 45000);
  ringtone(true);
  if (onRing) onRing(host.nick || 'Друг', many, id);
}
function stopRing(text) {
  ringtone(false);
  if (!ringing) return;
  clearTimeout(ringing.t);
  const b = ringing.box;
  if (b) { b.classList.remove('show'); setTimeout(() => b.remove(), 350); }
  ringing = null;
  if (text) toast(text);
}
async function decline(id) {
  stopRing();
  try { await updateDoc(doc(db, 'calls', id), { declined: arrayUnion(me()) }); } catch { /* ignore */ }
}

// закрыли вкладку посреди звонка — выходим, чтобы у других не висело
window.addEventListener('pagehide', () => { if (cur) leave(); });

// Выбрать, кому звонить (до 3 друзей — вместе с вами 4 человека)
export async function pickAndCall() {
  if (cur) { cur.ui && cur.ui.box.classList.remove('mini'); return; }
  warmCalls();
  const ids = friendIds();
  if (!ids.length) { toast('Звонить можно друзьям. Добавьте их в Профиль → Друзья'); return; }
  const chosen = new Set();
  const go = h('button', { class: 'btn btn-primary call-go', type: 'button', disabled: '' }, mi('phone'), h('span', { text: 'Позвонить' }));
  const list = h('div', { class: 'lb-list call-pick' }, h('p', { class: 'profile-note', text: 'Загрузка…' }));
  const note = h('p', { class: 'profile-note', text: 'Выберите до 3 друзей — в звонке будет до 4 человек.' });
  go.addEventListener('click', () => { const u = [...chosen]; closeSheet(); startCall(u); });
  openSheet('Звонок друзьям', h('div', {}, note, list, go));
  const cs = await friendCards(ids.slice(0, 60));
  const online = (u) => seenOnline(u.seen);
  list.replaceChildren(...cs.map((u) => {
    const b = h('button', { type: 'button', class: 'lb-row fr-pick', 'aria-pressed': 'false' },
      h('span', { class: 'lb-av' }, h('img', { src: avSrc(u.avatar), alt: '' }), online(u) ? h('i', { class: 'online-dot' }) : null),
      h('div', { class: 'lb-body' }, h('div', { class: 'lb-nick' }, h('span', { text: u.nick || 'друг' })), h('small', { class: 'lb-sub', text: online(u) ? 'в сети' : 'не в сети' })),
      h('span', { class: 'call-check' }, mi('check')));
    b.addEventListener('click', () => {
      if (chosen.has(u.uid)) chosen.delete(u.uid);
      else if (chosen.size >= MAX - 1) { toast('Можно выбрать до 3 друзей'); return; }
      else chosen.add(u.uid);
      b.setAttribute('aria-pressed', String(chosen.has(u.uid)));
      go.disabled = !chosen.size;
      go.querySelector('span').textContent = chosen.size > 1 ? `Позвонить (${chosen.size + 1} чел.)` : 'Позвонить';
    });
    return b;
  }));
}

// уведомления о звонках: просим разрешение при первом звонке (браузер разрешает спрашивать только по нажатию)
function askNotify() {
  try {
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().then((p) => { if (p === 'granted') enablePush(); });
  } catch { /* ignore */ }
}

// ---------- «Музыка вместе»: общий альбом, пока идёт звонок ----------
// Каждый добавляет песни из своих «Мне нравится», кнопка «Слушать вместе» включает их у всех сразу.
// Песни передаются тем же каналом, что и звонок (не нужно ничего менять в базе).
async function sendMix(to, op) {
  if (!cur) return;
  const payload=JSON.stringify(op);
  if(payload.length>29000)return;
  try { await addDoc(collection(db, 'calls', cur.id, 'sig'), { from: me(), to, kind: `mix|${Math.random().toString(36).slice(2, 8)}`, sdp: payload, at: srvNow() }); } catch { /* ignore */ }
}
function broadcastMix(op) { if (!cur) return; (cur.data.in || []).filter((x) => x !== me()).forEach((x) => sendMix(x, op)); }
const slim = (t, by) => ({ ...pickTrack(t), by });
function addMixTracks(list){
  if(!cur||!Array.isArray(list))return 0;
  let added=0;const have=new Set(cur.mix.map(t=>t.id));
  for(const t of list.slice(0,100)){
    if(cur.mix.length>=200||!t||typeof t.id!=='string'||!t.id||have.has(t.id)||!t.title||!t.artist)continue;
    cur.mix.push(slim(t,String(t.by||'').slice(0,100)));have.add(t.id);added++;
  }
  return added;
}
function stateMix(c){
  const t=player.queue.current,i=c.mix.findIndex(x=>x.id===t?.id);
  if(i<0||c.mixPlaying<0)return null;
  return {op:'state',i,trackId:t.id,track:slim(t,myNick()),position:player.getPlaybackTime(),
    at:srvNow(),term:c.mixTerm,playing:Boolean(player.st.playing||player.st.loading),rate:player.getRate()};
}
function publishMix(force=false,to=null){
  const c=cur;if(!c||c.mixLeader!==me())return;
  const d=stateMix(c);if(!d)return;
  const prev=c.mixSent;
  const expected=prev?mixPosition(prev,d.at):null;
  const changed=!prev||prev.trackId!==d.trackId||prev.playing!==d.playing||prev.rate!==d.rate||expected===null||Math.abs(expected-d.position)>2;
  if(!force&&!changed&&d.at-prev.at<15000)return;
  if(!force&&player.st.loading&&prev?.trackId===d.trackId&&d.at-prev.at<15000)return;
  c.mixSent=d;c.mixOrder={at:d.at,term:d.term,from:me()};
  if(to)sendMix(to,d);else broadcastMix(d);
}
function tickMix(c){
  if(c.mixTimer)return;
  c.mixTimer=setInterval(()=>{
    if(cur!==c)return;
    if(c.mixLeader===me()&&c.mixPlaying>=0)publishMix();
  },1000);
}
function settleMix(c,d,token,attempt=0){
  if(cur!==c||c.mixToken!==token||player.queue.current?.id!==d.trackId)return;
  if(player.st.loading||!player.st.full){
    if(attempt<48)setTimeout(()=>settleMix(c,d,token,attempt+1),250);
    return;
  }
  const pos=mixPosition(d,srvNow(),player.st.duration||0);
  if(pos===null)return;
  if(Math.abs(player.getPlaybackTime()-pos)>1.1)player.seek(pos);
  if(d.playing&&!player.st.playing)player.toggle();
  if(!d.playing&&player.st.playing)player.pause();
}
function applyMix(d,from){
  const c=cur;
  if(!c||!newerMixState(c.mixOrder,d,from,srvNow()))return;
  if(d.track?.id===d.trackId)addMixTracks([d.track]);
  const i=mixIndex(c.mix,d);if(i<0)return;
  const wasMix=c.mixPlaying>=0;
  c.mixLeader=from;c.mixTerm=d.term;c.mixOrder={at:d.at,term:d.term,from};c.mixSent=null;
  c.mixPlaying=i;c.resume=false;
  const token=(c.mixToken||0)+1;c.mixToken=token;
  if(d.rate!==player.getRate())player.setRate(d.rate);
  if(!wasMix||player.queue.current?.id!==d.trackId||!player.st.mode&&!player.st.loading){
    const pos=mixPosition(d,srvNow(),c.mix[i].duration);
    if(pos===null)return;
    player.playTracks(c.mix,i,pos);
    if(player.getVolume()>0.55)player.setVolume(0.55);
  }
  settleMix(c,d,token);
  tickMix(c);paintMix();
}
function onMix(op, from) {
  if (!cur || !op || !(cur.data.in||[]).includes(from)) return;
  if (op.op === 'add' && Array.isArray(op.list)) {
    const n=addMixTracks(op.list);
    if(n)nickOf(from).then(u=>toast(`${u.nick||'Друг'} добавил(а) в общий альбом: ${n}`));
  } else if (op.op === 'sync' && Array.isArray(op.list)) {
    addMixTracks(op.list);
    if(op.i>=0&&!cur.mixOrder)playMix(op.i,false,from);
  } else if (op.op === 'state') {
    applyMix(op,from);
  } else if (op.op === 'play') {
    if(op.version===2)return; // Modern clients apply the timestamped state, even if it arrives first.
    // Older clients understand the index; modern clients get a stable ID as well.
    if(op.track?.id===op.trackId)addMixTracks([op.track]);
    const i=mixIndex(cur.mix,op);
    if(i>=0&&!(cur.mixOrder?.from===from&&player.queue.current?.id===cur.mix[i].id))playMix(i,false,from);
  } else if (op.op === 'stop') { player.pause(); cur.mixPlaying=-1;cur.mixLeader='';cur.mixToken=(cur.mixToken||0)+1; }
  paintMix();
}
function playMix(i, tell, from='') {
  if (!cur || !cur.mix[i]) return;
  cur.mixToken=(cur.mixToken||0)+1;
  cur.mixPlaying=i;cur.mixLeader=tell?me():from;cur.mixSent=null;
  if(tell)cur.mixTerm=Math.max(srvNow(),(cur.mixOrder?.term||0)+1);
  cur.resume=false;
  player.playTracks(cur.mix,i);
  if(player.getVolume()>0.55)player.setVolume(0.55);
  if(tell){
    // Compatibility play message once; subsequent messages carry time/identity.
    broadcastMix({op:'play',version:2,i,trackId:cur.mix[i].id,track:cur.mix[i]});
    publishMix(true);
  }
  tickMix(cur);paintMix();
}
function paintMix() {
  if (!cur || !cur.ui) return;
  const t = player.queue.current;
  const on = cur.mixPlaying >= 0 && t && cur.mix.some((x) => x.id === t.id);
  cur.ui.mixbar.hidden = !cur.mix.length;
  cur.ui.mixbar.replaceChildren(mi('playlist'), h('span', { text: on ? `Вместе: ${t.artist} — ${t.title}` : `Общий альбом · ${cur.mix.length} ${cur.mix.length === 1 ? 'песня' : cur.mix.length < 5 ? 'песни' : 'песен'}` }), h('i', { text: '›' }));
  if (mixList) renderMixList();
}
player.onPlayer(ev=>{
  if(!cur||ev!=='track')return;
  if(cur.mixPlaying>=0){
    const idx=cur.mix.findIndex(t=>t.id===player.queue.current?.id);
    if(idx<0){cur.mixPlaying=-1;cur.mixLeader='';cur.mixToken=(cur.mixToken||0)+1;}
    else cur.mixPlaying=idx;
  }
  paintMix();
});

let mixList = null;
function renderMixList() {
  if (!mixList || !document.body.contains(mixList)) { mixList = null; return; }
  const cur2 = player.queue.current;
  mixList.replaceChildren(...(cur.mix.length ? cur.mix.map((t, i) => h('button', { type: 'button', class: `mix-row${cur2 && cur2.id === t.id ? ' on' : ''}`, onclick: () => playMix(i, true) },
    h('img', { src: t.artwork || 'assets/mkw-logo.png', alt: '', loading: 'lazy' }),
    h('span', {}, h('b', { text: t.title }), h('small', { text: `${t.artist}${t.by ? ` · добавил(а) ${t.by}` : ''}` })),
    mi(cur2 && cur2.id === t.id ? 'headphones' : 'play-circle'))) : [h('p', { class: 'profile-note', text: 'Пока пусто. Добавьте любимые песни — у друга они тоже появятся.' })]));
}
function openMix() {
  if (!cur) return;
  mixList = h('div', { class: 'mix-list' });
  const addBtn = h('button', { class: 'btn tonal', type: 'button', onclick: pickLikes }, mi('heart'), ' Добавить из «Мне нравится»');
  const playBtn = h('button', { class: 'btn', type: 'button', onclick: () => { if (!cur.mix.length) { toast('Сначала добавьте песни'); return; } playMix(0, true); closeSheet(); } }, mi('play-circle'), ' Слушать вместе');
  const pauseAll=h('button',{class:'btn tonal',type:'button',onclick:()=>{
    if(!cur||cur.mixPlaying<0||!player.queue.current)return;
    cur.mixLeader=me();cur.mixTerm=Math.max(srvNow(),(cur.mixOrder?.term||0)+1);cur.mixToken=(cur.mixToken||0)+1;player.toggle();publishMix(true);tickMix(cur);
  }},mi('play-circle'),' Пауза / продолжить для всех');
  const saveBtn = h('button', { class: 'btn tonal', type: 'button', onclick: saveMix }, mi('playlist'), ' Сохранить в плейлист');
  openSheet('Музыка вместе', h('div', { class: 'pw-form mix' },
    h('p', { class: 'profile-note', text: 'Пока болтаете — соберите общий альбом: каждый добавляет песни из своих «Мне нравится», и они играют у всех сразу.' }),
    mixList, h('div', { class: 'mix-btns' }, addBtn, playBtn), pauseAll, saveBtn));
  renderMixList();
}
function pickLikes() {
  const likes = store.state.likes.slice(0, 200);
  if (!likes.length) { toast('В «Мне нравится» пока пусто'); return; }
  const chosen = new Set();
  const go = h('button', { class: 'btn', type: 'button', disabled: '' }, 'Добавить');
  const rows = likes.map((t) => {
    const b = h('button', { type: 'button', class: 'mix-row pick', 'aria-pressed': 'false' }, h('img', { src: t.artwork || 'assets/mkw-logo.png', alt: '', loading: 'lazy' }), h('span', {}, h('b', { text: t.title }), h('small', { text: t.artist })), h('span', { class: 'call-check' }, mi('check')));
    b.addEventListener('click', () => {
      if (chosen.has(t.id)) chosen.delete(t.id); else if (chosen.size >= 20) { toast('За раз — до 20 песен'); return; } else chosen.add(t.id);
      b.setAttribute('aria-pressed', String(chosen.has(t.id)));
      go.disabled = !chosen.size; go.textContent = chosen.size ? `Добавить (${chosen.size})` : 'Добавить';
    });
    return b;
  });
  go.addEventListener('click', () => {
    if (!cur) return;
    const add = likes.filter((t) => chosen.has(t.id) && !cur.mix.some((x) => x.id === t.id)).slice(0,Math.max(0,200-cur.mix.length)).map((t) => slim(t, myNick()));
    cur.mix.push(...add);
    for(let i=0;i<add.length;i+=5)broadcastMix({op:'add',list:add.slice(i,i+5)});
    toast(`Добавлено в общий альбом: ${add.length}`);
    openMix(); paintMix();
  });
  openSheet('Из «Мне нравится»', h('div', { class: 'pw-form' }, h('div', { class: 'mix-list tall' }, ...rows), go));
}
async function saveMix() {
  if (!cur || !cur.mix.length) { toast('Альбом пока пустой'); return; }
  try {
    const others = (cur.data.members || []).filter((x) => x !== me());
    const names = await Promise.all(others.slice(0, 2).map((x) => nickOf(x).then((u) => u.nick || 'друг')));
    const pid = await store.createPlaylist(`Вместе с ${names.join(', ')}`, cur.mix[0]);
    for (const t of cur.mix.slice(1)) await store.addToPlaylist(pid, t);
    toast('Сохранено в Библиотеку');
  } catch { toast('Не получилось сохранить'); }
}
