import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lyricWindow} from '../src/js/drawer-lyrics-core.js';
import {showVpnHint,vpnIsActive,networkSignature} from '../src/js/region-hint-core.js';
test('drawer follows only real line timestamps, including seeks',()=>{
  const rows=[{t:2,text:'Synthetic alpha'},{t:6,text:'Synthetic beta',words:[{text:'Synthetic',t:6,d:1}]},{t:9,text:'Synthetic gamma'}];
  assert.equal(lyricWindow(rows,1.99,13),null);
  const a=lyricWindow(rows,4,13);assert.equal(a.index,0);assert.equal(a.previous,'');assert.equal(a.next,rows[1].text);assert.equal(a.progress,.5);
  const b=lyricWindow(rows,6,13);assert.equal(b.index,1);assert.equal(b.previous,rows[0].text);assert.equal(b.line.words[0].t,6);
  assert.equal(lyricWindow(rows,12,13).progress,.75);
  assert.equal(lyricWindow(rows,15,13).progress,1);
  assert.equal(lyricWindow(rows,12,0).progress,null);
  assert.equal(lyricWindow(rows,3,13).index,0); // seek backwards
});
test('only RU connection, suppress explicit native VPN, no assumed country',()=>{
  for(const country of ['DE','US','BY','','unknown',null])assert.equal(showVpnHint(country,{vpn:false}),false);
  assert.equal(showVpnHint('RU',{vpn:false}),true);
  assert.equal(showVpnHint('ru',{}),true);
  assert.equal(showVpnHint('RU',{vpn:true}),false);
  assert.equal(showVpnHint('RU',{type:'VPN · Wi-Fi'}),false);
  assert.equal(vpnIsActive({type:'Wi-Fi'}),false);
  const base={vpn:false,type:'Wi-Fi',wifi:true,metered:false};
  assert.equal(networkSignature({...base,downKbps:900}),networkSignature({...base,downKbps:9000}));
  assert.notEqual(networkSignature(base),networkSignature({...base,vpn:true}));
});
