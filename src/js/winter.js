// Зимнее оформление: снег, гирлянда, северное сияние и сугробы.
// Включено по умолчанию, выключается в Настройках → Внешний вид. Сам цвет акцента не меняет.
import { isDark } from './theme.js';
import { stSrc } from './stickers.js';
import { quality, awake } from './quality.js';

const KEY = 'mkw.winter';
const AUTO_END_KEY = 'mkw.winter.autoEnded.2027';
const AUTO_END = new Date(2027, 0, 3, 0, 0, 0).getTime();
let autoEndTimer = 0, autoEndDone = false;
function scheduleAutoEnd() {
  if (autoEndDone) return;
  try {
    if (localStorage.getItem(AUTO_END_KEY) === '1') { autoEndDone = true; return; }
  } catch { /* localStorage may be unavailable */ }
  if (Date.now() >= AUTO_END) {
    autoEndDone = true;
    try { localStorage.setItem(AUTO_END_KEY, '1'); } catch { /* ignore */ }
    setWinter(false);
    return;
  }
  if (!autoEndTimer) {
    autoEndTimer = setTimeout(() => {
      autoEndTimer = 0; autoEndDone = true;
      try { localStorage.setItem(AUTO_END_KEY, '1'); } catch { /* ignore */ }
      setWinter(false);
    }, AUTO_END - Date.now());
  }
}
export const winterOn = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };

const root = document.documentElement;
const el = (tag, cls, id) => { const e = document.createElement(tag); if (cls) e.className = cls; if (id) e.id = id; return e; };
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let raf = 0, cvs = null, ctx = null, flakes = [], W = 0, H = 0, dpr = 1, last = 0, dark = true;

function seed(f, top) {
  f.r = 0.8 + Math.random() * Math.random() * 3.2;           // больше мелких, редкие крупные
  f.x = Math.random() * W; f.y = top ? -8 - Math.random() * 40 : Math.random() * H;
  f.vy = 14 + f.r * 13 + Math.random() * 10; f.sw = 6 + Math.random() * 16; f.ph = Math.random() * 6.28; f.sp = 0.4 + Math.random() * 0.9;
  f.o = 0.35 + Math.random() * 0.55; f.star = f.r > 2.9; f.b = Math.min(2, Math.floor((f.o - 0.35) / 0.19)); f.cx = f.x;
  return f;
}
function size() {
  if (!cvs) return;
  W = window.innerWidth; H = window.innerHeight;
  // телефон: снег рисуем в обычном разрешении — мягкие снежинки выглядят так же, а работы в 4–9 раз меньше
  dpr = W < 700 ? 1 : Math.min(2, window.devicePixelRatio || 1);
  cvs.width = Math.round(W * dpr); cvs.height = Math.round(H * dpr);
  const phone = W < 700;
  // лёгкий уровень графики — снег не идёт вовсе (остаются неподвижные украшения); сбалансированный — снежинок меньше
  const q = quality();
  const want = q <= 1 ? 0 : calm() ? 20 : phone ? (q === 2 ? 26 : 46) : Math.min(80, Math.round((W * H) / 18000) + 18);
  while (flakes.length < want) flakes.push(seed({}, false));
  flakes.length = want;
  if (calm()) draw(0);
}
function draw(dt) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = ctx.strokeStyle = dark ? 'rgb(255,255,255)' : 'rgb(96,150,214)'; ctx.lineWidth = 1.1;
  for (const f of flakes) {
    f.ph += f.sp * dt; f.y += f.vy * dt; f.cx = f.x + Math.sin(f.ph) * f.sw;
    if (f.y > H + 10) { seed(f, true); f.cx = f.x; }
  }
  // снежинки одной прозрачности рисуются одним заходом: 3 заливки на кадр вместо отдельной на каждую снежинку
  for (let b = 0; b < 3; b += 1) {
    ctx.globalAlpha = 0.42 + b * 0.22;
    let dots = false, stars = false;
    ctx.beginPath();
    for (const f of flakes) { if (f.b === b && !f.star) { ctx.moveTo(f.cx + f.r, f.y); ctx.arc(f.cx, f.y, f.r, 0, 6.2832); dots = true; } }
    if (dots) ctx.fill();
    ctx.beginPath();
    for (const f of flakes) {
      if (f.b !== b || !f.star) continue;                       // крупная снежинка — шесть лучей
      for (let k = 0; k < 3; k += 1) { const a = f.ph * 0.3 + k * 1.047, cx = Math.cos(a) * f.r * 1.9, cy = Math.sin(a) * f.r * 1.9; ctx.moveTo(f.cx - cx, f.y - cy); ctx.lineTo(f.cx + cx, f.y + cy); }
      stars = true;
    }
    if (stars) ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
let timer = 0;
function tick(t) {
  // телефон: 30 кадров в секунду на любом экране (и на 120 Гц). Следующий кадр заказываем таймером, а не на каждом
  // обновлении экрана — между кадрами страница по-настоящему спит, и процессор не просыпается 60–120 раз в секунду
  if (W < 700) { raf = 0; timer = setTimeout(() => { timer = 0; raf = requestAnimationFrame(tick); }, 24); }
  else raf = requestAnimationFrame(tick);
  // Scroll remains animated; the adaptive graphics level limits the work.
  const dt = Math.min(0.07, (t - last) / 1000 || 0.016); last = t;
  draw(dt);
}

const covered = () => root.classList.contains('fp-cover');
// Снег идёт, только пока приложением пользуются: свернули или 20 секунд не трогали экран — цикл останавливается совсем
// (холст при этом плавно гаснет, см. v34.css), и телефон в покое ничего не рисует.
let lastQ = -1, runningSnow = false;
function run() {
  if (!cvs) {runningSnow=false;return;}
  const q = quality();
  if (q !== lastQ) { lastQ = q; size(); if (q <= 1 && ctx) ctx.clearRect(0, 0, W, H); }
  const want=q>=2 && awake() && !calm() && !covered();
  if(want===runningSnow)return;
  runningSnow=want;
  cancelAnimationFrame(raf);raf=0;clearTimeout(timer);timer=0;
  if(want){last=performance.now();raf=requestAnimationFrame(tick);}
}

function mount() {
  if (document.getElementById('winter-sky')) return;
  const sky = el('div', '', 'winter-sky'); sky.append(el('i'), el('i'), el('i')); sky.setAttribute('aria-hidden', 'true');
  cvs = el('canvas', '', 'winter-snow'); cvs.setAttribute('aria-hidden', 'true'); ctx = cvs.getContext('2d');
  document.body.prepend(sky); document.body.append(cvs);
  const hello = document.querySelector('.hello');
  if (hello && !hello.querySelector('.winter-hello')) { const im = el('img', 'winter-hello'); im.src = stSrc(49); im.alt = ''; im.draggable = false; hello.append(im); }
  dark = isDark(); flakes = []; size(); run();
}
function unmount() {
  runningSnow=false;lastQ=-1;
  cancelAnimationFrame(raf); raf = 0; clearTimeout(timer); timer = 0;
  ['winter-sky', 'winter-snow'].forEach((id) => { const e = document.getElementById(id); if (e) e.remove(); });
  document.querySelectorAll('.winter-nav, .winter-hello').forEach((e) => e.remove());
  cvs = null; ctx = null; flakes = [];
}

export function applyWinter() {
  const on = winterOn();
  if (on) { root.dataset.winter = '1'; mount(); } else { delete root.dataset.winter; unmount(); }
}
export function setWinter(on) { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* ignore */ } applyWinter(); }

export function initWinter() {
  scheduleAutoEnd();
  applyWinter();
  window.addEventListener('resize', () => { if (cvs) size(); });
  document.addEventListener('visibilitychange', () => { scheduleAutoEnd(); run(); });
  new MutationObserver(run).observe(root, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('mkw-theme', () => { dark = isDark(); if (cvs && calm()) draw(0); });
}


