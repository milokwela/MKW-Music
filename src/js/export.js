import { h, toast, openSheet, isSheetOpen } from './ui.js';
import { mi } from './icons2.js';
import { isEnglish } from './i18n.js';
import * as store from './store.js';
import { exportCollections, makeLibraryExport, listText } from './library-export.js';

const t = (ru,en) => isEnglish()?en:ru;
const button = (label, click, cls='btn tonal', glyph='') => h('button',{type:'button',class:cls,onclick:click},glyph?mi(glyph):null,label);
function active(uid,box) { return uid===store.state.uid && box.isConnected && isSheetOpen(); }
function countText(n) { return n+' '+t('треков','tracks'); }
function groupText(n) { return n+' '+t('списков','lists'); }
function saveInBrowser(file) {
  const url=URL.createObjectURL(new Blob([file.data],{type:file.mime+';charset=utf-8'}));
  const a=h('a',{href:url,download:file.name,hidden:true});
  document.body.append(a);
  try { a.click(); } finally { a.remove(); setTimeout(()=>URL.revokeObjectURL(url),30000); }
}
async function copyText(text) {
  try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; } } catch {}
  const field=h('textarea',{readonly:true,style:'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;'});
  field.value=text;document.body.append(field);field.select();field.setSelectionRange(0,field.value.length);
  try { return document.execCommand('copy'); } catch { return false; } finally { field.remove(); }
}
export function openExport(initial='likes', pid=null) {
  const uid=store.state.uid;
  if(!uid){toast(t('Сначала войдите в аккаунт','Sign in first'));return;}
  let groups=exportCollections(store.state,{likes:t('Лайки','Liked songs'),playlist:t('Плейлист','Playlist')});
  const keys=new Set(groups.filter(g=>initial==='playlist'?g.key==='playlist:'+pid:initial==='playlists'?g.kind==='playlist':g.kind==='likes').map(g=>g.key));
  let format='csv', busy=false, touched=false;
  const box=h('div',{class:'mkw-export'});
  const chosen=h('div',{class:'exp-collections'});
  const formats=h('div',{class:'exp-formats',role:'group','aria-label':t('Формат экспорта','Export format')});
  const summary=h('div',{class:'exp-summary','aria-live':'polite'});
  const status=h('p',{class:'exp-status',role:'status','aria-live':'polite'});
  const sync=h('p',{class:'exp-sync',role:'status'});
  const save=button(t('Сохранить файл','Save file'),saveFile,'btn block exp-save','download');
  const copy=button(t('Копировать названия','Copy song names'),copyNames,'btn tonal exp-copy','copy');
  const preview=h('div',{class:'exp-preview'});
  const manual=h('textarea',{class:'sheet-input exp-manual',readonly:true,rows:'6',hidden:true,'aria-label':t('Список для копирования','List to copy')});
  const all=button(t('Выбрать все','Select all'),()=>{
    touched=true;if(groups.length&&groups.every(g=>keys.has(g.key)))keys.clear();else groups.forEach(g=>keys.add(g.key));
    paintGroups();update();
  },'exp-select-all');
  function paintGroups() {
    chosen.replaceChildren(...groups.map(g=>{
      const field=h('input',{type:'checkbox',checked:keys.has(g.key)});
      field.addEventListener('change',()=>{touched=true;if(field.checked)keys.add(g.key);else keys.delete(g.key);update();});
      return h('label',{class:'exp-collection'},
        h('span',{class:'exp-collection-icon '+(g.kind==='likes'?'is-likes':'')},mi(g.kind==='likes'?'heart':'playlist')),
        h('span',{class:'exp-collection-name'},h('b',{text:g.name}),h('small',{text:countText(g.tracks.length)})),field);
    }));
    if(!groups.length)chosen.append(h('p',{class:'exp-empty',text:t('Пока нет доступных списков','No lists available yet')}));
  }
  function paintFormats() {
    const values=[['csv','CSV',t('Для переноса','For transfer')],['txt','TXT',t('Читаемый список','Plain text')],['json','JSON',t('Архив списков','Library archive')]];
    formats.replaceChildren(...values.map(([id,name,desc])=>h('button',{type:'button',class:'exp-format'+(format===id?' active':''),'aria-pressed':String(format===id),onclick:()=>{format=id;paintFormats();update();}},h('b',{text:name}),h('small',{text:desc}))));
  }
  function selection(){return groups.filter(g=>keys.has(g.key));}
  function update() {
    const picked=selection(), n=picked.reduce((a,g)=>a+g.tracks.length,0);
    summary.replaceChildren(h('b',{text:countText(n)}),h('span',{text:groupText(picked.length)}));
    all.textContent=groups.length&&groups.every(g=>keys.has(g.key))?t('Снять выбор','Deselect all'):t('Выбрать все','Select all');
    all.disabled=!groups.length;
    save.disabled=busy||!picked.length||(!n&&format!=='json');
    copy.disabled=busy||!n;
    const sample=[];
    for(const g of picked){for(const x of g.tracks){sample.push(x);if(sample.length>=3)break;}if(sample.length>=3)break;}
    preview.replaceChildren(...sample.map(x=>h('div',{class:'exp-preview-line'},h('span',{class:'exp-preview-note'},mi('note')),h('div',{},h('b',{text:x.title}),h('small',{text:x.artist||t('Неизвестный исполнитель','Unknown artist')})))),n>sample.length?h('small',{class:'exp-preview-more',text:t('И ещё ','And ')+(n-sample.length)+t(' треков',' more tracks')}):null);
    preview.hidden=!sample.length;
  }
  function refreshGroups() {
    if(!active(uid,box))return;
    const previous=new Set(groups.map(g=>g.key));
    groups=exportCollections(store.state,{likes:t('Лайки','Liked songs'),playlist:t('Плейлист','Playlist')});
    for(const k of keys)if(!groups.some(g=>g.key===k))keys.delete(k);
    for(const g of groups)if(!previous.has(g.key)&&!touched&&(initial==='playlist'?g.key==='playlist:'+pid:initial==='playlists'?g.kind==='playlist':g.kind==='likes'))keys.add(g.key);
    paintGroups();update();
    const notReady=['likes','playlists'].some(k=>!store.state.ready[k]||!store.state.fresh?.[k]||store.state.errors[k]);
    sync.hidden=!notReady;
    sync.textContent=notReady?t('Библиотека ещё не полностью загружена. Экспортируется только доступная копия.','Library is not fully loaded. Only the available copy will be exported.'):'';
  }
  async function saveFile() {
    if(busy||!active(uid,box))return;
    let file;try{file=makeLibraryExport(selection(),format);}catch{return;}
    status.textContent='';manual.hidden=true;
    if(typeof window.MKWNative?.saveLibraryExport==='function') {
      if(new Blob([file.data]).size>5*1024*1024){status.textContent=t('Файл больше 5 МБ. Выберите часть списков или сохраните архив в браузере.','File exceeds 5 MB. Select fewer lists or export in your browser.');return;}
      busy=true;update();
      const id='exp-'+Date.now()+'-'+Math.random().toString(36).slice(2,10);
      let timer;
      const done=e=>{
        if(e.detail?.id!==id)return;
        cleanup();
        if(!active(uid,box))return;
        status.textContent=e.detail.status==='ok'?t('Файл сохранён','File saved'):e.detail.status==='cancelled'?t('Сохранение отменено','Save cancelled'):t('Не удалось сохранить файл. Попробуйте ещё раз.','Could not save the file. Try again.');
      };
      const cleanup=()=>{window.removeEventListener('mkw-library-export',done);clearTimeout(timer);busy=false;if(active(uid,box))update();};
      window.addEventListener('mkw-library-export',done);
      timer=setTimeout(()=>{cleanup();if(active(uid,box))status.textContent=t('Не получили подтверждение. Проверьте выбранную папку.','No confirmation received. Check the chosen folder.');},120000);
      try {
        window.MKWNative.saveLibraryExport(file.name,file.data,id);
        status.textContent=t('Выберите папку в системном окне Android.','Choose a folder in Android’s system file picker.');
      } catch {cleanup();status.textContent=t('Не удалось открыть сохранение','Could not open the file picker');}
      return;
    }
    // Old embedded Android versions have a download listener that rejects blob:
    // links. Use OS file sharing when available or give an honest fallback.
    if(window.__MKW_APP || window.MKWAndroid) {
      try{
        const f=new File([file.data],file.name,{type:file.mime});
        if(navigator.canShare?.({files:[f]})&&navigator.share){await navigator.share({files:[f]});return;}
      }catch(e){if(e?.name==='AbortError')return;}
      if(active(uid,box))status.textContent=t('Для сохранения файла обновите MKW Android или откройте MKW в Chrome. Названия можно скопировать ниже.','Update MKW Android or open MKW in Chrome to save a file. You can still copy the song names.');
      return;
    }
    try{saveInBrowser(file);status.textContent=t('Файл передан браузеру для сохранения.','File sent to the browser for saving.');}catch{status.textContent=t('Не удалось начать сохранение. Попробуйте скопировать названия.','Could not start saving. Try copying song names.');}
  }
  async function copyNames() {
    if(busy||!active(uid,box))return;
    const value=listText(selection());
    if(!value)return;
    if(await copyText(value)){if(active(uid,box)){manual.hidden=true;status.textContent=t('Названия скопированы','Song names copied');}return;}
    if(!active(uid,box))return;
    manual.value=value;manual.hidden=false;manual.focus();manual.select();
    status.textContent=t('Список выделен — нажмите «Копировать» в системном меню.','List selected — choose Copy in the system menu.');
  }
  box.append(
    h('div',{class:'exp-hero'},h('div',{class:'exp-hero-logo'},h('img',{src:'assets/appicon-launcher.webp',alt:'',width:52,height:52})),h('div',{},h('h3',{text:t('Музыка остаётся с вами','Your music goes with you')}),h('p',{text:t('Заберите списки песен в другой сервис или сохраните их себе.','Take your song lists to another service or keep a local copy.')}))),
    sync,
    h('div',{class:'exp-heading'},h('h3',{text:t('Что экспортировать?','What to export?')}),all),
    chosen,
    h('h3',{text:t('Формат файла','File format')}),formats,summary,preview,
    h('p',{class:'exp-description',text:t('В файле — названия, исполнители и плейлисты, не аудиозаписи. CSV подходит для сервисов с импортом списка, JSON сохраняет структуру и пустые плейлисты.','Files contain titles, artists and playlists, not audio. CSV works with services that import lists; JSON preserves structure and empty playlists.')}),
    save,copy,status,manual);
  paintGroups();paintFormats();update();
  openSheet(t('Экспорт музыки','Export music'),box);refreshGroups();
  // A bounded listener keeps the sheet in sync while the library arrives. No
  // background reads, writes or uploads are made by opening the export.
  const off=store.onStore(what=>{if(!active(uid,box)){off();return;}if(what==='likes'||what==='playlists')refreshGroups();});
  const observer=new MutationObserver(()=>{if(!active(uid,box)){off();observer.disconnect();}});
  observer.observe(document.getElementById('sheet'),{childList:true,attributes:true,attributeFilter:['class']});
}
