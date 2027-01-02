export const MAX_IMPORT = 300;
export const normalize = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const clean = s => String(s || '').trim().slice(0,300);
const name = a => typeof a === 'string' ? a : Array.isArray(a) ? a.map(name).filter(Boolean).join(', ') : clean(a?.name || a?.title);
function csv(text, sep) {
  const rows=[]; let row=[],field='',quoted=false;
  const cell=()=>{row.push(field.trim());field='';};
  const end=()=>{cell(); if(row.some(Boolean)) rows.push(row);row=[];};
  for(let i=0;i<text.length;i++) {
    const c=text[i];
    if(c==='"') { if(quoted&&text[i+1]==='"'){field+='"';i++;} else if(quoted||!field) quoted=!quoted; else field+=c; }
    else if(!quoted&&c===sep) cell();
    else if(!quoted&&c==='\n') end();
    else if(c!=='\r') field+=c;
  }
  end(); return rows;
}
const titleKeys = /^(track name|track title|track|title|song title|song name|song|name|название трека|название песни|название|трек|композиция|песня)$/;
const artistKeys = /^(artist name s|artist name|artist s|artist|artists|artists names|track artist|track artists|исполнитель|исполнители|артист|артисты|автор)$/;
const header = s => normalize(s).replace(/_/g,' ');
function fromJson(data) {
  let found=[];
  // MKW exports preserve playlist membership in JSON. The existing import
  // wizard imports the chosen file as one list; the original groups stay in
  // the portable archive. Accept titles without an artist as well.
  if(data?.format==='mkw-library-v1'&&Array.isArray(data.collections)){
    for(const c of data.collections)if(Array.isArray(c?.tracks))for(const t of c.tracks){
      if(typeof t?.title==='string'&&t.title.trim())found.push({title:clean(t.title),artist:name(t.artist)});
      if(found.length>20000)return found;
    }
    return found;
  }
  const walk=(v,depth=0)=>{
    if(depth>8||found.length>20000||!v||typeof v!=='object') return;
    if(Array.isArray(v)){v.forEach(x=>walk(x,depth+1));return;}
    const title=v.master_metadata_track_name||v.trackName||v.track_name||v.title||v.name;
    const artist=v.master_metadata_album_artist_name||v.artistName||v.artist_name||v.artists||v.artist||v.performer;
    if(title&&artist){found.push({title:clean(title),artist:name(artist)});return;}
    for(const k of ['tracks','items','track','songs','playlist','data','response','results','likedTracks','library','entries']) if(v[k])walk(v[k],depth+1);
  };
  walk(data);return found;
}
export function parseImport(text, order='artist-first') {
  const raw=String(text||'').replace(/^\uFEFF/,'').trim();
  if(!raw)return {tracks:[],total:0,ignored:0,issue:''};
  if(/^https?:\/\/[^\s]+$/i.test(raw))return {tracks:[],total:0,ignored:0,issue:'link'};
  let rows=[];
  if(/^[\[{]/.test(raw)) {
    try {rows=fromJson(JSON.parse(raw)); if(!rows.length)return {tracks:[],total:0,ignored:0,issue:'json'};}catch{return {tracks:[],total:0,ignored:0,issue:'json'};}
  } else {
    for(const sep of ['\t',';',',']) {
      const r=csv(raw,sep), cols=(r[0]||[]).map(header);
      const ti=cols.findIndex(c=>titleKeys.test(c)),ai=cols.findIndex(c=>artistKeys.test(c));
      if(ti>=0&&ai>=0&&ti!==ai){rows=r.slice(1).map(v=>({title:v[ti],artist:v[ai]}));break;}
    }
    if(!rows.length && (order==='title-lines'||order==='artist-lines')) {
      const lines=raw.split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!/^\d{1,2}:\d{2}(?::\d{2})?$|^https?:\/\/|^#/.test(s));
      for(let i=0;i<lines.length;i+=2) rows.push(order==='title-lines'?{title:lines[i],artist:lines[i+1]||''}:{artist:lines[i],title:lines[i+1]||''});
    }
    if(!rows.length) {
      for(let line of raw.split(/\r?\n/)) {
        line=line.trim().replace(/^\s*(?:\d+[.)]|[•▪])\s*/,'');
        if(/^#EXTINF:/i.test(line))line=line.replace(/^#EXTINF:[^,]*,/i,'');
        else if(!line||/^#|^https?:\/\/|^file:\/\//i.test(line))continue;
        const parts=line.split(/\s+[-–—−]\s+|\t+/);
        if(parts.length>=2) { const a=parts.shift(),b=parts.join(' - '); rows.push(order==='title-first'?{title:a,artist:b}:{artist:a,title:b}); }
        else if(line.length>1)rows.push({artist:'',title:line});
      }
    }
  }
  const seen=new Set(), tracks=[];
  for(const row of rows) {
    const t={artist:clean(row.artist),title:clean(row.title)};
    const k=normalize(t.artist)+'|'+normalize(t.title);
    if(!normalize(t.title)||seen.has(k))continue;
    seen.add(k);tracks.push(t);
  }
  return {tracks:tracks.slice(0,MAX_IMPORT),total:tracks.length,ignored:rows.length-tracks.length,issue:''};
}
function baseTitle(s){return normalize(String(s||'').replace(/\s*[([]\s*(?:feat\.?|ft\.?)[^\])]*[\])]/gi,'').replace(/\s*[-–—]?\s*\b(?:feat\.?|ft\.?)\s+.+$/i,''));}
function overlap(a,b) {
  const left=new Set(a.split(' ').filter(Boolean)),right=new Set(b.split(' ').filter(Boolean));
  let hits=0;for(const x of left)if(right.has(x))hits++;
  return hits/Math.max(left.size,right.size,1);
}
export function rankImport(q, tracks) {
  const title=baseTitle(q.title),artist=normalize(q.artist);
  if(!title)return [];
  return tracks.filter(t=>t?.id).map(t=>{
    const tt=baseTitle(t.title),ta=normalize(t.artist);
    const ts=tt===title?1:overlap(title,tt);
    const as=!artist?1:ta===artist?1:overlap(artist,ta);
    return {track:t,score:ts*0.7+as*0.3,safe:ts>=0.86&&as>=0.75};
  }).filter(x=>x.score>=0.48).sort((a,b)=>b.score-a.score).slice(0,5);
}
