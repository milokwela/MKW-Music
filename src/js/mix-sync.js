// Shared listening uses the track identity, not its index on another device.
export function mixIndex(list,op) {
  if(typeof op?.trackId==='string'&&op.trackId)return list.findIndex(t=>t.id===op.trackId);
  const i=Number(op?.i);return Number.isInteger(i)&&i>=0&&i<list.length?i:-1;
}
export function mixPosition(d,now,duration=0) {
  if(!Number.isFinite(d?.position)||d.position<0||!Number.isFinite(d.at))return null;
  const rate=Number.isFinite(d.rate)?Math.max(.5,Math.min(2,d.rate)):1;
  const pos=d.position+(d.playing?Math.max(0,Math.min(25,(now-d.at)/1000))*rate:0);
  return duration>0&&pos>=duration-.5?null:pos;
}
export function newerMixState(old,incoming,from,now) {
  if(!incoming||typeof incoming.trackId!=='string'||!incoming.trackId||typeof incoming.playing!=='boolean'||
    !Number.isFinite(incoming.at)||incoming.at<now-45000||incoming.at>now+15000||
    !Number.isFinite(incoming.position)||incoming.position<0||incoming.position>86400)return false;
  const term=Number(incoming.term);
  if(!Number.isFinite(term)||term<=0||term>incoming.at+15000)return false;
  if(!old)return true;
  if(term!==old.term)return term>old.term;
  if(String(from)!==String(old.from))return String(from)>String(old.from);
  return incoming.at>old.at;
}
