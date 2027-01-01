import { db } from './firebase.js';
import { doc, getDocFromServer, runTransaction, serverTimestamp, Timestamp, setDoc } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import * as store from './store.js';
import { srvNow } from './clock.js';
import { h, openSheet, closeSheet, toast } from './ui.js';
import { isOwnerMe } from './inbox.js';
import { weekAt, votePercent } from './weekly-core.js';

let stamp='',cache=null,loading=false;
const validTrack=t=>t&&typeof t.title==='string'&&t.title.length>0&&typeof t.artist==='string'&&t.artist.length>0;
const ref=id=>doc(db,'weeklyTracks',id);
function nominate(w){
  if(!isOwnerMe())return;
  const inputs=[0,1,2].map(()=>[h('input',{class:'sheet-input',placeholder:'Название',maxlength:'120'}),h('input',{class:'sheet-input',placeholder:'Исполнитель',maxlength:'100'})]);
  const launch=h('button',{class:'btn block',type:'button',onclick:async()=>{
    const options=inputs.map(([t,a])=>({title:t.value.trim(),artist:a.value.trim()}));
    if(options.some(t=>!validTrack(t))||new Set(options.map(t=>(t.title+'|'+t.artist).toLowerCase())).size!==3){toast('Укажите три разных трека');return;}
    launch.disabled=true;
    try{
      // Immutable candidates after publication. Rules allow owner to create, not replace.
      await setDoc(ref(w.id),{a:options[0],b:options[1],c:options[2],startsAt:Timestamp.fromMillis(w.start),endsAt:Timestamp.fromMillis(w.end),n0:0,n1:0,n2:0});
      closeSheet();stamp='';void renderWeekly(true);
    }catch{toast('Голосование не создано: проверьте дату и права доступа');}
    finally{launch.disabled=false;}
  }},'Запустить голосование');
  openSheet('Трек недели · эксперимент',h('div',{class:'mkw-match'},h('p',{class:'profile-note',text:'Номинируйте три трека. После публикации изменить их нельзя. Один голос на аккаунт.'}),
    ...inputs.map(([t,a],i)=>h('div',{class:'mkw-passport-cell'},h('small',{text:'Трек '+(i+1)}),t,a)),launch));
}
async function vote(w,o){
  const uid=store.state.uid;if(!uid)return;
  try{
    await runTransaction(db,async tx=>{
      const r=ref(w.id),vr=doc(db,'weeklyTracks',w.id,'votes',uid),d=await tx.get(r),v=await tx.get(vr);
      if(uid!==store.state.uid||!d.exists()||v.exists()||srvNow()>=w.end)throw Error('closed');
      const k='n'+o;
      tx.set(vr,{o,at:serverTimestamp()});tx.update(r,{[k]:Number(d.data()[k])+1});
    });
    toast('Голос учтён');stamp='';await renderWeekly(true);
  }catch{toast('Голос не сохранён. Возможно, вы уже голосовали или недоступна база.');}
}
function paint(box,w,data,mine){
  if(!data){
    box.hidden=!isOwnerMe();
    if(isOwnerMe())box.replaceChildren(h('button',{class:'btn tonal block',type:'button',onclick:()=>nominate(w)},'Настроить трек недели'));
    else box.replaceChildren();
    return;
  }
  const tracks=[data.a,data.b,data.c],counts=[data.n0,data.n1,data.n2];
  if(tracks.some(t=>!validTrack(t))||counts.some(n=>!Number.isInteger(n)||n<0)){box.hidden=true;return;}
  box.hidden=false;const pct=votePercent(counts),done=mine!==null||srvNow()>=w.end;
  const section=h('details',{class:'mkw-week'},h('summary',{},h('b',{text:'Трек недели'}),h('small',{text:mine!==null?'Голос учтён':'Голосование · эксперимент'})),
    h('div',{class:'mkw-week-choices'},...tracks.map((t,i)=>{
      const b=h('button',{class:'mkw-week-option',type:'button',disabled:done?'':null,onclick:async()=>{b.disabled=true;await vote(w,i);b.disabled=done;}},
        h('span',{},h('b',{text:t.title}),h('small',{text:t.artist})),h('strong',{text:done?pct[i]+'%':'Голос'}));
      if(mine===i)b.classList.add('selected');
      return b;
    })),h('small',{class:'mkw-passport-note',text:'Один голос на аккаунт · заканчивается в понедельник'}));
  box.replaceChildren(section);
}
export async function renderWeekly(force=false){
  const box=document.getElementById('weekly-track'),uid=store.state.uid;
  if(!box)return;
  if(!uid){box.hidden=true;box.replaceChildren();stamp='';cache=null;return;}
  if(stamp&&!stamp.startsWith(uid+':')){box.hidden=true;box.replaceChildren();stamp='';cache=null;}
  if(loading)return;
  const w=weekAt(srvNow()),key=uid+':'+w.id;
  if(!force&&stamp===key&&cache&&Date.now()-cache.at<300000){paint(box,w,cache.data,cache.mine);return;}
  loading=true;
  try{
    const d=await getDocFromServer(ref(w.id));
    if(store.state.uid!==uid)return;
    const data=d.exists()?d.data():null;
    let mine=null;
    if(data){const v=await getDocFromServer(doc(db,'weeklyTracks',w.id,'votes',uid));if(v.exists())mine=v.data().o;}
    if(store.state.uid!==uid)return;
    stamp=key;cache={data,mine,at:Date.now()};paint(box,w,data,mine);
  }catch{box.hidden=true;}
  finally{loading=false;}
}
