export const CACHE_FIELDS=['likes','playlists','history'];
const KEY='mkw.library.snapshot.v1.';
const MAX_AGE=30*24*60*60*1000;
export function readLibrarySnapshot(storage,uid,now=Date.now()){
  if(!uid)return {};
  try{const data=JSON.parse(storage.getItem(KEY+uid)||'{}');if(!data||!Number.isFinite(data.at)||now-data.at>MAX_AGE||now<data.at)return {};
    const result={};for(const key of CACHE_FIELDS)if(Array.isArray(data[key]))result[key]=data[key];return result;
  }catch{return {};}
}
export function writeLibrarySnapshot(storage,uid,fields,now=Date.now()){
  if(!uid)return;
  try{const data={...readLibrarySnapshot(storage,uid,now),at:now};for(const key of CACHE_FIELDS)if(Array.isArray(fields[key]))data[key]=fields[key];storage.setItem(KEY+uid,JSON.stringify(data));}catch{}
}
export function clearLibrarySnapshot(storage,uid){try{if(uid)storage.removeItem(KEY+uid);}catch{}}
