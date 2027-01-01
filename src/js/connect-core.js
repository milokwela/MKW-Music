// A handoff is an explicit, short-lived, same-account offer. No audio URLs.
export const CONNECT_TTL=90000;
export const CONNECT_MAX_QUEUE=20;
export const CONNECT_STATES=['offered','claimed','ready','accepted','failed','cancelled'];
export const isLiveOffer=(d,now)=>Boolean(d&&typeof d.id==='string'&&Number.isFinite(d.expiresAt)&&d.expiresAt>now&&d.expiresAt<=now+CONNECT_TTL+10000&&CONNECT_STATES.includes(d.state));
export function canTransition(d,{id,from,to,actor,now}){
  if(!isLiveOffer(d,now)||d.id!==id||d.state!==from)return false;
  if(from==='offered'&&to==='claimed')return actor!==d.sender;
  if(from==='claimed'&&to==='ready')return actor===d.sender&&Boolean(d.receiver);
  if(from==='ready'&&to==='accepted')return actor===d.receiver;
  if(['offered','claimed','ready'].includes(from)&&['cancelled','failed'].includes(to))return actor===d.sender||actor===d.receiver;
  return false;
}
export function handoffPosition(o,now){
  const pos=Number(o?.position),duration=Number(o?.duration);
  if(!Number.isFinite(pos)||pos<0||!Number.isFinite(o?.positionAt))return null;
  const delta=o.playing?Math.max(0,Math.min(20,(now-o.positionAt)/1000)):0;
  const rate=Number(o.rate)||1;
  const result=pos+delta*Math.max(.5,Math.min(2,rate));
  return duration>0&&result>=duration-.5?null:result;
}
export function transferTracks(items,index){
  if(!Array.isArray(items)||!Number.isInteger(index)||index<0||!items[index])return [];
  return items.slice(index,index+CONNECT_MAX_QUEUE).filter(t=>t&&typeof t.id==='string'&&t.id.length<=200&&t.id&&t.title&&t.artist).map(t=>({
    id:t.id,title:String(t.title).slice(0,250),artist:String(t.artist).slice(0,250),
    album:String(t.album||'').slice(0,250),genre:String(t.genre||'').slice(0,100),
    artwork:/^https:\/\//.test(t.artwork||'')?String(t.artwork).slice(0,500):'',
    duration:Math.max(0,Math.min(86400,Number(t.duration)||0)),
    ytId:/^[\w-]{11}$/.test(t.ytId||'')?t.ytId:'',
    auId:typeof t.auId==='string'?t.auId.slice(0,100):'',
    noYt:Boolean(t.noYt)
  }));
}
