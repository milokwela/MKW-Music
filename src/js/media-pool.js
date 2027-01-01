// Keep a bounded number of existing HTML media sessions alive. No separate
// file downloads: the browser manages its normal streaming buffers.
export function createMediaPool({ create, release, limit = () => 7, now = () => Date.now() }) {
  const entries = new Map();
  const touch = (e) => { e.used = now(); return e; };
  const valid = (e) => e && !e.el.error;
  function drop(key, protectedEls = []) {
    const e = entries.get(key);
    if (!e || protectedEls.includes(e.el)) return false;
    entries.delete(key); release(e.el); return true;
  }
  function trim(protectedEls = [], prefer = []) {
    const keep = new Set(prefer);
    const candidates = [...entries.values()].filter(e => !protectedEls.includes(e.el))
      .sort((a,b) => Number(keep.has(a.key))-Number(keep.has(b.key)) || a.used-b.used);
    while (entries.size > Math.max(1,limit()) && candidates.length) drop(candidates.shift().key,protectedEls);
  }
  function get(key) {
    const e = entries.get(key);
    if (!valid(e)) return null;
    return touch(e);
  }
  function prepare(key, source, protectedEls = [], prefer = []) {
    let existing = entries.get(key);
    if (valid(existing) && existing.url === source.url) return touch(existing);
    // Never replace a source in an actively playing/crossfading element.
    if (existing && protectedEls.includes(existing.el)) return null;
    if (existing) drop(key,protectedEls);
    const el = create();
    const e = touch({ ...source, key, el });
    entries.set(key,e);trim([...protectedEls,el],prefer);
    return e;
  }
  function byElement(el) { return [...entries.values()].find(e=>e.el===el)||null; }
  function forget(el, protectedEls=[]) {
    const e=byElement(el);return e?drop(e.key,protectedEls):false;
  }
  function all(){return [...entries.values()];}
  return { get, prepare, drop, trim, byElement, forget, all };
}
export function bufferAtStart(el) {
  try {
    // readyState may describe the end of a previously played track, not its start.
    for(let i=0;i<el.buffered.length;i++)if(el.buffered.start(i)<.25&&el.buffered.end(i)>=1.25)return true;
    return el.currentTime<.25&&el.readyState>=3;
  }catch{return false;}
}
