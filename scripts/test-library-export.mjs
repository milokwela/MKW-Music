import test from 'node:test';
import assert from 'node:assert/strict';
import { exportCollections, selectedCollections, makeLibraryExport, listText } from '../src/js/library-export.js';
import { parseImport } from '../src/js/import-format.js';
const date=new Date('2027-01-02T10:00:00Z');
const a={id:'hidden-id',title:'Тест, "один"',artist:'Исполнитель',album:'Альбом',previewUrl:'https://example.invalid/private',artwork:'private',likedAt:231};
const b={id:'hidden-2',title:'Трек без исполнителя',artist:'',album:''};
const state={uid:'private-uid',profile:{email:'private@example.invalid'},ready:{likes:true,playlists:true},
  likes:[a,b],playlists:[{pid:'x',name:'Дорога',tracks:[a]},{pid:'y',name:'Пустой',tracks:[]}]};
test('selection preserves order and separate groups, never private IDs or media URLs',()=>{
  const collection=exportCollections(state);
  assert.deepEqual(collection.map(c=>[c.key,c.tracks.length]),[['likes',2],['playlist:x',1],['playlist:y',0]]);
  const only=selectedCollections(collection,new Set(['playlist:x']));
  assert.equal(only[0].name,'Дорога');assert.equal(only[0].tracks.length,1);
  const file=makeLibraryExport(collection,'json',date);const parsed=JSON.parse(file.data);
  assert.equal(file.name,'MKW-library-2027-01-02.json');
  assert.equal(file.count,3);assert.equal(parsed.collections.length,3);
  assert.deepEqual(parsed.collections[0].tracks[0],{title:a.title,artist:a.artist,album:a.album});
  assert.deepEqual(parsed.collections[2].tracks,[]);
  for(const secret of ['hidden-id','private-uid','private@example.invalid','example.invalid','likedAt','previewUrl','artwork'])assert.ok(!file.data.includes(secret));
  assert.equal(state.likes.length,2);
});
test('quoted UTF-8 CSV imports back as song metadata and preserves group labels',()=>{
  const groups=exportCollections(state);
  const f=makeLibraryExport(groups,'csv',date);
  assert.equal(f.mime,'text/csv');assert.ok(f.data.startsWith('\uFEFF"Track Name"'));
  assert.ok(f.data.includes('"Тест, ""один"""'));assert.ok(f.data.includes('"Дорога"'));
  assert.deepEqual(parseImport(f.data).tracks,[{title:a.title,artist:a.artist},{title:b.title,artist:''}]);
});
test('protect CSV from spreadsheet formula execution; JSON retains the exact title',()=>{
  const groups=[{kind:'playlist',name:'@bad',tracks:[{title:'=1+1',artist:'  +cmd',album:'-2'}]}];
  const f=makeLibraryExport(groups,'csv',date);
  for(const s of ["'=1+1","'  +cmd","'-2","'@bad"])assert.ok(f.data.includes(s));
  assert.equal(JSON.parse(makeLibraryExport(groups,'json',date).data).collections[0].tracks[0].title,'=1+1');
});
test('copy plain names and TXT include group boundaries; no audio or private URLs',()=>{
  const groups=exportCollections(state);
  const text=listText(groups);assert.ok(text.includes('# Лайки\nИсполнитель — Тест, "один"'));
  assert.ok(text.includes('# Дорога'));assert.ok(text.includes('# Пустой'));assert.ok(!text.includes('example.invalid'));
  assert.equal(makeLibraryExport(groups,'txt',date).data,'\uFEFF'+text+'\n');
});
test('JSON from MKW is accepted by the existing import wizard, including blank artists',()=>{
  const json=makeLibraryExport(exportCollections(state),'json',date);
  assert.deepEqual(parseImport(json.data).tracks,[{title:a.title,artist:a.artist},{title:b.title,artist:''}]);
});
test('no silent 300-track truncation, empty playlist archive supported',()=>{
  const list=Array.from({length:1301},(_,i)=>({title:'Test '+i,artist:'Artist'}));
  const g=[{kind:'likes',name:'Likes',tracks:list}];
  assert.equal(makeLibraryExport(g,'csv',date).count,1301);
  assert.equal(JSON.parse(makeLibraryExport(g,'json',date).data).collections[0].tracks.length,1301);
  assert.equal(makeLibraryExport(g,'txt',date).data.split('\n').length,1302);
  const empty=[{kind:'playlist',name:'Empty',tracks:[]}];
  assert.equal(makeLibraryExport(empty,'json',date).count,0);assert.throws(()=>makeLibraryExport(empty,'csv',date));
  assert.throws(()=>makeLibraryExport(g,'mp3',date));
  assert.equal(exportCollections({ready:{likes:false},likes:[],playlists:[]}).length,0);
});
