// «Шазам»: слушаем микрофон (или берём аудио/видео файл) и узнаём песню через Cloudflare Worker.
import { RECOGNIZE_URL } from './shazam-config.js';
import { $, h, toast, openSheet, closeSheet, icon } from './ui.js';
import { mi } from './icons2.js';
import { createParticleField } from './recognize-particles.js';

const REC_SECONDS = 9;
const MAX_FILE=7*1024*1024;
let operation=null;

// Любой формат -> WAV 16 кГц моно (AudD надёжно понимает его, в отличие от webm/ogg с телефонов)
async function toWav(blob) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    let dec;try{dec=await ctx.decodeAudioData(await blob.arrayBuffer());}finally{await ctx.close().catch(()=>{});}
    const sec = Math.min(dec.duration, 12);
    const off = new OfflineAudioContext(1, Math.ceil(sec * 16000), 16000);
    const src = off.createBufferSource();
    src.buffer = dec; src.connect(off.destination); src.start();
    const pcm = (await off.startRendering()).getChannelData(0);
    const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const w = (o, s) => { for (let k = 0; k < s.length; k++) out.setUint8(o + k, s.charCodeAt(k)); };
    w(0, 'RIFF'); out.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVEfmt ');
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
    out.setUint32(24, 16000, true); out.setUint32(28, 32000, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
    w(36, 'data'); out.setUint32(40, pcm.length * 2, true);
    for (let k = 0; k < pcm.length; k++) out.setInt16(44 + k * 2, Math.max(-1, Math.min(1, pcm[k])) * 32767, true);
    return new Blob([out], { type: 'audio/wav' });
  } catch (e) { console.warn('wav convert failed', e); return blob; }
}

async function ask(blob,signal) {
  const wav = await toWav(blob);
  if(signal.aborted)throw new Error('Отменено');
  const fd = new FormData();
  fd.append('file', wav, wav.type === 'audio/wav' ? 'clip.wav' : 'clip');
  let res;
  try { res = await fetch(RECOGNIZE_URL, { method: 'POST', body: fd, signal }); }
  catch { throw new Error('Нет связи с сервером распознавания (проверьте адрес в shazam-config.js)'); }
  if (!res.ok) throw new Error(`Сервер распознавания ответил ${res.status}`);
  let data;
  try { data = await res.json(); } catch { throw new Error('Сервер вернул не JSON — проверьте Worker'); }
  if (data.status !== 'success') throw new Error(`AudD: ${data.error?.error_message || 'ошибка'}`);
  return data.result;   // null, если не узнали
}

function orbit(mode){
  const canvas=h('canvas',{class:'recognize-particles','aria-hidden':'true'});
  const symbol=h('span',{class:'recognize-planet'},icon(mode==='search'?'search':'mic'));
  const el=h('div',{class:'recognize-orbit','data-mode':mode,'aria-hidden':'true'},canvas,symbol);
  const field=createParticleField(canvas,el);
  return {el,start:()=>field.start(),destroy:()=>field.destroy(),setMode(next){
    el.dataset.mode=next;
    const name=next==='search'?'search':'mic';
    if(symbol.dataset.icon!==name){symbol.dataset.icon=name;symbol.replaceChildren(icon(name));}
    field.setMode(next);
  }};
}
function release(op){
  if(op!==operation)return;
  operation=null;op.cancelled=true;op.observer?.disconnect();op.visual.destroy();
  clearInterval(op.tick);clearTimeout(op.stopTimer);clearTimeout(op.netTimer);
  op.controller.abort();
  if(op.rec&&op.rec.state!=='inactive')try{op.rec.stop();}catch{}
  op.stream?.getTracks().forEach(t=>t.stop());
  window.removeEventListener('pagehide',op.abort);
}
function cancel(op,close=true){if(op!==operation)return;release(op);if(close)closeSheet();}
function finish(op,result,onFound){
  if(op!==operation)return;
  release(op);closeSheet();
  if(!result||!result.title){toast('Не удалось узнать песню. Попробуйте ещё раз.');return;}
  toast(`Найдено: ${result.artist} — ${result.title}`);
  onFound(`${result.artist} ${result.title}`);
}
function fail(op,e){
  if(op!==operation)return;
  release(op);closeSheet();toast(e?.message||'Не получилось распознать');
}
function begin(mode,text,visual=null){
  if(operation)return null;
  const label=h('div',{class:'recognize-state-text',role:'status',text});
  const meter=h('span',{class:'recognize-meter','aria-hidden':'true'},h('i'));
  visual=visual?.el.isConnected&&$('#sheet')?.classList.contains('open')?visual:orbit('idle');
  visual.setMode(mode);
  const op={controller:new AbortController(),cancelled:false,label,meter,visual};
  const body=h('div',{class:'recognize-space recognize-progress'},visual.el,label,meter,
    h('button',{class:'btn tonal recognize-cancel',type:'button',onclick:()=>cancel(op)},'Отмена'));
  operation=op;op.body=body;op.abort=()=>cancel(op,false);
  openSheet('Распознать песню',body);visual.start();
  const sheet=$('#sheet');
  op.observer=new MutationObserver(()=>{if(!sheet.classList.contains('open')||!body.isConnected)cancel(op,false);});
  op.observer.observe(sheet,{attributes:true,attributeFilter:['class'],childList:true});
  window.addEventListener('pagehide',op.abort,{once:true});
  return op;
}
async function recognize(op,blob,onFound){
  if(op!==operation)return;
  if(!blob?.size){fail(op,new Error('Не удалось записать звук.'));return;}
  op.visual.setMode('search');op.label.textContent='Ищем совпадение…';op.meter.classList.add('indeterminate');
  op.meter.style.setProperty('--capture','100%');
  op.netTimer=setTimeout(()=>{if(op===operation){op.controller.abort();fail(op,new Error('Сервер не ответил вовремя. Попробуйте снова.'));}},20000);
  try{const result=await ask(blob,op.controller.signal);finish(op,result,onFound);}catch(e){if(op===operation)fail(op,e);}
}
export async function listenMic(onFound,visual=null){
  if(operation)return;
  if(!RECOGNIZE_URL){toast('Распознавание пока не настроено');return;}
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){toast('На этом устройстве запись недоступна');return;}
  const op=begin('permission','Разрешите доступ к микрофону',visual);
  if(!op)return;
  let stream;
  try{
    stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false}});
    if(op!==operation){stream.getTracks().forEach(t=>t.stop());return;}
    op.stream=stream;op.rec=new MediaRecorder(stream);
    const rec=op.rec,chunks=[],started=performance.now();
    rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    rec.onerror=()=>fail(op,new Error('Не удалось записать звук.'));
    rec.onstop=()=>{
      clearInterval(op.tick);clearTimeout(op.stopTimer);stream.getTracks().forEach(t=>t.stop());
      if(op===operation)void recognize(op,new Blob(chunks,{type:rec.mimeType||'audio/webm'}),onFound);
    };
    op.visual.setMode('listen');op.label.textContent='Слушаем · 9 с';
    rec.start();
    op.tick=setInterval(()=>{
      if(op!==operation)return;
      const elapsed=Math.min(REC_SECONDS,(performance.now()-started)/1000);
      op.label.textContent=`Слушаем · ${Math.ceil(REC_SECONDS-elapsed)} с`;
      op.meter.style.setProperty('--capture',(elapsed/REC_SECONDS*100)+'%');
    },200);
    op.stopTimer=setTimeout(()=>{if(op===operation&&rec.state!=='inactive')try{rec.stop();}catch{fail(op,new Error('Не удалось завершить запись.'));}},REC_SECONDS*1000);
  }catch{if(stream&&op!==operation)stream.getTracks().forEach(t=>t.stop());else fail(op,new Error('Нет доступа к микрофону. Проверьте разрешение.'));}
}
async function recognizeFile(file,onFound,visual=null){
  if(!file||operation)return;
  if(visual&&(!visual.el.isConnected||!$('#sheet')?.classList.contains('open')))return;
  if(!RECOGNIZE_URL){toast('Распознавание пока не настроено');return;}
  if(!file.size||file.size>MAX_FILE){toast('Выберите аудио или видео до 7 МБ');return;}
  if(!/^(audio|video)\//.test(file.type||'')&&!/\.(mp3|wav|m4a|ogg|opus|aac|flac|mp4|mov|webm|mkv|3gp)$/i.test(file.name||'')){toast('Нужен аудио- или видеофайл');return;}
  const op=begin('search','Готовим файл…',visual);
  if(op)await recognize(op,file,onFound);
}
export function pickFile(onFound,visual=null){
  if(operation)return;
  const input=h('input',{type:'file',accept:'audio/*,video/*'});
  input.addEventListener('change',()=>void recognizeFile(input.files?.[0],onFound,visual),{once:true});
  input.click();
}
export function initShazam(onFound){
  const b=$('#mic-btn');
  if(b)b.addEventListener('click',()=>{
    if(operation)return;
    const visual=orbit('idle');
    const upload=h('button',{class:'recognize-upload',type:'button',onclick:()=>pickFile(onFound,visual)},
      h('span',{class:'recognize-file-icon'},mi('folder')),h('span',{},h('b',{text:'Выбрать файл или видео'}),h('small',{text:'До 7 МБ'})),h('span',{'aria-hidden':'true',text:'›'}));
    upload.addEventListener('dragover',e=>{e.preventDefault();upload.classList.add('drop');});
    upload.addEventListener('dragleave',()=>upload.classList.remove('drop'));
    upload.addEventListener('drop',e=>{e.preventDefault();upload.classList.remove('drop');void recognizeFile(e.dataTransfer?.files?.[0],onFound,visual);});
    const mic=h('button',{class:'recognize-mic',type:'button',onclick:()=>void listenMic(onFound,visual),'aria-label':'Послушать микрофоном'},
      visual.el,h('b',{text:'Послушать микрофоном'}),h('small',{text:'9 секунд звука'}));
    openSheet('Распознать песню',h('div',{class:'recognize-space recognize-menu'},mic,upload));visual.start();
  });
}
