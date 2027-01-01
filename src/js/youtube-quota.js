// У поиска отдельный суточный лимит по тихоокеанскому времени.
// Ошибка сети, недоступное видео и запрет для конкретного сайта — не лимит.
const key = 'mkw.yt.search.break.v1';
let current;
// Other tabs share this origin's quota. Read the latest value on next use.
globalThis.window?.addEventListener('storage', e => {
  if (e.key === key || e.key === null) current = undefined;
});
const pacific = new Intl.DateTimeFormat('en-US', {timeZone:'America/Los_Angeles', year:'numeric', month:'2-digit', day:'2-digit'});
export function searchBlock(now = Date.now()) {
  if (current === undefined) {
    try { current = JSON.parse(localStorage.getItem(key)) || null; } catch { current = null; }
  }
  if (!current) return '';
  if (current.kind === 'daily' ? current.day === pacific.format(now) : current.until > now) return current.kind;
  current = null;
  try { localStorage.removeItem(key); } catch {}
  return '';
}
export function noteSearchError(status, data, retryAfter, now = Date.now()) {
  const reason = Array.isArray(data?.error?.errors) ? data.error.errors.map(x => x?.reason) : [];
  const daily = reason.some(r => r === 'quotaExceeded' || r === 'dailyLimitExceeded');
  const busy = status === 429 || reason.some(r => r === 'rateLimitExceeded' || r === 'userRateLimitExceeded');
  if (searchBlock(now) === 'daily' || !(daily || busy || status === 403 || status === 400 || status === 401)) return;
  const ms = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : retryAfter ? Date.parse(retryAfter) - now : 0;
  const until = now + Math.max(1000, ms || 60000);
  if (!daily && current?.until > until) return;
  current = daily ? {kind:'daily', day:pacific.format(now)}
    : {kind:busy ? 'busy' : 'denied', until};
  try { localStorage.setItem(key, JSON.stringify(current)); } catch {}
}
export function searchProblem(kind = searchBlock()) {
  if (kind === 'daily') return 'Лимит поиска YouTube исчерпан. Уже известные видео можно запускать без нового поиска.';
  if (kind === 'busy') return 'Слишком много запросов к поиску YouTube. Попробуйте позже.';
  if (kind === 'denied') return 'YouTube отклонил запрос поиска. Проверьте настройки доступа к API.';
  return '';
}
