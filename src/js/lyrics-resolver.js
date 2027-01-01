import {lyricMatch,lyricTitle,lyricNorm} from './lyrics-match.js';
// Identity and timing accuracy are separate. A correct artist/title with a
// different duration is still useful as plain text; never attach its timestamps
// as if this were the same recording.
export function rankLyrics(rows,track,duration) {
  return rows.filter(r=>r&&(r.syncedLyrics||r.wordSynced||r.synced||r.plainLyrics||r.plain))
    .map(r=>{
      const identity=lyricMatch(r,track,0,{identityOnly:true});
      const exact=lyricMatch(r,track,duration);
      const timed=Boolean(r.wordSynced||r.syncedLyrics||r.synced);
      const dt=Number(r.duration||r.dur)||0;
      return {...r,identity,exact,timed,rank:identity<0?-1:(exact>=0&&timed?100+exact:timed?30:20)+(dt?1:0)};
    }).filter(r=>r.identity>=0).sort((a,b)=>b.rank-a.rank);
}
export function lyricsText(r,parseLrc,parseYrc){
  return r.plainLyrics||r.plain||parseLrc(r.syncedLyrics||r.synced||'').map(l=>l.text).filter(Boolean).join('\n')||
    parseYrc(r.wordSynced||'').map(l=>l.text).join('\n');
}
export function equivalentText(a,b) {
  const norm=s=>new Set(String(s||'').split('\n').map(lyricNorm).filter(x=>x.length>=9));
  const x=norm(a), y=norm(b);if(x.size<3||y.size<3)return false;
  return [...x].filter(s=>y.has(s)).length/Math.min(x.size,y.size)>=.8;
}
export function recordingKey(t){return t?[t.id,lyricNorm(lyricTitle(t.title)),lyricNorm(t.artist)].join('|'):'';}
