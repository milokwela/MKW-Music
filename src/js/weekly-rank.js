// One atomic gated play per account per 30s during the collection week.
// Counts reflect verified full-track starts reported by existing player history,
// not private histories or claimed listening time. This is not a trusted audio attestation.
import { db,auth } from './firebase.js';
import { doc, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { srvNow } from './clock.js';
import { weeklyCycle,rankMetadata,RANK_GATE_MS } from './weekly-core.js';
let pending=false,lastUid='',lastAt=0;
export async function recordWeeklyPlay(track){
  const uid=auth.currentUser?.uid,cycle=weeklyCycle(srvNow()),meta=rankMetadata(track);
  if(!uid||cycle?.phase!=='collect'||!meta)return;
  if(lastUid!==uid){lastUid=uid;lastAt=0;}
  const at=srvNow();
  if(pending||at-lastAt<RANK_GATE_MS)return;
  lastAt=at;pending=true;
  try{
    await runTransaction(db,async tx=>{
      const r=doc(db,'weeklyRank',cycle.key,'tracks',meta.id),g=doc(db,'weeklyPlayGates',uid);
      const entry=await tx.get(r),gate=await tx.get(g);
      if(auth.currentUser?.uid!==uid||weeklyCycle(srvNow())?.key!==cycle.key||weeklyCycle(srvNow())?.phase!=='collect')return;
      if(gate.exists()&&srvNow()-(gate.data().at?.toMillis?.()||0)<RANK_GATE_MS)return;
      if(entry.exists())tx.update(r,{n:entry.data().n+1});
      else tx.set(r,{...meta,n:1,votes:0});
      tx.set(g,{cycle:cycle.key,track:meta.id,at:serverTimestamp()});
    });
  }catch{/* no retry loops or offline speculative counts */}
  finally{pending=false;}
}
