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
