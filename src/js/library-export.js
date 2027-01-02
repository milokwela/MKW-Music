// Portable library metadata only. Never request streaming URLs, audio, account
// credentials, listening history or files from another user's device.
const str = v => typeof v === 'string' ? v : '';
const oneLine = v => str(v).replace(/[\r\n\t]+/g, ' ').trim();
export const EXPORT_FORMATS = Object.freeze({
  csv: { ext:'csv', mime:'text/csv' },
  txt: { ext:'txt', mime:'text/plain' },
  json: { ext:'json', mime:'application/json' }
});
function trackMeta(t) {
  if (!t || !str(t.title).trim()) return null;
  return { title:str(t.title), artist:str(t.artist), album:str(t.album) };
}
const trackList = xs => Array.isArray(xs) ? xs.map(trackMeta).filter(Boolean) : [];
export function exportCollections(state, labels = {}) {
  const result = [];
  const likes = trackList(state.likes);
  if (likes.length || state.ready?.likes) result.push({ key:'likes',kind:'likes',name:labels.likes || 'Лайки',tracks:likes });
  for (const p of Array.isArray(state.playlists) ? state.playlists : []) {
    if (!p || typeof p.pid !== 'string' || !p.pid) continue;
    result.push({ key:'playlist:'+p.pid,kind:'playlist',name:str(p.name).trim() || labels.playlist || 'Плейлист',tracks:trackList(p.tracks) });
  }
  return result;
}
export function selectedCollections(collections, keys) {
  return collections.filter(c => keys.has(c.key)).map(c => ({kind:c.kind,name:c.name,tracks:c.tracks.map(trackMeta).filter(Boolean)}));
}
function csvCell(v) {
  // CSV files may be opened in spreadsheets. Quoting alone does not stop a formula.
  // JSON preserves the exact original metadata if a name has a leading formula character.
  let s = String(v ?? '');
  if (/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g,'""') + '"';
}
export function listText(groups) {
  return groups.map(group => {
    const lines = group.tracks.map(t => [oneLine(t.artist),oneLine(t.title)].filter(Boolean).join(' — '));
    return (groups.length > 1 ? ['# '+oneLine(group.name), ...lines] : lines).join('\n');
  }).join('\n\n');
}
export function makeLibraryExport(groups, format, now = new Date()) {
  if (!Object.hasOwn(EXPORT_FORMATS,format) || !Array.isArray(groups) || !groups.length) throw new Error('selection');
  const safe = groups.map(c => ({ kind:c.kind === 'likes' ? 'likes' : 'playlist', name:str(c.name), tracks:trackList(c.tracks) }));
  const count = safe.reduce((n,c)=>n+c.tracks.length,0);
  if (!count && format !== 'json') throw new Error('empty');
  const scope = safe.every(c=>c.kind==='likes')?'likes':safe.every(c=>c.kind==='playlist')?'playlists':'library';
  const date = now.toISOString().slice(0,10);
  let data;
  if (format === 'json') data = JSON.stringify({format:'mkw-library-v1', exportedAt:now.toISOString(), collections:safe},null,2)+'\n';
  else if (format === 'txt') data = '\uFEFF'+listText(safe)+'\n';
  else {
    const header = ['Track Name','Artist Name','Album','Playlist','Collection','Position'];
    const rows = [header.map(csvCell).join(',')];
    for (const c of safe) c.tracks.forEach((t,i)=>rows.push([t.title,t.artist,t.album,c.name,c.kind,i+1].map(csvCell).join(',')));
    data = '\uFEFF'+rows.join('\r\n')+'\r\n';
  }
  return {name:'MKW-'+scope+'-'+date+'.'+EXPORT_FORMATS[format].ext, mime:EXPORT_FORMATS[format].mime, data, count};
}
