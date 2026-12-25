'use strict';
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('mkwSettings', {
  get: () => ipcRenderer.invoke('mkw:settings:get'),
  set: (patch) => ipcRenderer.invoke('mkw:settings:set', patch),
  checkUpdates: () => ipcRenderer.invoke('mkw:updates:check'),
  installUpdate: () => ipcRenderer.invoke('mkw:updates:install'),
  close: () => ipcRenderer.send('mkw:settings:close'),
  onChange: (callback) => subscribe('mkw:settings:changed', callback),
  onUpdateState: (callback) => subscribe('mkw:updates:state', callback),
  onDiscordState: (callback) => subscribe('mkw:discord:state', callback)
});
