import test from 'node:test';
import assert from 'node:assert/strict';
import {fireState,firePatch,fireEvent,groupNeed} from '../src/js/fire-core.js';
import {tr,getLanguage,setLanguage} from '../src/js/i18n.js';
test('pair lights only after both message each calendar day',()=>{
 let r={gs:100,gd:0,g_a:100};assert.equal(fireState(r,100,'a','b').state,'grey');
 Object.assign(r,firePatch(r,100,'b','a'));assert.equal(fireState(r,100,'a','b').n,1);
 Object.assign(r,firePatch(r,101,'a','b'));assert.equal(fireState(r,101,'a','b').state,'grey');
 Object.assign(r,firePatch(r,101,'b','a'));assert.equal(fireState(r,101,'a','b').n,2);
});
test('missed days latch loss even after both talk again',()=>{
 let r={gs:100,g_a:102,g_b:102};
 Object.assign(r,firePatch(r,104,'a','b'));assert.equal(r.gdead,100);
 Object.assign(r,firePatch(r,104,'b','a'));assert.equal(fireState(r,104,'a','b').state,'lost');assert.equal(fireState(r,104,'a','b').lost,3);
 Object.assign(r,{gs:104,gd:104,gdead:0,gl:0,gld:0});assert.equal(fireState(r,104,'a','b').n,1);
});
test('group counts distinct participants and cannot revive after gap',()=>{
 let m=['a','b','c','d','e'],r={gs:100,g_a:100};
 assert.equal(groupNeed(m.length),3);
 Object.assign(r,firePatch(r,100,'b',null,m));assert.equal(r.gd,undefined);
 Object.assign(r,firePatch(r,100,'c',null,m));assert.equal(r.gd,100);
 Object.assign(r,firePatch(r,102,'a',null,m));assert.equal(r.gdead,100);
 Object.assign(r,firePatch(r,102,'b',null,m),firePatch(r,102,'c',null,m));assert.equal(fireState(r,102,'a',null,m).state,'lost');
});
test('animation once per event, no old milestone storm',()=>{
 let a=fireEvent(null,100,{state:'grey',n:0},1);assert.equal(a.kind,'start');
 a=fireEvent(a.mem,100,{state:'lit',n:1},1);assert.equal(a.kind,'first');
 a=fireEvent(a.mem,100,{state:'lit',n:1},1);assert.equal(a.kind,'');
 a=fireEvent(a.mem,100,{state:'lit',n:2},1);assert.equal(a.kind,'daily');
 a=fireEvent(a.mem,100,{state:'lit',n:3},2);assert.equal(a.kind,'level');
 assert.equal(fireEvent(null,100,{state:'lit',n:30},6).kind,'');
});
test('language stored locally; unknown user content unchanged',()=>{
 const map=new Map();globalThis.localStorage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};
 assert.equal(getLanguage(),'ru');assert.equal(tr('Настройки'),'Настройки');
 assert.equal(setLanguage('en'),true);assert.equal(tr('Настройки'),'Settings');assert.equal(tr('Мой собственный трек'),'Мой собственный трек');
 assert.equal(setLanguage('ru'),true);assert.equal(tr('Настройки'),'Настройки');delete globalThis.localStorage;
});
test('different days are not a completed shared day; first match starts count at one',()=>{
 let r={gs:100,gd:0,g_a:100};
 Object.assign(r,firePatch(r,101,'b','a'));assert.equal(fireState(r,101,'a','b').n,0);
 Object.assign(r,firePatch(r,101,'a','b'));assert.equal(r.gs,101);assert.equal(r.gd,101);assert.equal(fireState(r,101,'a','b').n,1);
});
test('existing chat migrates without losing historical days',()=>{
 let r={gs:100,g_a:103,g_b:103};
 Object.assign(r,firePatch(r,104,'a','b'));assert.equal(r.gd,103);
 Object.assign(r,firePatch(r,104,'b','a'));assert.equal(fireState(r,104,'a','b').n,5);
});
