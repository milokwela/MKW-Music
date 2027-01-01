// Fixed, coarse musical genre histogram: no track IDs, lyrics, artist names,
// exact play counts or private history records ever leave the account.
export const MATCH_GENRES=['pop','rap','electronic','rock','alternative','soul','acoustic','other'];
const patterns=[
 /pop|k-pop|j-pop|поп/i,/hip.?hop|rap|рэп|хип.?хоп/i,/electronic|dance|house|techno|phonk|электрон|танцев/i,
 /rock|metal|punk|рок|метал/i,/alternative|indie|альтернатив|инди/i,/r&b|soul|jazz|blues|соул|джаз|блюз/i,
 /classical|country|folk|acoustic|singer.?songwriter|классик|фолк|акуст/i,/world|latin|reggae|soundtrack|instrumental|латино|саундтрек/i
];
export function tasteVector(history) {
  const count=Array(8).fill(0),distinct=new Set(),per=new Map();
  for(const t of history||[]){
    if(!t?.id||!t.genre)continue;
    const k=patterns.findIndex(p=>p.test(t.genre));
    if(k<0)continue;
    const n=per.get(t.id)||0;if(n>=3)continue;
    per.set(t.id,n+1);distinct.add(t.id);count[k]++;
  }
  if(distinct.size<8)return null;
  const total=count.reduce((a,b)=>a+b,0), exact=count.map(n=>n*20/total);
  const bins=exact.map(Math.floor);
  const rest=20-bins.reduce((a,b)=>a+b,0);
  const order=exact.map((n,i)=>({i,f:n-bins[i]})).sort((a,b)=>b.f-a.f||a.i-b.i);
  for(let i=0;i<rest;i++)bins[order[i].i]++;
  return Object.fromEntries(MATCH_GENRES.map((k,i)=>[k,bins[i]]));
}
export function matchPercent(a,b){
  const valid=v=>v&&MATCH_GENRES.every(k=>Number.isInteger(v[k])&&v[k]>=0&&v[k]<=20)&&MATCH_GENRES.reduce((n,k)=>n+v[k],0)===20;
  if(!valid(a)||!valid(b))return null;
  return MATCH_GENRES.reduce((n,k)=>n+Math.min(a[k],b[k]),0)*5;
}
