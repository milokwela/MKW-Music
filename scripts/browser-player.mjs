// Run with Node and playwright-core, with Chrome installed. All HTTP requests
// are intercepted in an isolated browser context. Media fixtures contain silence.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright-core');
const read = name => readFile(new URL('../src/js/' + name, import.meta.url), 'utf8');
const modules = new Set(['queue.js','activity-period.js','playback-clock.js','lyrics-clock.js',
  'media-pool.js','media-valid.js','device-files.js','youtube-quota.js','network-check.js']);
const player = (await read('player.js')).replace(
  /import\s+\{([^}]+)\}\s+from '\.\/([^']+)';/g,
  (line,names,file) => modules.has(file) ? line : 'const {' + names.replace(/\s+as\s+/g,':') + '} = window.adapter;'
);
function silence(sec) {
  const size=sec*8000*2, b=Buffer.alloc(44+size);
  b.write('RIFF'); b.writeUInt32LE(36+size,4); b.write('WAVEfmt ',8);
  b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(1,22);
  b.writeUInt32LE(8000,24); b.writeUInt32LE(16000,28); b.writeUInt16LE(2,32);
  b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(size,40);
  return b;
}
const browser = await chromium.launch({channel:'chrome', args:['--autoplay-policy=no-user-gesture-required']});
try {
  const context = await browser.newContext({serviceWorkers:'block'});
  const page = await context.newPage();
  const problems=[];
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (m.type()==='log') console.log(m.text()); });
  await context.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url()), file=url.pathname.slice(1);
    if(url.origin!=='https://mkwmusic.ru'){problems.push('Unexpected request to '+url.origin);return route.abort();}
    if(!file) return route.fulfill({contentType:'text/html',body:'<!doctype html><audio id="preview-player"></audio>'});
    if(file==='player.js'||modules.has(file)){
      let body=file==='player.js'?player:await read(file);
      if(file==='queue.js')body=body.replace("import { shuffled } from './utils.js';","const shuffled=a=>a.slice();");
      return route.fulfill({contentType:'text/javascript',body});
    }
    if(/^(?:[a-d]|clip|mkw-check)\.wav$/.test(file)){
      const data=silence(file==='clip.wav'?30:file==='mkw-check.wav'?0.25:90);
      const headers={'Accept-Ranges':'bytes','Content-Type':'audio/wav'};
      const range=/^bytes=(\d+)-(\d*)$/.exec((await req.allHeaders()).range||'');
      if(!range)return route.fulfill({headers,body:data});
      const start=+range[1], end=range[2]?Math.min(+range[2],data.length-1):data.length-1;
      headers['Content-Range']='bytes '+start+'-'+end+'/'+data.length;
      return route.fulfill({status:206,headers,body:data.subarray(start,end+1)});
    }
    if(file!=='favicon.ico')problems.push('Unexpected path '+file);
    return route.fulfill({status:404});
  });
  await page.goto('https://mkwmusic.ru/');
  await page.evaluate(async()=>{
    function check(ok,msg){if(!ok)throw Error(msg);console.log('PASS '+msg);}
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const active=()=>[...document.querySelectorAll('audio')].filter(e=>!e.paused);
    const until=async fn=>{
      for(let i=0;i<120;i++){if(fn())return;await wait(40);}
      throw Error('Timed out waiting for '+fn+' '+JSON.stringify(p.st));
    };
    let queries=0;const logged=[];
    const tracks=['a','b','c'].map(id=>({id,artist:'Test',title:id,duration:90,ytId:id.repeat(11),wave:true}));
    window.adapter={
      publishedRecording:()=>null,offlineSrc:()=>null,findYouTubeId:async()=>{queries++;return null;},
      peekYouTubeId:t=>t.ytId,youtubeEnabled:()=>true,recordActivityListening:()=>{},recordActivityPlay:()=>{},
      logPlay:t=>logged.push(t.id),addListened:()=>{},addTrackListened:()=>{},state:{likes:[],uid:'test',history:[]},artUrl:()=>'',
      prefetchTrackLimit:()=>3,isAndroidApp:()=>true,networkProfile:()=>'wifi',playbackProfile:()=>({deferPrefetch:5}),
      resolveStream:async()=>null,peekStream:id=>/^[abc]{11}$/.test(id)?['/'+id[0]+'.wav']:
        id==='ddddddddddd'?['/clip.wav','/d.wav']:null,dropStream:()=>{},streamsOn:()=>true,streamInfo:()=>null
    };
    const p=await import('/player.js');
    const {probeAudio}=await import('/network-check.js');
    const {setDeviceFile,deviceFile}=await import('/device-files.js');
    p.setXfade(0);
    const playing=()=>p.st.playing&&!p.st.loading&&active().length===1;
    p.playTracks(tracks);await until(playing);
    const first=active()[0];
    await until(()=>document.querySelectorAll('audio[src]').length>=3);
    for(const idx of [1,2,0]){p.jumpTo(idx);await until(playing);await wait(50);}
    check(active()[0]===first&&active().length===1&&p.queue.current.id==='a','A → B → C → A, one active element');
    p.seek(42);await wait(120);p.pause();p.seek(12);await wait(420);
    check(!active().length&&Math.abs(p.getPlaybackTime()-12)<0.04,'pause and backward seek to 12 s');
    p.toggle();await until(playing);await until(()=>active()[0].currentTime>12);
    check(logged.length===4,'resume without a second history record');
    p.playTracks([{...tracks[0],id:'d',ytId:'ddddddddddd'}]);await until(playing);
    check(active()[0].src.endsWith('/d.wav')&&p.st.duration===90,'30 s clip rejected, 90 s source selected');
    check(queries===0,'no video searches');
    p.stop();
    const b=await (await fetch('/a.wav')).blob();
    await setDeviceFile('test',tracks[0],b);
    const found=await deviceFile('test',tracks[0]);
    check(found?.size===b.size,'IndexedDB file write and read');
    p.playTracks(tracks);await until(playing);
    check(active()[0].src.startsWith('blob:')&&p.st.vid==='device:a','local file takes priority');
    p.stop();
    await setDeviceFile('test',tracks[0],null);
    const result=await probeAudio();
    check(result.ok&&result.range,'silent 250 ms WAV, HTTP 206 and real decoder');
  });
  // Real CSS transitions on a synthetic phone-sized gesture fixture (no network or audio).
  const dragPage=await context.newPage();await dragPage.setViewportSize({width:390,height:780});
  const cssFiles=await Promise.all(['player.css','v33.css','v34.css','social-widgets.css'].map(name=>readFile(new URL('../src/css/'+name,import.meta.url),'utf8')));
  await dragPage.setContent('<style>'+cssFiles.join('\n')+'\n#mini-player{position:fixed;bottom:0;height:65px;width:100%;touch-action:none} #full-player{background:#24212a}.fp-inner{height:400px}.fp-top{height:64px}</style><div id="mini-player"></div><div id="full-player"><div class="fp-top"></div><div class="fp-inner"></div></div>');
  const raw=await read('playerui.js');
  const dragCode=raw.slice(raw.indexOf('let scrim = null;'),raw.indexOf('// Высота дока'));
  await dragPage.addScriptTag({content:`const $=q=>document.querySelector(q), h=(tag,attrs)=>{const el=document.createElement(tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);return el;};
    const renderTime=()=>{},dismissMini=()=>{};`+dragCode+'\ninitDrag();window.__open=openFull;window.__close=closeFull;'});
  await dragPage.evaluate(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const full=document.querySelector('#full-player'),mini=document.querySelector('#mini-player'),head=full.querySelector('.fp-top');
    const touch=(el,type,y)=>el.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:type==='touchend'||type==='touchcancel'?[]:[new Touch({identifier:1,target:el,clientX:150,clientY:y})]}));
    const check=(ok,msg)=>{if(!ok)throw Error(msg);console.log('PASS '+msg);};
    touch(mini,'touchstart',730);touch(mini,'touchmove',420);await wait(60);
    check(full.classList.contains('dragging')&&getComputedStyle(full).visibility==='visible','full player follows swipe');
    touch(mini,'touchend',420);await wait(80);
    check(full.classList.contains('settling')&&getComputedStyle(full).visibility==='visible','opening keeps compositor layer');
    await wait(500);check(full.classList.contains('open')&&!full.classList.contains('settling'),'swipe opens full player');
    touch(head,'touchstart',40);touch(head,'touchmove',360);await wait(40);touch(head,'touchcancel',360);
    await wait(550);check(full.classList.contains('open'),'cancelled down swipe stays open');
    touch(head,'touchstart',40);touch(head,'touchmove',360);await wait(40);touch(head,'touchend',360);await wait(80);
    check(full.classList.contains('settling')&&getComputedStyle(full).visibility==='visible','closing stays visible while moving');
    await wait(500);check(!full.classList.contains('open')&&getComputedStyle(full).visibility==='hidden','closed player finally hides');
  });
  await dragPage.close();
  assert.deepEqual(problems,[]);
} finally { await browser.close(); }
