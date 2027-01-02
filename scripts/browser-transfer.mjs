// Real export/import sheet and browser download, with synthetic metadata only.
// All requests are intercepted; no Firebase, real accounts, music or external APIs.
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const css=await readFile(new URL('../app.css',import.meta.url),'utf8');
const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN,args:['--no-sandbox']}:{channel:'chrome'});
const store=`export const state={uid:'fixture',likes:[{id:'one',title:'Song, One',artist:'Test Artist',album:'Test Album'}],playlists:[{pid:'a',name:'Night Mix',tracks:[{id:'two',title:'Another Song',artist:'Test Artist'}]},{pid:'b',name:'Empty List',tracks:[]}],ready:{likes:true,playlists:true},fresh:{likes:true,playlists:true},errors:{},history:[]};
export function getPlaylist(pid){return state.playlists.find(p=>p.pid===pid)};
const callbacks=new Set();export function onStore(f){callbacks.add(f);return()=>callbacks.delete(f)};export function emit(k){for(const f of callbacks)f(k)}`;
const fixture=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><section id="view-library"><div id="lib-tabs"><button data-tab="likes">Лайки<span data-cnt="likes"></span></button><button data-tab="playlists">Плейлисты<span data-cnt="playlists"></span></button><button data-tab="history">История</button></div><div id="lib-content"></div></section><button id="imp">Import</button><button id="exp">Export</button><div id="toast"></div><div id="sheet-overlay"></div><div id="sheet"></div><script type="module">
import {openImport} from '/src/js/import.js';import {openExport} from '/src/js/export.js';import {state,emit} from '/src/js/store.js';import {initLibrary,render} from '/src/js/library.js';
initLibrary();render();
document.querySelector('#imp').addEventListener('click',openImport);document.querySelector('#exp').addEventListener('click',()=>openExport());
window.__transferFixture={state,emit}; Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.__copied=value;}}});
</script>`;
const modules=new Set(['import.js','import-format.js','export.js','library-export.js','icons2.js','ui.js','i18n.js','library.js']);
try{
 const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block',viewport:{width:412,height:800}});
 await context.route('**/*',async r=>{
   const u=new URL(r.request().url()),path=u.pathname,file=path.split('/').at(-1);
   if(u.hostname!=='mkwmusic.ru')return r.abort();
   if(path==='/transfer-test')return r.fulfill({contentType:'text/html',body:fixture});
   if(path==='/app.css')return r.fulfill({contentType:'text/css',body:css});
   if(path.startsWith('/src/js/')){
     const stubs={'store.js':store,'utils.js':'export const artUrl=x=>x, plural=(n,a,b,c)=>c, tracksWord=n=>n+" треков", timeAgo=x=>"сейчас";',
       'device-files.js':'export const deviceTracks=async()=>[];',
       'player.js':'export const queue={}, playTracks=()=>{}, toggleShuffle=()=>{};',
       'menu.js':'export const openTrackMenu=()=>{};',
       'shared.js':'export const sharedList=()=>[], onShared=()=>{}, watchShared=()=>{};',
       'sharedui.js':'export const openSharedSheet=()=>{};',
       'offui.js':'export const offlineCard=()=>null;',
       'offline.js':'export const offlineSupported=()=>false, downloadedTracks=()=>[];','catalog.js':'export const searchTracks=async()=>[];','reco.js':'export const dz=async()=>({data:[]});'};
     if(Object.hasOwn(stubs,file))return r.fulfill({contentType:'text/javascript',body:stubs[file]});
     if(modules.has(file))return r.fulfill({contentType:'text/javascript',body:await readFile(new URL('../src/js/'+file,import.meta.url),'utf8')});
   }
   if(/\.(webp|png)$/.test(path))return r.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jC2YAAAAASUVORK5CYII=','base64')});
   return r.abort();
 });
 const p=await context.newPage(), errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 await p.goto('https://mkwmusic.ru/transfer-test');
 await p.waitForFunction(()=>!!window.__transferFixture);
 const tabs=p.locator('#lib-tabs'), actions=p.locator('#lib-content .lib-transfer');
 assert.equal(await actions.count(),0,'No transfer cards in likes');
 await tabs.locator('[data-tab=playlists]').click();
 assert.equal(await actions.count(),1);
 assert.equal(await actions.locator('button').count(),2);
 await actions.locator('button.in').click();
 assert.equal(await p.locator('.imp-arrival-art img').getAttribute('src'),'assets/appicon-launcher.webp');
 await p.keyboard.press('Escape');
 await actions.locator('button.out').click();
 assert.equal(await p.locator('.exp-hero-logo img').getAttribute('src'),'assets/appicon-launcher.webp');
 assert.equal(await p.locator('.exp-collection').count(),3,'Likes still available from Playlists');
 assert.equal(await p.locator('.exp-collection input:checked').count(),2);
 await p.keyboard.press('Escape');
 await p.locator('#lib-content .pl-card').first().click();
 assert.equal(await actions.count(),0,'No duplicate toolbar inside individual playlist');
 // The synthetic page omits the full app shell; invoke the menu handler
 // directly here rather than clicking through a still-animating sheet.
 await p.locator('#lib-content .pl-head button[aria-label="Ещё"]').evaluate(b=>b.click());
 const item=p.locator('#sheet.open .sheet-item').first();
 assert.match(await item.textContent(),/Экспорт плейлиста|Export playlist/);
 await item.evaluate(b=>b.click());
 assert.equal(await p.locator('.exp-collection input:checked').count(),1);
 await p.keyboard.press('Escape');
 await tabs.locator('[data-tab=history]').click();
 assert.equal(await actions.count(),0,'No transfer cards in history');
 await tabs.locator('[data-tab=likes]').click();
 assert.equal(await actions.count(),0,'No transfer cards on returning to likes');
 await p.evaluate(()=>{window.__transferFixture.state.likes=[];window.__transferFixture.emit('likes')});
 assert.equal(await actions.count(),0,'No transfer cards in empty likes');
 await p.evaluate(()=>{window.__transferFixture.state.likes=[{id:'one',title:'Song, One',artist:'Test Artist',album:'Test Album'}];window.__transferFixture.emit('likes')});

 for(const width of [320,412,1280]){
   await p.setViewportSize({width,height:800});
   await p.locator('#imp').click();
   assert.equal(await p.locator('.imp-service').count(),7);
   assert.equal(await p.locator('.imp-service-logo').first().evaluate(e=>getComputedStyle(e).animationName),'mkw-service-drop');
   await p.locator('.imp-service').first().click();
   assert.ok(await p.locator('.imp-area').isVisible());
   await p.keyboard.press('Escape');
   await p.locator('#exp').click();
   assert.equal(await p.locator('.exp-collection input:checked').count(),1);
   assert.equal(await p.locator('.exp-collection').count(),3);
   assert.ok(await p.locator('.exp-save').isEnabled());
   const dims=await p.evaluate(()=>({w:innerWidth,doc:document.documentElement.scrollWidth,card:document.querySelector('.mkw-export').getBoundingClientRect().width,form:document.querySelector('.exp-formats').getBoundingClientRect().width}));
   assert.ok(dims.doc<=width+1&&dims.card<=width+1&&dims.form<=dims.card+1,JSON.stringify(dims));
   await p.keyboard.press('Escape');
 }
 await p.emulateMedia({reducedMotion:'reduce'});
 await p.locator('#imp').click();
 assert.equal(await p.locator('.imp-service-logo').first().evaluate(e=>getComputedStyle(e).animationName),'none');
 await p.keyboard.press('Escape');
 await p.locator('#exp').click();
 await p.getByRole('button',{name:'Выбрать все'}).click();
 assert.equal(await p.locator('.exp-collection input:checked').count(),3);
 const downloadPromise=p.waitForEvent('download');
 await p.getByRole('button',{name:'Сохранить файл'}).click();
 const dl=await downloadPromise;
 assert.match(dl.suggestedFilename(),/^MKW-library-.*\.csv$/);
 const data=await readFile(await dl.path(),'utf8');assert.ok(data.includes('Song, One')&&data.includes('Night Mix'));
 await p.getByRole('button',{name:'Копировать названия'}).click();
 assert.ok((await p.evaluate(()=>window.__copied)).includes('Another Song'));
 await p.getByRole('button',{name:/JSON/}).click();
 // Test the Android bridge contract without a real account or file picker.
 await p.evaluate(()=>window.MKWNative={saveLibraryExport(name,data,id){window.__nativeFile={name,data,id};setTimeout(()=>window.dispatchEvent(new CustomEvent('mkw-library-export',{detail:{id,status:'ok'}})),50)}});
 await p.getByRole('button',{name:'Сохранить файл'}).click();
 await p.getByText('Файл сохранён',{exact:true}).waitFor();
 const json=await p.evaluate(()=>JSON.parse(window.__nativeFile.data));
 assert.equal(json.collections.length,3);assert.deepEqual(json.collections[2].tracks,[]);
 const priorId=await p.evaluate(()=>window.__nativeFile.id);
 await p.evaluate(()=>{window.__transferFixture.state.uid='other';window.__transferFixture.emit('likes')});
 // A sheet left behind after logout must not export the previous account.
 await p.getByRole('button',{name:'Сохранить файл'}).click();
 assert.equal(await p.evaluate(()=>window.__nativeFile.id),priorId);
 assert.deepEqual(errors,[]);
 console.log('MKW Transfer: playlist-only actions, current flower icon, 320/412/1280px, service arrival, reduced motion, CSV download, clipboard, Android bridge ✓');
 await context.close();
}finally{await browser.close();}
