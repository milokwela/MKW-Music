import { db } from './firebase.js';
import { doc, getDocFromServer, setDoc, deleteDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import * as store from './store.js';
import { isFriend } from './friends.js';
import { h, openSheet, toast, isSheetOpen } from './ui.js';
import { tasteVector, matchPercent } from './match-core.js';

const ref=uid=>doc(db,'matchTaste',uid);
export function openMatch(friendUid='',nick=''){
  const uid=store.state.uid;
  if(!uid||friendUid&&(!isFriend(friendUid)||friendUid===uid))return;
  const body=h('div',{class:'mkw-match',role:'status'});
  const valid=()=>isSheetOpen()&&body.isConnected&&uid===store.state.uid&&(!friendUid||isFriend(friendUid));
  let busy=false;
  async function paint(){
    if(!valid())return;
    body.replaceChildren(h('p',{class:'profile-note',text:'Проверяем настройки Match…'}));
    try{
      const mine=await getDocFromServer(ref(uid));
      if(!valid())return;
      const active=mine.exists();
      const explanation=h('p',{class:'profile-note',text:'Сравнение учитывает жанры последних прослушанных песен, в том числе не выставленных в профиле. Друзьям доступны только восемь округлённых групп жанров, не история, названия песен или артисты. У обоих должен быть включён Match.'});
      const toggle=h('button',{class:'btn tonal block',type:'button',onclick:async()=>{
        if(busy||!valid())return;busy=true;toggle.disabled=true;
        try{
          if(active)await deleteDoc(ref(uid));
          else {
            const rows=await store.refreshWaveHistory();
            if(!valid())return;
            const vector=tasteVector(rows);
            if(!vector){toast('Нужно не менее 8 разных песен с известными жанрами');return;}
            await setDoc(ref(uid),{v:1,vector,at:serverTimestamp()});
          }
          await paint();
        }catch{toast('Match пока недоступен. Проверьте подключение.');}
        finally{busy=false;toggle.disabled=false;}
      }},active?'Отключить и удалить мой Match':'Включить Match для друзей');
      if(!friendUid||!active){body.replaceChildren(explanation,toggle);return;}
      let own=mine.data();
      if(Date.now()-(own.at?.toMillis?.()||0)>86400000){
        const rows=await store.refreshWaveHistory();if(!valid())return;
        const v=tasteVector(rows);
        if(v){await setDoc(ref(uid),{v:1,vector:v,at:serverTimestamp()});own={vector:v};}
      }
      try{
        const friend=await getDocFromServer(ref(friendUid));
        if(!valid())return;
        const pct=friend.exists()?matchPercent(own.vector,friend.data().vector):null;
        body.replaceChildren(h('div',{class:'mkw-match-score'},h('b',{text:pct===null?'—':pct+'%'}),h('small',{text:pct===null?'Недостаточно данных':`Совпадение по жанрам с ${nick||'другом'}`})),explanation,toggle);
      }catch{if(valid())body.replaceChildren(h('p',{class:'profile-note',text:'Совместимость пока недоступна: друг должен включить Match, и нужна связь с сервером.'}),explanation,toggle);}
    }catch{if(valid())body.replaceChildren(h('p',{class:'profile-note',text:'Match недоступен. Никакие данные не переданы.'}));}
  }
  openSheet('MKW Match',body);void paint();
}
