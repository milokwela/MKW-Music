// Pure helpers for real word-timed lyric data (NetEase YRC).
// LRC has line timestamps only; this parser never invents word timestamps.
export function parseNeteaseYrc(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const result = [];
  for (const sourceLine of raw.split(/\r?\n/)) {
    const lineMatch = sourceLine.match(/^\s*\[(\d+),(\d+)\](.*)$/);
    if (!lineMatch) continue;
    const body = lineMatch[3];
    const marks = [...body.matchAll(/\((\d+),(\d+),(\d+)\)/g)];
    if (!marks.length) continue;
    const words = marks.map((mark, index) => {
      const start = mark.index + mark[0].length;
      const end = marks[index + 1]?.index ?? body.length;
      return {
        t: Number(mark[1]) / 1000,
        d: Number(mark[2]) / 1000,
        text: body.slice(start, end)
      };
    }).filter((word) => word.text.length > 0);
    if (!words.length) continue;
    words.sort((a, b) => a.t - b.t);
    const text = words.map((word) => word.text).join('');
    if (!text.trim()) continue;
    result.push({
      t: Number(lineMatch[1]) / 1000,
      d: Number(lineMatch[2]) / 1000,
      text,
      words
    });
  }
  return result.sort((a, b) => a.t - b.t);
}

export function activeWordIndex(words, time) {
  if (!Array.isArray(words) || !words.length || !Number.isFinite(time)) return -1;
  let low = 0, high = words.length - 1, found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (Number(words[mid].t) <= time) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return found;
}

export function scaleTimedLyrics(lines, factor) {
  if (!Array.isArray(lines) || !Number.isFinite(factor) || factor <= 0) return lines || [];
  return lines.map((line) => ({
    ...line,
    t: Number(line.t) * factor,
    d: Number.isFinite(Number(line.d)) ? Number(line.d) * factor : line.d,
    words: Array.isArray(line.words)
      ? line.words.map((word) => ({
          ...word,
          t: Number(word.t) * factor,
          d: Number.isFinite(Number(word.d)) ? Number(word.d) * factor : word.d
        }))
      : line.words
  }));
}
