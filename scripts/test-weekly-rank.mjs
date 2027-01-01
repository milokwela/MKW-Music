import {test} from 'node:test';
import assert from 'node:assert/strict';
import {weeklyCycle,RANK_EPOCH,WEEK_MS,rankMetadata,eligibleRanking,rankTrackKey,votePercent} from '../src/js/weekly-core.js';
test('alternate Krasnoyarsk Mondays without timezone or DST drift',()=>{
  const jan4=Date.parse('2027-01-04T00:00:00+07:00');
  assert.equal(jan4,RANK_EPOCH+WEEK_MS);
  assert.equal(weeklyCycle(jan4-1).phase,'collect');
  assert.equal(weeklyCycle(jan4).phase,'vote');
  assert.equal(weeklyCycle(jan4+WEEK_MS-1).phase,'vote');
  assert.equal(weeklyCycle(jan4+WEEK_MS).phase,'collect');
  assert.equal(weeklyCycle(jan4+2*WEEK_MS).phase,'vote');
  assert.notEqual(weeklyCycle(jan4).key,weeklyCycle(jan4+2*WEEK_MS).key);
  assert.equal(weeklyCycle(RANK_EPOCH-1),null);
});
test('only public catalog IDs, bounded metadata, deterministic top five',()=>{
  for(const id of ['device:x','off:x','user/x','yt_invalid',''])assert.equal(rankTrackKey(id),'');
  for(const id of ['123','dz123','yt_12345abcdef'])assert.equal(rankTrackKey(id),id);
  assert.equal(rankMetadata({id:'device:x',title:'Private',artist:'Fixture'}),null);
  const a=rankMetadata({id:'1',title:'x'.repeat(150),artist:'Fixture',history:['private']});
  assert.equal(a.title.length,120);assert.deepEqual(Object.keys(a),['id','title','artist']);
  const rows=[1,2,3,4,5,6,7].map((id)=>({id:String(id),title:'Fixture '+id,artist:'Test',n:id<=3?10:4,votes:0}));
  rows.push({id:'off:x',title:'Private',artist:'Test',n:100,votes:0});
  assert.deepEqual(eligibleRanking(rows).map(x=>x.id),['3','2','1','7','6']);
  assert.equal(votePercent([1,1,1,0,0]).reduce((a,b)=>a+b,0),100);
});
