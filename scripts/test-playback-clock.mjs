import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlaybackClock } from '../src/js/playback-clock.js';

function setup() {
  const state = { mode: 'audio', raw: 0, playing: true, loading: false, rate: 1, now: 1000 };
  const clock = createPlaybackClock({
    getMode: () => state.mode,
    readSourceTime: () => state.raw,
    isPlaying: () => state.playing,
    isLoading: () => state.loading,
    getRate: () => state.rate,
    now: () => state.now
  });
  return { state, clock };
}

test('uses the media source time whenever it advances', () => {
  const { state, clock } = setup();
  assert.equal(clock.read(), 0);
  state.now += 500;
  state.raw = 0.5;
  assert.equal(clock.read(), 0.5);
  state.now += 500;
  state.raw = 1;
  assert.equal(clock.read(), 1);
});

test('extrapolates through a stalled WebView media clock', () => {
  const { state, clock } = setup();
  assert.equal(clock.read(), 0);
  state.now += 800;
  assert.ok(Math.abs(clock.read() - 0.8) < 0.001);
  state.now += 700;
  assert.ok(Math.abs(clock.read() - 1.5) < 0.001);
});

test('does not jump backwards when a stale source clock starts catching up', () => {
  const { state, clock } = setup();
  clock.read();
  state.now += 1200;
  const estimated = clock.read();
  state.now += 500;
  state.raw = 0.5;
  const caughtUp = clock.read();
  assert.ok(caughtUp >= estimated);
});

test('never moves backwards when a delayed source resumes in small increments', () => {
  const { state, clock } = setup();
  clock.read();
  state.now += 1000;
  const estimated = clock.read();
  state.now += 100;
  state.raw = 0.5;
  const resumed = clock.read();
  assert.ok(resumed >= estimated);
  state.now += 100;
  state.raw = 0.6;
  assert.ok(clock.read() >= resumed);
});

test('freezes at the last displayed position when playback is paused', () => {
  const { state, clock } = setup();
  clock.read();
  state.now += 900;
  const beforePause = clock.read();
  state.playing = false;
  state.now += 1200;
  assert.equal(clock.read(), beforePause);
});

test('freezes while buffering, then resumes from the media clock', () => {
  const { state, clock } = setup();
  clock.read();
  state.now += 900;
  const beforeBuffer = clock.read();
  state.loading = true;
  state.now += 2000;
  assert.equal(clock.read(), beforeBuffer);
  state.loading = false;
  state.raw = beforeBuffer;
  state.now += 500;
  assert.equal(clock.read(), beforeBuffer);
  state.raw += 0.5;
  state.now += 500;
  assert.ok(Math.abs(clock.read() - (beforeBuffer + 0.5)) < 0.001);
});

test('re-anchors after an explicit seek and supports negative seeks', () => {
  const { state, clock } = setup();
  clock.read();
  state.now += 2000;
  clock.reset(35);
  assert.equal(clock.read(), 35);
  state.raw = 35;
  state.now += 100;
  assert.equal(clock.read(), 35);
  state.raw = 4;
  clock.reset(4);
  assert.equal(clock.read(), 4);
});

test('re-anchors when the active media source changes', () => {
  const { state, clock } = setup();
  clock.read();
  state.now += 1000;
  state.raw = 1;
  assert.equal(clock.read(), 1);
  state.mode = 'yt';
  state.raw = 0;
  state.now += 100;
  assert.equal(clock.read(), 0);
});

test('uses the active playback rate while recovering a stalled source', () => {
  const { state, clock } = setup();
  clock.read();
  state.rate = 1.5;
  state.now += 1000;
  assert.ok(Math.abs(clock.read() - 1.5) < 0.001);
});

test('a seek on pause or while buffering stays put even with a stale source timestamp', () => {
  for (const loading of [false, true]) {
    const { state, clock } = setup();
    state.playing = loading;
    state.loading = loading;
    state.raw = 87;
    clock.reset(12);
    state.now += 350;
    assert.equal(clock.read(), 12);
    state.now += 600;
    assert.equal(clock.read(), 12);
    state.raw = 12;
    state.now += 600;
    assert.equal(clock.read(), 12);
    state.playing = true; state.loading = false;
    state.now += 500; state.raw = 12.5;
    assert.equal(clock.read(), 12.5);
  }
});
