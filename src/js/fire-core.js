// Calendar-day streaks. Persist a loss before changing last-message dates.
export const groupNeed = n => Math.max(2, Math.ceil(n / 2));
export function fireState(r={}, t, me, other, members=null) {
  const num=k=>Number(r[k])||0, fs=num('gs'), group=Array.isArray(members);
  const a=num('g_'+me), b=num('g_'+other), done=group||Object.hasOwn(r,'gd')?num('gd'):Math.min(a,b);
  const n=done>=fs&&fs?done-fs+1:0;
  if (!fs||num('gx')>=fs) return {state:'none',lost:num('gl'),lostDay:num('gld'),group};
  if (num('gdead')===fs) return {state:'lost',n:num('gl'),lost:num('gl'),lostDay:num('gld'),group};
  if (done<t-1&&fs<t-1) return {state:'lost',n,lost:n,lostDay:Math.max(done,fs)+1,group};
  return {state:done>=t?'lit':'grey',n,group,mineToday:a>=t,theirToday:b>=t,
    wrote:group?members.filter(u=>num('g_'+u)>=t).length:undefined,need:group?groupNeed(members.length):undefined};
}
export function firePatch(r={},t,me,other,members=null) {
  const st=fireState(r,t,me,other,members), patch={['g_'+me]:t};
  if(st.state==='lost'&&Number(r.gdead)!==Number(r.gs))
    Object.assign(patch,{gdead:Number(r.gs),gl:st.lost,gld:st.lostDay});
  // Legacy direct chats used the minimum last-message date. Preserve prior counts, then track exact shared days.
  const group=Array.isArray(members),active=st.state==='grey'||st.state==='lit';
  if(!group&&active&&!Object.hasOwn(r,'gd'))patch.gd=st.n?Number(r.gs)+st.n-1:0;
  const complete=group?members.filter(u=>u===me||Number(r['g_'+u])>=t).length>=groupNeed(members.length):Boolean(other)&&Number(r['g_'+other])===t;
  if(active&&complete&&st.state!=='lit'){patch.gd=t;if(!st.n&&Number(r.gs)<t)patch.gs=t;}
  return patch;
}
export function fireEvent(mem,gs,st,lvl) {
  const fresh=!mem||mem.gs!==gs;
  const m=fresh?{gs,lvl:0,started:0}: {...mem}; let kind='';
  const lit=st.state==='lit';
  if(m.restored){kind='restored';m.restored=0;}
  else if(!m.started&&!lit&&st.n===0)kind='start';
  else if(lit&&lvl>m.lvl&&m.lvl>0)kind='level';
  else if(lit&&st.n===1&&m.lvl===0)kind='first';
  else if(lit&&!fresh&&Number.isFinite(m.lastDay)&&st.n>m.lastDay)kind='daily';
  m.started=1;if(lit){m.lvl=Math.max(m.lvl||0,lvl);m.lastDay=st.n;}
  return {mem:m,kind};
}
