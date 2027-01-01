// Страна, из которой виден ваш интернет. Сначала существующий Worker, запасной вариант: api.country.is.
// Профиль и подсказка используют один недолгий кэш; IP и координаты не сохраняются.
import { RECOGNIZE_URL } from './shazam-config.js';

function name(code) {
  try { return new Intl.DisplayNames(['ru'], { type: 'region' }).of(code) || code; } catch { return code; }
}
function flag(code) {
  return String(code).toUpperCase().replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0)));
}
async function getJson(url) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 6000);
  try { const r = await fetch(url, { signal: ctl.signal, cache:'no-store' }); return r.ok ? await r.json() : null; } catch { return null; } finally { clearTimeout(to); }
}
const normalize=code=>typeof code==='string'&&/^[A-Za-z]{2}$/.test(code)?code.toUpperCase():'';
let revision=0,cached=null,pending=null;
async function lookup(){
  let code='';
  if (RECOGNIZE_URL) { const j=await getJson(RECOGNIZE_URL.replace(/\/$/,'')+'/geo');code=normalize(j?.country); }
  if(!code){const j=await getJson('https://api.country.is/');code=normalize(j?.country);}
  return code;
}
export function invalidateCountryCode(){revision++;cached=null;pending=null;}
/** Двухбуквенный код страны подключения ('RU', 'DE'…) или ''. */
export async function countryCode({force=false}={}) {
  if(force)invalidateCountryCode();
  const at=Date.now();
  if(cached&&at-cached.at<(cached.code?300000:60000))return cached.code;
  if(pending)return pending;
  const token=revision;
  const task=lookup().then(code=>{if(token===revision)cached={code,at:Date.now()};return code;})
    .finally(()=>{if(token===revision&&pending===task)pending=null;});
  pending=task;return task;
}
export async function connectionCountry() {
  const code=await countryCode();
  return code?flag(code)+' '+name(code):'';
}
