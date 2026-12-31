// Verified lyrics: real word timings or line timestamps; plain text stays static.
import { safeUrl } from './utils.js';
import { $, h, toast } from './ui.js';
import * as player from './player.js';
import { inBg } from './quality.js';
import { RECOGNIZE_URL } from './shazam-config.js';
import { correction,readDraft } from "./lyrics-review.js";
import { estimateWordTimes, scaleTimedLyrics, parseNeteaseYrc, wordProgress, activeWordIndex } from './lyrics-timing.js';
import { originalVersion, versionFactor, originalCandidates, lyricMatch, lyricTitle, lyricNorm } from './lyrics-match.js';
import { reportIncorrectLyrics } from './feedback.js';

const API = 'https://lrclib.net/api';
const MKEY = 'mkw.lyrics.mode';
const cache = new Map();
let preT = 0;
let open = false, lines = [], rawPlain = '', source = '', active = -2, token = 0, raf = 0, userScrollUntil = 0;
// для какого трека текст уже собран: повторное открытие показывает готовое, без поиска и пересборки строк
let lastTrackId='', shownFor = '', loadingFor = '', shownDuration=0;
let followPending=false;
let renderedNodes = [], wordNodes = [], lastProgress = new WeakMap(), reportBusy = false;
const sent = new Set();
let originalLines=[], adapted=false;
const keyFor = (t, d) => t ? [t.id,t.title,t.artist,Math.round((Number(d)||0)/3)].join('|') : '';
let mode = (() => { try { const m=localStorage.getItem(MKEY);return ['static','beta'].includes(m)?m:'sync'; } catch { return 'sync'; } })();

const clean = lyricTitle;
const firstArtist = (s) => String(s || '').split(/,|&|\+| feat\.? | ft\.? | x | и | with /i)[0].trim();
const TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const translit = (s) => String(s || '').toLowerCase().replace(/[а-яё]/g, (c) => TR[c] ?? c);
const isInstrumental = (t) => /instrumental|инструментал|минус|karaoke|караоке/i.test(`${t.title} ${t.album || ''}`);

// насколько найденный текст похож на нашу песню
function score(x, title, artist, dur) { return lyricMatch(x, {title,artist}, dur); }

function parseLrc(text) {
  const out = [];
  if(typeof text!=='string')return out;
  const offset=Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1]||0)/1000;
  for (const raw of text.split('\n')) {
    const m = raw.match(/^((?:\[\d+:\d+(?:\.\d+)?\])+)\s*(.*)$/);
    if (!m) continue;
    for (const tm of m[1].matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)) out.push({ t: Math.max(0,Number(tm[1]) * 60 + Number(tm[2])+offset), text: m[2] });
  }
  return out.sort((a, b) => a.t - b.t);
}

async function getJson(url) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 9000);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) return null; return await r.json(); } catch { return null; } finally { clearTimeout(to); }
}

// точное совпадение (быстрый запрос): оба варианта названия спрашиваем сразу, а не по очереди
async function lrclibGet(track, dur) {
  const T = clean(track.title), A = firstArtist(track.artist);
  const gets = [[T, A]];
  const out = await Promise.all(gets.map(([t, a]) => {
    const q = new URLSearchParams({ track_name: t, artist_name: a });
    if (dur > 0) q.set('duration', String(Math.round(dur)));
    return getJson(`${API}/get?${q}`);
  }));
  return out.filter(r=>r && score(r,track.title,track.artist,dur)>=0 && (r.syncedLyrics||r.plainLyrics)).sort((a,b)=>score(b,track.title,track.artist,dur)-score(a,track.title,track.artist,dur))[0]||null;
}
// поиск по названию: все варианты запроса одновременно, берём самый похожий
async function lrclibSearch(track, dur) {
  const T = clean(track.title), A = firstArtist(track.artist);
  const tries = [{ track_name: T, artist_name: A }, { q: `${A} ${T}` }, { q: `${translit(A)} ${translit(T)}` }];
  const seen = new Set();
  const lists = await Promise.all(tries.filter((p) => { const k = JSON.stringify(p); if (seen.has(k)) return false; seen.add(k); return true; }).map((p) => getJson(`${API}/search?${new URLSearchParams(p)}`)));
  let best = null, bs = -1;
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const x of list) { if (!x.syncedLyrics && !x.plainLyrics) continue; const sc = score(x, track.title, track.artist, dur); if (sc > bs) { bs = sc; best = x; } }
  }
  return best;
}

// Запасные источники через ваш Cloudflare Worker (NetEase с таймингами, Genius без таймингов)
async function viaWorker(track, dur) {
  if (!RECOGNIZE_URL) return null;
  const q = new URLSearchParams({ artist: firstArtist(track.artist), title: clean(track.title) });
  if (dur > 0) q.set('dur', String(Math.round(dur)));
  return getJson(`${RECOGNIZE_URL.replace(/\/$/, '')}/lyrics?${q}`);
}

// один поиск на трек: повторные вызовы (предзагрузка + открытие текста) ждут тот же ответ
const inflight = new Map();
function load(track, dur) {
  const key = keyFor(track,dur);

  if (cache.has(key)&&Date.now()-cache.get(key).cachedAt<300000) return Promise.resolve(cache.get(key));
  if (inflight.has(key)) return inflight.get(key);
  const p = resolveLyrics(track,dur).catch(()=>null).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
async function resolveLyrics(track,dur){
  const override=Promise.race([readDraft(track.id).catch(()=>null).then(v=>v||correction(track.id)),new Promise(r=>setTimeout(()=>r(null),2500))]);
  const exact=loadNow(track,dur).catch(()=>null);
  const v=originalVersion(track.title);
  const originalP=v&&dur>0?loadNow({...track,title:v.title},0).catch(()=>null):null;
  const fix=await override;
  let data=null;
  if(fix?.title&&fix.artist){
    const chosen=await loadNow({title:fix.title,artist:fix.artist},fix.base||0);
    if(chosen){
      const factor=fix.base&&dur?dur/fix.base:1;
      const shift=Number(fix.shift)||0;
      const synced=scaleTimedLyrics(chosen.synced||[],factor).map(l=>({...l,t:Math.max(0,l.t+shift),words:l.words?.map(w=>({...w,t:Math.max(0,w.t+shift)}))}));
      data={...chosen,synced,dur,src:'Привязка MKW',adapted:factor!==1};
    }
  }
  if(!data)data=await exact;
  if(!data?.synced?.length&&v&&dur>0&&!data?.instrumental){
    // Run original-artist queries alongside a title query. Never silently attach another artist's text.
    const original=await originalP;
    if(original){
      const k=versionFactor(v,dur,original.dur);
      if(k&&original.synced?.length)data={...original,synced:scaleTimedLyrics(original.synced,k),src:'Умный текст β · оригинал',adapted:true,dur};
      else if(!data&&(original.plain||original.synced?.length))data={plain:original.plain||original.synced.map(l=>l.text).join('\n'),src:'Оригинал · без точных меток'};
    }
    if(!data){
      const hits=await getJson(API+'/search?'+new URLSearchParams({track_name:v.title}));
      const choices=originalCandidates(Array.isArray(hits)?hits:[],v,dur,track);
      const same=choices.find(x=>x.sameArtist);
      if(same)data=adaptCandidate(same,dur);
      else if(choices.length)data={choices,version:v,dur};
    }
  }
  if(data&&!data.choices){cache.set(keyFor(track,dur),{...data,cachedAt:Date.now()});if(cache.size>60)cache.delete(cache.keys().next().value);}
  return data;
}
async function loadNow(track, dur) {
  const key = keyFor(track,dur);
  let val = null;
  // Ищем пословные тайминги NetEase параллельно с обычными текстами.
  const wP = viaWorker(track, dur);
  let res = await lrclibGet(track, dur);
  const asVal = (r) => ({ synced: parseLrc(r.syncedLyrics), plain: r.plainLyrics || '', src: 'LRCLIB', dur: Number(r.duration) || 0 });
  let plainFallback = res && res.plainLyrics ? { plain: res.plainLyrics, approx: true, src: 'LRCLIB' } : null;
  const searchP = res && res.syncedLyrics ? null : lrclibSearch(track, dur);

  // Если LRCLIB уже вернул строки, даём Worker короткое окно на более точные word-level метки.
  // Если синхронных строк нет — ждём Worker полностью, как и раньше.
  const worker = res && res.syncedLyrics
    ? await Promise.race([wP, new Promise((resolve) => setTimeout(() => resolve(null), 1300))])
    : await wP;
  let w=worker&&lyricMatch(worker,track,dur)>=0?worker:null;
  // Older deployed Worker responses omit recording identity. Independently corroborate
  // the text and duration with validated LRCLIB before trusting legacy word timings.
  if(!w&&worker?.wordSynced&&res?.syncedLyrics&&dur>0&&Number(worker.dur)>0&&Math.abs(Number(worker.dur)-dur)<=Math.max(3,dur*.025)){
    const reference=new Set(parseLrc(res.syncedLyrics).map(l=>lyricNorm(l.text)).filter(v=>v.length>12));
    const actual=parseNeteaseYrc(worker.wordSynced).map(l=>lyricNorm(l.text)).filter(v=>v.length>12);
    const overlap=actual.filter(v=>reference.has(v)).length;
    if(reference.size>=4&&actual.length>=4&&overlap/actual.length>=.8)w=worker;
  }

  if (w && w.wordSynced) {
    const wordLines = parseNeteaseYrc(w.wordSynced);
    if (wordLines.length) {
      val = {
        synced: wordLines,
        plain: w.plain || wordLines.map((line) => line.text).join('\n'),
        src: 'NetEase · по словам',
        dur: Number(w.dur) || 0
      };
    }
  }
  if (!val && res && res.syncedLyrics) val = asVal(res);
  if (!val && w && w.synced) val = { synced: parseLrc(w.synced), plain: w.plain || '', src: w.source || 'MKW', dur: Number(w.dur) || 0 };
  if (!val && searchP) {
    res = await searchP;
    if (res && res.syncedLyrics) val = asVal(res);
    else if (res && res.plainLyrics && !plainFallback) plainFallback = { plain: res.plainLyrics, approx: true, src: 'LRCLIB' };
    if (!val && w && w.plain && !plainFallback) plainFallback = { plain: w.plain, approx: true, src: w.source || 'MKW' };
  }
  if (!val) val = plainFallback;
  if (!val && isInstrumental(track)) val = { instrumental: true };
  if (val && val.synced && !val.synced.some((line) => line.text.trim())) val = plainFallback;


  return val;
}

const box = () => $('#fp-lyrics .ly-scroll');
const tools = () => $('#fp-lyrics .ly-tools');

function message(txt) {
  originalLines=[]; lines = []; rawPlain = ''; active = -2; renderedNodes=[]; wordNodes=[];
  box().replaceChildren(h('div', { class: 'ly-msg', text: txt }));
  tools().hidden = true;
}

function wordSeparator(left, right) {
  const leftChars = Array.from(String(left || '').trim());
  const rightChars = Array.from(String(right || '').trim());
  const a = leftChars[leftChars.length - 1] || '';
  const b = rightChars[0] || '';
  if (!a || !b || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(a + b)) return '';
  if (/[.,!?;:…]$/.test(a) && /[\p{L}\p{N}]/u.test(b)) return ' ';
  if (/[([{«“]$/.test(a) || /^[,.;:!?…%)\]}»”]/.test(b)) return '';
  if (!/[\p{L}\p{N}]/u.test(a) || !/[\p{L}\p{N}]/u.test(b)) return '';
  return ' ';
}

function makeWordElement(word) { return h('span',{class:'ly-word',text:String(word.text||'').trim()}); }

function paintTools() {
  const t = tools();
  t.hidden = !(lines.length && rawPlain) && !lines.length;
  for (const b of t.querySelectorAll('button')) b.classList.toggle('on', b.dataset.m === mode);
  // кнопка «Текстом» нужна, только если есть что показать
  t.hidden = !lines.length && !rawPlain;
}

function renderBody() {
  lines=mode==='beta'?estimateWordTimes(originalLines,player.st.duration,.66):originalLines;
  const approximate=adapted||lines.some(l=>l.wordTiming==='estimated');
  for(const b of tools().querySelectorAll('[data-m]'))b.hidden=!lines.length&&b.dataset.m!=='static';
  tools().querySelector('[data-m="beta"]').textContent='Караоке β';
  tools().querySelector('[data-m="sync"]').textContent=adapted?'Строки ≈':'Строки';
  tools().querySelector('[data-m="beta"]').title=approximate?'Время слов приблизительное':'По меткам слов';
  const sc = box(); active = -2; renderedNodes=[]; wordNodes=[]; lastProgress=new WeakMap();
  const preview = player.st.mode === 'preview' && !player.st.full;
  if (mode === 'static' || !lines.length || preview) {
    const txt = rawPlain || lines.map((l) => l.text).join('\n');
    $('#fp-lyrics').classList.add('ly-static');
    sc.replaceChildren(
      ...(preview && lines.length ? [h('div', { class: 'ly-msg small', text: 'Сейчас играет 30-секундный фрагмент, поэтому текст показан целиком' })] : []),
      ...txt.split('\n').map((t) => h('div', { class: 'ly-line static', text: t || ' ' })));
    sc.scrollTop = 0;
  } else {
    $('#fp-lyrics').classList.remove('ly-static');
    sc.replaceChildren(...lines.map((l, i) => {
      const timed=mode==='beta'&&Array.isArray(l.words)&&l.words.length;
      const children=[];
      if(timed) l.words.forEach((word,wi)=>{
        children.push(makeWordElement(word));
        if(l.words[wi+1]&&wordSeparator(word.text,l.words[wi+1].text))children.push(' ');
      });
      const node=h('div',{class:'ly-line'+(timed?' has-word-timing':' line-timed'),'data-i':String(i),
        onclick:()=>player.seek(Math.max(0,l.t))},...(timed?children:[l.text||'♪']));
      renderedNodes.push(node);wordNodes.push(timed?Array.from(node.querySelectorAll('.ly-word')):[]);
      return node;
    }));
    if (!lines.some(l=>l.words?.length)) sc.appendChild(h('div',{class:'ly-msg small',text:'Синхронизация по строкам'}));
    if (approximate&&mode==='beta') sc.appendChild(h('div',{class:'ly-src',text:'Время подсветки приблизительное'}));
    if (source) sc.appendChild(h('div', { class: 'ly-src', text: `Текст: ${source}` }));
  }
  paintTools();
  paintReport();
  $('#fp-lyrics').classList.toggle('ly-synced', mode !== 'static' && lines.length > 0 && !preview);
}

function adaptCandidate(candidate,dur){
  const synced=candidate.factor&&candidate.syncedLyrics?scaleTimedLyrics(parseLrc(candidate.syncedLyrics),candidate.factor):[];
  return {synced,plain:candidate.plainLyrics||parseLrc(candidate.syncedLyrics).map(l=>l.text).join('\n'),src:'Умный текст β · '+(candidate.artistName||candidate.artist),adapted:!!synced.length,dur};
}
function render(data) {
  if(data?.choices){
    message('Умный текст β');
    const t=player.queue.current, key=keyFor(t,player.st.duration);
    box().append(h('div',{class:'ly-original-picker'},
      h('p',{text:'Выберите исполнителя оригинала. Подсветка будет адаптирована к скорости записи.'}),
      ...data.choices.map(c=>h('button',{type:'button',class:'btn tonal block',text:(c.artistName||c.artist)+' · '+(c.factor?'синхронизация β':'только текст'),onclick:()=>{
        if(keyFor(player.queue.current,player.st.duration)!==key)return;
        const chosen=adaptCandidate(c,player.st.duration);
        cache.set(key,{...chosen,cachedAt:Date.now()});mode='beta';render(chosen);if(!raf)raf=requestAnimationFrame(frame);
      }}))));
    return;
  }
  if (!data) { message(originalVersion(player.queue.current?.title||'')?'Умный текст β · оригинал пока не найден':'Не удалось найти текст этой записи');box().append(h('button',{class:'btn tonal',text:'Повторить поиск',onclick:()=>{shownFor='';refresh();}})); return; }
  if (data.instrumental) { message('Похоже, это инструментал: слов нет ♪'); return; }
  lines = data.synced || []; rawPlain = data.plain || ''; source = data.src || '';
  // If actual duration differs, don't stretch timestamps blindly; display text only.
  const D = Number(player.st.duration)||0;
  if (data.dur && D && Math.abs(D-data.dur)>Math.max(3,D*.025)) {
    rawPlain=rawPlain||lines.map(l=>l.text).join('\n');lines=[];
  }
  originalLines=lines;adapted=!!data.adapted;if(adapted&&mode==='sync')mode='beta';renderBody();
}
async function refresh() {
  const t=player.queue.current;
  if(!open)return;
  if(!t){message('Включите песню, чтобы увидеть текст');shownFor='';loadingFor='';return;}
  if(player.st.loading&&!player.st.playing)return;
  const key=keyFor(t,player.st.duration);
  if(shownFor===key||loadingFor===key)return;
  if(shownFor&&Math.abs(shownDuration-(player.st.duration||0))<3)return;
  const my=++token; loadingFor=key; message(originalVersion(t.title)?'Умный текст β · ищу оригинал и точные метки…':'Ищу точный текст…');
  const data=await load(t,player.st.duration);
  if(my!==token||keyFor(player.queue.current,player.st.duration)!==key){if(my===token)loadingFor='';return;}
  loadingFor=''; shownFor=key;shownDuration=player.st.duration||0;render(data);if(!raf)raf=requestAnimationFrame(frame);
}
function paintReport(){
  const b=$('#fp-lyrics .ly-report');
  if(b){b.disabled=reportBusy||sent.has(player.queue.current?.id);b.textContent=reportBusy?'Отправляем…':sent.has(player.queue.current?.id)?'Отправлено':'Не тот текст?';}
}
async function reportWrong(){
  const track=player.queue.current;
  if(!track||reportBusy||sent.has(track.id))return;
  const button=$('#fp-lyrics .ly-report');
  if(button.dataset.confirm!==track.id){
    button.dataset.confirm=track.id;button.textContent='Отправить?';
    setTimeout(()=>{if(button.dataset.confirm===track.id){delete button.dataset.confirm;paintReport();}},4000);
    return;
  }
  delete button.dataset.confirm;
  reportBusy=true;paintReport();
  try{
    await reportIncorrectLyrics(track,source,player.st.duration,player.getLyricsTime());
    sent.add(track.id);
    toast('Спасибо! Текст отправлен на проверку');
  }catch(e){toast(e?.userText||'Не удалось отправить. Попробуйте позже');}
  finally{reportBusy=false;paintReport();}
}
function setLine(i){
  renderedNodes.forEach((n,k)=>{
    n.classList.toggle('past',k<i); n.classList.toggle('now',k===i); n.classList.toggle('next',k===i+1);
  });
}
function paintWords(i,t){
  if(i<0||mode!=='beta')return;
  const words=lines[i]?.words||[], nodes=wordNodes[i]||[];
  // Only the current line is touched. Update each word only when the progress changed.
  for(let k=0;k<words.length;k++){
    const p=Math.round(wordProgress(words[k],t)*1000)/10, node=nodes[k];
    if(node&&lastProgress.get(node)!==p){node.style.setProperty('--word-progress',p+'%');lastProgress.set(node,p);}
  }
}
function frame(){
  raf=0;
  if(!open||inBg())return;
  const synced=lines.length&&mode!=='static'&&$('#fp-lyrics').classList.contains('ly-synced');
  if(synced && !$('#full-player').classList.contains('dragging')){
    const t=player.getLyricsTime(), sc=box();
    const i=activeWordIndex(lines,t);
    if(i!==active||(followPending&&Date.now()>userScrollUntil)){
      const first=active===-2;
      if(i!==active){active=i;setLine(i);}
      followPending=Date.now()<=userScrollUntil;
      const el=renderedNodes[Math.max(i,0)];
      if(el&&Date.now()>userScrollUntil){
        const top=Math.max(0,el.offsetTop-sc.clientHeight*.36+el.offsetHeight/2);
        if(first||matchMedia('(prefers-reduced-motion: reduce)').matches){sc.classList.add('ly-jump');sc.scrollTop=top;requestAnimationFrame(()=>sc.classList.remove('ly-jump'));}
        else sc.scrollTo({top,behavior:'smooth'});
      }
    }
    paintWords(i,t);
  }
  if(player.st.playing&&!player.st.loading&&synced)raf=requestAnimationFrame(frame);
}
function setOpen(v) {
  open = v;
  $('#full-player').classList.toggle('lyrics-on', v);
  $('#fp-lyrics').hidden = !v;
  $('#fp-lyrics-btn').classList.toggle('on', v);
  if (v) {
    if(shownFor&&Date.now()-(cache.get(shownFor)?.cachedAt||0)>300000)shownFor='';
    const t = player.queue.current;
    const art = t && safeUrl(t.artwork) ? `url("${safeUrl(t.artwork)}")` : 'none';
    if ($('#fp-lyrics').style.getPropertyValue('--ly-art') !== art) $('#fp-lyrics').style.setProperty('--ly-art', art);
    refresh(); if (!raf) raf = requestAnimationFrame(frame);
  } else { token += 1; loadingFor=''; cancelAnimationFrame(raf); raf = 0; }
}

function setMode(m) {
  mode = m;
  try { localStorage.setItem(MKEY, m); } catch { /* ignore */ }
  if (lines.length || rawPlain) {renderBody();if(!raf)raf=requestAnimationFrame(frame);}
}

export function initLyrics() {
  const root = $('#fp-lyrics');
  const tl = h('div', { class: 'ly-tools', hidden: '' },
    h('button', { type: 'button', 'data-m': 'sync', onclick: () => setMode('sync') }, 'Синхронно'),
    h('button',{type:'button','data-m':'beta',onclick:()=>setMode('beta')},'Караоке β'),
    h('button', { type: 'button', 'data-m': 'static', onclick: () => setMode('static') }, 'Текстом'),
    h('button',{type:'button',class:'ly-report',onclick:reportWrong,text:'Не тот текст?','aria-label':'Сообщить, что текст песни неправильный'}));
  root.prepend(tl);
  window.addEventListener('mkw-lyric-fix',()=>{cache.clear();shownFor='';loadingFor='';++token;if(open)refresh();});
  const sc = box();
  for (const ev of ['wheel', 'touchmove', 'pointerdown']) sc.addEventListener(ev, () => { userScrollUntil = Date.now() + 3500; }, { passive: true });
  window.addEventListener('mkw-vis', () => { if (open && !raf) raf = requestAnimationFrame(frame); });
  $('#fp-lyrics-btn').addEventListener('click', () => { if (!player.queue.current) { toast('Сначала включите песню'); return; } setOpen(!open); });
  player.onPlayer(ev=>{
    const t=player.queue.current;
    if(ev==='track'){
      clearTimeout(preT);
      if(t?.id!==lastTrackId){delete tl.querySelector('.ly-report').dataset.confirm;lastTrackId=t?.id||'';shownFor='';loadingFor='';++token;if(open)message('Текст появится после запуска песни…');}
      if(t&&open){
        const art=safeUrl(t.artwork)?`url("${safeUrl(t.artwork)}")`:'none';
        root.style.setProperty('--ly-art',art);
        refresh();
      }else if(!t&&open)setOpen(false);
    }
    // Avoid lyric requests competing with the audio stream during startup.
    if((ev==='state'||ev==='time')&&t&&player.st.playing&&!player.st.loading){
      if(open){refresh();if(!raf)raf=requestAnimationFrame(frame);}
      else if(ev==='state'){
        clearTimeout(preT);preT=setTimeout(()=>{if(player.queue.current===t&&player.st.playing&&!player.st.loading&&!inBg())load(t,player.st.duration).catch(()=>{});},4500);
      }
    }
    if(open&&(ev==='state'||ev==='time'||ev==='rate')&&!raf)raf=requestAnimationFrame(frame);
  });
}
