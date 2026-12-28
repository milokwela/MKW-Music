'use strict';

const ACTION_SELECTORS = Object.freeze({
  toggle: ['#mini-toggle', '#fp-toggle'],
  next: ['#mini-next', '#fp-next'],
  previous: ['#fp-prev']
});

function attachMediaControlBridge(ipcRenderer, document) {
  const listener = (_event, action) => {
    const selectors = ACTION_SELECTORS[action];
    if (!selectors) return;
    for (const selector of selectors) {
      const button = document.querySelector(selector);
      if (button && !button.disabled) {
        button.click();
        return;
      }
    }
  };
  ipcRenderer.on('mkw:media-control', listener);
  return () => ipcRenderer.removeListener('mkw:media-control', listener);
}

module.exports = { ACTION_SELECTORS, attachMediaControlBridge };
