// The passport reports observations, not estimates of music listening.
export const PASSPORT_LIMIT = 250;

export function trackStatId(id) {
  if (typeof id !== 'string' || !id || id.length > 200) return '';
  try { const key='t_'+encodeURIComponent(id).replace(/\./g, '%2E'); return key.length<=1200?key:''; } catch { return ''; }
}

export function summarizeHistory(rows, id, complete) {
  const valid = rows.filter(r => String(r.id) === id && Number.isFinite(Number(r.playedAt)) && Number(r.playedAt) > 0);
  const times = valid.map(r => Number(r.playedAt));
  return { count: valid.length, first: times.length ? Math.min(...times) : null,
    last: times.length ? Math.max(...times) : null, complete: Boolean(complete) };
}
export function passportTime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return 'Нет замеров';
  const s = Math.floor(seconds);
  if (s < 60) return s + ' с';
  const mins = Math.floor(s / 60);
  if (mins < 60) return mins + ' мин';
  return Math.floor(mins / 60) + ' ч ' + mins % 60 + ' мин';
}
