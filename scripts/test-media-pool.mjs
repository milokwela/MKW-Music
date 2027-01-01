import test from 'node:test';
import assert from 'node:assert/strict';
import { createMediaPool, bufferAtStart } from '../src/js/media-pool.js';

const setup=(cap=7)=>{
  let made=0,n=0;const released=[];
  const pool=createMediaPool({create:()=>({id:++made,error:null}),release:el=>released.push(el.id),limit:()=>cap,now:()=>++n});
  const prepare=(key,url=key,active=[],prefer=[])=>pool.prepare(key,{url,vid:key,urls:[url],kind:'full'},active,prefer);
  return {pool,prepare,released,made:()=>made};
};
test('A B C A keeps the same media element and URL without reallocating',()=>{
  const {pool,prepare,made,released}=setup();
  const a=prepare('A'),b=prepare('B'),c=prepare('C');
  assert.equal(prepare('A').el,a.el);
  assert.equal(pool.get('B').el,b.el);
  assert.equal(pool.get('C').el,c.el);
  assert.equal(made(),3);assert.deepEqual(released,[]);
});
test('keeps recent three, current and next three in bounded pool',()=>{
  const {pool,prepare,released}=setup();
  const entries='ABCDEFG'.split('').map(x=>prepare(x));
  assert.equal(pool.all().length,7);
  const h=prepare('H','H',[entries[3].el],['C','D','E','F','G','H']);
  assert.ok(h);assert.equal(pool.all().length,7);
  assert.equal(pool.get('D').el,entries[3].el);
  assert.equal(released.length,1);
});
test('URL change never discards protected active or crossfading element',()=>{
  const {prepare,pool,released}=setup(2);
  const a=prepare('A','old'),b=prepare('B');
  assert.equal(prepare('A','new',[a.el]),null);
  assert.equal(pool.get('A').el,a.el);
  const c=prepare('C','c',[a.el,b.el]);
  assert.ok(c);assert.equal(pool.all().length,3);
  pool.trim([c.el]);assert.equal(pool.all().length,2);assert.equal(released.length,1);
});
test('failed source is removed and replaced instead of poisoning replay cache',()=>{
  const {prepare,pool,released}=setup();
  const a=prepare('A');a.el.error={code:4};
  assert.equal(pool.get('A'),null);
  const b=prepare('A');assert.notEqual(a.el,b.el);assert.deepEqual(released,[a.el.id]);
});
test('readyState at end is not evidence of a buffered beginning',()=>{
  const el={currentTime:20,readyState:4,buffered:{length:1,start:()=>15,end:()=>24}};
  assert.equal(bufferAtStart(el),false);
  el.buffered={length:1,start:()=>0,end:()=>10};assert.equal(bufferAtStart(el),true);
});
