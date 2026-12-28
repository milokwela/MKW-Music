'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mkwIsland', {
  onState: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('mkw:island:state', listener);
    return () => ipcRenderer.removeListener('mkw:island:state', listener);
  },
  onSize: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, size) => callback(size);
    ipcRenderer.on('mkw:island:size', listener);
    return () => ipcRenderer.removeListener('mkw:island:size', listener);
  },
  action: (name) => ipcRenderer.send('mkw:island:control', name),
  seek: (seconds) => ipcRenderer.send('mkw:island:seek', seconds)
});

