// Сетевой профиль только для Android-приложения. На сайте и ПК правила остаются прежними.
const ua = () => (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
const latencySamples = new Map();
export const isAndroidApp = () => ua().includes('MKWApp/');
export const networkInfo = () => (typeof window !== 'undefined' && window.__MKW_APP && window.__MKW_APP.dev && window.__MKW_APP.dev.net) || {};
// Native Android capabilities are preferred over browser effectiveType (4g may be Wi-Fi).
export function classifyNetwork(n={}, connection={}) {
  const vpn=Boolean(n.vpn||/vpn/i.test(n.type||''));
  let base;
  if(n.wifi&&!n.mobile)base='wifi';
  else if(n.mobile&&!n.wifi)base='lte';
  else if(n.wifi&&n.mobile)base=n.metered?'lte':'wifi';
  else if(/wifi|wi-fi|ethernet/i.test(n.type||connection.type||''))base='wifi';
  else if(/mobile|cellular|мобильн/i.test(n.type||connection.type||''))base='lte';
  else if(typeof n.metered==='boolean')base=n.metered?'lte':'wifi';
  else return 'unknown';
  return base+(vpn?'+vpn':'');
}
export const networkProfile=()=>classifyNetwork(networkInfo(),typeof navigator!=='undefined'?navigator.connection||{}:{});
export function playbackProfile(key=networkProfile()) {
  // VPN networks prioritize user playback; reserve background work until the audio is stable.
  switch(key){
    case 'wifi+vpn':return {key,deferPrefetch:3500,foregroundWait:0};
    case 'lte+vpn':return {key,deferPrefetch:5500,foregroundWait:0};
    case 'lte':return {key,deferPrefetch:3500,foregroundWait:0};
    case 'wifi':return {key,deferPrefetch:1500,foregroundWait:0};
    default:return {key,deferPrefetch:2500,foregroundWait:0};
  }
}
export const recordNetworkLatency = (ms) => {
  if (!isAndroidApp() || !Number.isFinite(ms) || ms < 0 || ms > 15000) return;
  const key=networkProfile(), samples=latencySamples.get(key)||[];
  samples.push(ms);if(samples.length>8)samples.shift();latencySamples.set(key,samples);
};
export const networkLatencyMs = () => {
  const samples=latencySamples.get(networkProfile())||[];
  if (!samples.length) return 0;
  const values = [...samples].sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
};
export const isMeteredNetwork = () => {
  if (!isAndroidApp()) return false;
  const n = networkInfo();
  if (typeof n.metered === 'boolean') return n.metered;
  const c = typeof navigator !== 'undefined' && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
  if (c) return Boolean(c.saveData) || /slow-2g|2g/.test(c.effectiveType || '');
  return false;
};
// Переключатель выключен по умолчанию: быстрый мобильный интернет не должен искусственно замедлять поиск.
export const dataSaverOn = () => {
  try { return localStorage.getItem('mkw.android.dataSaver') === '1'; }
  catch { return false; }
};
export const systemDataSaverOn = () => isAndroidApp() && Boolean(networkInfo().dataSaver);
export const isSlowNetwork = () => {
  if (!isAndroidApp()) return false;
  const n = networkInfo();
  const down = Number(n.downKbps) || 0;
  if (down > 0 && down < 2200) return true;
  if (networkLatencyMs() > 1800) return true;
  const c = typeof navigator !== 'undefined' && (navigator.connection || navigator.mozConnection || navigator.webkitConnection);
  return Boolean(c && /slow-2g|2g|3g/.test(c.effectiveType || ''));
};
export const leanNetworkMode = () => isAndroidApp()
  && (isSlowNetwork() || systemDataSaverOn() || (isMeteredNetwork() && dataSaverOn()));
export function setDataSaver(value) {
  try { localStorage.setItem('mkw.android.dataSaver', value ? '1' : '0'); } catch { /* storage may be full */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('mkw-network-mode'));
}
export const prefetchTrackLimit = (wave=false) => !isAndroidApp() ? (wave?3:2) : (systemDataSaverOn()||dataSaverOn()?1:wave?3:leanNetworkMode()?1:3);
export const canPrefetchSpare = () => !isAndroidApp() || (!leanNetworkMode() && !isMeteredNetwork() && !networkInfo().vpn);
export const sparePrefetchLimit = () => !isAndroidApp() ? 3 : (leanNetworkMode() || isMeteredNetwork() || networkInfo().vpn ? 0 : 2);
export const searchCountryLimit = () => !isAndroidApp() ? 3 : leanNetworkMode() ? 1 : (isMeteredNetwork() || networkInfo().vpn) ? 2 : 3;
export const mirrorLimit = () => !isAndroidApp() ? 3 : leanNetworkMode() || isMeteredNetwork() ? 1 : 2;
export const mirrorDelayMs = () => !isAndroidApp() ? 400 : leanNetworkMode() ? 320 : isMeteredNetwork() ? 450 : networkInfo().vpn ? 380 : 600;

