import { db } from './firebase.js';
import { collection,doc,query,orderBy,documentId,limit,getDocsFromServer,getDocFromServer,runTransaction,serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import * as store from './store.js';
import { srvNow } from './clock.js';
import { h,toast } from './ui.js';
import { weeklyCycle,eligibleRanking,votePercent } from './weekly-core.js';

let stamp='',cache=null,loadingKey='',generation=0,expanded=false;
const trackRef=(cycle,id)=>doc(db,'weeklyRank',cycle.key,'tracks',id);
const ballotRef=(cycle,uid)=>doc(db,'weeklyRank',cycle.key,'ballots',uid);
const hide=box=>{box.hidden=true;box.replaceChildren();stamp='';cache=null;expanded=false;loadingKey='';};
const current=(uid,cycle)=>store.state.uid===uid&&weeklyCycle(srvNow())?.key===cycle.key&&weeklyCycle(srvNow())?.phase==='vote';
async function vote(uid,cycle,id,eligible){
  if(!uid||!current(uid,cycle)||!eligible.includes(id))return;
  try{
    await runTransaction(db,async tx=>{
      const r=trackRef(cycle,id),b=ballotRef(cycle,uid);
      const t=await tx.get(r),v=await tx.get(b);
      if(!current(uid,cycle)||!t.exists()||v.exists())throw Error('closed');
      tx.update(r,{votes:t.data().votes+1});
      tx.set(b,{track:id,at:serverTimestamp()});
    });
    toast('Голос учтён');stamp='';await renderWeekly(true);
  }catch{toast('Голос не сохранён. Проверьте подключение или попробуйте обновить раздел.');stamp='';void renderWeekly(true);}
}
function paint(box,uid,cycle,tracks,mine){
  // Do not display a partial/artificial top 5. No chart if fewer than five songs were counted.
  if(tracks.length!==5){box.hidden=true;box.replaceChildren();return;}
  box.hidden=false;
  const done=mine!==null,counts=tracks.map(t=>t.votes),pct=votePercent(counts);
  const end=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',timeZone:'Asia/Krasnoyarsk'}).format(cycle.end);
  const ids=tracks.map(t=>t.id);
  const detail=h('details',{class:'mkw-week mkw-week-auto',open:expanded||null,ontoggle:e=>{if(e.currentTarget.isConnected)expanded=e.currentTarget.open;}},
    h('summary',{},h('span',{class:'weekly-mark','aria-hidden':'true'},'✦'),h('span',{class:'weekly-heading'},h('b',{text:'Трек недели'}),h('small',{text:done?'Ваш голос учтён':'Пять лидеров MKW · выберите свой'})),h('span',{class:'weekly-arrow','aria-hidden':'true'},'⌄')),
    h('p',{class:'weekly-note',text:'Топ 5 по включениям за предыдущую неделю. Голосование до '+end+'.'}),
    h('div',{class:'mkw-week-choices'},...tracks.map((t,i)=>{
      const b=h('button',{class:'mkw-week-option',type:'button',disabled:done||null,onclick:async()=>{if(!current(uid,cycle))return;detail.querySelectorAll('button').forEach(x=>x.disabled=true);await vote(uid,cycle,t.id,ids);if(b.isConnected)detail.querySelectorAll('button').forEach(x=>x.disabled=done);}},
        h('span',{class:'weekly-rank',text:String(i+1)}),h('span',{class:'weekly-track-name'},h('b',{text:t.title}),h('small',{text:t.artist})),h('strong',{text:done?pct[i]+'%':'Голос'}));
      if(done)b.style.setProperty('--vote',pct[i]+'%');
      if(mine===t.id)b.classList.add('selected');
      return b;
    })), h('small',{class:'weekly-note',text:done?'Результаты обновляются в течение недели.':'Один голос на аккаунт. Затем неделя перерыва.'}));
  box.replaceChildren(detail);
}
export async function renderWeekly(force=false){
  const box=document.getElementById('weekly-track'),uid=store.state.uid,cycle=weeklyCycle(srvNow());
  if(!box)return;
  if(!uid||cycle?.phase!=='vote'){if(stamp||!box.hidden)generation++;hide(box);return;}
  const key=uid+':'+cycle.key;
  if(stamp&&!stamp.startsWith(uid+':')){generation++;hide(box);}
  if(!force&&stamp===key&&cache&&Date.now()-cache.at<180000)return;
  if(loadingKey===key&&!force)return;
  const token=++generation;loadingKey=key;
  try{
    // A closed ranking is immutable: five query results, no account-history reads.
    const q=query(collection(db,'weeklyRank',cycle.key,'tracks'),orderBy('n','desc'),orderBy(documentId(),'desc'),limit(5));
    const [r,v]=await Promise.all([getDocsFromServer(q),getDocFromServer(ballotRef(cycle,uid))]);
    if(token!==generation||!current(uid,cycle))return;
    const tracks=eligibleRanking(r.docs.map(d=>({...d.data(),id:d.id}))),mine=v.exists()?v.data().track:null;
    stamp=key;cache={at:Date.now()};paint(box,uid,cycle,tracks,mine);
  }catch{if(token===generation){hide(box);}}
  finally{if(token===generation)loadingKey='';}
}
