// Merge the live 50-row list with one bounded on-demand history query.
// Deduplicate by event, not song: repeated listening is a real preference signal.
export function mergeWaveHistory(live, older, limit=120) {
  const events=new Map();
  for(const t of [...(live||[]),...(older||[])]){
    if(!t?.id||!Number.isFinite(Number(t.playedAt)))continue;
    const k=t.hid||String(t.id)+':'+Number(t.playedAt);
    if(!events.has(k))events.set(k,t);
  }
  return [...events.values()].sort((a,b)=>Number(b.playedAt)-Number(a.playedAt)).slice(0,limit);
}
export function waveRequestCurrent(token,current,active) { return active&&token===current; }
