import {lyricWidgetProgress} from './social-core.js';
// Verified lyrics: real word timings or line timestamps; plain text stays static.
import { safeUrl } from './utils.js';
import { $, h, toast, openSheet, closeSheet } from './ui.js';
import * as player from './player.js';
import { inBg } from './quality.js';
import { RECOGNIZE_URL } from './shazam-config.js';
import { correction,readDraft } from "./lyrics-review.js";
import { estimateWordTimes, estimatePlainLines, scaleTimedLyrics, parseNeteaseYrc, parseEnhancedLrc, wordProgress, activeWordIndex } from './lyrics-timing.js';
import { originalVersion, versionFactor, lyricMatch, lyricTitle, lyricNorm } from './lyrics-match.js';
import { rankLyrics, lyricsText, equivalentText, recordingKey } from './lyrics-resolver.js';
import { reportIncorrectLyrics } from './feedback.js';
import { lyricWindow } from './drawer-lyrics-core.js';

const API = 'https://lrclib.net/api';
const MKEY = 'mkw.lyrics.mode';
const cache=new Map(),negative=new Map();
const LOCAL_LINKS='mkw.lyrics.original.v1';
function localLinks(){try{return JSON.parse(localStorage.getItem(LOCAL_LINKS)||'{}')||{};}catch{return {};}}
function saveLink(t,link){try{const all=localLinks(),key=recordingKey(t);delete all[key];if(link)all[key]=link;
  const limited=Object.fromEntries(Object.entries(all).slice(-80));localStorage.setItem(LOCAL_LINKS,JSON.stringify(limited));}catch{}}

let preT = 0;
let open = false, lines = [], rawPlain = '', source = '', active = -2, token = 0, raf = 0, userScrollUntil = 0;
// для какого трека текст уже собран: повторное открытие показывает готовое, без поиска и пересборки строк
let lastTrackId='', shownFor = '', loadingFor = '', shownDuration=0;
let followPending=false;
let renderedNodes=[],wordNodes=[],lastProgress=new WeakMap(),reportBusy=false,lastWordLine=-2,lastWord=-1;
const sent = new Set();
let originalLines=[], adapted=false, estimatedPlain=false, shownRecording='', displayedData=null, manualFor='';
const durationFor=(t,d)=>{const expected=Number(t?.duration)||0,actual=Number(d)||0;return expected>=15&&actual<expected*.35?expected:actual||expected;};
const keyFor = (t,d) => t ? [recordingKey(t),Math.round(durationFor(t,d)/3)].join('|') : '';
let mode = (() => { try { const m=localStorage.getItem(MKEY);return ['static','beta'].includes(m)?m:'sync'; } catch { return 'sync'; } })();

const clean = lyricTitle;
const firstArtist = (s) => String(s || '').split(/,|&|\+| feat\.? | ft\.? | x | и | with /i)[0].trim();
const TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
const translit = (s) => String(s || '').toLowerCase().replace(/[а-яё]/g, (c) => TR[c] ?? c);
const isInstrumental = (t) => /instrumental|инструментал|минус|karaoke|караоке/i.test(`${t.title} ${t.album || ''}`);

// насколько найденный текст похож на нашу песню
function score(x, title, artist, dur) { return lyricMatch(x, {title,artist}, dur); }

const parseLrc=parseEnhancedLrc;

async function getJson(url, timeout=4200) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), timeout);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) return null; return await r.json(); } catch { return null; } finally { clearTimeout(to); }
}

// Query exact timed results and identity-only results independently. A duration
// mismatch cannot turn correctly identified lyrics into a false "not found".
function lrclibRequests(track,dur) {
  const T=clean(track.title), A=firstArtist(track.artist);
  const exact=new URLSearchParams({track_name:T,artist_name:A});
  const timed=new URLSearchParams(exact);
  if(dur>0)timed.set('duration',String(Math.round(dur)));
  const searches=[API+'/get?'+timed,API+'/search?'+exact];
  if(dur>0)searches.push(API+'/get?'+exact);
  return searches.map(url=>getJson(url).then(x=>(Array.isArray(x)?x:x?[x]:[]).map(r=>({...r,source:'LRCLIB'}))));
}
async function viaWorker(track,dur){
  if(!RECOGNIZE_URL)return [];
  const q=new URLSearchParams({artist:firstArtist(track.artist),title:clean(track.title)});
  if(dur>0)q.set('dur',String(Math.round(dur)));
  const result=await getJson(RECOGNIZE_URL.replace(/\/$/,'')+'/lyrics?'+q);
  return Array.isArray(result?.candidates)?result.candidates:result?[result]:[];
}
// lyrics.ovh exposes an artist/title endpoint but omits identity in the answer.
// Verify the artist/title in its catalog first. This source can only provide text.
async function viaOvh(track){
  const title=clean(track.title),artist=firstArtist(track.artist);
  if(!title||!artist)return null;
  const base='https://api.lyrics.ovh';
  const index=await getJson(base+'/suggest/'+encodeURIComponent(artist+' '+title),4000);
  const hit=(Array.isArray(index?.data)?index.data:[]).find(r=>lyricMatch(
    {title:r.title,artist:r.artist?.name},track,0,{identityOnly:true})>=0);
  if(!hit)return null;
  const data=await getJson(base+'/v1/'+encodeURIComponent(hit.artist.name)+'/'+encodeURIComponent(hit.title),4500);
  return typeof data?.lyrics==='string'&&data.lyrics.trim().length>10?{
    trackName:hit.title,artistName:hit.artist.name,plain:data.lyrics.replace(/^Paroles de la chanson[^\n]*\n/i,''),source:'lyrics.ovh'
  }:null;
}
// один поиск на трек: повторные вызовы (предзагрузка + открытие текста) ждут тот же ответ
const inflight = new Map();
function load(track, dur) {
  const key = keyFor(track,dur);

  if (cache.has(key)&&Date.now()-cache.get(key).cachedAt<900000) return Promise.resolve(cache.get(key));
  if(Date.now()-(negative.get(key)||0)<60000)return Promise.resolve(null);
  if (inflight.has(key)) return inflight.get(key);
  const p = resolveLyrics(track,dur).catch(()=>null).then(data=>{if(!data){negative.set(key,Date.now());if(negative.size>70)negative.delete(negative.keys().next().value);}return data;}).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
async function resolveLyrics(track,dur){
  const override=Promise.race([readDraft(track.id).catch(()=>null).then(v=>v||correction(track.id)),new Promise(r=>setTimeout(()=>r(null),1800))]);
  const v=originalVersion(track.title);
  const exact=loadNow(track,dur).catch(()=>null);
  const baseTrack=v?{...track,title:v.title}:null;
  // Original matching is artist-bound, including all fallback sources.
  const base=baseTrack?loadNow(baseTrack,0).catch(()=>null):null;
  const fix=(await override)||localLinks()[recordingKey(track)];
  if(fix?.title&&fix.artist){
    const chosen=await loadNow({title:fix.title,artist:fix.artist},fix.base||0);
    if(chosen){
      const factor=fix.base&&dur?dur/fix.base:1,shift=Number(fix.shift)||0;
      const synced=scaleTimedLyrics(fix.base?chosen.synced||[]:[],factor).map(l=>({...l,t:Math.max(0,l.t+shift),words:l.words?.map(w=>({...w,t:Math.max(0,w.t+shift)}))}));
      return remember(track,dur,{...chosen,synced,dur,src:'Привязка MKW',adapted:factor!==1});
    }
  }
  let data=await exact;
  if(v&&!data?.synced?.length&&!data?.instrumental){
    const original=await base;
    if(original){
      const k=versionFactor(v,dur,original.dur);
      // If both texts exist, do not replace a verified exact version with a
      // different original just because the latter happens to have timestamps.
      const same=!data?.plain||equivalentText(data.plain,original.plain);
      if(k&&original.synced?.length&&same){
        data={...original,synced:scaleTimedLyrics(original.synced,k),src:'Умный текст β · '+original.src,adapted:true,dur};
      }else if(!data&&original.plain){
        data={...original,synced:[],src:'Оригинал · '+original.src,adapted:true,dur};
      }
    }
  }
  return remember(track,dur,data);
}
function remember(track,dur,data){
  if(data){cache.set(keyFor(track,dur),{...data,cachedAt:Date.now()});if(cache.size>60)cache.delete(cache.keys().next().value);}
  return data;
}
function lyricResult(r){
  const plain=lyricsText(r,parseLrc,parseNeteaseYrc);
  let synced=r.exact>=0?(parseNeteaseYrc(r.wordSynced)||[]):[];
  if(r.exact>=0&&!synced.length)synced=parseLrc(r.syncedLyrics||r.synced);
  if(!synced.some(l=>l.text.trim()))synced=[];
  if(!plain&&!synced.length)return null;
  return {synced,plain,src:r.source||'MKW',dur:Number(r.duration||r.dur)||0};
}
async function loadNow(track,dur){
  // The first verified word-timed answer can render without waiting on every
  // provider. For line-only answers, give the word-timed provider a short grace.
  const rows=[];
  const requests=[...lrclibRequests(track,dur),viaWorker(track,dur)];
  let immediate=await new Promise(resolve=>{
    let left=requests.length,done=false,grace;
    const finish=x=>{if(!done){done=true;clearTimeout(grace);resolve(x);}};
    const best=()=>{
      const ranked=rankLyrics(rows,track,dur).filter(r=>r.exact>=0&&r.timed);
      const ref=ranked[0];
      if(ref)for(const w of rows){
        const d=Number(w.duration||w.dur)||0;
        if(w.wordSynced&&d&&dur&&Math.abs(d-dur)<=Math.max(3,dur*.025)&&
          equivalentText(lyricsText(ref,parseLrc,parseNeteaseYrc),lyricsText(w,parseLrc,parseNeteaseYrc))){
          const x=lyricResult({...w,exact:9});if(x?.synced?.some(l=>l.words?.length))return x;
        }
      }
      return ranked.map(lyricResult).find(x=>x?.synced?.length);
    };
    for(const req of requests)Promise.resolve(req).then(list=>{rows.push(...(list||[]));
      const x=best();if(x?.synced.some(l=>l.words?.length))finish(x);
      else if(x&&!grace)grace=setTimeout(()=>finish(best()),300);
    }).catch(()=>{}).finally(()=>{if(--left===0)finish(best()||null);});
  });
  if(immediate)return immediate;
  let ranked=rankLyrics(rows,track,dur);
  // A second exact artist/title lookup is bounded; no title-only guesses.
  if(!ranked.length){
    const fallback=[];
    await Promise.race([Promise.all([
      getJson(API+'/search?'+new URLSearchParams({q:firstArtist(track.artist)+' '+clean(track.title)}),2800).then(x=>{if(Array.isArray(x))fallback.push(...x.map(r=>({...r,source:'LRCLIB'})));}),
      viaOvh(track).then(x=>{if(x)fallback.push(x);})
    ]),new Promise(r=>setTimeout(r,4500))]);
    ranked=rankLyrics(fallback.flatMap(x=>Array.isArray(x)?x:x?[x]:[]),track,dur);
  }
  return ranked.map(lyricResult).find(Boolean)||(isInstrumental(track)?{instrumental:true}:null);
}
const box = () => $('#fp-lyrics .ly-scroll');
const tools = () => $('#fp-lyrics .ly-tools');

function message(txt) {
  originalLines=[]; lines = []; rawPlain = ''; active = -2; renderedNodes=[];wordNodes=[];lastWordLine=-2;lastWord=-1;estimatedPlain=false;displayedData=null;
  const root=$('#fp-lyrics');root.classList.remove('ly-synced','ly-static');root.classList.add('ly-status');
  box().replaceChildren(h('div', { class: 'ly-msg', text: txt }));box().scrollTop=0;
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
  $('#fp-lyrics').classList.remove('ly-status');
  const canEstimate=Boolean(rawPlain&&(player.st.full||player.st.mode==='yt')&&player.st.duration>=8);
  estimatedPlain=mode==='beta'&&!originalLines.length&&canEstimate;
  const base=estimatedPlain?estimatePlainLines(rawPlain,player.st.duration,{intro:Math.min(3,player.st.duration*.035),outro:Math.min(3,player.st.duration*.025)}):originalLines;
  lines=mode==='beta'?estimateWordTimes(base,player.st.duration,.66):base;
  const approximate=estimatedPlain||adapted||lines.some(l=>l.wordTiming==='estimated');
  for(const b of tools().querySelectorAll('[data-m]'))b.hidden=b.dataset.m==='sync'?!originalLines.length:b.dataset.m==='beta'?!originalLines.length&&!canEstimate:false;
  tools().querySelector('[data-m="beta"]').textContent='Караоке β';
  tools().querySelector('[data-m="sync"]').textContent=adapted?'Строки ≈':'Строки';
  tools().querySelector('[data-m="beta"]').title=approximate||!originalLines.length?'Приблизительное время; без распознавания вокала':'По меткам слов';
  const sc = box(); active = -2; renderedNodes=[]; wordNodes=[]; lastProgress=new WeakMap();lastWordLine=-2;lastWord=-1;
  const preview = player.st.mode === 'preview' && !player.st.full;
  if (mode === 'static' || !lines.length || preview) {
    const txt = rawPlain || lines.map((l) => l.text).join('\n');
    $('#fp-lyrics').classList.add('ly-static');
    sc.replaceChildren(
      ...(preview && lines.length ? [h('div', { class: 'ly-msg small', text: 'Сейчас играет 30-секундный фрагмент, поэтому текст показан целиком' })] : []),
      ...txt.split('\n').map((t) => h('div', { class: 'ly-line static', text: t || ' ' })));
    if(canEstimate&&!originalLines.length)sc.prepend(h('button',{class:'btn tonal ly-beta-offer',text:'Попробовать умный текст β',onclick:()=>setMode('beta')}));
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
    if (approximate&&mode==='beta') sc.prepend(h('div',{class:'ly-estimate',text:estimatedPlain?'Умный текст β · примерное время без меток вокала':'Караоке β · время адаптировано'}));
    if (source) sc.appendChild(h('div', { class: 'ly-src', text: `Текст: ${source}` }));
  }
  if(originalVersion(player.queue.current?.title||''))sc.append(h('button',{class:'btn tonal ly-link-btn',text:'Указать или сменить оригинал',onclick:manualOriginal}));
  paintTools();
  paintReport();
  $('#fp-lyrics').classList.toggle('ly-synced', mode !== 'static' && lines.length > 0 && !preview);
}

function manualOriginal(){
  const t=player.queue.current;if(!t)return;
  const currentKey=recordingKey(t),duration=durationFor(t,player.st.duration);
  const title=h('input',{type:'text',value:originalVersion(t.title)?.title||t.title,placeholder:'Название оригинала','aria-label':'Название оригинала'});
  const artist=h('input',{type:'text',value:t.artist,placeholder:'Исполнитель оригинала','aria-label':'Исполнитель оригинала'});
  const result=h('div',{class:'ly-link-result',role:'status'});
  let request=0;
  const form=h('form',{class:'ly-original-picker'});
  const search=h('button',{type:'submit',class:'btn',text:'Найти текст'});
  form.addEventListener('submit',async e=>{
    e.preventDefault();const titleValue=title.value.trim(),artistValue=artist.value.trim();if(!titleValue||!artistValue)return;
    const id=++request;search.disabled=true;result.textContent='Проверяю источники…';
    const found=await loadNow({title:titleValue,artist:artistValue},0).catch(()=>null);
    if(id!==request||!form.isConnected||currentKey!==recordingKey(player.queue.current))return;
    search.disabled=false;result.replaceChildren();
    if(!found?.plain){result.textContent='Текст этого исполнителя не найден. Уточните название или попробуйте позже.';return;}
    result.append(h('strong',{text:titleValue+' · '+artistValue}),h('p',{text:'Проверьте, что это нужная запись.'}),
      h('p',{class:'ly-link-sample',text:found.plain.split('\n').filter(Boolean).slice(0,3).join('\n')}),
      h('button',{type:'button',class:'btn tonal',text:'Это верный оригинал',onclick:()=>{
        if(currentKey!==recordingKey(player.queue.current))return;
        saveLink(t,{title:titleValue,artist:artistValue,base:found.dur||0});
        cache.delete(keyFor(t,duration));negative.delete(keyFor(t,duration));shownFor='';shownRecording='';loadingFor='';++token;closeSheet();refresh();
      }}));
  });
  form.append(h('p',{text:'Укажите название и исполнителя оригинала. Мы проверим совпадение, прежде чем сохранить текст.'}),
    h('label',{class:'ly-label'},'Название',title),h('label',{class:'ly-label'},'Исполнитель',artist),search,result);
  if(localLinks()[currentKey])form.append(h('button',{type:'button',class:'btn tonal',text:'Сбросить привязку',onclick:()=>{saveLink(t,null);cache.delete(keyFor(t,duration));negative.delete(keyFor(t,duration));shownFor='';shownRecording='';loadingFor='';++token;closeSheet();refresh();}}));
  openSheet('Оригинал песни',form);
}

function render(data) {
  displayedData=data;
  if (!data) { message('Текст пока не найден');box().append(h('div',{class:'ly-empty-actions'},h('small',{text:'Подходящего текста этой записи нет в ответах источников.'}),h('button',{class:'btn tonal',text:'Повторить поиск',onclick:()=>{shownFor='';shownRecording='';const k=keyFor(player.queue.current,player.st.duration);cache.delete(k);negative.delete(k);refresh();}}),h('button',{class:'btn tonal',text:'Указать оригинал',onclick:manualOriginal})));return; }
  if (data.instrumental) { message('Похоже, это инструментал: слов нет ♪'); return; }
  lines = data.synced || []; rawPlain = data.plain || ''; source = data.src || '';
  // If actual duration differs, don't stretch timestamps blindly; display text only.
  const D = durationFor(player.queue.current,player.st.duration);
  if (lines.length&&data.dur && D && Math.abs(D-data.dur)>Math.max(3,D*.025)) {
    rawPlain=rawPlain||lines.map(l=>l.text).join('\n');lines=[];
  }
  originalLines=lines;adapted=!!data.adapted;if(adapted&&lines.length&&mode==='sync')mode='beta';renderBody();
}
async function refresh() {
  const t=player.queue.current;
  if(!open||manualFor&&manualFor===recordingKey(t))return;
  if(!t){message('Включите песню, чтобы увидеть текст');shownFor='';loadingFor='';return;}
  // The track can have a known duration before playback; do not search a 1s placeholder.
  if(player.st.loading&&!player.st.playing&&!t.duration)return;
  const duration=durationFor(t,player.st.duration);
  const identity=recordingKey(t);
  const key=keyFor(t,duration);
  if(loadingFor===key)return;
  if(shownRecording===identity&&shownFor&&Math.abs(shownDuration-duration)<3)return;
  if(shownFor===key&&shownRecording===identity)return;
  const my=++token;loadingFor=key;
  if(shownRecording!==identity||!displayedData)message(originalVersion(t.title)?'Умный текст β · ищу текст…':'Ищу точный текст…');
  const data=await load(t,duration);
  if(my!==token||recordingKey(player.queue.current)!==identity){if(my===token)loadingFor='';return;}
  loadingFor='';shownFor=key;shownRecording=identity;shownDuration=duration;
  if(data||!displayedData)render(data);
  if(!raf)raf=requestAnimationFrame(frame);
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
    sent.add(track.id);cache.delete(keyFor(track,player.st.duration));
    toast('Спасибо! Текст отправлен на проверку');
  }catch(e){toast(e?.userText||'Не удалось отправить. Попробуйте позже');}
  finally{reportBusy=false;paintReport();}
}
function setLine(i,previous){
  // During ordinary forward playback only three neighbouring rows change.
  // Rebuild classifications only after a real seek or opening the panel.
  const indices=previous>=-1&&Math.abs(i-previous)<=1?[previous-1,previous,previous+1,i,i+1]:renderedNodes.map((_,k)=>k);
  for(const k of new Set(indices)){const n=renderedNodes[k];if(!n)continue;
    n.classList.toggle('past',k<i);n.classList.toggle('now',k===i);n.classList.toggle('next',k===i+1);}
}
function paintWords(i,t){
  if(i<0||mode!=='beta')return;
  const words=lines[i]?.words||[],nodes=wordNodes[i]||[];
  if(!words.length)return;
  const w=activeWordIndex(words,t);
  const update=(k,p)=>{const n=nodes[k];if(n&&lastProgress.get(n)!==p){n.style.setProperty('--word-progress',p+'%');lastProgress.set(n,p);}};
  if(i!==lastWordLine||w<lastWord||w>lastWord+1){
    for(let k=0;k<words.length;k++)update(k,k<w?100:k>w?0:Math.round(wordProgress(words[k],t)*1000)/10);
  }else{
    if(w!==lastWord&&lastWord>=0)update(lastWord,100);
    if(w>=0)update(w,Math.round(wordProgress(words[w],t)*1000)/10);
  }
  lastWordLine=i;lastWord=w;
}
function frame(){
  raf=0;
  if(!open||inBg()||!$('#full-player').classList.contains('open'))return;
  const synced=lines.length&&mode!=='static'&&$('#fp-lyrics').classList.contains('ly-synced');
  if(synced && !$('#full-player').classList.contains('dragging')){
    const t=player.getLyricsTime(), sc=box();
    const i=activeWordIndex(lines,t);
    if(i!==active||(followPending&&Date.now()>userScrollUntil)){
      const first=active===-2;
      if(i!==active){const previous=active;active=i;setLine(i,previous);}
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
    if(shownFor&&cache.has(shownFor)&&Date.now()-cache.get(shownFor).cachedAt>900000)shownFor='';
    const t = player.queue.current;
    const art = t && safeUrl(t.artwork) ? `url("${safeUrl(t.artwork)}")` : 'none';
    if ($('#fp-lyrics').style.getPropertyValue('--ly-art') !== art) $('#fp-lyrics').style.setProperty('--ly-art', art);
    refresh(); if (!raf) raf = requestAnimationFrame(frame);
  } else { if(manualFor){manualFor='';shownFor='';} token += 1; loadingFor=''; cancelAnimationFrame(raf); raf = 0; }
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
  new MutationObserver(()=>{if(open&&$('#full-player').classList.contains('open')&&!raf&&!player.st.loading){raf=requestAnimationFrame(frame);}}).observe($('#full-player'),{attributes:true,attributeFilter:['class']});
  window.addEventListener('mkw-lyric-fix',()=>{cache.clear();negative.clear();shownFor='';loadingFor='';++token;if(open)refresh();});
  const sc = box();
  for (const ev of ['wheel', 'touchmove', 'pointerdown']) sc.addEventListener(ev, () => { userScrollUntil = Date.now() + 3500; }, { passive: true });
  window.addEventListener('mkw-vis', () => { if (open && !raf) raf = requestAnimationFrame(frame); });
  $('#fp-lyrics-btn').addEventListener('click', () => { if (!player.queue.current) { toast('Сначала включите песню'); return; } setOpen(!open); });
  initHomeLyricsWidget();
  player.onPlayer(ev=>{
    const t=player.queue.current;
    if(ev==='track'){
      clearTimeout(preT);
      if(t?.id!==lastTrackId){delete tl.querySelector('.ly-report').dataset.confirm;lastTrackId=t?.id||'';manualFor='';shownFor='';shownRecording='';loadingFor='';userScrollUntil=0;++token;if(open)message('Текст появится после запуска песни…');}
      if(t&&open){
        const art=safeUrl(t.artwork)?`url("${safeUrl(t.artwork)}")`:'none';
        root.style.setProperty('--ly-art',art);
        refresh();
      }else if(!t&&open)setOpen(false);
    }
    // Avoid lyric requests competing with the audio stream during startup.
    if((ev==='state'||ev==='time')&&t&&!player.st.loading){
      if(open){refresh();if(!raf)raf=requestAnimationFrame(frame);}
      else if(ev==='state'&&player.st.playing){
        clearTimeout(preT);preT=setTimeout(()=>{if(player.queue.current===t&&player.st.playing&&!player.st.loading&&!player.isPreparingMedia()&&!inBg())load(t,player.st.duration).catch(()=>{});},12000);
      }
    }
    if(open&&(ev==='state'||ev==='time'||ev==='rate')&&!raf&&$('#full-player').classList.contains('open'))raf=requestAnimationFrame(frame);
  });
}


// The miniature follows the same recording and real timing as the main player.
// It uses only an already resolved lyrics cache. Opening the menu does not fetch lyrics.
export function drawerLyricsSnapshot() {
  const track=player.queue.current;
  if(!track||!player.st.full||!player.st.playing||player.st.loading||isInstrumental(track))return null;
  const identity=recordingKey(track),duration=durationFor(track,player.st.duration),k=keyFor(track,duration);
  const data=shownRecording===identity&&displayedData?displayedData:cache.get(k);
  if(!data||data.instrumental||!Array.isArray(data.synced)||!data.synced.length)return null;
  if(data.dur&&duration&&Math.abs(duration-data.dur)>Math.max(3,duration*.025))return null;
  const time=player.getLyricsTime(),window=lyricWindow(data.synced,time,duration);
  if(!window)return null;
  const row=window.line,words=Array.isArray(row.words)?row.words:null;
  return {identity,key:identity+'|'+window.index+'|'+row.text+'|'+(words?.length||0),index:window.index,text:row.text,
    previous:window.previous,next:window.next,progress:window.progress,words,time,
    approximate:Boolean(data.adapted||row.wordTiming==='estimated'),track};
}

export function mountDrawerLyrics(host,canPaint=()=>true){
  let key='',identity='',nodes=[],timer=0,stopped=false,stage=null,caption=null,rail=null;
  function reset(){
    key='';identity='';nodes=[];stage=null;caption=null;rail=null;
    host.hidden=true;host.replaceChildren();
  }
  function build(snap){
    const art=safeUrl(snap.track.artwork);
    const cover=art?h('img',{class:'drawer-lyric-cover',src:art,alt:'',decoding:'async','aria-hidden':'true'}):null;
    const coverArt=art?h('img',{class:'drawer-lyric-thumb',src:art,alt:'',decoding:'async'}):h('i',{class:'drawer-lyric-thumb drawer-lyric-fallback','aria-hidden':'true'},'♪');
    const info=h('div',{class:'drawer-lyric-info'},h('b',{text:snap.track.title||''}),h('small',{text:snap.track.artist||''}));
    caption=h('span',{class:'drawer-lyric-caption'});
    stage=h('div',{class:'drawer-lyric-stage'});
    rail=h('span',{class:'drawer-lyric-rail','aria-hidden':'true'},h('i'));
    host.replaceChildren(cover,h('div',{class:'drawer-lyric-head'},coverArt,info,caption),stage,rail);
    host.dataset.art=art?'true':'false';
    identity=snap.identity;key='';host.hidden=false;
  }
  function paint(){
    if(stopped||!host.isConnected)return;
    const snap=drawerLyricsSnapshot();
    if(!snap){if(!host.hidden)reset();return;}
    if(identity!==snap.identity||!stage)build(snap);
    host.hidden=false;
    if(key!==snap.key){
      key=snap.key;nodes=[];
      const line=h('div',{class:'drawer-lyric-line'});
      if(snap.words?.length){
        snap.words.forEach((word,index)=>{
          const w=h('span',{class:'drawer-lyric-word',text:String(word.text||'').trim()});nodes.push(w);line.append(w);
          if(snap.words[index+1]&&wordSeparator(word.text,snap.words[index+1].text))line.append(document.createTextNode(' '));
        });
      }else line.textContent=snap.text;
      const frame=h('div',{class:'drawer-lyric-frame'},h('div',{class:'drawer-lyric-prev',text:snap.previous}),line,h('div',{class:'drawer-lyric-next',text:snap.next}));
      stage.replaceChildren(frame);
      caption.textContent=snap.approximate?'≈ Тайминг':snap.words?.length?'Караоке':'По строкам';
    }
    for(let i=0;i<nodes.length;i++){
      const progress=Math.round(wordProgress(snap.words[i],snap.time)*100);
      if(nodes[i].dataset.progress!==String(progress)){nodes[i].dataset.progress=String(progress);nodes[i].style.setProperty('--mini-word',progress+'%');}
    }
    // Rail is line-level progress only (no invented word times for line-timed lyrics).
    rail.hidden=snap.progress===null;
    if(snap.progress!==null){const value=String(Math.round(snap.progress*100));if(rail.dataset.progress!==value){rail.dataset.progress=value;rail.style.setProperty('--line-progress',value+'%');}}
  }
  function tick(){if(!document.hidden&&canPaint())paint();}
  host.hidden=true;
  const unsub=player.onPlayer(ev=>{if(ev==='track'||ev==='state'||ev==='rate'||ev==='seek')tick();});
  timer=setInterval(tick,100);
  paint();
  return ()=>{stopped=true;clearInterval(timer);unsub();reset();};
}


// Only the installed Android widget receives cached, already synchronized lines.
function initHomeLyricsWidget(){
  const native=window.MKWNative;
  if(!native?.widgetV2||!native.widgetLyrics)return;
  let queried=0,lastSent=0,lastKey='';
  function tick(force=false){
    const now=Date.now();
    if(force||now-queried>=15000){queried=now;native.widgetStatus();}
    if(!window.__mkwLyricsWidgetInstalled){lastKey='';return;}
    const snap=drawerLyricsSnapshot(), track=player.queue.current;
    const progress=lyricWidgetProgress(snap?.progress);
    const key=snap?snap.key+'|'+progress:'empty';
    if(key===lastKey&&now-lastSent<3000)return;
    lastKey=key;lastSent=now;
    native.widgetLyrics({title:track?.title||'',artist:track?.artist||'',line:snap?.text||'',previous:snap?.previous||'',next:snap?.next||'',progress});
  }
  window.addEventListener('mkw-widget-status',()=>tick(false));
  player.onPlayer(ev=>{if(['track','state','seek','rate'].includes(ev))tick(false);});
  setInterval(()=>{if(player.st.playing||(lastKey&&lastKey!=='empty'))tick(false);},800);
  tick(true);
}
