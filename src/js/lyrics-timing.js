// Pure helpers for real word-timed lyric data (NetEase YRC).
// LRC has line timestamps only; this parser never invents word timestamps.
function isCjk(char) {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(char || '');
}

function joinYrcWords(words) {
  let result = '';
  for (const word of words) {
    const current = String(word.text || '').trim();
    if (!current) continue;
    const previousChars = Array.from(result);
    const previous = previousChars[previousChars.length - 1] || '';
    const first = Array.from(current)[0] || '';
    const needsSpace = previous && /[\p{L}\p{N}]/u.test(previous) &&
      /[\p{L}\p{N}]/u.test(first) && !isCjk(previous) && !isCjk(first);
    if (needsSpace) result += ' ';
    result += current;
  }
  return result;
}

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
        text: body.slice(start, end).trim()
      };
    }).filter((word) => word.text.length > 0);
    if (!words.length) continue;
    words.sort((a, b) => a.t - b.t);
    const text = joinYrcWords(words);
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

export function wordProgress(word, time) {
  if (!word || !Number.isFinite(time)) return 0;
  const start = Number(word.t);
  if (!Number.isFinite(start)) return 0;
  const duration = Math.max(0.015, Number(word.d) || 0.24);
  const raw = (time - start) / duration;
  return Math.max(0, Math.min(1, Math.round(raw * 10000) / 10000));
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

// LRC даёт время начала строки, но не слов. Делаем явные оценочные интервалы
// внутри вокальной фразы, ограничивая их следующим тегом строки.
export function estimateWordTimes(lines, trackDuration, maxSecondsPerWord = 0.46) {
  if (!Array.isArray(lines)) return [];
  return lines.map((line, index) => {
    if (Array.isArray(line.words) && line.words.length) return line;
    const textWords = String(line.text || '').trim().match(/\S+/gu) || [];
    if (!textWords.length) return { ...line, words: [] };
    const start = Number(line.t) || 0;
    const next = Number(lines[index + 1]?.t);
    const duration = Number(trackDuration) || 0;
    const end = next > start ? next : duration > start ? duration : start + textWords.length * maxSecondsPerWord;
    const available = Math.max(0.08, end - start);
    const target=line.wordTiming==='estimated'&&Number(line.d)>0?Math.min(available,Number(line.d)):Math.min(available,textWords.length*maxSecondsPerWord);
    const weights = textWords.map((word) => Math.max(1, Array.from(word.replace(/[^\p{L}\p{N}]/gu, '')).length));
    const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    let cursor = start;
    const words = textWords.map((word, wordIndex) => {
      const d = target * weights[wordIndex] / total;
      const item = { text: word, t: cursor, d, estimated: true };
      cursor += d;
      return item;
    });
    return { ...line, words, wordTiming: 'estimated' };
  });
}


// A plain-text beta timeline is an honest estimate, not vocal recognition.
// Preserve repetitions and line order, exclude section labels, and distribute
// the available singing time by approximate syllable count instead of line count.
export function estimatePlainLines(text,duration,{intro=0,outro=0}={}) {
  const d=Number(duration);
  if(!Number.isFinite(d)||d<8)return [];
  const rows=String(text||'').split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!/^\[[^\]]+\]$/.test(s));
  if(rows.length<2)return [];
  const start=Math.max(0,Math.min(d*.15,Number(intro)||0));
  const end=Math.max(start+1,d-Math.min(d*.15,Math.max(0,Number(outro)||0)));
  const weights=rows.map(s=>Math.max(2,(s.match(/[aeiouyаеёиоуыэюя]+/gi)||[]).length,s.split(/\s+/).length*1.2));
  const total=weights.reduce((a,b)=>a+b,0);
  let at=start;
  return rows.map((text,i)=>{const span=(end-start)*weights[i]/total;const line={t:at,d:span,text,wordTiming:'estimated'};at+=span;return line;});
}

// Enhanced LRC has absolute per-word timestamps. Keep provider timing instead
// of converting these genuine markers into visible text or guessed offsets.
export function parseEnhancedLrc(raw) {
  if(typeof raw!=='string')return [];
  const offset=Number(raw.match(/\[offset:([+-]?\d+)\]/i)?.[1]||0)/1000;
  const sec=m=>Math.max(0,Number(m[1])*60+Number(m[2])+offset);
  const rows=[];
  for(const text of raw.split(/\r?\n/)){
    const m=text.match(/^\s*((?:\[\d+:\d+(?:\.\d+)?\])+)(.*)$/);
    if(!m)continue;
    const stamps=[...m[1].matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)],body=m[2].trim();
    const marks=[...body.matchAll(/<(\d+):(\d+(?:\.\d+)?)>/g)];
    const plain=body.replace(/<\d+:\d+(?:\.\d+)?>/g,'').trim();
    for(const time of stamps){
      const t=sec(time),line={t,text:plain};
      // Multiple identical lines with different timestamps cannot all share
      // the same absolute word markers, so keep only line timing in that case.
      if(stamps.length===1&&marks.length>=2&&marks.every((v,i)=>!i||sec(v)>=sec(marks[i-1]))&&Math.abs(sec(marks[0])-t)<2){
        const words=marks.slice(0,-1).map((x,i)=>({t:sec(x),d:sec(marks[i+1])-sec(x),text:body.slice(x.index+x[0].length,marks[i+1].index).trim()})).filter(w=>w.text&&w.d>0);
        const tail=body.slice(marks.at(-1).index+marks.at(-1)[0].length).trim();
        if(words.length>=1&&!tail){line.words=words;line.d=Math.max(.015,sec(marks.at(-1))-t);line.wordTiming='provider';}
      }
      rows.push(line);
    }
  }
  return rows.sort((a,b)=>a.t-b.t);
}
