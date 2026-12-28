'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fitWindowBounds } = require('../window-layout.cjs');

test('uses a centered, comfortable layout on a full HD monitor', () => {
  const result = fitWindowBounds({ x: 0, y: 0, width: 1920, height: 1080 });
  assert.deepEqual(
    { x: result.x, y: result.y, width: result.width, height: result.height },
    { x: 210, y: 60, width: 1500, height: 960 }
  );
});

test('fits a typical laptop display without starting off-screen', () => {
  const result = fitWindowBounds({ x: 0, y: 0, width: 1366, height: 768 });
  assert.ok(result.width <= 1342);
  assert.ok(result.height <= 728);
  assert.ok(result.width >= 960);
  assert.ok(result.height >= 640);
});

test('supports small work areas without imposing impossible minimum sizes', () => {
  const result = fitWindowBounds({ x: 0, y: 0, width: 800, height: 500 });
  assert.equal(result.width, 776);
  assert.equal(result.height, 460);
  assert.equal(result.minWidth, 776);
  assert.equal(result.minHeight, 460);
});

test('clamps a previously saved window after monitor removal', () => {
  const result = fitWindowBounds(
    { x: 0, y: 0, width: 1280, height: 720 },
    { x: 4300, y: -900, width: 1800, height: 1200, maximized: true }
  );
  assert.equal(result.x, 12);
  assert.equal(result.y, 20);
  assert.equal(result.width, 1256);
  assert.equal(result.height, 680);
  assert.equal(result.maximized, true);
});
