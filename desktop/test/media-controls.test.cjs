'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { attachMediaControlBridge, EVENT_NAME } = require('../media-controls.cjs');

function harness() {
  const listeners = new Map();
  const events = [];
  class CustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
  }
  const ipcRenderer = {
    on: (name, callback) => listeners.set(name, callback),
    removeListener: (name, callback) => {
      if (listeners.get(name) === callback) listeners.delete(name);
    }
  };
  const targetWindow = {
    CustomEvent,
    dispatchEvent: (event) => { events.push(event); return true; }
  };
  return {
    ipcRenderer, targetWindow, events,
    dispatch: (action) => listeners.get('mkw:media-control')?.({}, action),
    hasListener: () => listeners.has('mkw:media-control')
  };
}

test('island pause command dispatches a direct player event', () => {
  const h = harness();
  attachMediaControlBridge(h.ipcRenderer, h.targetWindow);
  h.dispatch('toggle');
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].type, EVENT_NAME);
  assert.equal(h.events[0].detail, 'toggle');
});

test('island next and previous commands dispatch directly', () => {
  const h = harness();
  attachMediaControlBridge(h.ipcRenderer, h.targetWindow);
  h.dispatch('next');
  h.dispatch('previous');
  assert.deepEqual(h.events.map(event => event.detail), ['next', 'previous']);
});

test('unknown media actions are rejected', () => {
  const h = harness();
  attachMediaControlBridge(h.ipcRenderer, h.targetWindow);
  h.dispatch('stop');
  h.dispatch(null);
  assert.equal(h.events.length, 0);
});

test('media-control listener can be detached', () => {
  const h = harness();
  const dispose = attachMediaControlBridge(h.ipcRenderer, h.targetWindow);
  assert.equal(h.hasListener(), true);
  dispose();
  assert.equal(h.hasListener(), false);
});
