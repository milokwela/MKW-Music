export const DAY_MS = 24 * 60 * 60 * 1000;
export const RETENTION_MS = 30 * DAY_MS;
export const EXPIRED_LABEL = 'Вложение удалено по истечении 30 дней';
export function isChatMessagePath(path) {
  const p = String(path).split('/');
  return p.length === 4 && p[0] === 'chats' && !!p[1] && p[2] === 'msgs' && !!p[3];
}
// Only binary chat attachments. Static stickers, profile media, track cards and captions are never removed.
export function makeMediaPlan(path, data, createMs, cutoffMs) {
  if (!isChatMessagePath(path) || !data || !Number.isSafeInteger(data.at) ||
      !Number.isSafeInteger(createMs) || data.at <= 0 || createMs <= 0 ||
      Math.max(data.at, createMs) > cutoffMs) return null;
  const keys = [], kinds = [];
  const img = typeof data.img === 'string' ? data.img : '';
  const voice = typeof data.voice === 'string' && /^data:audio\//i.test(data.voice);
  if (/^data:image\//i.test(img)) { keys.push('img'); kinds.push('photo'); }
  else if (/^data:audio\//i.test(img)) { keys.push('img'); kinds.push('voice'); }
  if (voice) { keys.push('voice'); kinds.push('voice'); }
  if ((voice || /^data:audio\//i.test(img)) && 'vdur' in data) keys.push('vdur');
  const circle = data.vid && data.vid.v === 1;
  if (circle) { keys.push('vid'); kinds.push('circle'); }
  if (!keys.length) return null;
  return { keys, kinds: [...new Set(kinds)], circle: !!circle,
    // An empty text gets an informational label for old app versions; real captions are untouched.
    fillEmptyText: typeof data.text === 'string' && data.text.length === 0 };
}
