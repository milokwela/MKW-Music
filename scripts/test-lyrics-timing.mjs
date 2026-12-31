import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNeteaseYrc, activeWordIndex, scaleTimedLyrics, estimateWordTimes, wordProgress } from '../src/js/lyrics-timing.js';

test('parses NetEase YRC line and absolute word timestamps', () => {
  const input = [
    '{"t":0,"c":[{"tx":"metadata"}]}',
    '[1000,900](1000,250,0)I (1250,350,0)love (1600,300,0)MKW',
    '[2200,600](2200,280,0)Next (2480,320,0)line'
  ].join('\n');
  const lines = parseNeteaseYrc(input);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, 'I love MKW');
  assert.equal(lines[0].words.length, 3);
  assert.deepEqual(lines[0].words.map((word) => word.t), [1, 1.25, 1.6]);
  assert.equal(lines[1].text, 'Next line');
});

test('does not make up word times for plain LRC or malformed lines', () => {
  assert.deepEqual(parseNeteaseYrc('[00:01.00]A normal LRC line\nnot timed'), []);
});

test('selects only the word whose real start timestamp has arrived', () => {
  const words = [{ t: 1 }, { t: 1.25 }, { t: 1.6 }];
  assert.equal(activeWordIndex(words, 0.999), -1);
  assert.equal(activeWordIndex(words, 1), 0);
  assert.equal(activeWordIndex(words, 1.249), 0);
  assert.equal(activeWordIndex(words, 1.25), 1);
  assert.equal(activeWordIndex(words, 2), 2);
});

test('scales line and word timestamps together for slowed and sped versions', () => {
  const [line] = scaleTimedLyrics([{
    t: 1,
    d: 2,
    words: [{ t: 1, d: 0.5 }, { t: 1.5, d: 1 }]
  }], 1.5);
  assert.equal(line.t, 1.5);
  assert.equal(line.d, 3);
  assert.deepEqual(line.words.map((word) => [word.t, word.d]), [[1.5, 0.75], [2.25, 1.5]]);
});


test('restores spaces between adjacent NetEase word chunks in Latin and Cyrillic', () => {
  const lines = parseNeteaseYrc('[0,900](0,300,0)Привет(300,300,0)мир(600,300,0)!');
  assert.equal(lines[0].text, 'Привет мир!');
});

test('estimates per-word intervals inside the current LRC line window', () => {
  const [line] = estimateWordTimes([
    { t: 2, text: 'Hello there friend' },
    { t: 6, text: 'Next line' }
  ], 10);
  assert.equal(line.wordTiming, 'estimated');
  assert.equal(line.words.length, 3);
  assert.equal(line.words[0].t, 2);
  assert.ok(line.words[1].t > line.words[0].t);
  assert.ok(line.words.every((word) => word.d > 0));
  assert.ok(line.words.at(-1).t + line.words.at(-1).d <= 6);
});

test('preserves actual YRC word timestamps instead of replacing them with estimates', () => {
  const [line] = estimateWordTimes([{
    t: 1, text: 'one two',
    words: [{ text: 'one', t: 1.1, d: .3 }, { text: 'two', t: 1.5, d: .4 }]
  }], 8);
  assert.equal(line.words[0].t, 1.1);
  assert.equal(line.words[1].d, .4);
  assert.equal(line.wordTiming, undefined);
});

test('word progress is continuous and clamped to the exact word interval', () => {
  const word = { t: 3, d: 0.8 };
  assert.equal(wordProgress(word, 2.9), 0);
  assert.equal(wordProgress(word, 3), 0);
  assert.ok(Math.abs(wordProgress(word, 3.2) - 0.25) < 1e-9);
  assert.ok(Math.abs(wordProgress(word, 3.4) - 0.5) < 1e-9);
  assert.equal(wordProgress(word, 3.8), 1);
  assert.equal(wordProgress(word, 4), 1);
});


import './test-lyrics-network.mjs';
