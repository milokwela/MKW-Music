const DAY=86400000, OFFSET=7*3600000;
export function weekAt(now){
  const local=new Date(now+OFFSET),weekday=(local.getUTCDay()+6)%7;
  const start=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate())-weekday*DAY-OFFSET;
  return {id:new Date(start+OFFSET).toISOString().slice(0,10),start,end:start+7*DAY};
}
export function votePercent(counts){
  const total=counts.reduce((a,b)=>a+b,0);
  if(!total)return counts.map(()=>0);
  const raw=counts.map(n=>n*100/total),result=raw.map(Math.floor);
  const remain=100-result.reduce((a,b)=>a+b,0);
  const order=raw.map((n,i)=>({i,f:n-result[i]})).sort((a,b)=>b.f-a.f||a.i-b.i);
  for(let i=0;i<remain;i++)result[order[i].i]++;
  return result;
}

// Monday 28 Dec 2026 00:00 in Krasnoyarsk: collection week, then voting week.
// Each rotation uses its own immutable ranking; no manually selected nominees.
export const RANK_EPOCH=1798390800000;
export const WEEK_MS=604800000;
export const RANK_GATE_MS=30000;
export function weeklyCycle(now){
  if(!Number.isFinite(now)||now<RANK_EPOCH)return null;
  const n=Math.floor((now-RANK_EPOCH)/(WEEK_MS*2));
  const start=RANK_EPOCH+n*WEEK_MS*2, voteStart=start+WEEK_MS,end=start+WEEK_MS*2;
  return {key:String(start),start,voteStart,end,phase:now<voteStart?'collect':'vote'};
}
export function rankTrackKey(id){
  // Existing global catalogue IDs only. Do not rank local files.
  const key=String(id||'');
  return /^(?:[0-9]{1,20}|dz[0-9]{1,20}|yt_[A-Za-z0-9_-]{11})$/.test(key)?key:'';
}
export function rankMetadata(track){
  const id=rankTrackKey(track?.id),title=String(track?.title||'').trim().slice(0,120),artist=String(track?.artist||'').trim().slice(0,100);
  if(!id||!title||!artist)return null;
  return {id,title,artist};
}
export function eligibleRanking(rows){
  return rows.filter(t=>rankTrackKey(t?.id)&&Number.isInteger(t.n)&&t.n>0&&Number.isInteger(t.votes)&&t.votes>=0&&typeof t.title==='string'&&typeof t.artist==='string')
    .sort((a,b)=>b.n-a.n||(a.id>b.id?-1:a.id<b.id?1:0)).slice(0,5);
}
