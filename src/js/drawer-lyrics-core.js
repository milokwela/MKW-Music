import {activeWordIndex} from './lyrics-timing.js';

// The viewport follows real line timestamps. The progress rail reflects the line's
// interval, not guessed word timing, including when a source only provides LRC.
export function lyricWindow(rows,time,duration=0) {
  const i=activeWordIndex(rows,time);
  if(i<0||!rows[i]?.text?.trim())return null;
  const line=rows[i],start=Number(line.t),next=rows[i+1],previous=rows[i-1];
  const nextAt=Number(next?.t),end=Number.isFinite(nextAt)&&nextAt>start?nextAt:Number(duration)>start?Number(duration):NaN;
  return {index:i,line,previous:previous?.text||'',next:next?.text||'',progress:Number.isFinite(end)?Math.max(0,Math.min(1,(time-start)/(end-start))):null};
}
