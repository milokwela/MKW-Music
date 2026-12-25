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
  action: (name) => ipcRenderer.send('mkw:media-control', name),
  seek: (seconds) => ipcRenderer.send('mkw:island:seek', seconds),
  dragStart: () => ipcRenderer.send('mkw:island:drag-start')
});

window.addEventListener('DOMContentLoaded', () => {
  document.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('button, #timeline')) window.mkwIsland?.dragStart();
  }, true);
});
