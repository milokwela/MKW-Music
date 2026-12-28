'use strict';

const ALLOWED_ACTIONS = new Set(['toggle', 'next', 'previous']);
const EVENT_NAME = 'mkw-desktop-media-control';

function attachMediaControlBridge(ipcRenderer, targetWindow) {
  const listener = (_event, action) => {
    if (!ALLOWED_ACTIONS.has(action)) return;
    if (!targetWindow || typeof targetWindow.dispatchEvent !== 'function' ||
        typeof targetWindow.CustomEvent !== 'function') return;
    targetWindow.dispatchEvent(new targetWindow.CustomEvent(EVENT_NAME, { detail: action }));
  };
  ipcRenderer.on('mkw:media-control', listener);
  return () => ipcRenderer.removeListener('mkw:media-control', listener);
}

module.exports = { ALLOWED_ACTIONS, EVENT_NAME, attachMediaControlBridge };
