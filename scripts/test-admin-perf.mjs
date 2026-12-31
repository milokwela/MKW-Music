import test from 'node:test';
import assert from 'node:assert/strict';
import {activityDay,periodKeys,addInterval,mergeActivity,periodTotals} from '../src/js/activity-period.js';
import {frameMetrics} from '../src/js/frame-metrics.js';
import {aggregatePerf,deviceFindings,classifyError} from '../src/js/perf-insights.js';
import {originalVersion,originalCandidates,versionFactor} from '../src/js/lyrics-match.js';
test('split listening at Krasnoyarsk midnight and aggregate selected period',()=>{
 const now=Date.parse('2026-12-31T17:00:10Z'),days={};addInterval(days,'listened',30,now);
 assert.equal(activityDay(now),'2027-01-01');assert.equal(days['2027-01-01'].listened,10);assert.equal(days['2026-12-31'].listened,20);
 days['2027-01-01'].plays=2;days['2026-12-31'].plays=1;
 const all=mergeActivity({'2026-12-25':{at:1},'2026-12-30':{at:5,active:199}},days,periodKeys(7,now));
 assert.equal(all['2026-12-25'],undefined);
 assert.equal(periodTotals(all,periodKeys(7,now)).listened,30);
 assert.equal(periodTotals(all,['2026-12-31']).plays,1);
 assert.equal(periodTotals(all,['2026-12-30']).measuredDays,0);
 assert.equal(periodTotals(all,['2027-01-01']).activeDays,0);
});
test('merges new counters with legacy time and concurrent data',()=>{
 const k='2027-01-01',r=mergeActivity({[k]:{at:4,active:30,listened:15,plays:2}},{[k]:{at:2,active:5,listened:9,plays:1}},[k]);
 assert.deepEqual(r[k],{at:4,active:35,listened:24,plays:3});
});
test('frame samples detect both fast smooth cadence and severe jank',()=>{
 assert.equal(frameMetrics(Array(84).fill(8.33),699.72).bad,false);
 assert.equal(frameMetrics(Array(42).fill(16.67),700.14).bad,false);
 assert.equal(frameMetrics(Array(5).fill(140),700).bad,true);
 assert.equal(frameMetrics([...Array(20).fill(8),...Array(12).fill(45)],700).bad,true);
 assert.equal(frameMetrics([],0),null);
});
test('statistics weight frame duration by sample count and flag insufficient data',()=>{
 const [m]=aggregatePerf([{id:'d_1',dev:{model:'Synthetic'},pr:1,bad:1,med:100},{id:'e_1',dev:{model:'Synthetic'},pr:9,bad:0,med:10}]);
 assert.equal(m.med/m.medN,19);assert.equal(m.ids.size,1);
 assert.match(deviceFindings({...m,pr:1})[0],/Мало замеров/);
 assert.match(classifyError('TypeError: classList'),/Интерфейс/);
});
test('speed variant can offer different artist but rejects unrelated titles',()=>{
 const v=originalVersion('Synthetic Song (SUPER SPED UP)');
 const list=originalCandidates([
 {trackName:'Synthetic Song',artistName:'Original',duration:200,syncedLyrics:'test'},
 {trackName:'Synthetic Song',artistName:'Remixer',duration:180,syncedLyrics:'test'},
 {trackName:'Other',artistName:'Remixer',duration:180,syncedLyrics:'test'}],v,100,{artist:'Remixer'});
 assert.equal(list.length,2);assert.equal(list[0].sameArtist,true);assert.equal(list[1].sameArtist,false);
 assert.equal(versionFactor({slow:true},200,100),2);
});
import {createListeningMeter} from '../src/js/activity-period.js';
test('listening time excludes stalls, seeks, pauses and counts playback rate correctly',()=>{
 const m=createListeningMeter(),s={key:'track',playing:true,rate:2,position:0,now:0};
 assert.equal(m.sample(s),0);assert.equal(m.sample({...s,position:2,now:1000}),1);
 assert.equal(m.sample({...s,position:2,now:1500}),0);
 assert.equal(m.sample({...s,position:30,now:2000}),0);
 assert.equal(m.sample({...s,position:31,now:2500}),.5);
 assert.equal(m.sample({...s,playing:false,position:31,now:3000}),0);
 assert.equal(m.sample({...s,position:32,now:10000}),0);
});
