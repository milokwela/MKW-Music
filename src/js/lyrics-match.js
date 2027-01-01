// Verify recording identity before applying timestamps. A matching duration alone is never identity.
const translitMap = {а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'sch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya'};
export const lyricNorm = s => String(s||'').normalize('NFKC').toLowerCase().replace(/[а-яё]/g,c=>translitMap[c]??c).replace(/[^\p{L}\p{N}]+/gu,'');
export const lyricTitle = s => String(s||'').replace(/\s*[(\[]\s*(?:feat\.?|ft\.?|official (?:audio|video)|lyrics?)\b[^)\]]*[)\]]/gi,'').trim();
export const variant = s => /\b(?:slow(?:ed)?|sped|speed|nightcore|daycore|remix|edit|live|cover|version|remaster|instrumental|karaoke|reverb|mix)\b|замедл|ускор|ремикс|кавер|версия|инструментал/i.test(String(s||''));
function artists(s) {
  return String(s||'').split(/,|&|\s+feat\.?\s+|\s+ft\.?\s+|\s+x\s+|\s+with\s+/i).map(lyricNorm).filter(Boolean);
}
export function lyricMatch(candidate, track, actualDuration, {identityOnly=false}={}) {
  const title=lyricTitle(candidate.trackName||candidate.name||candidate.title);
  const want=lyricTitle(track.title);
  const foundArtists=artists(candidate.artistName||candidate.artist);
  const expected=artists(track.artist);
  if (!lyricNorm(title)||lyricNorm(title)!==lyricNorm(want)||!expected.length||!foundArtists.includes(expected[0])) return -1;
  if(identityOnly)return 1;
  const d=Number(candidate.duration||candidate.dur)||0, dur=Number(actualDuration)||0;
  if(dur>0&&d>0&&Math.abs(d-dur)>Math.max(3, dur*.025)) return -1;
  // A recording variant must have a duration confirmation; metadata alone isn't enough.
  if(variant(want)&&(!d||!dur))return -1;
  return (candidate.wordSynced?12: candidate.syncedLyrics||candidate.synced?8:2)+(d&&dur?4:0);
}

// Strip speed tags only. Never strip a remix, cover or live credit.
export function originalVersion(title) {
  const m=String(title).trim().match(/^(.+?)(?:\s*[(\[]\s*|\s+[-–—|]?\s*)((?:(?:super|ultra|extra|very|slightly)\s+)?(?:slowed(?:\s+down)?|slowen|slow(?:\s+down)?|sped[ -]?up|speed(?:ed)?[ -]?up|nightcore|daycore|замедленн?ая|ускоренн?ая)(?:\s*(?:\+|&|and)?\s*reverb)?(?:\s+(?:version|версия))?)\s*[)\]]?$/i);
  if(!m)return null;
  return {title:m[1].trim(),slow:/slow|daycore|замедл/i.test(m[2])};
}
export function versionFactor(v,actual,base){
  const k=actual/base;
  return Number.isFinite(k)&&k>0&&(v.slow?k>=.98&&k<=2.3:k>=.45&&k<=1.02)?k:null;
}
export function parseTicket(text){
  if(!/^Неправильный текст песни/m.test(text))return null;
  const id=text.match(/^ID: ([^\r\n]+)/m)?.[1]?.trim();
  const label=text.match(/^Трек: (.+)$/m)?.[1]||'';
  const i=label.lastIndexOf(' — ');
  return id&&i>0?{id,title:label.slice(0,i),artist:label.slice(i+3),duration:Number(text.match(/Длительность: (\d+)/)?.[1])||0}:null;
}

// Only offer title-equivalent original recordings. An unfamiliar performer must be confirmed.
export function originalCandidates(rows, version, actualDuration, track) {
  if(!version||!actualDuration)return [];
  const seen=new Set();
  return rows.filter(r=>r && (r.syncedLyrics||r.plainLyrics||r.wordSynced||r.synced||r.plain))
    .filter(r=>lyricNorm(lyricTitle(r.trackName||r.title||r.name))===lyricNorm(version.title)
      && lyricMatch(r,{title:version.title,artist:track.artist},0,{identityOnly:true})>=0)
    .map(r=>({...r, sameArtist:lyricMatch(r,{title:version.title,artist:track.artist},0)>=0,
      factor:versionFactor(version,actualDuration,Number(r.duration||r.dur))}))
    .sort((a,b)=>Number(b.sameArtist)-Number(a.sameArtist)||Number(Boolean(b.factor&&b.syncedLyrics))-Number(Boolean(a.factor&&a.syncedLyrics)))
    .filter(r=>{const key=lyricNorm(r.artistName||r.artist)+'|'+String(r.duration||r.dur||0);if(seen.has(key))return false;seen.add(key);return true;}).slice(0,8);
}
