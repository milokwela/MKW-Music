'use strict';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Produces a restorable BrowserWindow rectangle that always fits the selected
 * monitor's work area. Saved coordinates are clamped so a disconnected monitor
 * can never leave the app stranded off-screen.
 */
function fitWindowBounds(workArea, saved = null) {
  const x = Number.isFinite(workArea && workArea.x) ? workArea.x : 0;
  const y = Number.isFinite(workArea && workArea.y) ? workArea.y : 0;
  const areaWidth = Math.max(1, Number(workArea && workArea.width) || 1);
  const areaHeight = Math.max(1, Number(workArea && workArea.height) || 1);
  const maxWidth = Math.max(1, areaWidth - 24);
  const maxHeight = Math.max(1, areaHeight - 40);
  const minWidth = Math.min(960, maxWidth);
  const minHeight = Math.min(640, maxHeight);
  const defaultWidth = Math.min(1500, Math.max(minWidth, Math.round(areaWidth * 0.92)));
  const defaultHeight = Math.min(960, Math.max(minHeight, Math.round(areaHeight * 0.92)));
  const width = clamp(Number.isFinite(saved && saved.width) ? Math.round(saved.width) : defaultWidth, minWidth, maxWidth);
  const height = clamp(Number.isFinite(saved && saved.height) ? Math.round(saved.height) : defaultHeight, minHeight, maxHeight);
  const savedRectIsVisible = Boolean(
    saved &&
    saved.x < x + areaWidth &&
    saved.x + saved.width > x &&
    saved.y < y + areaHeight &&
    saved.y + saved.height > y
  );
  // If the monitor that owned the saved window was disconnected, don't pin
  // the restored app to the nearest screen edge: center it on the fallback.
  const left = savedRectIsVisible && Number.isFinite(saved.x)
    ? Math.round(saved.x)
    : x + Math.round((areaWidth - width) / 2);
  const top = savedRectIsVisible && Number.isFinite(saved.y)
    ? Math.round(saved.y)
    : y + Math.round((areaHeight - height) / 2);

  return {
    x: clamp(left, x, x + areaWidth - width),
    y: clamp(top, y, y + areaHeight - height),
    width,
    height,
    minWidth,
    minHeight,
    maximized: Boolean(saved && saved.maximized)
  };
}

module.exports = { fitWindowBounds };
