import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {probeAudio,checkConnectivity} from '../src/js/network-check.js';
import {validRecordingDuration} from '../src/js/media-valid.js';

const storage = () => {
  const map = new Map();
  return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k),map};
};
globalThis.localStorage=storage();
globalThis.sessionStorage=storage();
const quotaModule = new URL('../src/js/youtube-quota.js',import.meta.url);
const {searchBlock,noteSearchError,searchProblem} = await import(quotaModule.href);
const err=reason=>({error:{errors:[{reason}]}});
const fakeModule=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
async function loadYT(instance='main') {
  const source = (await readFile(new URL('../src/js/youtube.js',import.meta.url),'utf8'))
    .replace(/import .* from '.\/config.js';/,"const YOUTUBE_API_KEY='test-key';")
    .replace(/import .* from '.\/shazam-config.js';/,"const RECOGNIZE_URL='';")
    .replace(/import .* from '.\/android-network.js';/,"const mirrorDelayMs=()=>0, mirrorLimit=()=>0, recordNetworkLatency=()=>{};")
    .replace("'./youtube-quota.js'",JSON.stringify(quotaModule.href));
  return import(fakeModule(source+'\n// '+instance));
}
test('403 for referrer, 429 with Retry-After and quotaExceeded are different states', async()=>{
  const now = Date.parse('2027-01-01T07:56:00Z');
  noteSearchError(403,err('forbidden'),null,now);
  assert.equal(searchBlock(now),'denied');
  assert.equal(searchBlock(now+61000),'');
  noteSearchError(429,null,'70',now);
  assert.equal(searchBlock(now+69000),'busy');
  assert.equal(searchBlock(now+70000),'');
  noteSearchError(403,err('quotaExceeded'),null,now);
  const reloaded=await import(quotaModule.href+'?reload');
  assert.equal(reloaded.searchBlock(now+239999),'daily');
  assert.equal(searchBlock(now+240000),'');
  const summer=Date.parse('2027-06-03T06:59:00Z');
  noteSearchError(403,err('dailyLimitExceeded'),null,summer);
  assert.equal(searchBlock(summer+59999),'daily');
  assert.equal(searchBlock(summer+60000),'');
});
test('a different tab can report quota exhaustion and a late error cannot shorten Retry-After',async t=>{
  const win=globalThis.window=new EventTarget();
  const key='mkw.yt.search.break.v1';
  t.after(()=>{delete globalThis.window;localStorage.removeItem(key);});
  const tab=await import(quotaModule.href+'?second-tab');
  const now=Date.parse('2027-01-01T04:30:00Z');
  tab.noteSearchError(429,null,'120',now);
  tab.noteSearchError(403,err('forbidden'),null,now+1000);
  assert.equal(tab.searchBlock(now+90000),'busy');
  const other=await import(quotaModule.href+'?first-tab');
  other.noteSearchError(403,err('quotaExceeded'),null,now+91000);
  win.dispatchEvent(Object.assign(new Event('storage'),{key}));
  assert.equal(tab.searchBlock(now+92000),'daily');
  assert.equal(tab.searchBlock(now+130000),'daily');
});
test('a failed lookup does not block a retry after connection returns',async t=>{
  const savedFetch=globalThis.fetch;
  const win=globalThis.window=new EventTarget();
  t.after(()=>{globalThis.fetch=savedFetch;delete globalThis.window;});
  const yt=await loadYT('reconnect');
  const track={id:'offline-test',title:'Connection',artist:'Test'};
  let calls=0;
  globalThis.fetch=async url=>{
    if(url.includes('/videos?'))return Response.json({items:[]});
    calls++;
    if(calls===1)throw Error('offline');
    return Response.json({items:[{id:{videoId:'123456789ab'},snippet:{title:'Connection',channelTitle:'Test'}}]});
  };
  assert.equal(await yt.findYouTubeId(track),null);
  assert.equal(await yt.findYouTubeId(track),null);
  assert.equal(calls,1);
  win.dispatchEvent(new Event('online'));
  assert.equal(await yt.findYouTubeId(track),'123456789ab');
  assert.equal(calls,2);
});
test('one request per selected recording, no quota used for known ID, expired and unrelated IDs do not leak',async t=>{
  const savedFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=savedFetch;});
  const track = {id:'101',title:'Example',artist:'Unit',duration:120};
  const vid='0123456789a';
  localStorage.setItem('mkw.ytcache',JSON.stringify({old:vid,expired:{vid,ts:1}}));
  const yt=await loadYT();
  let paid=0;
  globalThis.fetch=async url=>{
    if(url.includes('/videos?'))return Response.json({items:[]});
    assert.ok(url.includes('/youtube/v3/search?'));
    paid++;
    if(paid===1)return Response.json({items:[{id:{videoId:vid},snippet:{title:'Example',channelTitle:'Unit'}}]});
    return Response.json(err('quotaExceeded'),{status:403});
  };
  assert.equal(yt.peekYouTubeId({id:'old'}),vid);
  assert.equal(yt.peekYouTubeId({id:'expired'}),null);
  assert.equal(await yt.findYouTubeId({id:'yt_'+vid}),vid);
  assert.equal(await yt.findYouTubeId({...track,id:'skip',title:'skipped'},()=>false),null);
  assert.equal(paid,0);
  assert.deepEqual(await Promise.all([yt.findYouTubeId(track),yt.findYouTubeId({...track,id:'202'})]),[vid,vid]);
  assert.equal(paid,1);
  assert.equal(yt.peekYouTubeId({...track,id:'303',artist:'  UNIT '}),vid);
  assert.equal(yt.peekYouTubeId({...track,id:'303',duration:60}),null);
  assert.equal(yt.peekYouTubeId({...track,id:'303',title:'Example (slowed)'}),null);
  assert.equal(yt.peekYouTubeId({...track,id:'303',artist:'Unit & Other'}),null);
  assert.equal(await yt.findYouTubeId({...track,title:'failure',id:'404'}),null);
  assert.equal(yt.youtubeQuotaOut(),true);
  assert.ok(searchProblem().includes('Лимит поиска'));
  assert.equal(await yt.findYouTubeId(track),vid);
  assert.equal(await yt.findYouTubeId({...track,id:'500',title:'unseen'}),null);
  assert.equal(paid,2);
  assert.equal(JSON.stringify([...localStorage.map]).includes('test-key'),false);
});
test('detect a 30-second sample returned as a full track, allow real short songs and explicit previews',()=>{
  assert.equal(validRecordingDuration(30,60),false);
  assert.equal(validRecordingDuration(29.7,75),false);
  assert.equal(validRecordingDuration(30,30),true);
  assert.equal(validRecordingDuration(30,60,false),true);
});
test('HTTP 200 with HTML is not a successful source, bad audio, decoder failure and a hung response are bounded',async()=>{
  const html=async()=>new Response('<html/>');
  assert.ok((await checkConnectivity('https://test.invalid',html)).every(x=>!x.ok));
  assert.equal((await probeAudio(html)).ok,false);
  const data=Buffer.alloc(4044);data.write('RIFF');data.write('WAVE',8);data.write('data',36);
  const wav=async(url,options)=>{
    assert.equal(options.headers.Range,'bytes=0-4043');
    assert.equal(options.credentials,'omit');
    return new Response(data,{status:206});
  };
  assert.equal((await probeAudio(wav,async()=>true)).range,true);
  assert.equal((await probeAudio(wav,async()=>false)).ok,false);
  assert.equal((await probeAudio(wav,()=>new Promise(()=>{}),10)).ok,false);
});
test('opening the library, feeds or Queue cannot trigger speculative YouTube ID searches',async()=>{
  for(const file of ['home','artist','search','wave','library','player']) {
    const src=await readFile(new URL('../src/js/'+file+'.js',import.meta.url),'utf8');
    assert.doesNotMatch(src,/prefetchYouTubeIds\(/);
    assert.equal(src.match(/findYouTubeId\(/g)?.length||0,file==='player'?1:0);
  }
});

test('a catalogue URL can only be supplied by a trusted release entry and an exact recording match',async()=>{
  const {recordingIndex,publishedRecording}=await import('../src/js/mkw-recordings.js');
  const base={id:'123',artist:'Unit',title:'Track',duration:102,url:'https://example.invalid/unit.m4a',until:'2027-01-02T00:00:00Z'};
  const resolve=recordingIndex([base]);
  const now=Date.parse('2027-01-01T12:00:00Z');
  assert.equal(publishedRecording({...base,url:'https://untrusted.invalid/track.mp3'},now),null);
  assert.equal(resolve({...base,url:'https://untrusted.invalid/track.mp3'},now),base.url);
  assert.equal(resolve({...base,duration:82},now),null);
  assert.equal(resolve({...base,title:'Track (Sped up)'},now),null);
  assert.equal(resolve({...base,artist:'Someone else'},now),null);
  assert.equal(resolve(base,Date.parse(base.until)),null);
  assert.throws(()=>recordingIndex([{...base,url:'http://example.invalid/123'}]));
  assert.throws(()=>recordingIndex([{...base,url:base.url+'?key=test'}]));
});

async function loadCatalog(){
  const source=(await readFile(new URL('../src/js/catalog.js',import.meta.url),'utf8'))
    .replace(/import .* from '.\/jsonp.js';/,'const jsonp=async()=>{throw Error("unexpected network")};')
    .replace(/import .* from '.\/config.js';/,"const ITUNES_COUNTRIES=['RU','US','GB'];")
    .replace(/import .* from '.\/shazam-config.js';/,"const RECOGNIZE_URL='https://example.invalid';")
    .replace(/import .* from '.\/android-network.js';/,"const leanNetworkMode=()=>false,searchCountryLimit=()=>3,recordNetworkLatency=()=>{};");
  return import(fakeModule(source));
}
test('fast country results cancel backup catalogue requests and concurrent callers share one lookup',async t=>{
  const savedFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=savedFetch;});
  const {searchTracks}=await loadCatalog();
  const seen=[];
  globalThis.fetch=async url=>{
    seen.push(url);
    return Response.json({results:[{trackId:seen.length,trackName:'Sample',artistName:'Example'}]});
  };
  const [a,b]=await Promise.all([searchTracks('Example'),searchTracks('  EXAMPLE ')]);
  assert.deepEqual(a,b);assert.equal(seen.length,1);
  assert.deepEqual(await searchTracks('example'),a);
  const prefix='a'.repeat(101);
  assert.notDeepEqual(await searchTracks(prefix+'1'),await searchTracks(prefix+'2'));
  await new Promise(r=>setTimeout(r,550));
  assert.equal(seen.length,3,'cancelled backup must never be sent');
  assert.ok(seen.every(s=>s.includes('country=RU')));
});
test('live search, Enter and recommendations share work while callers cancel independently',async t=>{
  const savedFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=savedFetch;});
  const {searchTracks}=await loadCatalog();
  const requests=[];
  globalThis.fetch=(_, {signal})=>new Promise((resolve,reject)=>{
    requests.push({signal,resolve});
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });
  const ac=new AbortController(), next=new AbortController();
  const live=searchTracks('live artist',ac.signal);
  const cancelled=assert.rejects(live,{name:'AbortError'});
  ac.abort();
  const explicit=searchTracks(' Live   Artist ',next.signal);
  const feed=searchTracks('LIVE ARTIST');
  await cancelled;
  assert.equal(requests.length,1);
  assert.equal(requests[0].signal.aborted,false);
  requests[0].resolve(Response.json({results:[{trackId:17,trackName:'Sample'}]}));
  assert.deepEqual(await explicit,await feed);
  next.abort();
  await assert.rejects(searchTracks('live artist',next.signal),{name:'AbortError'});
});
test('the last cancelled search stops its network requests, and a later retry is fresh',async t=>{
  const savedFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=savedFetch;});
  const {searchTracks}=await loadCatalog();
  const signals=[];
  globalThis.fetch=(_, {signal})=>new Promise((resolve,reject)=>{
    signals.push(signal);
    if(signals.length===2)resolve(Response.json({results:[{trackId:42}]}));
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });
  const first=new AbortController(), second=new AbortController();
  const one=searchTracks('another artist',first.signal);
  const two=searchTracks('another artist',second.signal);
  first.abort();
  await assert.rejects(one,{name:'AbortError'});
  assert.equal(signals[0].aborted,false);
  second.abort();
  await assert.rejects(two,{name:'AbortError'});
  assert.equal(signals[0].aborted,true);
  assert.equal((await searchTracks('another artist'))[0].id,'42');
  assert.equal(signals.length,2);
});
test('a known video link remains usable when metadata cannot load', async t=>{
  const savedFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=savedFetch;});
  const {resolveLink}=await import('../src/js/links.js');
  globalThis.fetch=async()=>{throw Error('offline');};
  const link=await resolveLink('https://youtu.be/0123456789a');
  assert.equal(link.track.ytId,'0123456789a');
});
