import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, collection, setDoc, getDoc, getDocs, deleteDoc, updateDoc, writeBatch, serverTimestamp, Timestamp } from 'firebase/firestore';
const env=await initializeTestEnvironment({projectId:'demo-mkw-social',firestore:{rules:readFileSync('firestore.rules','utf8')}});
try {
  const alice=env.authenticatedContext('alice').firestore(),bob=env.authenticatedContext('bob').firestore(),stranger=env.authenticatedContext('stranger').firestore(),anon=env.unauthenticatedContext().firestore(),owner=env.authenticatedContext('IqBq9kGF1oZG4Iz0m6LU1nSyx5H2').firestore();
  const vector={pop:10,rap:0,electronic:10,rock:0,alternative:0,soul:0,acoustic:0,other:0};
  const taste=()=>({v:1,vector,at:serverTimestamp()});
  const match=(db,u)=>doc(db,'matchTaste',u);
  await assertSucceeds(setDoc(match(alice,'alice'),taste()));
  await assertFails(setDoc(match(alice,'alice'),{...taste(),history:['private']}));
  await assertFails(setDoc(match(alice,'alice'),{...taste(),vector:{...vector,pop:11}}));
  await assertFails(setDoc(match(alice,'bob'),taste()));
  await assertSucceeds(setDoc(match(bob,'bob'),taste()));
  await assertFails(getDoc(match(alice,'bob')));
  await assertSucceeds(setDoc(doc(alice,'friends','alice'),{list:['bob']}));
  await assertFails(getDoc(match(alice,'bob')));
  await assertSucceeds(setDoc(doc(bob,'friends','bob'),{list:['alice']}));
  await assertSucceeds(getDoc(match(alice,'bob')));
  await assertFails(getDoc(match(stranger,'bob')));
  await assertFails(getDoc(match(anon,'bob')));
  await assertFails(getDocs(collection(alice,'matchTaste')));
  await assertSucceeds(deleteDoc(match(alice,'alice')));
  await assertFails(getDoc(match(alice,'bob')));
  await assertSucceeds(setDoc(match(alice,'alice'),taste()));
  await assertSucceeds(setDoc(doc(bob,'friends','bob'),{list:[]}));
  await assertFails(getDoc(match(alice,'bob')));
  console.log('Match: consent, mutual friends, schema and private history verified');
  const id='2027-01-04',now=Date.now(),start=Timestamp.fromMillis(now-100000),end=Timestamp.fromMillis(now-100000+7*86400000);
  const poll={a:{title:'A',artist:'Fixture'},b:{title:'B',artist:'Fixture'},c:{title:'C',artist:'Fixture'},startsAt:start,endsAt:end,n0:0,n1:0,n2:0};
  const week=db=>doc(db,'weeklyTracks',id),vr=(db,u)=>doc(db,'weeklyTracks',id,'votes',u);
  await assertFails(setDoc(week(alice),poll));
  await assertFails(setDoc(week(owner),{...poll,n1:2}));
  await assertSucceeds(setDoc(week(owner),poll));
  await assertFails(getDoc(week(anon)));
  await assertSucceeds(getDoc(week(alice)));
  await assertFails(updateDoc(week(owner),{a:{title:'D',artist:'Fixture'}}));
  await assertFails(setDoc(vr(alice,'alice'),{o:1,at:serverTimestamp()}));
  await assertFails(updateDoc(week(alice),{n1:1}));
  async function cast(db,u,choice,counter,amount=1) {
    const b=writeBatch(db);b.set(vr(db,u),{o:choice,at:serverTimestamp()});
    b.update(week(db),{[counter]:amount});return b.commit();
  }
  await assertFails(cast(alice,'alice',1,'n0'));
  await assertFails(cast(alice,'bob',1,'n1'));
  await assertFails(cast(alice,'alice',1,'n1',2));
  await assertSucceeds(cast(alice,'alice',1,'n1'));
  await assertFails(cast(alice,'alice',0,'n0'));
  await assertSucceeds(cast(bob,'bob',0,'n0'));
  await assertFails(getDoc(vr(alice,'bob')));
  await assertSucceeds(getDoc(vr(alice,'alice')));
  await assertFails(getDocs(collection(alice,'weeklyTracks',id,'votes')));
  await assertFails(deleteDoc(vr(alice,'alice')));
  await env.withSecurityRulesDisabled(async context=>{
    await updateDoc(week(context.firestore()),{startsAt:Timestamp.fromMillis(now-8*86400000),endsAt:Timestamp.fromMillis(now-86400000)});
  });
  await assertFails(cast(stranger,'stranger',2,'n2'));
  console.log('Weekly: authenticated, owner nominees, atomic single vote, immutable ballots and expiry verified');
} finally { await env.cleanup(); }
