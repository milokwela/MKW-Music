// Integration regression: run the real player module with fake media and
// deterministic source resolution. Never opens a network/media URL.
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

test('Android switches A → B → C → A without reloading A and warms Wave queue',async t=>{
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
  const urls=new Map(), searches=[], logged=[];
  let delayed, delayedId;
  const search = async t => {
    searches.push(t.id);
    if (t.id === 'pending') return new Promise(resolve => { delayedId=resolve; });
    return t.ytId;
  };
  const resolved=async id=>{lookups.push(id);
    if (id === 'sc:missing') return null;
    if (id === 'sc:delayed') return new Promise(resolve=>{delayed=resolve;});
    const u=['https://example.invalid/'+id];urls.set(id,u);return u;};
  let iframe, streams=true;
  class VideoMock {
    constructor(target,{events}) { this.events=events;iframe=this;queueMicrotask(()=>events.onReady({target:this})); }
    getVideoData(){return {video_id:this.id};}
    getCurrentTime(){return 0;}
    getDuration(){return 100;}
    loadVideoById(id){this.id=id;}
    playVideo(){this.state(1);}
    pauseVideo(){this.state(2);}
    stopVideo(){}
    state(data){this.events.onStateChange({data,target:this});}
  }
  globalThis.__playerFake={
    publishedRecording:t=>t.id==='owner'?'https://example.invalid/public':t.id==='owner-bad'?'https://example.invalid/short':null,
    audiusStreamUrl:()=>'',offlineSrc:()=>null,findYouTubeId:search,peekYouTubeId:t=>t.ytId,
    loadYouTubeApi:async()=>({Player:VideoMock}),youtubeEnabled:()=>true,recordActivityListening:()=>{},recordActivityPlay:()=>{},
    logPlay:t=>logged.push(t.id),addListened:()=>{},addTrackListened:()=>{},state:{likes:[],uid:'unit',history:[]},artUrl:()=>'',prefetchTrackLimit:()=>3,canPrefetchSpare:()=>false,sparePrefetchLimit:()=>0,
    isAndroidApp:()=>true,networkProfile:()=>'wifi+vpn',playbackProfile:()=>({deferPrefetch:0}),proxify:x=>x,
    resolveStream:resolved,peekStream:id=>urls.get(id)||null,dropStream:()=>{},streamsOn:()=>streams,markWrong:()=>[],streamInfo:()=>null
  };
  const pure=new Set(['device-files.js','youtube-quota.js','queue.js','activity-period.js','playback-clock.js','lyrics-clock.js','media-pool.js','media-valid.js']);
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
    const missing={id:'missing',title:'No result',artist:'unit',duration:120,previewUrl:'https://example.invalid/sample'};
    const n=logged.length;
    player.playTracks([missing]);
    await delay(10);
    assert.equal(player.st.loading,false);
    assert.equal(player.st.canPreview,true);
    assert.equal(player.st.playing,false);
    assert.equal(player.playbackStatus().ok,false);
    assert.ok(!plays.includes(missing.previewUrl),'full song cannot turn into a sample on its own');
    player.playExcerpt();
    await delay(10);
    assert.equal(player.st.full,false);
    assert.equal(plays.at(-1),missing.previewUrl);
    assert.equal(logged.length,n,'failed starts and excerpts are not counted');
    const sample=mediaEls.find(e=>e.src===missing.previewUrl);
    sample.ended=true;sample.dispatchEvent(new Event('ended'));
    assert.equal(player.st.mode,null);
    assert.equal(player.st.canPreview,true);

    player.playTracks([{...missing,id:'pending'}]);await delay(5);
    assert.equal(player.st.loading,true);
    player.pause();
    delayedId('ppppppppppp');
    await delay(5);
    assert.equal(player.st.playing,false);
    assert.equal(player.st.loading,false);
    assert.ok(!lookups.includes('ppppppppppp'),'no resolution after pause');
    player.playTracks([{...missing,id:'delayed'}]);await delay(5);
    const before=searches.length;
    player.playTracks([tracks[0],missing]);await delay(5);
    delayed(['https://example.invalid/stale']);await delay(15);
    assert.equal(searches.length,before,'unknown next song spends no search quota');
    assert.equal(player.queue.current.id,'a');
    assert.ok(!plays.includes('https://example.invalid/stale'));
    assert.equal(player.playbackStatus().ok,true);
    player.pause();await delay(5);
    assert.equal(player.st.playing,false);assert.equal(player.st.loading,false);
    player.toggle();await delay(5);
    assert.equal(player.st.playing,true);
    const count=logged.length;
    player.toggle();await delay(5);player.toggle();await delay(5);
    assert.equal(logged.length,count,'resume does not log twice');
    __playerFake.state.history=[{...missing,id:'same',ytId:tracks[1].ytId,playedAt:Date.now()}];
    player.playTracks([{...missing,id:'same'}]);await delay(5);
    assert.ok(!searches.includes('same'),'same account history bypasses repeated searches');
    assert.equal(player.st.playing,true);
    const beforeOwner = lookups.length;
    player.playTracks([{...missing,id:'owner'}]);
    await delay(10);
    assert.equal(plays.at(-1),'https://example.invalid/public');
    assert.equal(player.playbackStatus().source,'Запись MKW');
    assert.ok(!searches.includes('owner'));
    assert.equal(lookups.length,beforeOwner);
    player.playTracks([{...tracks[1],id:'owner-bad'}]);
    await delay(10);
    assert.equal(player.st.playing,true);
    assert.equal(plays.at(-1),'https://example.invalid/'+tracks[1].ytId,'invalid recording falls back to known source');
    streams=false;
    const hits=logged.length;
    const asVideo={...tracks[2],id:'video',previewUrl:missing.previewUrl};
    player.playTracks([asVideo]);await delay(5);
    assert.equal(player.st.mode,'yt');
    assert.equal(logged.length,hits,'loading the iframe is not a play');
    iframe.state(1);
    assert.equal(logged.length,hits+1);
    assert.equal(player.st.playing,true);
    player.pause();
    iframe.state(1);
    assert.equal(player.st.playing,false,'a late iframe event must respect pause');
    player.toggle();
    assert.equal(player.st.playing,true);
    assert.equal(logged.length,hits+1);
    iframe.events.onError({target:iframe,data:150});
    assert.equal(player.st.playing,false);
    assert.equal(player.st.full,false);
    assert.equal(player.st.canPreview,true);
    assert.match(player.playbackStatus().reason,/запретил/);
    iframe.state(1);
    assert.equal(player.st.playing,false,'late player state after failure is ignored');
    player.stop();
    streams=true;
    const active=()=>mediaEls.find(el=>!el.paused);
    async function interrupt() {
      player.playTracks([tracks[0],tracks[1]]);
      await delay(5);
      player.seek(42);
      const el=active();
      el.readyState=2;
      // Expire only the buffering watchdog. Keep the real queue timers intact.
      const original=globalThis.setTimeout;
      let expire;
      globalThis.setTimeout=(fn,ms,...args)=>{
        if(ms===10000)expire=fn;
        return original(fn,ms,...args);
      };
      try { el.dispatchEvent(new Event('waiting')); }
      finally { globalThis.setTimeout=original; }
      assert.equal(player.st.loading,true);
      expire();
      assert.equal(player.st.loading,false);
      assert.equal(player.st.playing,false);
      el.readyState=4;
    }
    await t.test('manual retry after a network stall keeps position and does not add a second play',async()=>{
      await interrupt();
      const n=logged.length;
      player.toggle(); await delay(5);
      assert.equal(active().currentTime,42);
      assert.equal(player.st.time,42);
      assert.equal(logged.length,n);
      player.next(); await delay(5);
      assert.equal(active().currentTime,0);
      assert.equal(player.queue.current.id,'b');
    });
    await t.test('late ended and playing events after pause do not advance the queue or restart sound',async()=>{
      player.playTracks(tracks); await delay(5);
      const el=active();
      player.pause();
      el.paused=false;
      el.dispatchEvent(new Event('playing'));
      assert.equal(el.paused,true);
      el.ended=true;
      el.dispatchEvent(new Event('ended'));
      el.ended=false;
      assert.equal(player.queue.current.id,'a');
      assert.equal(player.st.playing,false);
    });

    await t.test('500 rapid queue changes, seeks and pauses',async()=>{
      player.stop();
      player.playTracks(tracks);
      const tick=()=>new Promise(resolve=>setImmediate(resolve));
      await tick();
      for(let i=0;i<500;i++){
        player.jumpTo([1,2,0,3,1][i%5]);
        if(i%4===0){
          player.pause();
          await tick();
          assert.equal(mediaEls.filter(el=>!el.paused).length,0);
          player.toggle();
        }
        player.seek(i%74);
        await tick();
        assert.equal(mediaEls.filter(el=>!el.paused).length,1);
        assert.equal(active().currentTime,i%74);
        assert.equal(active().src,'https://example.invalid/'+player.queue.current.ytId);
      }
    });
    await t.test('expired network watchdog, pause, recovery and subsequent switch repeated 50 times',async()=>{
      for(let i=0;i<50;i++){
        await interrupt();
        const n=logged.length;
        window.dispatchEvent(new Event('online'));
        player.toggle();
        await delay(1);
        assert.equal(active().currentTime,42);
        assert.equal(logged.length,n);
        player.pause();
        player.next(); await delay(1);
        assert.equal(player.queue.current.id,'b');
        assert.equal(active().currentTime,0);
        assert.equal(mediaEls.filter(el=>!el.paused).length,1);
      }
      await delay(1600);
      assert.equal(player.queue.current.id,'b');
      assert.equal(active().currentTime,0);
      assert.equal(mediaEls.filter(el=>!el.paused).length,1);
    });
    await t.test('a duration discovered after metadata cannot silently turn a full song into a preview',async()=>{
      const bad={...tracks[2],id:'late-short'};
      urls.set(bad.ytId,['https://example.invalid/length-unknown','https://example.invalid/replacement']);
      player.playTracks([bad]); await delay(5);
      const el=active();
      el.duration=30;
      el.dispatchEvent(new Event('durationchange'));
      await delay(5);
      assert.equal(el.paused,true);
      assert.equal(active().src,'https://example.invalid/replacement');
      assert.equal(player.st.duration,100);
      assert.equal(player.st.full,true);
    });
    player.stop();
  }finally{globalThis.setTimeout=timer;globalThis.setInterval=interval;}
});
