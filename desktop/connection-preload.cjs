'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('mkwConnection', {
  get: () => ipcRenderer.invoke('mkw:connection:get'),
  apply: (route) => ipcRenderer.invoke('mkw:connection:apply', route),
  check: () => ipcRenderer.invoke('mkw:connection:check')
});
