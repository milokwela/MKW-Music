import test from 'node:test';
import assert from 'node:assert/strict';
import {trackStatId,summarizeHistory,passportTime} from '../src/js/passport-core.js';
import {mergeWaveHistory,waveRequestCurrent} from '../src/js/wave-core.js';
import {CONNECT_TTL,canTransition,handoffPosition,transferTracks} from '../src/js/connect-core.js';
import {mixIndex,mixPosition,newerMixState} from '../src/js/mix-sync.js';
import {tasteVector,matchPercent,MATCH_GENRES} from '../src/js/match-core.js';
import {weekAt,votePercent} from '../src/js/weekly-core.js';

test('passport keeps track IDs separate, reports only observed starts and measured time',()=>{
  assert.notEqual(trackStatId('a/b'),trackStatId('a%2Fb'));
  assert.ok(!trackStatId('a/b').includes('/'));assert.equal(trackStatId('x'.repeat(201)),'');
  assert.deepEqual(summarizeHistory([{id:'a',playedAt:200},{id:'a',playedAt:100},{id:'b',playedAt:30},{id:'a',playedAt:0}],'a',false),{count:2,first:100,last:200,complete:false});
  assert.equal(passportTime(undefined),'Нет замеров');assert.equal(passportTime(3620),'1 ч 0 мин');
});
test('Wave merges events without counting duplicates, older response invalid after switch',()=>{
  const a={id:'a',hid:'1',playedAt:20},b={id:'a',hid:'2',playedAt:10};
  assert.deepEqual(mergeWaveHistory([a],[a,b]),[a,b]);assert.deepEqual(mergeWaveHistory([a],[b],1),[a]);
  assert.equal(waveRequestCurrent(1,2,true),false);assert.equal(waveRequestCurrent(2,2,false),false);
});
test('Connect only permits live ordered transitions by participants',()=>{
  const now=100000,d={id:'offer',sender:'s',receiver:'r',expiresAt:now+CONNECT_TTL,state:'offered'};
  const ok=(state,to,actor,at=now)=>canTransition({...d,state},{id:'offer',from:state,to,actor,now:at});
  assert.ok(ok('offered','claimed','r'));assert.ok(!ok('offered','claimed','s'));
  assert.ok(ok('claimed','ready','s'));assert.ok(!ok('claimed','ready','r'));
  assert.ok(ok('ready','accepted','r'));assert.ok(!ok('ready','accepted','s'));
  assert.ok(!ok('ready','accepted','r',now+CONNECT_TTL));assert.ok(!ok('accepted','ready','s'));
});
test('handoff strips media URLs, bounds queue, adjusts position and rejects completed track',()=>{
  const a={id:'a',title:'Test',artist:'Fixture',url:'https://test.invalid/file',preview:'https://test.invalid/sample'};
  const tracks=transferTracks(Array.from({length:25},()=>a),0);
  assert.equal(tracks.length,20);assert.ok(!('url' in tracks[0]));assert.ok(!('preview' in tracks[0]));
  const d={position:10,positionAt:1000,rate:1.5,playing:true,duration:20};
  assert.equal(handoffPosition(d,3000),13);assert.equal(handoffPosition({...d,playing:false},3000),10);assert.equal(handoffPosition(d,9000),null);
});
test('call mix resolves recording by ID, ignores late state and respects paused position',()=>{
  const tracks=[{id:'b'},{id:'a'}];assert.equal(mixIndex(tracks,{i:0,trackId:'a'}),1);assert.equal(mixIndex(tracks,{i:0,trackId:'c'}),-1);
  const x={at:100000,term:99000,position:10,playing:true,rate:2,trackId:'a'};
  assert.equal(mixPosition(x,103000),16);assert.equal(mixPosition({...x,playing:false},103000),10);
  assert.ok(newerMixState(null,x,'s',100000));assert.ok(!newerMixState({at:x.at,from:'s',term:x.term},x,'s',100000));
  assert.ok(!newerMixState(null,{...x,at:1},'s',100000));
  assert.ok(newerMixState({at:x.at+1,from:'s',term:x.term},{...x,term:x.term+1},'r',100000));
});
test('Match sends only quantized genre histogram, never track IDs, requires enough distinct tracks',()=>{
  const history=Array.from({length:10},(_,i)=>({id:'private-'+i,genre:i<6?'Pop':'Techno',artist:'private'}));
  const result=tasteVector(history);assert.deepEqual(Object.keys(result),MATCH_GENRES);
  assert.equal(Object.values(result).reduce((a,b)=>a+b),20);assert.equal(result.pop,12);
  assert.equal(matchPercent(result,result),100);assert.equal(tasteVector(history.slice(0,7)),null);
  assert.equal(matchPercent(result,{...result,pop:-1}),null);assert.ok(!JSON.stringify(result).includes('private'));
});
test('weekly vote resets Monday in Krasnoyarsk and rounds results to 100%',()=>{
  const before=weekAt(Date.parse('2027-01-03T16:59:59Z')),after=weekAt(Date.parse('2027-01-03T17:00:00Z'));
  assert.equal(before.id,'2026-12-28');assert.equal(after.id,'2027-01-04');assert.equal(before.end,after.start);
  assert.deepEqual(votePercent([1,1,1]),[34,33,33]);assert.deepEqual(votePercent([0,0,0]),[0,0,0]);
});
