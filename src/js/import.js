// Import track metadata, not recordings. The user previews, matches and confirms the list.
import { h, toast, openSheet, closeSheet, isSheetOpen } from './ui.js';
import { mi } from './icons2.js';
import { searchTracks } from './catalog.js';
import { dz } from './reco.js';
import * as store from './store.js';
import { parseImport, rankImport, MAX_IMPORT } from './import-format.js';
export const parseList = text => parseImport(text).tracks;

const SERVICES = [
  {id:'vk',name:'VK Музыка',mark:'VK',color:'#2688eb',exportUrl:'https://musconv.com/vk-music-to-csv/',exportLabel:'Инструкция экспорта VK ↗',guide:'1. Откройте плейлист VK. 2. Если список можно скопировать — вставьте названия и исполнителей ниже, либо используйте внешний экспорт CSV. 3. Выберите файл и проверьте список.'},
  {id:'yandex',name:'Яндекс Музыка',mark:'Я',color:'#f7c43a',exportUrl:'https://www.tunemymusic.com/transfer/yandex-music-to-file',exportLabel:'Экспорт Яндекс Музыки ↗',guide:'1. Откройте экспорт в файл. 2. Подключите Яндекс Музыку, выберите «Мне нравится» или плейлист. 3. Сохраните CSV и откройте его здесь.'},
  {id:'spotify',name:'Spotify',mark:'S',color:'#1db954',exportUrl:'https://exportify.app/',exportLabel:'Открыть Exportify ↗',guide:'1. Откройте Exportify и войдите в Spotify. 2. Нажмите Export рядом с плейлистом. 3. Выберите скачанный CSV здесь. Можно также загрузить JSON истории прослушивания Spotify.'},
  {id:'deezer',name:'Deezer',mark:'D',color:'#a78bfa',guide:'Вставьте публичную ссылку вида https://www.deezer.com/playlist/123 или загрузите список. Закрытые плейлисты требуют экспорта.'},
  {id:'other',name:'Другой сервис',mark:'♪',color:'#c6b5e9',guide:'Вставьте названия песен, строки «Исполнитель — Название» либо выберите TXT, CSV, TSV, JSON или M3U. Можно поменять порядок названия и исполнителя.'},
];
const btn=(text,callback,cls='btn tonal')=>h('button',{class:cls,type:'button',text,onclick:callback});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const trackLabel=x=>[x.artist,x.title].filter(Boolean).join(' — ');
async function findOne(x) {
  const query=[x.artist,x.title].filter(Boolean).join(' ');
  let all=await searchTracks(query).catch(()=>[]);
  let ranked=rankImport(x,all);
  if(!ranked[0]?.safe && x.artist) {
    const more=await searchTracks(x.title).catch(()=>[]);
    all=[...new Map([...all,...more].map(t=>[t.id,t])).values()];
    ranked=rankImport(x,all);
  }
  return ranked;
}
export function openImport() {
  const uid=store.state.uid;
  if(!uid){toast('Сначала войдите в аккаунт');return;}
  let service=SERVICES[0], target='playlist', order='artist-first', busy=false, cancelled=false, results=[], list=[];
  const box=h('div',{class:'imp imp-v2'});
  const area=h('textarea',{class:'sheet-input imp-area',rows:'4',placeholder:'Вставьте список треков или ссылку Deezer…','aria-label':'Список треков'});
  const file=h('input',{type:'file',accept:'.csv,.txt,.tsv,.json,.m3u,.m3u8,text/plain,text/csv,application/json',hidden:true});
  const guide=h('div',{class:'imp-guide'}), feedback=h('p',{class:'imp-feedback','aria-live':'polite'}), preview=h('div',{class:'imp-preview'});
  const name=h('input',{type:'text',maxlength:'60',class:'sheet-input',placeholder:'Название нового плейлиста',value:'Импорт VK Музыка','aria-label':'Название плейлиста'});
  const targetRow=h('div',{class:'imp-targets'});
  const step=h('div',{class:'imp-steps'});
  const source=h('div',{class:'imp-services'});
  const go=btn('Проверить список',start,'btn block');
  const selectOrder=h('select',{class:'sheet-input','aria-label':'Порядок текста'},h('option',{value:'artist-first',text:'Исполнитель — Название'}),h('option',{value:'title-first',text:'Название — Исполнитель'}),h('option',{value:'title-lines',text:'Название и исполнитель на разных строках'}),h('option',{value:'artist-lines',text:'Исполнитель и название на разных строках'}));
  selectOrder.addEventListener('change',()=>{order=selectOrder.value;refresh();});
  function sourceButtons() {
    source.replaceChildren(...SERVICES.map(s=>h('button',{class:'imp-service'+(s.id===service.id?' active':''),type:'button','aria-pressed':String(s.id===service.id),onclick:()=>{service=s;name.value='Импорт '+s.name;sourceButtons();refresh();}},h('span',{class:'imp-service-mark',style:'--service:'+s.color,text:s.mark}),h('b',{text:s.name}))));
    guide.replaceChildren(h('span',{text:service.guide}),service.exportUrl?h('a',{class:'imp-export-link',href:service.exportUrl,target:'_blank',rel:'noopener noreferrer',text:service.exportLabel}):null,service.exportUrl?h('small',{class:'imp-external-note',text:'Внешний сервис может потребовать вход или иметь свои ограничения. MKW не запрашивает пароль.'}):null);
  }
  function targetButtons() {
    targetRow.replaceChildren(...[['playlist','Новый плейлист'],['likes','В любимое']].map(([id,label])=>h('button',{class:'chip'+(target===id?' active':''),type:'button','aria-pressed':String(target===id),onclick:()=>{target=id;targetButtons();}},label)));
    name.hidden=target==='likes';
  }
  const linkId=()=>{const m=area.value.trim().match(/^https:\/\/(?:www\.)?deezer\.com\/(?:[a-z]{2}\/)?playlist\/(\d+)(?:[?#].*)?\/?$/i);return m?.[1];};
  function refresh() {
    const data=parseImport(area.value,order);
    list=data.tracks;
    const link=data.issue==='link';
    go.disabled=busy||(!list.length&&!linkId());
    feedback.textContent=link?(linkId()?'Публичный плейлист Deezer — загрузим список после нажатия.':'Эта ссылка сама по себе не содержит треков. Загрузите файл или вставьте список, как указано выше.'):data.issue==='json'?'Не удалось распознать JSON: нужен список песен с названиями и исполнителями.':list.length?('Распознано '+data.total+' треков'+(data.total>MAX_IMPORT?' · первые '+MAX_IMPORT+' за раз':'')+(data.ignored?' · повторов/пустых: '+data.ignored:'')):'Добавьте список или файл — покажем, что удалось прочитать.';
    preview.replaceChildren(...list.slice(0,5).map(x=>h('div',{class:'imp-preview-line',text:trackLabel(x)})),list.length>5?h('small',{text:'Ещё '+(list.length-5)}):null);
  }
  area.addEventListener('input',refresh);
  file.addEventListener('change',async()=>{const f=file.files?.[0];if(!f)return;if(f.size>5*1024*1024){toast('Файл слишком большой — до 5 МБ');return;}try{let text=await f.text();if(text.includes('\uFFFD')){try{text=new TextDecoder('windows-1251').decode(await f.arrayBuffer());}catch{}}area.value=text;refresh();}catch{toast('Не удалось прочитать файл');}});
  function paintStart() {
    busy=false;sourceButtons();targetButtons();step.textContent='1 / 3 · Источник';
    box.replaceChildren(step,h('h3',{text:'Откуда переносим музыку?'}),source,guide,
      h('div',{class:'imp-file-actions'},btn('Выбрать файл',()=>file.click()),btn('Вставить',async()=>{try{area.value=await navigator.clipboard.readText();refresh();}catch{area.focus();toast('Нажмите и удерживайте поле, затем «Вставить»');}})),file,area,selectOrder,feedback,preview,
      h('h3',{text:'Куда сохранить?'}),targetRow,name,go);
    refresh();
  }
  async function start() {
    if(busy)return;
    if(linkId()){
      busy=true;go.disabled=true;feedback.textContent='Загружаем список Deezer…';
      try {
        const data=await dz('/playlist/'+linkId()+'/tracks?limit=300',6000);
        if(!Array.isArray(data?.data)||!data.data.length)throw Error();
        area.value=JSON.stringify(data.data.map(t=>({title:t.title,artist:t.artist?.name})));
        busy=false;refresh();
      }catch{busy=false;refresh();feedback.textContent='Плейлист не удалось прочитать. Проверьте доступность или загрузите файл.';return;}
    }
    if(!list.length)return;
    busy=true;cancelled=false;results=[];const input=[...list];
    const progress=h('progress',{max:input.length,value:0}), status=h('p',{'aria-live':'polite',text:'Ищем совпадения…'});
    box.replaceChildren(h('div',{class:'imp-steps',text:'2 / 3 · Сопоставление'}),h('h3',{text:'Ищем ваши треки'}),progress,status,btn('Остановить',()=>{cancelled=true;status.textContent='Останавливаем…';}));
    for(let i=0;i<input.length&&!cancelled;i++){
      if(store.state.uid!==uid||!isSheetOpen()||!box.isConnected){busy=false;return;}
      status.textContent=(i+1)+' из '+input.length+' · '+trackLabel(input[i]);
      const candidates=await findOne(input[i]);
      results.push({input:input[i],candidates,selected:candidates[0]?.safe?candidates[0].track:null});
      progress.value=i+1;
      if(i+1<input.length)await wait(300);
    }
    busy=false;
    if(store.state.uid===uid&&isSheetOpen()&&box.isConnected)paintReview();
  }
  function paintReview() {
    const summary=h('p',{class:'imp-feedback','aria-live':'polite'});
    const save=btn('Сохранить',saveSelected,'btn block');
    const update=()=>{const n=new Set(results.map(r=>r.selected?.id).filter(Boolean)).size; summary.textContent='Готово к сохранению: '+n+' · нужно проверить: '+results.filter(r=>!r.selected).length+(cancelled?' · поиск остановлен':'');save.disabled=!n;save.textContent='Сохранить '+n+' треков';};
    const rows=results.map(r=>{
      const opts=h('select',{class:'sheet-input','aria-label':'Совпадение: '+trackLabel(r.input)},h('option',{value:'',text:'Пропустить / не найдено'}),...r.candidates.map(c=>h('option',{value:c.track.id,text:trackLabel(c.track)})));
      opts.value=r.selected?.id||'';
      opts.addEventListener('change',()=>{r.selected=r.candidates.find(c=>c.track.id===opts.value)?.track||null;update();});
      return h('div',{class:'imp-match'},h('b',{text:trackLabel(r.input)}),opts);
    });
    async function saveSelected() {
      if(busy||store.state.uid!==uid)return;
      busy=true;save.disabled=true;const selected=[...new Map(results.filter(r=>r.selected).map(r=>[r.selected.id,r.selected])).values()];
      summary.textContent='Сохраняем…';
      try{
        let count=selected.length;
        if(target==='likes')count=await store.likeMany(selected);
        else await store.createPlaylistWith(name.value,selected);
        const pending=list.filter((_,i)=>!results[i]?.selected);
        box.replaceChildren(h('div',{class:'imp-steps',text:'3 / 3 · Готово'}),h('h3',{text:'Музыка перенесена'}),h('p',{text:'Добавлено: '+count+(target==='likes'?' · уже были в любимом: '+(selected.length-count):'')+' · не перенесено: '+pending.length}),pending.length?btn('Повторить поиск оставшихся',()=>{area.value=pending.map(trackLabel).join('\n');order='artist-first';selectOrder.value=order;paintStart();}):null,btn('Открыть библиотеку',()=>{closeSheet();document.querySelector('#bottom-nav [data-view="library"]')?.click();},'btn block'),btn('Готово',closeSheet));
      }catch{summary.textContent='Не удалось подтвердить сохранение. Проверьте интернет и библиотеку перед повтором.';save.disabled=false;}
      finally{busy=false;}
    }
    box.replaceChildren(h('div',{class:'imp-steps',text:'3 / 3 · Проверка'}),h('h3',{text:'Проверьте совпадения'}),summary,h('div',{class:'imp-review'},...rows),save,btn('Вернуться к списку',paintStart));update();
  }
  paintStart();openSheet('Импорт музыки',box);
}
