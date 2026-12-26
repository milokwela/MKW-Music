// Deezer не отдаёт CORS-заголовки, поэтому берём JSONP (так браузер разрешает).
let jp = 0;
export function jsonp(url, ms = 7000, signal) {
  return new Promise((resolve) => {
    const cb = '__mkwdz' + Date.now() + jp++;
    const s = document.createElement('script');
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      if (signal) signal.removeEventListener('abort', abort);
      window[cb] = () => {};
      s.remove();
      resolve(v);
    };
    const abort = () => done(null);
    const t = setTimeout(() => done(null), ms);
    if (signal) {
      if (signal.aborted) { done(null); return; }
      signal.addEventListener('abort', abort, { once: true });
    }
    window[cb] = (d) => done(d);
    s.onerror = () => done(null);
    s.src = url + (url.includes('?') ? '&' : '?') + 'output=jsonp&callback=' + cb;
    document.head.appendChild(s);
  });
}
