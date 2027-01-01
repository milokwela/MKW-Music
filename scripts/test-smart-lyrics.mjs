import test from 'node:test';
import assert from 'node:assert/strict';
import {rankLyrics,equivalentText,recordingKey} from '../src/js/lyrics-resolver.js';
import {originalVersion,originalCandidates,versionFactor} from '../src/js/lyrics-match.js';
import {estimatePlainLines,estimateWordTimes,scaleTimedLyrics} from '../src/js/lyrics-timing.js';
const t={id:'test1',title:'Common Title (SLOWED)',artist:'Artist A'};
test('known text remains available even when duration mismatch means timestamps are unsafe',()=>{
 const rows=[{trackName:t.title,artistName:t.artist,duration:92,syncedLyrics:'[00:01]Test phrase',source:'test'}];
 const [r]=rankLyrics(rows,t,104);assert.ok(r);assert.equal(r.exact,-1);assert.ok(r.identity>=0);
});
test('never offers a song by a random unrelated artist with the same title',()=>{
 const rows=[{trackName:'Common Title',artistName:'Artist B',plainLyrics:'Different text'},{trackName:'Common Title',artistName:'Artist A',plainLyrics:'Correct recording'}];
 assert.deepEqual(rankLyrics(rows,t,104),[]);
 assert.deepEqual(originalCandidates(rows,originalVersion(t.title),104,t).map(r=>r.artistName),['Artist A']);
});
test('real word timing and metadata wins over plain or incorrect-duration candidates',()=>{
 const rows=[{trackName:t.title,artistName:t.artist,plain:'Plain sample'},{trackName:t.title,artistName:t.artist,dur:104,wordSynced:'synthetic'},{trackName:t.title,artistName:'Artist B',duration:104,wordSynced:'wrong'}];
 const r=rankLyrics(rows,t,104);assert.equal(r[0].wordSynced,'synthetic');assert.equal(r.length,2);
});
test('text overlap requires several matching lines; unrelated plain text cannot replace exact variant',()=>{
 const a='A long sample sentence\nAnother example line\nThird original line';
 assert.equal(equivalentText(a,a),true);
 assert.equal(equivalentText(a,'A long sample sentence\nSomething else here\nNot the same text'),false);
 assert.equal(equivalentText('one line','one line'),false);
});
test('slowed and sped-up adaptation scales actual words and lines, never guessing a factor without duration',()=>{
 const base=[{t:10,words:[{t:10.5,d:.5,text:'sample'}]}];
 const slow=versionFactor({slow:true},120,100);assert.equal(slow,1.2);
 const [line]=scaleTimedLyrics(base,slow);assert.equal(line.t,12);assert.ok(Math.abs(line.words[0].t-12.6)<1e-9);
 assert.equal(versionFactor({slow:false},131,0),null);
});
test('plain beta preserves repeated lines and labels every line and word as estimated',()=>{
 const lines=estimatePlainLines('[Verse]\nFirst demo line\nSecond demo line\nFirst demo line',30,{intro:2,outro:2});
 assert.equal(lines.length,3);assert.equal(lines[0].text,lines[2].text);assert.equal(lines[0].t,2);
 assert.ok(lines.at(-1).t+lines.at(-1).d<=28.00001);
 for(const line of estimateWordTimes(lines,30))assert.ok(line.words.every(w=>w.estimated));
 assert.notEqual(recordingKey(t),recordingKey({...t,id:'other'}));
});
