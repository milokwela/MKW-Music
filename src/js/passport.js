import { db } from './firebase.js';
import { collection, doc, getDocsFromServer, getDocFromServer, query, where, limit } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { h, openSheet } from './ui.js';
import { safeUrl } from './utils.js';
import * as store from './store.js';
import { PASSPORT_LIMIT, trackStatId, summarizeHistory, passportTime } from './passport-core.js';

const format = at => at ? new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',year:'numeric'}).format(at) : '—';

export function openTrackPassport(track) {
  const uid=store.state.uid, id=String(track?.id || ''), statId=trackStatId(id);
  if (!uid || !statId) return;
  const grid=h('div',{class:'mkw-passport-grid'});
  const note=h('div',{class:'mkw-passport-note',role:'status',text:'Загружаем личную историю…'});
  const cell=(label,value)=>h('div',{class:'mkw-passport-cell'},h('small',{text:label}),h('b',{text:value}));
  const render=(history, seconds, timeAvailable)=> {
    const count=history.complete ? String(history.count) : (history.count ? '≥ '+history.count : 'Нет данных');
    grid.replaceChildren(
      cell('Включений',count),
      cell('Время с момента обновления',timeAvailable ? passportTime(seconds) : 'Нет данных'),
      cell(history.complete ? 'Первое в истории' : 'Самое раннее из найденных',format(history.first)),
      cell(history.complete ? 'Последнее в истории' : 'Самое позднее из найденных',format(history.last))
    );
    note.textContent=(history.complete ? 'По сохранённой истории аккаунта.' : 'Показаны только доступные записи; полная история не подтверждена.')
      +' Время измеряется по реальному движению записи после этого обновления. Старые минуты не рассчитываются приблизительно.';
  };
  const art=safeUrl(track.artwork);
  openSheet('Моя история с треком',h('div',{class:'mkw-passport'},
    h('div',{class:'mkw-passport-head'},art?h('img',{src:art,alt:'',loading:'lazy'}):null,
      h('div',{},h('b',{text:track.title || 'Трек'}),h('small',{text:track.artist || ''}))),grid,note));
  render(summarizeHistory(store.state.history,id,false),null,false);
  Promise.allSettled([
    getDocsFromServer(query(collection(db,'users',uid,'history'),where('id','==',id),limit(PASSPORT_LIMIT+1))),
    getDocFromServer(doc(db,'users',uid,'trackStats',statId))
  ]).then(([historyResult,statsResult])=>{
    if (store.state.uid!==uid || !grid.isConnected) return;
    let history=summarizeHistory(store.state.history,id,false);
    if(historyResult.status==='fulfilled'){
      const rows=historyResult.value.docs.map(d=>d.data());
      history=summarizeHistory(rows,id,rows.length<=PASSPORT_LIMIT);
    }
    const available=statsResult.status==='fulfilled';
    let seconds=null;
    if(available&&statsResult.value.exists()){
      const n=statsResult.value.data().seconds;
      if(typeof n==='number'&&Number.isFinite(n)&&n>=0)seconds=n;
    }
    render(history,seconds,available);
  });
}
