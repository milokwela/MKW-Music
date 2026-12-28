'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { attachWheelScrollBridge } = require('../wheel-scroll.cjs');

function createNode(id, options = {}) {
  const node = {
    nodeType: 1,
    id,
    className: options.className || '',
    parentElement: null,
    scrollTop: options.scrollTop || 0,
    scrollHeight: options.scrollHeight || 100,
    clientHeight: options.clientHeight || 100,
    styles: { overflowY: options.overflowY || 'visible', lineHeight: options.lineHeight || '20px', visibility: options.visibility || 'visible', display: options.display || 'block' },
    closest(selector) {
      const selectors = selector.split(',').map(s => s.trim());
      for (let item = this; item; item = item.parentElement) {
        for (const part of selectors) {
          const idMatch = part.match(/^#([\w-]+)(?:\.([\w-]+))?$/);
          if (idMatch && item.id === idMatch[1] && (!idMatch[2] || item.className.split(/\s+/).includes(idMatch[2]))) return item;
        }
      }
      return null;
    }
  };
  return node;
}

function setup({ appHidden = false, mainScrollTop = 0, mainScrollHeight = 600, mainClientHeight = 300 } = {}) {
  const body = createNode('body');
  const app = createNode('app'); app.hidden = appHidden; app.parentElement = body;
  const main = createNode('main', { overflowY: 'auto', scrollTop: mainScrollTop, scrollHeight: mainScrollHeight, clientHeight: mainClientHeight }); main.parentElement = app;
  const dock = createNode('dock'); dock.parentElement = app;
  const elements = new Map([['#app', app], ['#app > main', main], ['#auth-screen', null]]);
  const document = {
    addEventListener(name, fn) { this.listener = fn; },
    removeEventListener() {},
    querySelector(selector) { return elements.get(selector) || null; }
  };
  const view = { innerHeight: 900, getComputedStyle: node => node.styles };
  const dispose = attachWheelScrollBridge(document, view);
  return { body, app, main, dock, document, view, dispose };
}

function wheel(target, deltaY, opts = {}) {
  return {
    target, deltaY, deltaMode: opts.deltaMode || 0, ctrlKey: Boolean(opts.ctrlKey),
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }
  };
}

test('wheel over ordinary page content scrolls the main page container', () => {
  const h = setup();
  const content = createNode('content'); content.parentElement = h.main;
  const event = wheel(content, 120);
  h.document.listener(event);
  assert.equal(h.main.scrollTop, 120);
  assert.equal(event.defaultPrevented, true);
});

test('wheel over the fixed bottom dock is routed to the main page container', () => {
  const h = setup();
  const button = createNode('bottom-nav-button'); button.parentElement = h.dock;
  const event = wheel(button, 100);
  h.document.listener(event);
  assert.equal(h.main.scrollTop, 100);
  assert.equal(event.defaultPrevented, true);
});

test('an inner scrollable list consumes the wheel until it reaches its edge', () => {
  const h = setup();
  const list = createNode('list', { overflowY: 'auto', scrollTop: 20, scrollHeight: 250, clientHeight: 100 });
  list.parentElement = h.main;
  const row = createNode('row'); row.parentElement = list;
  const event = wheel(row, 60);
  h.document.listener(event);
  assert.equal(list.scrollTop, 80);
  assert.equal(h.main.scrollTop, 0);
});

test('at the end of an inner list, wheel continues the page', () => {
  const h = setup();
  const list = createNode('list', { overflowY: 'auto', scrollTop: 150, scrollHeight: 250, clientHeight: 100 });
  list.parentElement = h.main;
  const row = createNode('row'); row.parentElement = list;
  const event = wheel(row, 60);
  h.document.listener(event);
  assert.equal(list.scrollTop, 150);
  assert.equal(h.main.scrollTop, 60);
});

test('a modal at its edge does not scroll the page behind it', () => {
  const h = setup();
  const sheet = createNode('sheet', { className: 'open', overflowY: 'auto', scrollTop: 100, scrollHeight: 200, clientHeight: 100 });
  sheet.parentElement = h.body;
  const row = createNode('row'); row.parentElement = sheet;
  const event = wheel(row, 60);
  h.document.listener(event);
  assert.equal(sheet.scrollTop, 100);
  assert.equal(h.main.scrollTop, 0);
  assert.equal(event.defaultPrevented, false);
});

test('Ctrl+wheel is left alone for browser zoom', () => {
  const h = setup();
  const event = wheel(h.main, 80, { ctrlKey: true });
  h.document.listener(event);
  assert.equal(h.main.scrollTop, 0);
  assert.equal(event.defaultPrevented, false);
});

test('line-mode wheels are converted into readable pixel steps', () => {
  const h = setup();
  const event = wheel(h.main, 3, { deltaMode: 1 });
  h.document.listener(event);
  assert.equal(h.main.scrollTop, 60);
});
