import test from 'node:test';
import assert from 'node:assert/strict';
import { createLyricsClock } from '../src/js/lyrics-clock.js';
import { lyricMatch } from '../src/js/lyrics-match.js';
import { classifyNetwork, playbackProfile } from '../src/js/android-network.js';
const track={title:'Winter Test (SPED UP)',artist:'Test Artist'};
test('rejects incorrect performer, original version, duration and unidentified sources',()=>{
 const good={trackName:track.title,artistName:track.artist,duration:100,wordSynced:'synthetic'};
 assert.ok(lyricMatch(good,track,100)>0);
 for(const bad of [{...good,artistName:'Different Artist'},{...good,trackName:'Winter Test'},{...good,duration:116},{wordSynced:'synthetic',dur:100}])assert.equal(lyricMatch(bad,track,100),-1);
});
test('four network profiles are isolated; ambiguous VPN transport uses metering',()=>{
 for(const [n,key] of [[{wifi:true},'wifi'],[{mobile:true},'lte'],[{wifi:true,vpn:true},'wifi+vpn'],[{mobile:true,vpn:true},'lte+vpn'],[{wifi:true,mobile:true,vpn:true,metered:true},'lte+vpn']]) {
  assert.equal(classifyNetwork(n),key);assert.equal(playbackProfile(key).foregroundWait,0);
 }
 assert.equal(classifyNetwork({}, {effectiveType:'4g'}),'unknown');
 assert.ok(playbackProfile('lte+vpn').deferPrefetch>playbackProfile('wifi').deferPrefetch);
});
test('lyrics clock follows actual audio, even after pauses or jumps',()=>{
 let now=0;const clock=createLyricsClock({now:()=>now});const s={key:'a',time:10,playing:true,loading:false,rate:1,interpolate:false};
 assert.equal(clock.read(s),10);now+=5000;assert.equal(clock.read(s),10);s.time=11;assert.equal(clock.read(s),11);
 s.time=1; s.key='b';assert.equal(clock.read(s),1);
});
test('iframe lead is bounded, pauses freeze, seek and rate supported',()=>{
 let now=0; const clock=createLyricsClock({now:()=>now});const s={key:'a',time:1,playing:true,loading:false,rate:1,interpolate:true};
 assert.equal(clock.read(s),1);now+=80;assert.ok(clock.read(s)>1);
 now+=5000;assert.ok(clock.read(s)<=1.120001);
 s.time=1.08;assert.ok(clock.read(s)>=1.08);
 s.loading=true;assert.equal(clock.read(s),1.08);
 clock.reset(25);now+=10;assert.equal(clock.read(s),25);s.time=25;s.loading=false;assert.equal(clock.read(s),25);
 s.rate=2;now+=30;assert.ok(clock.read(s)>25);
});
