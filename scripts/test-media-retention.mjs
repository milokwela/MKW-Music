import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMediaPlan, RETENTION_MS, EXPIRED_LABEL } from './media-retention-plan.mjs';
const cut = Date.UTC(2027, 0, 1) - RETENTION_MS, old = cut - 1, path = 'chats/a_b/msgs/m';
const p = (data, created = old, ref = path) => makeMediaPlan(ref, {at:old,...data}, created, cut);
test('Only actual chat attachments expire; caption is preserved', () => {
  assert.deepEqual(p({img:'data:image/png;base64,abc',text:'caption'}), {keys:['img'],kinds:['photo'],circle:false,fillEmptyText:false});
  assert.equal(p({img:'data:image/png;base64,abc',text:''}).fillEmptyText,true);
  assert.ok(EXPIRED_LABEL.includes('30'));
});
test('Profile, banner, video chunks and plain text are never standalone targets', () => {
  for(const ref of ['profiles/u','leaders/u','users/u','wrappedShares/x','chats/a_b/msgs/m/v/0','reports/x'])
    assert.equal(p({img:'data:image/png;base64,abc'},old,ref),null);
  assert.equal(p({text:'message'}),null);
  assert.equal(p({img:'mkw-sticker',text:'sticker'}),null);
  assert.equal(p({img:'https://example.invalid/logo.png'}),null);
});
test('30-day window uses both client time and server creation time, never expires early', () => {
  assert.equal(p({at:cut,img:'data:image/png;base64,abc'},cut - 0.5).keys[0], 'img');
  assert.equal(p({at:cut+1, img:'data:image/png;base64,abc'}),null);
  assert.equal(p({img:'data:image/png;base64,abc'},cut+1),null);
  assert.equal(p({at:cut,img:'data:image/png;base64,abc'},cut).keys[0],'img');
  assert.equal(p({at:-1,img:'data:image/png;base64,abc'}),null);
});
test('Voice, older audio format and video circle retain their labels', () => {
  assert.deepEqual(p({voice:'data:audio/webm;base64,x',vdur:4,text:''}).keys,['voice','vdur']);
  assert.deepEqual(p({img:'data:audio/ogg;base64,x',text:'Voice'}).kinds,['voice']);
  assert.deepEqual(p({vid:{v:1,n:4,p:'poster'},text:'Video'}),{keys:['vid'],kinds:['circle'],circle:true,fillEmptyText:false});
  assert.equal(p({mediaExpired:true,text:'caption'}),null);
});
