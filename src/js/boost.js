// Буст плавности: декоративные анимации не должны заставлять приложение сканировать DOM по таймеру.
import { awake, isIdle } from './quality.js';

const ATTR = 'data-zz';
let holding = false;
let holdT = 0;
let scanQueued = false;
const held = new Set();
const offscreen = new Set();
const slept = new Set();
const watched = new WeakSet();
let io = null;
let domObserver = null;

const infinite = (a) => {
  try { return a.effect && a.effect.getComputedTiming().iterations === Infinity; } catch { return false; }
};
const hostOf = (a) => {
  const t = a.effect && a.effect.target;
  return t && t.nodeType === 1 ? t : null;
};
function paint(el) {
  const stop = held.has(el) || offscreen.has(el) || slept.has(el);
  if (stop) {
    if (!el.hasAttribute(ATTR)) el.setAttribute(ATTR, '');
  } else if (el.hasAttribute(ATTR)) el.removeAttribute(ATTR);
}
function liveHosts() {
  const out = new Set();
  let list = [];
  try { list = document.getAnimations(); } catch { return out; }
  for (const a of list) {
    if (a.playState === 'running' && infinite(a)) {
      const el = hostOf(a);
      if (el) out.add(el);
    }
  }
  return out;
}
const WORKING = /^(tyDot|rec[A-Z]|call[A-Z]|ci[A-Z]|upd[A-Z]|out[A-Z]|offDl|spin|shimmer|skel|sk$|sp\d|vGlow)/;
function sleepAll() {
  let list = [];
  try { list = document.getAnimations(); } catch { return; }
  for (const a of list) {
    if (a.playState !== 'running' || !infinite(a) || WORKING.test(a.animationName || '')) continue;
    const el = hostOf(a);
    if (el && !slept.has(el)) { slept.add(el); paint(el); }
  }
}
function wakeAll() {
  const list = [...slept];
  slept.clear();
  for (const el of list) paint(el);
}
export function hold(ms = 260) {
  if (!holding) {
    holding = true;
    for (const el of liveHosts()) { held.add(el); paint(el); }
  }
  clearTimeout(holdT);
  holdT = setTimeout(release, ms);
}
function release() {
  holding = false;
  const list = [...held];
  held.clear();
  for (const el of list) paint(el);
  scheduleScan();
}
const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 1200 }) : setTimeout(fn, 200));
function scan() {
  scanQueued = false;
  if (!io || holding || !awake()) return;
  for (const el of liveHosts()) {
    if (!watched.has(el)) { watched.add(el); io.observe(el); }
  }
  for (const el of [...offscreen]) {
    if (!el.isConnected) { offscreen.delete(el); io.unobserve(el); }
  }
}
function scheduleScan() {
  if (scanQueued || !awake()) return;
  scanQueued = true;
  idle(scan);
}
export function initBoost() {
  const root = document.documentElement;
  const coarse = matchMedia('(pointer: coarse)').matches;
  root.classList.toggle('touch', coarse);
  const mem = Number(navigator.deviceMemory) || 8;
  const cores = Number(navigator.hardwareConcurrency) || 8;
  if (coarse && (mem <= 4 || cores <= 4)) root.classList.add('lite');
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) offscreen.delete(e.target);
        else offscreen.add(e.target);
        paint(e.target);
      }
    }, { rootMargin: '120px' });
  }
  document.addEventListener('scroll', () => hold(240), { capture: true, passive: true });
  document.addEventListener('touchmove', () => hold(240), { passive: true });
  // Новые DOM-узлы и CSS-анимации запускают одно idle-сканирование вместо обхода каждые 3 секунды.
  if ('MutationObserver' in window && document.body) {
    domObserver = new MutationObserver((records) => {
      if (records.some((r) => r.addedNodes && r.addedNodes.length)) scheduleScan();
    });
    domObserver.observe(document.body, { childList: true, subtree: true });
  }
  document.addEventListener('animationstart', (event) => {
    const el = event.target;
    if (!io || !el || el.nodeType !== 1 || watched.has(el)) return;
    let hasInfinite = false;
    try { hasInfinite = el.getAnimations().some((a) => a.playState === 'running' && infinite(a)); } catch { return; }
    if (!hasInfinite) return;
    watched.add(el);
    io.observe(el);
  }, true);
  window.addEventListener('mkw-q', scheduleScan);
  window.addEventListener('mkw-idle', () => {
    if (isIdle()) sleepAll();
    else { wakeAll(); scheduleScan(); }
  });
  scheduleScan();
}
