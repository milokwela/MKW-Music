// A monotonic bridge between the media clock and UI consumers.
// Media clocks are authoritative when they move; a short extrapolation covers
// temporary WebView/API stalls without allowing paused or buffering audio to advance.
const validTime = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function createPlaybackClock({
  getMode,
  readSourceTime,
  isPlaying,
  isLoading,
  getRate = () => 1,
  now = () => performance.now(),
  stallAfterMs = 750,
  seekGraceMs = 1200,
  maxSourceLag = 0.75
}) {
  let initialized = false;
  let mode = null;
  let anchorTime = 0;
  let anchorAt = 0;
  let lastRaw = null;
  let lastAdvanceAt = 0;
  let lastReturned = 0;
  let holdUntil = 0;

  const anchor = (value, at, raw = value) => {
    anchorTime = Math.max(0, value);
    anchorAt = at;
    lastRaw = validTime(raw) ? raw : null;
    lastAdvanceAt = at;
  };

  function reset(value = 0) {
    const at = now();
    mode = getMode();
    anchorTime = validTime(value) ? value : 0;
    anchorAt = at;
    lastRaw = null;
    lastAdvanceAt = at;
    lastReturned = anchorTime;
    holdUntil = at + seekGraceMs;
    initialized = true;
    return anchorTime;
  }

  function read() {
    const at = now();
    const currentMode = getMode();
    let raw = readSourceTime();
    if (!validTime(raw)) raw = null;

    if (!initialized || currentMode !== mode) {
      mode = currentMode;
      const initial = raw ?? 0;
      anchor(initial, at, raw);
      lastReturned = initial;
      holdUntil = 0;
      initialized = true;
      return initial;
    }

    const running = Boolean(isPlaying());
    const buffering = Boolean(isLoading());
    const rateValue = Number(getRate());
    const rate = Number.isFinite(rateValue) && rateValue > 0 ? rateValue : 1;
    const elapsed = Math.max(0, at - anchorAt);
    const projected = anchorTime + (elapsed / 1000) * rate;

    // An old sample may still point to the position before a backwards seek.
    // Do not count time spent paused or buffering towards the projection.
    if (holdUntil && (!running || buffering)) {
      anchor(lastReturned, at, raw);
      if (raw !== null && Math.abs(raw - lastReturned) <= maxSourceLag) holdUntil = 0;
      return lastReturned;
    }

    // После явной перемотки коротко ждём, пока сам media source подтвердит новую позицию.
    if (at < holdUntil) {
      if (raw !== null && Math.abs(raw - projected) <= maxSourceLag) {
        anchor(raw, at, raw);
        lastReturned = raw;
        holdUntil = 0;
        return raw;
      }
      lastReturned = Math.max(lastReturned, projected);
      return lastReturned;
    }
    holdUntil = 0;

    // Пауза/буферизация фиксирует последнее известное положение.
    if (!running || buffering) {
      const frozen = Math.max(lastReturned, raw ?? 0);
      anchor(frozen, at, raw);
      lastReturned = frozen;
      return frozen;
    }

    if (raw !== null) {
      const rewound = lastRaw !== null && raw < lastRaw - maxSourceLag;
      if (rewound) {
        // A real source rewind is intentional (for example, an explicit seek backwards).
        anchor(raw, at, raw);
        lastReturned = raw;
        return raw;
      }

      const advanced = lastRaw === null || raw > lastRaw + 0.015;
      if (advanced) {
        lastRaw = raw;
        // API вернулся после задержки и догоняет расчётное время — не откатываем строки назад.
        if (at - lastAdvanceAt > stallAfterMs && raw < projected - maxSourceLag) {
          lastReturned = Math.max(lastReturned, projected);
          return lastReturned;
        }
        // A delayed source can resume before it has caught up with the extrapolated clock.
        // Do not move the displayed position backwards while it catches up.
        const monotonic = Math.max(lastReturned, raw);
        anchor(monotonic, at, raw);
        lastReturned = monotonic;
        return monotonic;
      }
    }

    if (at - lastAdvanceAt > stallAfterMs) {
      lastReturned = Math.max(lastReturned, projected);
      return lastReturned;
    }

    const value = raw ?? anchorTime;
    lastReturned = Math.max(lastReturned, value);
    return lastReturned;
  }

  return { read, reset };
}
