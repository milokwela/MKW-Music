import { db } from './firebase.js';
import { doc, onSnapshot, runTransaction, getDocFromServer } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import * as player from './player.js';
import { srvNow } from './clock.js';
import { h, openSheet, toast } from './ui.js';
import { CONNECT_TTL, isLiveOffer, canTransition, handoffPosition, transferTracks } from './connect-core.js';

const randomId=()=>{const a=new Uint32Array(4);crypto.getRandomValues(a);return [...a].map(x=>x.toString(16).padStart(8,'0')).join('');};
const device=randomId();
const label=()=>window.mkwDesktop?.isDesktop?'Windows':/Android/i.test(navigator.userAgent)?'Android':'Браузер';
let uid='',unsub=null,current=null,view=null,source=null,receiver=null,lastNotice='',expiresTimer=0;
const refFor=u=>doc(db,'users',u,'connect','current');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const playable=()=>Boolean(player.queue.current?.id&&player.st.full&&!player.st.loading&&!/^(device|off):/.test(player.st.vid||''));
const sameSource=s=>uid===s.uid&&player.queue.current?.id===s.trackId&&player.playbackGeneration()===s.generation;
const valid=d=>isLiveOffer(d,srvNow());

async function update(id,from,to,patch={}){
  const account=uid;
  if(!account)return false;
  return runTransaction(db,async tx=>{
    const ref=refFor(account), snap=await tx.get(ref), d=snap.exists()?snap.data():null;
    if(account!==uid||!canTransition(d,{id,from,to,actor:device,now:srvNow()}))return false;
    tx.update(ref,{...patch,state:to});
    return true;
  });
}
async function sendOffer(){
  if(!uid||!playable()){toast('Сначала запустите полную запись, доступную на других устройствах');return;}
  if(source||valid(current)&&!['accepted','failed','cancelled'].includes(current.state)){toast('Сначала завершите текущую передачу');return;}
  const account=uid,id=randomId(),trackId=player.queue.current.id,generation=player.playbackGeneration();
  const tracks=transferTracks(player.queue.items,player.queue.index);
  if(!tracks.length||tracks[0].id!==trackId){toast('Эта запись не подходит для переноса');return;}
  // Keep the ID of the actual recording, if the existing player knows it.
  if(/^[\w-]{11}$/.test(player.st.vid||'')&&!tracks[0].noYt)tracks[0].ytId=player.st.vid;
  const at=srvNow();
  const data={id,sender:device,senderLabel:label(),state:'offered',expiresAt:at+CONNECT_TTL,
    tracks,trackId,position:player.getPlaybackTime(),positionAt:at,playing:player.st.playing,rate:player.getRate(),duration:player.st.duration||0};
  const attempt={uid:account,id,trackId,generation,working:false};source=attempt;
  try{
    const ok=await runTransaction(db,async tx=>{
      const r=refFor(account),s=await tx.get(r),d=s.exists()?s.data():null;
      if(account!==uid||source!==attempt||!sameSource(attempt)||(isLiveOffer(d,srvNow())&&!['accepted','failed','cancelled'].includes(d.state)))return false;
      tx.set(r,data);return true;
    });
    if(!ok){if(source===attempt)source=null;toast('Уже есть передача или песня изменилась');}
    else {toast('На другом устройстве откройте MKW Connect');setTimeout(()=>{if(source===attempt){source=null;paint();}},CONNECT_TTL+1000);}
  }catch{if(source===attempt)source=null;toast('Не удалось создать передачу. Проверьте сеть.');}
}
async function acceptOffer(d){
  if(!valid(d)||d.sender===device||d.state!=='offered'||!uid||receiver)return;
  const account=uid, attempt={uid:account,id:d.id,generation:player.playbackGeneration(), working:false};
  receiver=attempt;
  try{
    if(!await update(d.id,'offered','claimed',{receiver:device,receiverLabel:label()})){
      if(receiver===attempt)receiver=null;toast('Передачу уже приняли или она закончилась');return;
    }
    // A disconnected source never stops the receiver's current music.
    setTimeout(()=>{
      if(receiver===attempt&&!attempt.working&&current?.id===attempt.id&&current.state==='claimed'){
        void update(attempt.id,'claimed','failed',{tracks:[],reason:'source-offline'}).catch(()=>{});
        receiver=null;toast('Устройство-источник не ответило');
      }
    },12000);
  }catch{if(receiver===attempt)receiver=null;toast('Не удалось принять передачу.');}
}
async function prepare(d,s){
  if(s.working)return;s.working=true;
  try{
    if(!sameSource(s)||!playable()){
      await update(d.id,'claimed','failed',{tracks:[],reason:'source-changed'});return;
    }
    const position=player.getPlaybackTime();
    const patch={position,positionAt:srvNow(),playing:player.st.playing,rate:player.getRate(),duration:player.st.duration||0};
    await update(d.id,'claimed','ready',patch);
  }catch{/* no acknowledgement, original playback continues */}
  finally{s.working=false;}
}
async function receive(d,a){
  if(a.working)return;a.working=true;
  let generation=-1;
  try{
    if(a.uid!==uid||player.playbackGeneration()!==a.generation||!valid(d)||current?.state!=='ready')throw Error('changed');
    const tracks=transferTracks(d.tracks,0),pos=handoffPosition(d,srvNow());
    if(!tracks.length||tracks[0].id!==d.trackId||pos===null)throw Error('invalid');
    if(Number.isFinite(d.rate))player.setRate(d.rate);
    player.playTracks(tracks,0,pos);
    generation=player.playbackGeneration();
    const until=Date.now()+14000;
    while(Date.now()<until){
      if(a.uid!==uid||receiver!==a||current?.id!==d.id||current?.state!=='ready'||player.playbackGeneration()!==generation||player.queue.current?.id!==d.trackId||!valid(d))throw Error('changed');
      if(!player.st.loading&&player.st.full&&player.st.playing){
        const want=handoffPosition(d,srvNow());
        if(want===null)throw Error('ended');
        if(Math.abs(player.getPlaybackTime()-want)>1.2)player.seek(want);
        if(await update(d.id,'ready','accepted',{tracks:[],acceptedAt:srvNow()})){toast('Музыка перенесена');return;}
        throw Error('ack');
      }
      if(!player.st.loading&&!player.st.playing&&player.st.canPreview)throw Error('unavailable');
      await sleep(200);
    }
    throw Error('timeout');
  }catch{
    // Do not stop a different track the listener started manually during the transfer.
    if(a.uid===uid&&generation===player.playbackGeneration()&&player.queue.current?.id===d.trackId)player.pause();
    if(a.uid===uid)void update(d.id,'ready','failed',{tracks:[],reason:'receiver-unavailable'}).catch(()=>{});
    if(a.uid===uid)toast('Перенос не удался. Музыка на исходном устройстве не остановлена.');
  }finally{if(receiver===a)receiver=null;}
}
function apply(d){
  current=d;clearTimeout(expiresTimer);
  if(valid(d))expiresTimer=setTimeout(()=>{if(source?.id===d.id)source=null;if(receiver?.id===d.id)receiver=null;paint();},Math.max(1,d.expiresAt-srvNow()+50));
  if(!valid(d)){if(source&&(!d||source.id===d.id))source=null;if(receiver&&(!d||receiver.id===d.id))receiver=null;paint();return;}
  if(d.state==='offered'&&d.sender!==device&&d.id!==lastNotice){
    lastNotice=d.id;toast('Доступен перенос музыки · Профиль → MKW Connect');
  }
  if(source?.id===d.id&&source.uid===uid){
    if(d.state==='claimed')void prepare(d,source);
    if(d.state==='accepted'){
      if(sameSource(source))player.pause();
      source=null;toast('Музыка продолжилась на другом устройстве');
    }else if(['failed','cancelled'].includes(d.state)){source=null;toast('Перенос завершён без остановки музыки');}
  }
  if(receiver?.id===d.id&&d.state==='ready'&&d.receiver===device)void receive(d,receiver);
  paint();
}
export function stopConnect(){
  unsub?.();unsub=null;uid='';current=null;source=null;receiver=null;lastNotice='';clearTimeout(expiresTimer);paint();
}
export function startConnect(account){
  stopConnect();if(!account)return;uid=account;
  unsub=onSnapshot(refFor(account),snap=>{
    if(uid!==account||snap.metadata.fromCache||snap.metadata.hasPendingWrites)return;
    apply(snap.exists()?snap.data():null);
  },()=>{if(uid===account){current=null;paint();}});
}
function paint(){
  if(!view?.isConnected)return;
  const d=current,on=valid(d)&&!['accepted','cancelled','failed'].includes(d.state);
  const own=on&&d.sender===device;
  const text=!on?'Передача действует 90 секунд. Оба устройства должны быть в одном аккаунте.':own?
    'Откройте MKW Connect на другом устройстве и примите передачу.':d.state==='offered'?
    `Устройство ${d.senderLabel} предлагает продолжить: ${d.tracks?.[0]?.title||'трек'}`:'Передача выполняется…';
  const actions=[];
  if(!on)actions.push(h('button',{class:'btn block',type:'button',onclick:sendOffer},'Перенести текущую песню'));
  if(on&&d.state==='offered'&&!own)actions.push(h('button',{class:'btn block',type:'button',onclick:()=>acceptOffer(d)},'Продолжить на этом устройстве'));
  if(on&&(own||d.receiver===device))actions.push(h('button',{class:'btn tonal block',type:'button',onclick:()=>update(d.id,d.state,'cancelled',{tracks:[]}).catch(()=>toast('Не удалось отменить'))},'Отменить передачу'));
  view.replaceChildren(h('p',{class:'profile-note',text}),...actions);
}
export function openConnect(){
  if(!uid){toast('Войдите в аккаунт');return;}
  view=h('div',{class:'mkw-connect',role:'status'});
  openSheet('MKW Connect',view);paint();
  const account=uid;
  getDocFromServer(refFor(account)).then(s=>{if(uid===account&&!current)apply(s.exists()?s.data():null);}).catch(()=>{if(view?.isConnected)toast('Не удалось проверить другие устройства');});
}
