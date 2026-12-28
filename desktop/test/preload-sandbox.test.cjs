'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const preloadSource = fs.readFileSync(path.join(__dirname, '..', 'preload.cjs'), 'utf8');
const packageJson = require('../package.json');

function runPreloadInSandbox() {
  const exposed = new Map();
  const ipcListeners = new Map();
  const windowListeners = new Map();

  const contextBridge = {
    exposeInMainWorld(name, value) {
      exposed.set(name, value);
    }
  };
  const ipcRenderer = {
    on(name, callback) {
      ipcListeners.set(name, callback);
    },
    removeListener(name, callback) {
      if (ipcListeners.get(name) === callback) ipcListeners.delete(name);
    },
    send() {},
    invoke: async () => ({})
  };

  const sandboxWindow = {
    addEventListener(name, callback) {
      windowListeners.set(name, callback);
    }
  };
  const sandboxDocument = { body: null };
  const sandboxRequire = (name) => {
    if (name !== 'electron') {
      throw new Error(`Sandboxed preload cannot require "${name}"`);
    }
    return { contextBridge, ipcRenderer };
  };

  vm.runInNewContext(preloadSource, {
    require: sandboxRequire,
    window: sandboxWindow,
    document: sandboxDocument
  }, { filename: 'preload.cjs' });

  return { exposed, ipcListeners, windowListeners };
}

test('preload executes when sandboxed require permits only Electron', () => {
  const result = runPreloadInSandbox();
  assert.equal(result.exposed.has('mkwDesktop'), true);
  assert.equal(result.windowListeners.has('DOMContentLoaded'), true);
  assert.equal(result.ipcListeners.has('mkw:settings:open'), true);
});

test('desktop bridge reports the package version and exposes Windows settings', () => {
  const result = runPreloadInSandbox();
  const bridge = result.exposed.get('mkwDesktop');
  assert.equal(bridge.isDesktop, true);
  assert.equal(bridge.version, packageJson.version);
  assert.equal(typeof bridge.openSettings, 'function');
  assert.equal(typeof bridge.getSettings, 'function');
  assert.equal(typeof bridge.setSettings, 'function');
});

test('preload does not import local modules or package metadata', () => {
  const imports = preloadSource.split('\n').map((line) => line.trim()).filter((line) => line.includes('require('));
  assert.deepEqual(imports, ["const { contextBridge, ipcRenderer } = require('electron');"]);
});
