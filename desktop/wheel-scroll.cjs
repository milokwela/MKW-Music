'use strict';

const MODAL_SELECTOR = '#sheet.open, #artist-page, #user-page, #full-player, #mkw-windows-settings';
const FORM_SELECTOR = 'input, select, textarea, [contenteditable="true"]';

function getTargetElement(target) {
  if (!target) return null;
  if (target.nodeType === 1) return target;
  return target.parentElement || null;
}

function canScroll(node, delta, view) {
  if (!node || !node.clientHeight || node.scrollHeight <= node.clientHeight + 1) return false;
  const style = view.getComputedStyle(node);
  if (!/(auto|scroll|overlay)/.test(style.overflowY || style.overflow || '')) return false;
  const max = Math.max(0, node.scrollHeight - node.clientHeight);
  return delta < 0 ? node.scrollTop > 0 : node.scrollTop < max - 0.5;
}

function wheelDelta(event, target, view) {
  if (event.deltaMode === 1) {
    const lineHeight = parseFloat(view.getComputedStyle(target).lineHeight);
    return event.deltaY * (Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : 20);
  }
  if (event.deltaMode === 2) return event.deltaY * Math.max(1, view.innerHeight || 800);
  return event.deltaY;
}

function attachWheelScrollBridge(document, view) {
  const listener = (event) => {
    if (!event || event.defaultPrevented || event.ctrlKey || !event.deltaY) return;
    const target = getTargetElement(event.target);
    if (!target) return;
    if (typeof target.closest === 'function' && target.closest(FORM_SELECTOR)) return;

    const delta = wheelDelta(event, target, view);
    if (!Number.isFinite(delta) || !delta) return;
    const modal = typeof target.closest === 'function' ? target.closest(MODAL_SELECTOR) : null;

    let scrollTarget = null;
    for (let node = target; node; node = node.parentElement) {
      if (canScroll(node, delta, view)) {
        scrollTarget = node;
        break;
      }
    }

    // A modal must never leak its wheel input to the page underneath it.
    if (!scrollTarget && modal) return;

    // The bottom dock is fixed and is not a child of <main>; route its wheel input
    // to the actual page scroller. The same fallback covers non-scrollable wrappers.
    if (!scrollTarget) {
      const app = document.querySelector('#app');
      const page = app && !app.hidden
        ? document.querySelector('#app > main')
        : document.querySelector('#auth-screen');
      if (canScroll(page, delta, view)) scrollTarget = page;
    }
    if (!scrollTarget) return;

    const max = Math.max(0, scrollTarget.scrollHeight - scrollTarget.clientHeight);
    const next = Math.max(0, Math.min(max, scrollTarget.scrollTop + delta));
    if (next === scrollTarget.scrollTop) return;
    event.preventDefault();
    scrollTarget.scrollTop = next;
  };

  document.addEventListener('wheel', listener, { capture: true, passive: false });
  return () => document.removeEventListener('wheel', listener, { capture: true });
}

module.exports = { attachWheelScrollBridge, canScroll, wheelDelta };
