// Import track metadata, not recordings. The user previews, matches and confirms the list.
import { h, toast, openSheet, closeSheet, isSheetOpen } from './ui.js';
import { mi } from './icons2.js';
import { searchTracks } from './catalog.js';
import { dz } from './reco.js';
import * as store from './store.js';
import { parseImport, rankImport, MAX_IMPORT } from './import-format.js';
export const parseList = text => parseImport(text).tracks;

const SERVICES = [
  {id:'vk',name:'VK Музыка',color:'#2688eb',exportUrl:'https://musconv.com/vk-music-to-csv/',exportLabel:'Как получить файл',guide:'Скопируйте список песен VK или экспортируйте его в CSV.'},
  {id:'yandex',name:'Яндекс Музыка',color:'#f7c43a',exportUrl:'https://www.tunemymusic.com/transfer/yandex-music-to-file',exportLabel:'Экспорт в файл',guide:'Выберите плейлист в сервисе экспорта и скачайте CSV.'},
  {id:'spotify',name:'Spotify',color:'#1db954',exportUrl:'https://exportify.app/',exportLabel:'Открыть Exportify',guide:'В Exportify нажмите Export рядом с нужным плейлистом.'},
  {id:'soundcloud',name:'SoundCloud',color:'#ff6600',guide:'Скопируйте названия и исполнителей из своего списка или загрузите экспорт CSV.'},
  {id:'apple',name:'Apple Music',color:'#fa3657',guide:'В приложении Музыка экспортируйте плейлист в текстовый файл или скопируйте список песен.'},
  {id:'deezer',name:'Deezer',color:'#a78bfa',guide:'Вставьте ссылку на публичный плейлист или загрузите CSV.'},
  {id:'other',name:'Другой сервис',color:'#c6b5e9',guide:'Вставьте список или загрузите TXT, CSV, TSV, JSON, M3U.'}
];
const logo=s=>s.id==='other'?h('span',{class:'imp-service-mark',text:'♪',style:'--service:'+s.color}):h('img',{class:'imp-service-logo',src:'assets/import-'+s.id+'.webp',alt:'',width:42,height:42});
function transfer(s,done=false){
  return h('div',{class:'imp-transfer'+(done?' complete':''),'aria-hidden':'true'},logo(s),h('div',{class:'imp-transfer-path'},...Array.from({length:4},(_,i)=>h('i',{style:'--i:'+i}))),h('img',{class:'imp-service-logo mkw',src:'assets/appicon-launcher.webp',width:48,height:48,alt:''}));
}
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
  let service=null, target='playlist', order='artist-first', busy=false, cancelled=false, results=[], list=[];
  const box=h('div',{class:'imp imp-v2'});
  const area=h('textarea',{class:'sheet-input imp-area',rows:'4',placeholder:'Исполнитель — Название','aria-label':'Список треков'});
  const file=h('input',{type:'file',accept:'.csv,.txt,.tsv,.json,.m3u,.m3u8,text/plain,text/csv,application/json',hidden:true});
  const guide=h('div',{class:'imp-guide'}), feedback=h('p',{class:'imp-feedback','aria-live':'polite'}), preview=h('div',{class:'imp-preview'});
  const name=h('input',{type:'text',maxlength:'60',class:'sheet-input',placeholder:'Название нового плейлиста',value:'Импорт музыки','aria-label':'Название плейлиста'});
  const targetRow=h('div',{class:'imp-targets'});
  const step=h('div',{class:'imp-steps'});
  const source=h('div',{class:'imp-services imp-service-arrival'});
  const go=btn('Найти треки',start,'btn block');
  const selectOrder=h('select',{class:'sheet-input','aria-label':'Порядок текста'},h('option',{value:'artist-first',text:'Исполнитель — Название'}),h('option',{value:'title-first',text:'Название — Исполнитель'}),h('option',{value:'title-lines',text:'Название и исполнитель на разных строках'}),h('option',{value:'artist-lines',text:'Исполнитель и название на разных строках'}));
  selectOrder.addEventListener('change',()=>{order=selectOrder.value;refresh();});
  function sourceButtons() {
    source.replaceChildren(...SERVICES.map((s,i)=>h('button',{class:'imp-service'+(s.id===service?.id?' active':''),type:'button',style:'--arrival:'+i+';--service:'+s.color,'aria-pressed':String(s.id===service?.id),onclick:()=>{service=s;name.value='Импорт '+s.name;paintInput();}},logo(s),h('b',{text:s.name}))));
  }
  function paintInput() {
    step.textContent='2 / 3 · Добавьте песни';
    area.placeholder=service.id==='deezer'?'Ссылка на плейлист или список песен':'Исполнитель — Название';
    guide.replaceChildren(h('span',{text:service.guide}),service.exportUrl?h('a',{class:'imp-export-link',href:service.exportUrl,target:'_blank',rel:'noopener noreferrer',text:service.exportLabel+' ↗'}):null);
    box.replaceChildren(step,h('div',{class:'imp-picked'},logo(service),h('b',{text:service.name}),btn('Изменить',paintStart,'btn tonal')),guide,
      h('div',{class:'imp-file-actions'},btn('Выбрать файл',()=>file.click()),btn('Вставить список',async()=>{try{area.value=await navigator.clipboard.readText();refresh();}catch{area.focus();toast('Удерживайте поле и нажмите «Вставить»');}})),file,area,
      h('details',{class:'imp-advanced'},h('summary',{text:'Не распознался порядок песен?'}),selectOrder),feedback,preview,go);
    refresh();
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
    feedback.textContent=link?(linkId()?'Публичный плейлист Deezer — загрузим список после нажатия.':'Эта ссылка не поддерживается. Вставьте список или CSV.'):data.issue==='json'?'Не удалось распознать JSON: нужен список песен с названиями и исполнителями.':list.length?('Распознано '+data.total+' треков'+(data.total>MAX_IMPORT?' · первые '+MAX_IMPORT+' за раз':'')+(data.ignored?' · повторов/пустых: '+data.ignored:'')):'Файл или список песен';
    preview.replaceChildren(...list.slice(0,5).map(x=>h('div',{class:'imp-preview-line',text:trackLabel(x)})),list.length>5?h('small',{text:'Ещё '+(list.length-5)}):null);
  }
  area.addEventListener('input',refresh);
  file.addEventListener('change',async()=>{const f=file.files?.[0];if(!f)return;if(f.size>5*1024*1024){toast('Файл слишком большой — до 5 МБ');return;}try{let text=await f.text();if(text.includes('\uFFFD')){try{text=new TextDecoder('windows-1251').decode(await f.arrayBuffer());}catch{}}area.value=text;refresh();}catch{toast('Не удалось прочитать файл');}});
  function paintStart() {
    busy=false;sourceButtons();step.textContent='1 / 3 · Источник';
    box.replaceChildren(h('div',{class:'imp-arrival-hero'},
      h('div',{class:'imp-arrival-art','aria-hidden':'true'},h('i',{class:'imp-arrival-orbit'}),h('i',{class:'imp-arrival-orbit second'}),h('img',{src:'assets/appicon-launcher.webp',width:58,height:58,alt:''}),h('span',{class:'imp-arrival-star first',text:'✦'}),h('span',{class:'imp-arrival-star last',text:'✧'})),
      h('div',{},h('h3',{text:'Вся ваша музыка в MKW'}),h('p',{text:'Выберите сервис, затем перенесите список песен.'}))),
      step,h('h3',{text:'Откуда перенести музыку?'}),source);
  }
  async function start() {
    if(busy)return;
    if(linkId()){
      busy=true;go.disabled=true;feedback.textContent='Загружаем список Deezer…';go.replaceChildren(h('span',{class:'imp-mini-spinner'}),' Загружаем…');
      try {
        const data=await dz('/playlist/'+linkId()+'/tracks?limit=300',6000);
        if(!Array.isArray(data?.data)||!data.data.length)throw Error();
        area.value=JSON.stringify(data.data.map(t=>({title:t.title,artist:t.artist?.name})));
        busy=false;go.textContent='Найти треки';refresh();
      }catch{busy=false;go.textContent='Найти треки';refresh();feedback.textContent='Плейлист не удалось прочитать. Проверьте доступность или загрузите файл.';return;}
    }
    if(!list.length)return;
    busy=true;cancelled=false;results=[];const input=[...list];
    const progress=h('progress',{max:input.length,value:0}), status=h('p',{'aria-live':'polite',text:'Ищем совпадения…'});
    box.replaceChildren(h('div',{class:'imp-steps',text:'2 / 3 · Сопоставление'}),transfer(service),h('h3',{text:'Ищем ваши треки'}),progress,status,btn('Остановить',()=>{cancelled=true;status.textContent='Останавливаем…';}));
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
        box.replaceChildren(h('div',{class:'imp-steps',text:'3 / 3 · Готово'}),transfer(service,true),h('h3',{text:'Музыка перенесена'}),h('p',{text:'Добавлено: '+count+(target==='likes'?' · уже были в любимом: '+(selected.length-count):'')+' · не перенесено: '+pending.length}),pending.length?btn('Повторить поиск оставшихся',()=>{area.value=pending.map(trackLabel).join('\n');order='artist-first';selectOrder.value=order;paintInput();}):null,btn('Открыть библиотеку',()=>{closeSheet();document.querySelector('#bottom-nav [data-view="library"]')?.click();},'btn block'),btn('Готово',closeSheet));
      }catch{summary.textContent='Не удалось подтвердить сохранение. Проверьте интернет и библиотеку перед повтором.';save.disabled=false;}
      finally{busy=false;}
    }
    targetButtons();box.replaceChildren(h('div',{class:'imp-steps',text:'3 / 3 · Проверка'}),h('h3',{text:'Проверьте совпадения'}),summary,h('div',{class:'imp-review'},...rows),h('h3',{text:'Куда сохранить?'}),targetRow,name,save,btn('Вернуться к списку',paintInput));update();
  }
  paintStart();openSheet('Импорт музыки',box);
}
