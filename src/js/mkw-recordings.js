// Only public recordings MKW has permission to distribute. Entries are part of
// the reviewed build. Never use a URL supplied by a listener, a playlist,
// shared track metadata, an expiring stream, a token or a third-party player.
// Each row uses the exact MKW catalogue ID, artist, version title, duration
// (seconds), permanent public HTTPS audio URL, and optional expiry in UTC.
// Example shape for an authorised file:
// {id:'123',artist:'Artist',title:'Title',duration:180,url:'https://media.example.invalid/123.m4a',until:'2027-12-31T00:00:00Z'}
const published = [
];
const norm = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
export function recordingIndex(rows) {
  const index = new Map();
  for (const item of rows) {
    const id = String(item.id || '');
    if (!id || !norm(item.title) || !norm(item.artist) || !(item.duration>0) || index.has(id)) throw new Error('Invalid recording metadata');
    const url = new URL(item.url);
    const until = item.until == null ? Infinity : Date.parse(item.until);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || Number.isNaN(until)) throw new Error('Invalid recording location or expiry');
    index.set(id, {...item,url:url.href,until});
  }
  return (track, now=Date.now()) => {
    const row = index.get(String(track?.id));
    if (!row || row.until <= now || norm(track.artist)!==norm(row.artist) || norm(track.title)!==norm(row.title)) return null;
    if (Number(track.duration)>0 && Math.abs(track.duration-row.duration)>3) return null;
    return row.url;
  };
}
export const publishedRecording = recordingIndex(published);
