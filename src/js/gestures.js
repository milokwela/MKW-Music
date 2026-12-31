// Управление жестами через камеру (MediaPipe GestureRecognizer, модель грузится с CDN).
// Два пальца: следующий. Рок: предыдущий. Большой вверх: лайк. Средний палец: снять лайк. Большой вниз: дизлайк.
// Ладонь: пауза. Палец вверх: продолжить. Кулак: тише. Три пальца: громче.
import { h, toast, openSheet, closeSheet } from './ui.js';
import { mi } from './icons2.js';
import * as player from './player.js';
import * as store from './store.js';
import { dislike } from './wave.js';

const KEY = 'mkw.gestures';
const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task';
export const GESTURES = [
  ['hand-peace', 'Два пальца', 'Следующий трек'],
  ['swipe-right', 'Взмах ладонью вправо', 'Следующий трек'],
  ['swipe-left', 'Взмах ладонью влево', 'Предыдущий трек'],
  ['hand-rock', 'Большой, указательный и мизинец', 'Предыдущий трек'],
  ['thumb-up', 'Большой палец вверх', 'Лайк'],
  ['hand-middle', 'Средний палец', 'Снять лайк'],
  ['thumb-down', 'Большой палец вниз', 'Дизлайк и следующий'],
  ['hand-open', 'Открытая ладонь', 'Пауза'],
  ['hand-point', 'Указательный вверх', 'Продолжить'],
  ['hand-fist', 'Кулак', 'Тише'],
  ['hand-three', 'Три пальца: указательный, средний, безымянный', 'Громче'],
  ['note', 'Один мизинец', 'Показать или скрыть текст песни'],
];
export function gestureList() {
  return h('div', { class: 'gest-list' }, GESTURES.map(([e, how, what]) => h('div', { class: 'gest-item' },
    h('span', { class: 'ge' }, mi(e)), h('div', {}, h('b', { text: what }), h('small', { text: how })))));
}
export function showGestureGuide() {
  openSheet('Жесты', h('div', {}, gestureList(), h('p', { class: 'profile-note', text: 'Держите жест около секунды на расстоянии вытянутой руки, чтобы рука была видна целиком. Взмах — быстро проведите открытой ладонью влево или вправо перед камерой.' })));
}

const COOLDOWN_MS = 2000, STEP_MS = 70;

let on = false, running = false, video = null, stream = null, rec = null, timer = 0;
let lastAct = 0, badge = null;

export const gesturesOn = () => on;

function act(name) {
  const now = Date.now();
  const repeat = name === 'vol-up' || name === 'vol-down';
  const swipe = name === 'swipe-next' || name === 'swipe-prev';
  if (now - lastAct < (repeat ? 900 : swipe ? 1100 : COOLDOWN_MS)) return;
  lastAct = now;
  const t = player.queue.current;
  if (name === 'swipe-next') { toast('Следующий трек'); player.next(); }
  else if (name === 'swipe-prev') { toast('Предыдущий трек'); player.previousTrack(); }
  else if (name === 'Victory') { toast('Следующий трек'); player.next(); }
  else if (name === 'ILoveYou') { toast('Предыдущий трек'); player.previousTrack(); }
  else if (name === 'Thumb_Up') { if (t && !store.isLiked(t.id)) { store.toggleLike(t).catch(() => {}); toast('Добавлено в лайки'); } }
  else if (name === 'middle') { if (t && store.isLiked(t.id)) { store.toggleLike(t).catch(() => {}); toast('Лайк снят'); } }
  else if (name === 'Thumb_Down') { toast('Дизлайк, пропускаю'); dislike(); }
  else if (name === 'Open_Palm') { player.pause(); toast('Пауза'); }
  else if (name === 'Pointing_Up') { if (!player.st.playing) { player.toggle(); toast('Продолжаем'); } }
  else if (name === 'pinky') { const b = document.getElementById('fp-lyrics-btn'); if (t && b) { if (!document.getElementById('full-player')?.classList.contains('open')) { const m = document.getElementById('mini-open'); if (m) m.click(); } setTimeout(() => b.click(), 300); toast('Текст песни'); } }
  else if (name === 'vol-down') { const v = player.setUserVolume(player.getUserVolume() - 0.15); toast(`Громкость ${Math.round(v * 100)}%`); }
  else if (name === 'vol-up') { const v = player.setUserVolume(player.getUserVolume() + 0.15); toast(`Громкость ${Math.round(v * 100)}%`); }
}

// Свои жесты по 21 точке руки (в MediaPipe их нет): считаем, какие пальцы вытянуты.
// Палец вытянут, если его кончик заметно дальше от запястья, чем основание. Это не зависит от поворота руки.
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function fingerState(lm) {
  const w = lm[0];
  const ext = (tip, mcp) => dist(lm[tip], w) / Math.max(1e-6, dist(lm[mcp], w));
  const r = { index: ext(8, 5), middle: ext(12, 9), ring: ext(16, 13), pinky: ext(20, 17) };
  const up = (v) => v > 1.55, down = (v) => v < 1.35;
  return { r, up, down };
}
export function customGesture(lm) {
  if (!lm || lm.length < 21) return '';
  const { r, up, down } = fingerState(lm);
  if (up(r.middle) && down(r.index) && down(r.ring) && down(r.pinky)) return 'middle';
  if (up(r.index) && up(r.middle) && up(r.ring) && down(r.pinky)) return 'vol-up';
  if (up(r.pinky) && down(r.index) && down(r.middle) && down(r.ring)) return 'pinky';
  return '';
}

// ---------- взмах ладонью: следим, куда движется центр ладони ----------
// Камера телефона не зеркальная: если вы ведёте руку вправо (от себя), на кадре она едет влево (x уменьшается).
const track = [];   // { t, x, y, open }
function palmPoint(lm) {
  const ids = [0, 5, 9, 13, 17];
  const x = ids.reduce((s, i) => s + lm[i].x, 0) / ids.length, y = ids.reduce((s, i) => s + lm[i].y, 0) / ids.length;
  const { r, up } = fingerState(lm);
  const open = [r.index, r.middle, r.ring, r.pinky].filter(up).length >= 3;
  return { x, y, open };
}
function detectSwipe(now) {
  while (track.length && now - track[0].t > 900) track.shift();
  if (track.length < 3) return '';
  const last = track[track.length - 1];
  // ищем точку не раньше 800 мс назад, от которой ладонь проехала дальше всего по горизонтали
  let best = null;
  for (const p of track) { const dt = last.t - p.t; if (dt < 90 || dt > 800) continue; const dx = last.x - p.x; if (!best || Math.abs(dx) > Math.abs(best.dx)) best = { dx, dy: last.y - p.y, dt }; }
  if (!best) return '';
  // ладонь раскрыта хотя бы в трети кадров (при быстром движении пальцы смазываются)
  const opens = track.filter((p) => p.open).length;
  if (opens < Math.max(2, Math.ceil(track.length * 0.34))) return '';
  // достаточно пятой части ширины кадра, движение больше горизонтальное, чем вертикальное
  if (Math.abs(best.dx) < 0.17 || Math.abs(best.dy) > Math.abs(best.dx) * 0.9) return '';
  if (Math.abs(best.dx) / best.dt * 1000 < 0.4) return ''; // слишком медленно — это не взмах, а рука просто сдвинулась
  return best.dx < 0 ? 'swipe-next' : 'swipe-prev';
}
// рука почти не двигается последние 0.35 с — тогда ладонь означает «пауза», а не начало взмаха
function palmStill(now) {
  const recent = track.filter((p) => now - p.t < 350);
  if (recent.length < 2) return true;
  const xs = recent.map((p) => p.x);
  return Math.max(...xs) - Math.min(...xs) < 0.06;
}

const HINT = { Victory: 'hand-peace', ILoveYou: 'hand-rock', Thumb_Up: 'thumb-up', Thumb_Down: 'thumb-down', Open_Palm: 'hand-open', Pointing_Up: 'hand-point', 'vol-down': 'hand-fist', 'vol-up': 'hand-three', middle: 'hand-middle', pinky: 'note' };
let hintEl = null, hintName = '';
function showHint(name, part) {
  if (!badge) return;
  if (!hintEl) { hintEl = h('span', { class: 'gest-hint' }); badge.appendChild(hintEl); }
  if (name !== hintName) { hintName = name; hintEl.replaceChildren(...(name && HINT[name] ? [mi(HINT[name])] : [])); hintEl.classList.toggle('on', Boolean(name && HINT[name])); }
  hintEl.style.setProperty('--p', String(Math.max(0, Math.min(1, part))));
}
const USEFUL = ['Victory', 'Thumb_Up', 'Thumb_Down', 'Open_Palm', 'Pointing_Up', 'ILoveYou', 'Closed_Fist'];
const win = [];   // последние кадры: голосуем, чтобы редкие пропуски распознавания не мешали

// ---------- темнота: замеряем яркость кадра, осветляем картинку для модели, подсвечиваем экраном ----------
let dark = 0, lastMeter = 0, cv = null, cx = null, meter = null, mx = null, light = null;
function measure() {
  if (!meter) { meter = document.createElement('canvas'); meter.width = 32; meter.height = 24; mx = meter.getContext('2d', { willReadFrequently: true }); }
  mx.drawImage(video, 0, 0, 32, 24);
  const d = mx.getImageData(0, 0, 32, 24).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  return sum / (d.length / 4); // 0…255
}
function setDark(level) {
  if (level === dark) return;
  dark = level;
  try { rec.setOptions({ minHandDetectionConfidence: dark ? 0.3 : 0.45, minHandPresenceConfidence: dark ? 0.3 : 0.45, minTrackingConfidence: dark ? 0.3 : 0.45 }); } catch { /* старая версия */ }
  // подсветка экраном: белое свечение по краям освещает руку
  if (dark >= 2 && !light) { light = h('div', { class: 'gest-light' }); document.body.appendChild(light); toast('Темно — подсвечиваю экраном, держите руку ближе'); }
  if (dark < 2 && light) { light.remove(); light = null; }
  // камера: светлее экспозиция, если телефон это умеет
  try {
    const tr = stream.getVideoTracks()[0], caps = tr.getCapabilities ? tr.getCapabilities() : {};
    if (caps.exposureCompensation) tr.applyConstraints({ advanced: [{ exposureCompensation: dark ? caps.exposureCompensation.max * 0.8 : 0 }] }).catch(() => {});
  } catch { /* ignore */ }
}
function frameSource() {
  if (!dark) return video;
  const w = video.videoWidth || 640, hh = video.videoHeight || 480;
  if (!cv) { cv = document.createElement('canvas'); cx = cv.getContext('2d'); }
  if (cv.width !== w) { cv.width = w; cv.height = hh; }
  cx.filter = dark >= 2 ? 'brightness(2.4) contrast(1.35)' : 'brightness(1.6) contrast(1.2)';
  cx.drawImage(video, 0, 0, w, hh);
  return cv;
}

function loop() {
  if (!running) return;
  try {
    if (!document.hidden && video.readyState >= 2 && rec) {
      const now = performance.now();
      if (now - lastMeter > 1200) { lastMeter = now; const l = measure(); setDark(l < 38 ? 2 : l < 70 ? 1 : 0); }
      const res = rec.recognizeForVideo(frameSource(), now);
      const g = res.gestures && res.gestures[0] && res.gestures[0][0];
      let name = g && g.score > (dark ? 0.38 : 0.5) && USEFUL.includes(g.categoryName) ? g.categoryName : '';
      const lm = res.landmarks && res.landmarks[0];
      if (lm) track.push({ t: now, ...palmPoint(lm) });
      const sw = detectSwipe(now);
      if (sw) { act(sw); win.length = 0; track.length = 0; timer = setTimeout(loop, STEP_MS); return; }
      if (name === 'Open_Palm' && !palmStill(now)) name = '';
      const custom = lm ? customGesture(lm) : '';
      if (custom) name = custom;
      else if (name === 'Closed_Fist') name = 'vol-down';
      win.push(name);
      if (win.length > 8) win.shift();
      const counts = {};
      win.forEach((n) => { if (n) counts[n] = (counts[n] || 0) + 1; });
      const best = Object.entries(counts).sort((x, y) => y[1] - x[1])[0];
      // ладони хватает 4 кадров из 8, остальным нужно 5
      const need = best && best[0] === 'Open_Palm' ? 4 : 5;
      showHint(best && best[1] >= 2 ? best[0] : '', best ? best[1] / need : 0);   // видно, какой жест камера узнала и сколько ещё держать
      if (best && best[1] >= need) { act(best[0]); win.length = 0; }
    }
  } catch (e) { console.error(e); }
  timer = setTimeout(loop, track.length && performance.now() - track[track.length - 1].t < 600 ? 45 : STEP_MS);
}

async function start() {
  // сначала камера (браузеры, особенно Яндекс, любят запрашивать доступ сразу после нажатия), потом тяжёлая модель
  stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false })
    .catch(() => navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false }));
  const vision = await import(`${LIB}/vision_bundle.mjs`);
  const fileset = await vision.FilesetResolver.forVisionTasks(`${LIB}/wasm`);
  rec = await vision.GestureRecognizer.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL }, runningMode: 'VIDEO', numHands: 1,
    minHandDetectionConfidence: 0.45, minHandPresenceConfidence: 0.45, minTrackingConfidence: 0.45,
  });
  dark = 0;
  video = h('video', { class: 'gest-video', playsinline: '', muted: '', autoplay: '' });
  video.srcObject = stream;
  badge = h('div', { class: 'gest-badge' }, video);
  document.body.appendChild(badge);
  await video.play();
  running = true;
  loop();
}

function stop() {
  running = false;
  clearTimeout(timer);
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  if (badge) badge.remove();
  badge = null; hintEl = null; hintName = '';
  if (light) { light.remove(); light = null; }
  dark = 0;
  try { rec && rec.close(); } catch { /* ignore */ }
  rec = null;
}

const CKEY = 'mkw.gestures.consent';
const hasConsent = () => { try { return localStorage.getItem(CKEY) === '1'; } catch { return false; } };

function askConsent() {
  return new Promise((resolve) => {
    let ok = false;
    const chk = h('input', { type: 'checkbox', id: 'gest-ok' });
    const go = h('button', { class: 'btn', type: 'button', disabled: '' }, 'Включить жесты');
    chk.addEventListener('change', () => { if (chk.checked) go.removeAttribute('disabled'); else go.setAttribute('disabled', ''); });
    go.addEventListener('click', () => { ok = true; try { localStorage.setItem(CKEY, '1'); } catch { /* ignore */ } closeSheet(); resolve(true); });
    const no = h('button', { class: 'btn tonal', type: 'button' }, 'Отмена');
    no.addEventListener('click', () => { closeSheet(); });
    openSheet('Управление жестами', h('div', { class: 'pw-form' },
      gestureList(),
      h('p', { class: 'profile-note', text: 'Для жестов включается фронтальная камера. Картинка никуда не передаётся и не сохраняется: распознавание идёт прямо на вашем устройстве.' }),
      h('label', { class: 'consent' }, chk, h('span', { text: 'Я согласен: MKW не собирает мои данные с камеры и никуда их не передаёт' })),
      go, no));
    const t = setInterval(() => { if (!document.querySelector('#gest-ok')) { clearInterval(t); if (!ok) resolve(false); } }, 300);
  });
}

export async function setGestures(v) {
  if (v === on) return;
  if (v && !hasConsent() && !(await askConsent())) return;
  if (!v) { on = false; stop(); try { localStorage.setItem(KEY, '0'); } catch { /* ignore */ } return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('Браузер не даёт доступ к камере'); return; }
  toast('Включаю камеру и загружаю модель…');
  try { await start(); on = true; try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ } toast('Жесты включены. Держите жест около секунды'); }
  catch (e) {
    console.error(e); stop(); on = false;
    const n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') cameraHelp();
    else if (n === 'NotFoundError' || n === 'OverconstrainedError') toast('Камера не найдена');
    else if (n === 'NotReadableError') toast('Камеру занимает другое приложение. Закройте его и повторите');
    else toast('Не загрузилась модель распознавания. Проверьте интернет и повторите');
  }
}

function cameraHelp() {
  openSheet('Нужен доступ к камере', h('div', {},
    h('p', { class: 'profile-note', text: 'Браузер не дал доступ к камере. Разрешите её для mkwmusic.ru и включите жесты снова:' }),
    h('p', { class: 'profile-note', text: 'Яндекс Браузер и Chrome на телефоне: значок слева от адреса (замок или настройки) → Разрешения → Камера → Разрешить. Если значка нет: меню ⋮ → Настройки → Настройки сайтов → Камера.' }),
    h('p', { class: 'profile-note', text: 'На iPhone: Настройки → Safari → Камера → Спросить или Разрешить. Если стоит «Запретить», доступа не будет.' }),
    h('p', { class: 'profile-note', text: 'Если приложение установлено на экран, проверьте разрешение камеры в настройках телефона для этого приложения или браузера.' }),
    h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Понятно')));
}

