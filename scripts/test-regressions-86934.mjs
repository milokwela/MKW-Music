import test from 'node:test';
import assert from 'node:assert/strict';
import {validRecordingDuration,isRecordingElement} from '../src/js/media-valid.js';
import {readLibrarySnapshot,writeLibrarySnapshot,clearLibrarySnapshot} from '../src/js/library-cache.js';
import {parseEnhancedLrc} from '../src/js/lyrics-timing.js';
import {checkConnectivity,probeEndpoint} from '../src/js/network-check.js';

test('a silent one-second clip cannot replace a 104-second recording',()=>{
  assert.equal(validRecordingDuration(1,104),false);
  assert.equal(validRecordingDuration(104,104),true);
  assert.equal(validRecordingDuration(NaN,104),true);
  const el={src:'https://example.invalid/recording',loop:false};
  const bind={el,key:'track',url:el.src};
  assert.equal(isRecordingElement(bind,el,'track'),true);
  assert.equal(isRecordingElement(bind,el,'old'),false);
  el.loop=true;assert.equal(isRecordingElement(bind,el,'track'),false);
  el.loop=false;el.src='blob:unrelated';assert.equal(isRecordingElement(bind,el,'track'),false);
});
test('library snapshots are separated per account, keep other fields and can be cleared',()=>{
  const map=new Map(),storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  writeLibrarySnapshot(storage,'a',{likes:[{id:'a'}]},1000);
  writeLibrarySnapshot(storage,'a',{history:[{id:'b'}]},1100);
  assert.deepEqual(readLibrarySnapshot(storage,'a',1200),{likes:[{id:'a'}],history:[{id:'b'}]});
  assert.deepEqual(readLibrarySnapshot(storage,'b',1200),{});
  clearLibrarySnapshot(storage,'a');assert.deepEqual(readLibrarySnapshot(storage,'a',1200),{});
});
test('enhanced LRC only uses actual word timestamps, preserves repeats',()=>{
  const result=parseEnhancedLrc('[00:10.00]<00:10.00>test <00:10.50>phrase<00:11.00>\n[00:20.00]test phrase\n[00:25.00]test phrase');
  assert.equal(result.length,3);
  assert.equal(result[0].words.length,2);
  assert.equal(result[0].words[0].d,.5);
  assert.equal(result[1].words?.length||0,0);
});
test('network check has separate website, catalog and server results and bounded timeout',async()=>{
  const calls=[];
  const results=await checkConnectivity('https://example.invalid',async url=>{
    calls.push(url);return {json:async()=>({v:'test',ok:true}),ok:!url.includes('itunes'),status:url.includes('itunes')?503:200};
  });
  assert.equal(results.length,3);assert.equal(results[0].ok,true);assert.equal(results[1].ok,false);assert.equal(results[1].status,503);
  assert.ok(calls.every(u=>!u.includes('/track/')&&!u.includes('/bg')));
  assert.equal((await probeEndpoint('slow','https://example.invalid',()=>new Promise(()=>{}),8)).ok,false);
});
