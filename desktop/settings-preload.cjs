'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mkwSettings', {
  get: () => ipcRenderer.invoke('mkw:settings:get'),
  set: (patch) => ipcRenderer.invoke('mkw:settings:set', patch),
  close: () => ipcRenderer.send('mkw:settings:close'),
  onChange: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, settings) => callback(settings);
    ipcRenderer.on('mkw:settings:changed', listener);
    return () => ipcRenderer.removeListener('mkw:settings:changed', listener);
  }
});
