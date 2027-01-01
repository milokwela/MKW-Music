// Only a file explicitly paired with this account and catalogue ID may play.
// The index stores catalogue metadata. Blobs never enter queues, sync or logs.
const dbName = 'mkw-device-files-v1';
const indexKey = uid => dbName + ':' + uid;
const known = new Map();
let opening = null;
function database() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('files');
      req.result.createObjectStore('tracks').createIndex('owner', 'owner');
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('busy'));
    req.onsuccess = () => {
      req.result.onversionchange = () => { req.result.close(); opening = null; };
      resolve(req.result);
    };
  }).catch(e => { opening = null; throw e; });
  return opening;
}
async function run(stores, mode, operation) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const timer = setTimeout(() => { try { tx.abort(); } catch {} reject(new Error('timeout')); }, 12000);
    try {
      const request = operation(name => tx.objectStore(name));
      tx.oncomplete = () => { clearTimeout(timer); resolve(request.result); };
      tx.onabort = () => { clearTimeout(timer); reject(tx.error || new Error('abort')); };
    } catch (e) { clearTimeout(timer); tx.abort(); reject(e); }
  });
}
function index(uid) {
  if (!known.has(uid)) {
    let keys;
    try { keys = JSON.parse(localStorage.getItem(indexKey(uid))); } catch {}
    known.set(uid, new Set(Array.isArray(keys) ? keys : []));
  }
  return known.get(uid);
}
function updateIndex(uid, ids) {
  known.set(uid, ids);
  try { localStorage.setItem(indexKey(uid), JSON.stringify([...ids])); } catch {}
}
export function hasDeviceFile(uid, track) {
  return Boolean(uid && track?.id && index(uid).has(String(track.id)));
}
export async function deviceTracks(uid) {
  if (!uid) return [];
  const entries = await run(['tracks'], 'readonly', get => get('tracks').index('owner').getAll(uid));
  updateIndex(uid, new Set(entries.map(e => String(e.track.id))));
  return entries.sort((a,b) => b.at-a.at).map(e => e.track);
}
export async function deviceFile(uid, track) {
  if (!hasDeviceFile(uid, track)) return null;
  return run(['files'], 'readonly', get => get('files').get([uid, String(track.id)]));
}
export async function setDeviceFile(uid, track, file) {
  if (!uid || !track?.id) throw new Error('account');
  if (file && (!(file instanceof Blob) || !file.size || (file.type && !file.type.startsWith('audio/') && file.type !== 'application/ogg'))) throw new Error('type');
  const key = [uid, String(track.id)];
  const {id,title,artist,album,artwork,duration,ytId,auId,previewUrl} = track;
  await run(['tracks','files'], 'readwrite', get => {
    if (!file) {
      get('tracks').delete(key);
      return get('files').delete(key);
    }
    get('tracks').put({owner:uid, at:Date.now(), track:{id,title,artist,album,artwork,duration,ytId,auId,previewUrl}}, key);
    return get('files').put(file.slice(0, file.size, file.type), key);
  });
  const ids = index(uid);
  if (file) ids.add(key[1]); else ids.delete(key[1]);
  updateIndex(uid, ids);
}
