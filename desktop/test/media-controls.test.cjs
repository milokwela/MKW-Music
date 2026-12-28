'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { attachMediaControlBridge } = require('../media-controls.cjs');

function harness(elements = {}) {
  const listeners = new Map();
  const ipcRenderer = {
    on: (name, callback) => listeners.set(name, callback),
    removeListener: (name, callback) => {
      if (listeners.get(name) === callback) listeners.delete(name);
    }
  };
  const document = { querySelector: (selector) => elements[selector] || null };
  return {
    ipcRenderer,
    dispatch: (action) => listeners.get('mkw:media-control')?.({}, action),
    hasListener: () => listeners.has('mkw:media-control'),
    document
  };
}

test('island play/pause button reaches the player toggle', () => {
  let clicks = 0;
  const h = harness({ '#mini-toggle': { disabled: false, click: () => clicks++ } });
  attachMediaControlBridge(h.ipcRenderer, h.document);
  h.dispatch('toggle');
  assert.equal(clicks, 1);
});

test('island next and previous buttons reach the player controls', () => {
  let next = 0, previous = 0;
  const h = harness({
    '#mini-next': { disabled: false, click: () => next++ },
    '#fp-prev': { disabled: false, click: () => previous++ }
  });
  attachMediaControlBridge(h.ipcRenderer, h.document);
  h.dispatch('next');
  h.dispatch('previous');
  assert.equal(next, 1);
  assert.equal(previous, 1);
});

test('disabled and unknown media actions are ignored', () => {
  let clicks = 0;
  const h = harness({
    '#mini-toggle': { disabled: true, click: () => clicks++ },
    '#mini-next': { disabled: false, click: () => clicks++ }
  });
  attachMediaControlBridge(h.ipcRenderer, h.document);
  h.dispatch('toggle');
  h.dispatch('not-a-media-action');
  assert.equal(clicks, 0);
});

test('media-control listener can be detached', () => {
  const h = harness();
  const dispose = attachMediaControlBridge(h.ipcRenderer, h.document);
  assert.equal(h.hasListener(), true);
  dispose();
  assert.equal(h.hasListener(), false);
});
