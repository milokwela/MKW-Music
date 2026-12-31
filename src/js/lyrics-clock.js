// Lyrics follow the active media clock, not an unconstrained UI extrapolation.
// Small extrapolation smooths quantized iframe updates; stale samples stop moving.
export function createLyricsClock({now=()=>performance.now(), maxLead=.12}={}) {
  let raw=null, at=0, value=0, mode='', seek=null, seekAt=0;
  function reset(position=null) {
    raw=null; at=now(); value=position??0; seek=position; seekAt=at; mode='';
  }
  function read(sample) {
    const t=now(), r=Number(sample.time);
    if (!Number.isFinite(r)||r<0) return value;
    if (sample.key!==mode) { mode=sample.key; raw=null; at=t; if(seek===null)value=r; }
    if(seek!==null) {
      if(Math.abs(r-seek)>.5 && t-seekAt<1200)return seek;
      seek=null;raw=null;
    }
    if(raw===null||Math.abs(r-raw)>1.25||r<raw-.15){ raw=r;at=t;value=r;return value; }
    if(!sample.playing||sample.loading){raw=r;at=t;value=r;return value;}
    if(r!==raw){raw=r;at=t;}
    const lead=sample.interpolate?Math.min(maxLead,Math.max(0,t-at)/1000*(Number(sample.rate)||1)):0;
    // Freeze rather than predicting an entire buffering gap; correct source jumps.
    value=sample.interpolate?Math.min(r+maxLead,Math.max(r+lead,value)):r;
    return value;
  }
  return {read,reset};
}
