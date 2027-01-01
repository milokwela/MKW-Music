import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,collection,getDoc,getDocs,setDoc,updateDoc,writeBatch,serverTimestamp,query,orderBy,documentId,limit} from 'firebase/firestore';
import assert from 'node:assert/strict';
const original=readFileSync('firestore.rules','utf8'),week=604800000;
const now=Math.floor(Date.now()/1000)*1000;
const meta=(id,n=1)=>({id,title:'Fixture '+id,artist:'Synthetic',n,votes:0});
async function phase(voting){
  // Move only the test anchor so both phases are exercised independently of wall clock.
  const start=now-3600000-(voting?week:0),cycle=String(start);
  const env=await initializeTestEnvironment({projectId:'demo-mkw-social',firestore:{rules:original.replaceAll('1798390800000',String(start))}});
  try{
    await env.clearFirestore();
    const a=env.authenticatedContext('alice').firestore(),b=env.authenticatedContext('bob').firestore(),anon=env.unauthenticatedContext().firestore();
    const track=(db,id='1',c=cycle)=>doc(db,'weeklyRank',c,'tracks',id);
    const gate=(db,u)=>doc(db,'weeklyPlayGates',u);
    const ballot=(db,u)=>doc(db,'weeklyRank',cycle,'ballots',u);
    const rankQuery=db=>query(collection(db,'weeklyRank',cycle,'tracks'),orderBy('n','desc'),orderBy(documentId(),'desc'),limit(5));
    const play=(db,u,id='1',n=1,extra={})=>{
      const w=writeBatch(db);
      if(n===1)w.set(track(db,id),{...meta(id),...extra});else w.update(track(db,id),{n,...extra});
      w.set(gate(db,u),{cycle,track:id,at:serverTimestamp()});return w.commit();
    };
    const cast=(db,u,id='1',counter=id,amount=1)=>{
      const w=writeBatch(db);w.set(ballot(db,u),{track:id,at:serverTimestamp()});w.update(track(db,counter),{votes:amount});return w.commit();
    };
    if(!voting){
      await assertFails(setDoc(track(a),meta('1')));
      await assertFails(setDoc(gate(a,'alice'),{cycle,track:'1',at:serverTimestamp()}));
      await assertFails(play(a,'bob'));
      await assertFails(play(a,'alice','1',1,{private:'bad'}));
      await assertSucceeds(play(a,'alice'));
      await assertFails(play(a,'alice','2'));
      await assertFails(updateDoc(track(a),{n:2}));
      await assertFails(play(b,'bob','1',2,{title:'changed'}));
      await assertSucceeds(play(b,'bob','1',2));
      await assertFails(getDoc(track(anon)));
      await assertFails(getDoc(gate(a,'bob')));
      await assertFails(getDocs(collection(a,'weeklyPlayGates')));
      await assertFails(getDocs(collection(a,'weeklyRank',cycle,'tracks')));
      await assertSucceeds(getDocs(rankQuery(a)));
      await assertFails(cast(a,'alice'));
      assert.equal((await getDoc(track(a))).data().n,2);
    }else{
      await env.withSecurityRulesDisabled(async ctx=>{
        const db=ctx.firestore();for(let i=1;i<=6;i++)await setDoc(track(db,String(i)),meta(String(i),7-i));
      });
      const result=await assertSucceeds(getDocs(rankQuery(a)));assert.deepEqual(result.docs.map(x=>x.id),['1','2','3','4','5']);
      await assertFails(play(a,'alice','1',7));
      await assertFails(setDoc(ballot(a,'alice'),{track:'1',at:serverTimestamp()}));
      await assertFails(updateDoc(track(a),{votes:1}));
      await assertFails(cast(a,'bob'));
      await assertFails(cast(a,'alice','1','2'));
      await assertFails(cast(a,'alice','1','1',2));
      await assertSucceeds(cast(a,'alice'));
      await assertFails(cast(a,'alice','2'));
      await assertSucceeds(cast(b,'bob','1','1',2));
      await assertFails(getDoc(ballot(a,'bob')));
      await assertFails(getDocs(collection(a,'weeklyRank',cycle,'ballots')));
      assert.equal((await getDoc(track(a))).data().votes,2);
      assert.equal((await getDoc(track(a))).data().n,6);
      // The next partition is not yet open, and non-cycle timestamps are rejected.
      await assertFails(setDoc(track(a,'999',String(start+2*week)),meta('999')));
      await assertFails(getDoc(track(a,'1',String(start+1))));
    }
    console.log('Weekly chart:',voting?'vote':'collect','atomic counters, permissions and phase checks ✓');
  }finally{await env.cleanup();}
}
await phase(false);await phase(true);
