// Integration regression: run the real player module with fake media and
// deterministic source resolution. Never opens a network/media URL.
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

test('Android switches A → B → C → A without reloading A and warms Wave queue',async()=>{
  const source=await readFile(new URL('../src/js/player.js',import.meta.url),'utf8');
  const queueSource=await readFile(new URL('../src/js/queue.js',import.meta.url),'utf8');
  const queueModule='data:text/javascript;base64,'+Buffer.from(queueSource.replace("import { shuffled } from './utils.js';","const shuffled=a=>a.slice();")).toString('base64');
  const mediaEls=[];const plays=[];const lookups=[];
  class AudioMock extends EventTarget{
    constructor(){super();this.style={};this.paused=true;this.readyState=0;this.currentTime=0;this.duration=100;this.error=null;this.loads=0;this._src='';this.buffered={length:0};}
    set src(url){this._src=url;this.loads++;this.duration=url.endsWith('/short')?1:100;this.readyState=4;this.buffered={length:1,start:()=>0,end:()=>100};}
    get src(){return this._src;}
    getAttribute(k){return k==='src'?this.src:null;}
    removeAttribute(k){if(k==='src')this._src='';}
    load(){}
    remove(){}
    pause(){if(!this.paused){this.paused=true;queueMicrotask(()=>this.dispatchEvent(new Event('pause')));}}
    play(){this.paused=false;plays.push(this._src);queueMicrotask(()=>this.dispatchEvent(new Event('playing')));return Promise.resolve();}
  }
  const base=new AudioMock();
  const events=new EventTarget();const local=new Map();
  const globals={window:new EventTarget(),document:Object.assign(events,{
    hidden:false,body:{appendChild(){}},documentElement:{classList:{contains:()=>false}},
    getElementById:()=>base,createElement:()=>{const e=new AudioMock();mediaEls.push(e);return e;}
  }),location:{hostname:'mkwmusic.ru'},localStorage:{getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)},navigator:{userAgent:'MKWApp/2.3.4'},Audio:AudioMock};
  for(const [k,v] of Object.entries(globals))Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true});
  const timer=globalThis.setTimeout,interval=globalThis.setInterval;
  globalThis.setTimeout=(...a)=>{const t=timer(...a);t.unref();return t;};
  globalThis.setInterval=(...a)=>{const t=interval(...a);t.unref();return t;};
  const urls=new Map();
  const resolved=async id=>{lookups.push(id);const u=['https://example.invalid/'+id];urls.set(id,u);return u;};
  globalThis.__playerFake={
    audiusStreamUrl:()=>'',offlineSrc:()=>null,findYouTubeId:async t=>t.ytId,peekYouTubeId:t=>t.ytId,
    loadYouTubeApi:()=>new Promise(()=>{}),youtubeEnabled:()=>true,recordActivityListening:()=>{},recordActivityPlay:()=>{},
    logPlay:()=>{},addListened:()=>{},state:{likes:[]},artUrl:()=>'',prefetchTrackLimit:()=>3,canPrefetchSpare:()=>false,sparePrefetchLimit:()=>0,
    isAndroidApp:()=>true,networkProfile:()=>'wifi+vpn',playbackProfile:()=>({deferPrefetch:0}),proxify:x=>x,
    resolveStream:resolved,peekStream:id=>urls.get(id)||null,dropStream:()=>{},streamsOn:()=>true,markWrong:()=>[],streamInfo:()=>null
  };
  const pure=new Set(['queue.js','activity-period.js','playback-clock.js','lyrics-clock.js','media-pool.js','media-valid.js']);
  const module=source.replace(/import\s+\{([^}]+)\}\s+from '\.\/([^']+)';/g,(_,names,file)=>{
    if(pure.has(file))return 'import {'+names+'} from '+JSON.stringify(file==='queue.js'?queueModule:new URL('../src/js/'+file,import.meta.url).href)+';';
    return 'const {'+names.replace(/\s+as\s+/g,':')+'}=globalThis.__playerFake;';
  });
  try{
    const player=await import('data:text/javascript;base64,'+Buffer.from(module).toString('base64'));
    const tracks=['a','b','c','d'].map(c=>({id:c,title:c,artist:'test',duration:100,ytId:c.repeat(11),wave:true}));
    for(const t of tracks)urls.set(t.ytId,['https://example.invalid/'+t.ytId]);
    player.playTracks(tracks,0);await delay(25);
    assert.equal(player.st.playing,true);
    const a=mediaEls.find(e=>e.src.endsWith('a'.repeat(11)));
    assert.ok(a);assert.equal(mediaEls.filter(e=>e.src).length,4,'current plus three future');
    player.jumpTo(1);await delay(5);player.jumpTo(2);await delay(5);player.jumpTo(0);await delay(5);
    assert.equal(player.queue.current.id,'a');assert.equal(player.st.playing,true);
    assert.equal(a.loads,1,'previous source was not loaded again');
    assert.equal(mediaEls.filter(e=>!e.paused).length,1,'only the selected session is audible');
    assert.equal(lookups.length,0,'cached and buffered sources need no new lookup');
    assert.equal(plays.at(-1),a.src);
    const bad={id:'e',title:'e',artist:'test',duration:100,ytId:'eeeeeeeeeee'};
    urls.set(bad.ytId,['https://example.invalid/short','https://example.invalid/full']);
    player.playTracks([bad],0);await delay(10);
    assert.equal(player.st.duration,100,'one-second clip cannot corrupt duration');
    assert.equal(player.st.playing,true);assert.equal(plays.at(-1),'https://example.invalid/full');
    assert.ok(!plays.includes('https://example.invalid/short'),'bad clip never played');
    player.stop();
  }finally{globalThis.setTimeout=timer;globalThis.setInterval=interval;}
});
