// Browser check with mock microphone and no real audio or recognition network.
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const root=new URL('../',import.meta.url);
const css=await readFile(new URL('src/css/profile-atmosphere.css',root),'utf8');
const read=name=>readFile(new URL('src/js/'+name,root),'utf8');
const modules={};
for(const name of ['shazam.js','recognize-particles.js','ui.js','icons2.js'])modules[name]=await read(name);
modules['utils.js']='export const artUrl=()=>"";';
modules['shazam-config.js']='export const RECOGNIZE_URL="https://mkwmusic.ru/mock-recognize";';
const fixture=`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;background:#0d0b12;color:white;font:16px system-ui}#sheet{box-sizing:border-box;position:fixed;bottom:0;left:0;right:0;padding:14px;max-height:90vh;overflow:auto;background:#151315;border-radius:26px 26px 0 0;display:none}#sheet.open{display:block}.sheet-title{font-size:20px;margin:6px 6px 14px}.btn{padding:10px;border-radius:20px;border:0}.icon{width:24px;height:24px}<\/style>
<style>${css}<\/style><svg width="0" height="0"><defs><symbol id="i-mic" viewBox="0 0 24 24"><path fill="none" stroke="white" stroke-width="2" stroke-linecap="round" d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3M5 11v1a7 7 0 0 0 14 0v-1M12 19v3"/></symbol><symbol id="i-search" viewBox="0 0 24 24"><circle cx="10" cy="10" r="6" fill="none" stroke="white" stroke-width="2"/><path d="m15 15 6 6" stroke="white" stroke-width="2"/></symbol></defs></svg><button id="mic-btn">Распознать</button><div id="toast"></div><div id="sheet-overlay"></div><div id="sheet"></div>
<script>
window.draws=0;window.stopped=0;window.grant=null;
const realFetch=window.fetch;window.fetch=(url,options)=>String(url).endsWith('/mock-recognize')?new Promise((resolve,reject)=>{const signal=options.signal;if(signal.aborted)reject(new DOMException('Aborted','AbortError'));else signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true});}):realFetch(url,options);
const original=CanvasRenderingContext2D.prototype.clearRect;
CanvasRenderingContext2D.prototype.clearRect=function(...a){window.draws++;return original.apply(this,a)};
Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>new Promise(r=>window.grant=()=>r({getTracks:()=>[{stop(){window.stopped++}}]}))});
window.MediaRecorder=class {constructor(stream){this.state='inactive';this.mimeType='audio/webm'}start(){this.state='recording'}stop(){this.state='inactive';this.onstop?.()}};
</script><script type="module">import {initShazam} from '/shazam.js';initShazam(s=>window.found=s);window.ready=true;<\/script>`;
const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN,args:['--no-sandbox']}:{channel:'chrome'});
try{
  const c=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844},deviceScaleFactor:2});
  await c.route('**/*',async r=>{
    const url=new URL(r.request().url()),path=url.pathname.slice(1);
    if(url.hostname!=='mkwmusic.ru')return r.abort();
    if(path==='particle-test')return r.fulfill({contentType:'text/html',body:fixture});
    if(modules[path]!=null)return r.fulfill({contentType:'text/javascript',body:modules[path]});
    return r.abort();
  });
  const p=await c.newPage();const errors=[];p.on('pageerror',e=>errors.push(String(e)));
  await p.goto('https://mkwmusic.ru/particle-test');
  await p.waitForFunction(()=>window.ready);
  for(const width of [320,390,412]){
    await p.setViewportSize({width,height:844});
    await p.locator('#mic-btn').click();
    await p.waitForFunction(()=>document.querySelector('.recognize-particles')?.width>50);
    await p.evaluate(()=>{window.originalCanvas=document.querySelector('.recognize-particles');});
    const snapshot=()=>p.evaluate(()=>{const v=document.querySelector('.recognize-particles');return {image:v.toDataURL(),draws:window.draws,w:v.width,h:v.height,scroll:document.documentElement.scrollWidth};});
    const before=await snapshot();await p.waitForTimeout(380);const after=await snapshot();
    assert.notEqual(before.image,after.image,'idle particles must move');assert.ok(after.draws>before.draws);
    assert.ok(after.scroll<=width+1);assert.ok(after.w<=width*1.5);
    if(width===390&&process.env.MKW_PARTICLE_PREVIEW)await p.screenshot({path:process.env.MKW_PARTICLE_PREVIEW+'-idle.png'});
    await p.locator('.recognize-mic').click();
    assert.equal(await p.locator('.recognize-orbit').getAttribute('data-mode'),'permission');
    assert.equal(await p.evaluate(()=>window.originalCanvas===document.querySelector('.recognize-particles')),true,'reuse same canvas across the click');
    await p.waitForFunction(()=>window.grant!==null);
    await p.evaluate(()=>window.grant());await p.waitForFunction(()=>document.querySelector('.recognize-orbit')?.dataset.mode==='listen');
    await p.waitForTimeout(800);
    if(width===390&&process.env.MKW_PARTICLE_PREVIEW)await p.screenshot({path:process.env.MKW_PARTICLE_PREVIEW+'-listen.png'});
    await p.locator('.recognize-cancel').click();await p.waitForFunction(()=>!document.querySelector('#sheet').classList.contains('open'));
    const drawCount=await p.evaluate(()=>window.draws);await p.waitForTimeout(260);assert.equal(await p.evaluate(()=>window.draws),drawCount,'animation must stop on cancel');
    assert.ok(await p.evaluate(()=>window.stopped)>0,'microphone tracks released');
    await p.evaluate(()=>window.grant=null);
  }
  await p.locator('#mic-btn').click();
  await p.evaluate(()=>{window.originalCanvas=document.querySelector('.recognize-particles');const dt=new DataTransfer();dt.items.add(new File([new Uint8Array([0,1,2,3])],'mock.wav',{type:'audio/wav'}));document.querySelector('.recognize-upload').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));});
  await p.waitForFunction(()=>document.querySelector('.recognize-orbit')?.dataset.mode==='search');
  assert.equal(await p.evaluate(()=>window.originalCanvas===document.querySelector('.recognize-particles')),true,'file search reuses canvas');
  await p.locator('.recognize-cancel').click();
  // The idle window also stops on dismissal. A reduced-motion user sees a stable constellation.
  await p.locator('#mic-btn').click();await p.waitForTimeout(120);
  await p.keyboard.press('Escape');await p.waitForTimeout(60);let n=await p.evaluate(()=>window.draws);await p.waitForTimeout(250);assert.equal(await p.evaluate(()=>window.draws),n);
  await p.emulateMedia({reducedMotion:'reduce'});await p.locator('#mic-btn').click();await p.waitForTimeout(150);
  n=await p.evaluate(()=>window.draws);await p.waitForTimeout(250);assert.equal(await p.evaluate(()=>window.draws),n);
  assert.deepEqual(errors,[]);
  console.log('Recognition particles: 320/390/412px, same canvas, recording/cancel cleanup, reduced motion OK');
}finally{await browser.close();}
