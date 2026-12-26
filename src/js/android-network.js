// MKW Android: единые правила сетевого бюджета. В браузере не меняем поведение сайта.
const ua = () => (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
const latencySamples = [];
export const isAndroidApp = () => ua().includes('MKWApp/');
export const networkInfo = () => (typeof window !== 'undefined' && window.__MKW_APP && window.__MKW_APP.dev && window.__MKW_APP.dev.net) || {};
export const recordNetworkLatency = (ms) => {
  if (!isAndroidApp() || !Number.isFinite(ms) || ms < 0 || ms > 15000) return;
  latencySamples.push(ms);
  if (latencySamples.length > 8) latencySamples.shift();
};
export const networkLatencyMs = () => {
  if (!latencySamples.length) return 0;
  const values = [...latencySamples].sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
};
export const isMeteredNetwork = () => {
  if (!isAndroidApp()) return false;
  const n = networkInfo();
  if (typeof n.metered === 'boolean') return n.metered;
  const c = typeof navigator !== 'undefined' && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
  if (c) return Boolean(c.saveData) || /slow-2g|2g/.test(c.effectiveType || '');
  return true;
};
export const dataSaverOn = () => {
  if (!isAndroidApp()) return false;
  try { return localStorage.getItem('mkw.android.dataSaver') !== '0'; }
  catch { return true; }
};
export const isSlowNetwork = () => {
  if (!isAndroidApp()) return false;
  const n = networkInfo();
  const down = Number(n.downKbps) || 0;
  if (down > 0 && down < 2800) return true;
  if (networkLatencyMs() > 2200) return true;
  const c = typeof navigator !== 'undefined' && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
  return Boolean(c && /slow-2g|2g|3g/.test(c.effectiveType || ''));
};
export const leanNetworkMode = () => isAndroidApp() && (isSlowNetwork() || (isMeteredNetwork() && dataSaverOn()));
export function setDataSaver(value) {
  try { localStorage.setItem('mkw.android.dataSaver', value ? '1' : '0'); } catch { /* storage may be full */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('mkw-network-mode'));
}
export const prefetchTrackLimit = () => leanNetworkMode() ? 1 : 2;
export const canPrefetchSpare = () => !isAndroidApp() || !leanNetworkMode();
export const sparePrefetchLimit = () => !isAndroidApp() ? 3 : leanNetworkMode() ? 0 : isMeteredNetwork() ? 1 : 2;
export const searchCountryLimit = () => !isAndroidApp() ? 4 : leanNetworkMode() ? 1 : 2;
export const mirrorLimit = () => !isAndroidApp() ? 3 : leanNetworkMode() ? 1 : 2;
export const mirrorDelayMs = () => !isAndroidApp() ? 400 : leanNetworkMode() ? 1400 : 700;
