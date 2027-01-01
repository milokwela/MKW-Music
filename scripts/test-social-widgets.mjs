import test from 'node:test';
import assert from 'node:assert/strict';
import {isReferralSurveyText,circleDuration,validCircleParts,shouldCloseDrawer,lyricWidgetProgress} from '../src/js/social-core.js';
test('only known automated referral survey format',()=>{
  assert.equal(isReferralSurveyText('Опрос MKW Music\nОткуда пользователь узнал о приложении: TikTok.'),true);
  assert.equal(isReferralSurveyText('Опрос MKW Music\nОткуда пользователь узнал о приложении: Другое.\nДополнение: сайт'),true);
  assert.equal(isReferralSurveyText('Привет! Опрос MKW Music'),false);
  assert.equal(isReferralSurveyText('Опрос MKW Music\nЧто нового?'),false);
});
test('circle durations match Firestore limits even with stop latency',()=>{
  for(const [a,b] of [[60.73,60],[59.94,59.9],[1.24,1.2],[0,.1]])assert.equal(circleDuration(a),b);
});
test('circle assembly rejects incomplete, wrong or unaligned chunks',()=>{
  const a=[{i:0,s:'YWJj'},{i:1,s:'ZA=='}];
  assert.equal(validCircleParts(a,2),true);
  assert.equal(validCircleParts(a.slice(1),2),false);
  assert.equal(validCircleParts([{i:1,s:'YWJj'},{i:1,s:'ZA=='}],2),false);
  assert.equal(validCircleParts([{i:0,s:'a'}],1),false);
});
test('drawer cancels horizontal gesture without snapping closed',()=>{
  assert.equal(shouldCloseDrawer(90,300,1000),true);
  assert.equal(shouldCloseDrawer(65,300,90),true);
  assert.equal(shouldCloseDrawer(20,300,20),false);
  assert.equal(shouldCloseDrawer(140,300,80,true),false);
});
test('home lyric progress stays bounded and null is untimed',()=>{
  assert.equal(lyricWidgetProgress(null),-1);
  assert.equal(lyricWidgetProgress(.37),40);
  assert.equal(lyricWidgetProgress(1.02),100);
});
