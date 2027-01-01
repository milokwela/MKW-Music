import test from 'node:test';
import assert from 'node:assert/strict';
import {deviceFile, deviceTracks, setDeviceFile, hasDeviceFile} from '../src/js/device-files.js';

// In-memory IndexedDB adapter exercises pairing, recovery, and failed writes.
// All test data is silence. No microphone, external URL or real user library.
test('device storage isolates accounts, never serialises audio and preserves a file after a failed replacement',async()=>{
  const stores={tracks:new Map(),files:new Map()}, local=new Map();
  globalThis.localStorage={getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v)};
  let fail=false;
  const db={
    transaction(){
      const working={tracks:new Map(stores.tracks),files:new Map(stores.files)};
      const tx={
        objectStore(name){
          const map=working[name];
          return {
            put:(value,key)=>({result:map.set(JSON.stringify(key),value)}),
            delete:key=>({result:map.delete(JSON.stringify(key))}),
            get:key=>({result:map.get(JSON.stringify(key))}),
            index:()=>({getAll:uid=>({result:[...map.values()].filter(e=>e.owner===uid)})})
          };
        }
      };
      queueMicrotask(()=>{
        if(fail){tx.error=new DOMException('full','QuotaExceededError');tx.onabort();return;}
        Object.assign(stores,working);tx.oncomplete();
      });
      return tx;
    }
  };
  globalThis.indexedDB={open(){const req={result:db};queueMicrotask(()=>req.onsuccess());return req;}};
  const track={id:'42',title:'Demo',artist:'Unit',duration:100,privateField:'not for storage'};
  const file=new Blob([new Uint8Array(42)],{type:'audio/wav'});
  assert.equal(hasDeviceFile('a',track),false);
  await setDeviceFile('a',track,file);
  assert.equal((await deviceFile('a',track)).size,42);
  assert.equal(await deviceFile('b',track),null);
  assert.equal((await deviceTracks('a'))[0].privateField,undefined);
  assert.deepEqual(await deviceTracks('b'),[]);
  assert.deepEqual([...local.values()],['["42"]','[]']);
  fail=true;
  await assert.rejects(setDeviceFile('a',track,new Blob([new Uint8Array(9)],{type:'audio/wav'})),{name:'QuotaExceededError'});
  fail=false;
  assert.equal((await deviceFile('a',track)).size,42);
  await assert.rejects(setDeviceFile('a',track,new Blob(['abc'],{type:'text/html'})));
  await setDeviceFile('a',track,null);
  assert.equal(hasDeviceFile('a',track),false);
  assert.equal(stores.files.size,0);
  assert.equal(stores.tracks.size,0);
});
