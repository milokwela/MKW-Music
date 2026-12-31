// Verify recording identity before applying timestamps. A matching duration alone is never identity.
const translitMap = {а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'sch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya'};
export const lyricNorm = s => String(s||'').normalize('NFKC').toLowerCase().replace(/[а-яё]/g,c=>translitMap[c]??c).replace(/[^\p{L}\p{N}]+/gu,'');
export const lyricTitle = s => String(s||'').replace(/\s*[(\[]\s*(?:feat\.?|ft\.?|official (?:audio|video)|lyrics?)\b[^)\]]*[)\]]/gi,'').trim();
export const variant = s => /\b(?:slow(?:ed)?|sped|speed|nightcore|daycore|remix|edit|live|cover|version|remaster|instrumental|karaoke|reverb|mix)\b|замедл|ускор|ремикс|кавер|версия|инструментал/i.test(String(s||''));
function artists(s) {
  return String(s||'').split(/,|&|\s+feat\.?\s+|\s+ft\.?\s+|\s+x\s+|\s+with\s+/i).map(lyricNorm).filter(Boolean);
}
export function lyricMatch(candidate, track, actualDuration) {
  const title=lyricTitle(candidate.trackName||candidate.name||candidate.title);
  const want=lyricTitle(track.title);
  const foundArtists=artists(candidate.artistName||candidate.artist);
  const expected=artists(track.artist);
  if (!lyricNorm(title)||lyricNorm(title)!==lyricNorm(want)||!expected.length||!foundArtists.includes(expected[0])) return -1;
  const d=Number(candidate.duration||candidate.dur)||0, dur=Number(actualDuration)||0;
  if(dur>0&&d>0&&Math.abs(d-dur)>Math.max(3, dur*.025)) return -1;
  // A recording variant must have a duration confirmation; metadata alone isn't enough.
  if(variant(want)&&(!d||!dur))return -1;
  return (candidate.wordSynced?12: candidate.syncedLyrics||candidate.synced?8:2)+(d&&dur?4:0);
}
