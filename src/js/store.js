// Данные пользователя в Firestore: лайки, плейлисты, история.
// users/{uid}/likes/{trackId}, users/{uid}/playlists/{id}, users/{uid}/history/{auto}
import { countPlay } from './tplays.js';
import { db } from './firebase.js';
import {
  collection, doc, setDoc, deleteDoc, addDoc, updateDoc, onSnapshot, query, orderBy, limit, increment, writeBatch, getDocs,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { pickTrack } from './utils.js';
import { trackStatId } from './passport-core.js';
import { mergeWaveHistory } from './wave-core.js';
import { readLibrarySnapshot,writeLibrarySnapshot,clearLibrarySnapshot } from './library-cache.js';

const MAX_PLAYLIST = 300;
const HISTORY_LIMIT = 50;

export const state = { uid: null, likes: [], playlists: [], history: [], profile: {}, ready:{likes:false,playlists:false,history:false}, fresh:{likes:false,playlists:false,history:false}, errors:{} };
const listeners = new Set();
let unsubs = [],snapshotTimer=0,pendingSnapshot={};
function flushSnapshot(){
  clearTimeout(snapshotTimer);snapshotTimer=0;
  if(state.uid&&Object.keys(pendingSnapshot).length)writeLibrarySnapshot(localStorage,state.uid,pendingSnapshot);
  pendingSnapshot={};
}
function queueSnapshot(key,value){
  pendingSnapshot[key]=value;
  if(!snapshotTimer)snapshotTimer=setTimeout(flushSnapshot,400);
}
if(typeof window!=='undefined'){window.addEventListener('pagehide',flushSnapshot);window.addEventListener('mkw-before-update',flushSnapshot);}


export function onStore(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(what) { listeners.forEach((fn) => { try { fn(what); } catch (e) { console.error(e); } }); }

export function startStore(uid) {
  if(state.uid===uid&&unsubs.length)return;
  stopStore(false);
  state.uid=uid;
  const saved=readLibrarySnapshot(localStorage,uid);
  for(const key of ['likes','playlists','history'])if(Array.isArray(saved[key]))state[key]=saved[key];
  const base = (name) => collection(db, 'users', uid, name);
  const watch = (q, key, map) => onSnapshot(
    q,{includeMetadataChanges:true},
    (snap) => { if(state.uid!==uid)return;const next=snap.docs.map(map);
      const fresh=!snap.metadata?.fromCache&&!snap.metadata?.hasPendingWrites;
      const freshnessChanged=state.fresh[key]!==fresh;state.fresh[key]=fresh;
      // The first Firestore cache snapshot can be empty while the server is
      // still connecting. Never overwrite a known library with that placeholder.
      if(snap.metadata?.fromCache&&!next.length&&!state.ready[key])return;
      if(state.ready[key]&&!state.errors[key]&&!snap.docChanges().length){if(freshnessChanged)emit(key);return;}
      state[key]=next;state.ready[key]=true;delete state.errors[key];
      if(!snap.metadata?.fromCache||next.length)queueSnapshot(key,next);emit(key);},
    (err) => {if(state.uid!==uid)return;state.errors[key]=true;state.fresh[key]=false;emit(key);console.error('Firestore',key,err);} ,
  );
  unsubs = [
    watch(query(base('likes'), orderBy('likedAt', 'desc')), 'likes', (d) => ({ ...d.data(), id: d.id })),
    watch(query(base('playlists'), orderBy('createdAt', 'asc')), 'playlists', (d) => ({ ...d.data(), pid: d.id })),
    watch(query(base('history'), orderBy('playedAt', 'desc'), limit(HISTORY_LIMIT)), 'history', (d) => ({ ...d.data(), hid: d.id })),
    onSnapshot(doc(db, 'users', uid), (snap) => { state.profile = snap.exists() ? snap.data() : {}; emit('profile'); }, (err) => console.error('Firestore profile', err)),
  ];
}

export function stopStore(clear=true) {
  flushSnapshot();
  if(clear)clearLibrarySnapshot(localStorage,state.uid);
  unsubs.forEach((u) => u());
  unsubs = [];
  state.uid = null;
  state.likes = [];
  state.playlists = [];
  state.history = [];
  state.profile = {};state.ready={likes:false,playlists:false,history:false};state.fresh={likes:false,playlists:false,history:false};state.errors={};
  pendingSec = 0;
}

const need = () => { if (!state.uid) throw new Error('Не выполнен вход'); return state.uid; };

// ---- лайки ----
export function isLiked(id) { return state.likes.some((t) => t.id === String(id)); }

export async function toggleLike(track) {
  const uid = need();
  const t = pickTrack(track);
  if (!t.id) return false;
  const ref = doc(db, 'users', uid, 'likes', t.id);
  if (isLiked(t.id)) { await deleteDoc(ref); return false; }
  await setDoc(ref, { ...t, likedAt: Date.now() });
  return true;
}

// ---- плейлисты ----
export async function createPlaylist(name, firstTrack) {
  const uid = need();
  const tracks = firstTrack ? [pickTrack(firstTrack)] : [];
  const ref = await addDoc(collection(db, 'users', uid, 'playlists'), {
    name: String(name).trim().slice(0, 60) || 'Плейлист', tracks, createdAt: Date.now(),
  });
  return ref.id;
}

// импорт (1.6): плейлист сразу со списком треков — одной записью
export async function createPlaylistWith(name, tracks) {
  const uid = need();
  const seen = new Set();
  const list = tracks.map(pickTrack).filter((t) => t.id && !seen.has(t.id) && seen.add(t.id)).slice(0, MAX_PLAYLIST);
  const ref = await addDoc(collection(db, 'users', uid, 'playlists'), { name: String(name).trim().slice(0, 60) || 'Плейлист', tracks: list, createdAt: Date.now() });
  return ref.id;
}
// импорт (1.6): много лайков подряд; порядок сохраняется (первый в списке — самый свежий)
export async function likeMany(tracks) {
  const uid = need();
  const now = Date.now(); let n = 0;
  for (let i = 0; i < tracks.length; i++) {
    const t = pickTrack(tracks[i]);
    if (!t.id || isLiked(t.id)) continue;
    await setDoc(doc(db, 'users', uid, 'likes', t.id), { ...t, likedAt: now - i });
    n += 1;
  }
  return n;
}

export function renamePlaylist(pid, name) {
  return updateDoc(doc(db, 'users', need(), 'playlists', pid), { name: String(name).trim().slice(0, 60) || 'Плейлист' });
}

export function deletePlaylist(pid) { return deleteDoc(doc(db, 'users', need(), 'playlists', pid)); }

export function getPlaylist(pid) { return state.playlists.find((p) => p.pid === pid) || null; }

// Возвращает 'added' | 'exists' | 'full'
export async function addToPlaylist(pid, track) {
  const pl = getPlaylist(pid);
  if (!pl) throw new Error('Плейлист не найден');
  const t = pickTrack(track);
  if (pl.tracks.some((x) => x.id === t.id)) return 'exists';
  if (pl.tracks.length >= MAX_PLAYLIST) return 'full';
  await updateDoc(doc(db, 'users', need(), 'playlists', pid), { tracks: [...pl.tracks, t] });
  return 'added';
}

export async function removeFromPlaylist(pid, trackId) {
  const pl = getPlaylist(pid);
  if (!pl) return;
  await updateDoc(doc(db, 'users', need(), 'playlists', pid), { tracks: pl.tracks.filter((x) => x.id !== trackId) });
}

// ---- статистика прослушивания ----
let pendingSec = 0;
// дневник: сколько секунд музыки за каждый день (для «Итогов недели и месяца»), хранится на устройстве
let diary = null, diaryT = 0;
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function diaryDays() { if (!diary) { try { diary = JSON.parse(localStorage.getItem('mkw.diary') || '{}'); } catch { diary = {}; } } return diary; }
export function addListened(sec) {
  if(!state.uid||!Number.isFinite(sec)||sec<=0)return;
  pendingSec += sec;
  const d = diaryDays(); const k = dayKey(); d[k] = (d[k] || 0) + sec;
  if (!diaryT) diaryT = setTimeout(() => { diaryT = 0; try { const e = Object.entries(diary).sort().slice(-400); localStorage.setItem('mkw.diary', JSON.stringify(Object.fromEntries(e))); } catch { /* ignore */ } }, 15000);
}
// Private per-track real-playback measurements. One bounded batch per minute,
// never one Firestore write per media tick; do not expose these to other accounts.
let trackSeconds = new Map(), trackSecondsUid = '', trackFlush = false;
export function addTrackListened(track, seconds) {
  const uid=state.uid, id=trackStatId(String(track?.id || ''));
  if(!uid||!id||!Number.isFinite(seconds)||seconds<=0)return;
  if(trackSecondsUid!==uid){trackSecondsUid=uid;trackSeconds=new Map();}
  trackSeconds.set(id,(trackSeconds.get(id)||0)+seconds);
}
export async function flushTrackListened(){
  const uid=state.uid;
  if(!uid||trackSecondsUid!==uid||trackFlush)return;
  const entries=[...trackSeconds].filter(([,n])=>n>=1).slice(0,100).map(([id,n])=>[id,Math.floor(n)]);
  if(!entries.length)return;
  trackFlush=true;
  const batch=writeBatch(db);
  for(const [id,n] of entries){
    trackSeconds.set(id,trackSeconds.get(id)-n);
    if(trackSeconds.get(id)<=0)trackSeconds.delete(id);
    batch.set(doc(db,'users',uid,'trackStats',id),{seconds:increment(n)},{merge:true});
  }
  try{await batch.commit();}
  catch{
    if(state.uid===uid&&trackSecondsUid===uid)for(const [id,n]of entries)trackSeconds.set(id,(trackSeconds.get(id)||0)+n);
  }finally{trackFlush=false;}
}
// On-demand longer history for recommendations, no additional realtime listener.
let waveHistoryCache=null;
export function getWaveHistory(){
  return mergeWaveHistory(state.history, waveHistoryCache?.uid===state.uid?waveHistoryCache.rows:[]);
}
export async function refreshWaveHistory(){
  const uid=state.uid;
  if(!uid)return getWaveHistory();
  if(waveHistoryCache?.uid===uid&&Date.now()-waveHistoryCache.at<300000){
    if(waveHistoryCache.pending)await waveHistoryCache.pending;
    return getWaveHistory();
  }
  const old=waveHistoryCache?.uid===uid?waveHistoryCache.rows:[];
  const entry={uid,at:Date.now(),rows:old,pending:null};
  waveHistoryCache=entry;
  entry.pending=(async()=>{
    try{
      const data=await getDocs(query(collection(db,'users',uid,'history'),orderBy('playedAt','desc'),limit(120)));
      if(state.uid===uid&&waveHistoryCache===entry)entry.rows=data.docs.map(d=>({...d.data(),hid:d.id}));
    }catch{/* the existing locally available history remains usable */}
    finally{entry.pending=null;}
  })();
  await entry.pending;
  return getWaveHistory();
}
export function listenedTotal() { return (Number(state.profile.listenedSec) || 0) + pendingSec; }
export async function flushListened() {
  void flushTrackListened();
  if (!state.uid || pendingSec < 1) return;
  const n = Math.floor(pendingSec);
  pendingSec -= n;
  try {
    await setDoc(doc(db, 'users', state.uid), { listenedSec: increment(n) }, { merge: true });
  } catch (e) {
    pendingSec += n;
  }
}

// ---- история ----
let lastLogged = { id: '', at: 0 };
export async function logPlay(track, rank = true) {
  if (!state.uid) return;
  const t = pickTrack(track);
  const now = Date.now();
  if (!t.id || (lastLogged.id === t.id && now - lastLogged.at < 30000)) return;
  lastLogged = { id: t.id, at: now };
  try {
    const uid=state.uid;
    await addDoc(collection(db, 'users', uid, 'history'), { ...t, playedAt: now });
    if(state.uid!==uid)return;
    setDoc(doc(db, 'users', uid), { plays: increment(1) }, { merge: true }).catch(() => {});
    countPlay(t, rank);
  } catch (e) { console.warn('История не записана', e); }
}

// dev: поставить часы прослушивания (только для разработчика); бэкап оригинала хранится локально
export async function devSetListened(sec) {
  if (!state.uid) return;
  try { if (localStorage.getItem('mkw.devsec.' + state.uid) == null) localStorage.setItem('mkw.devsec.' + state.uid, String(listenedTotal())); } catch { /* ignore */ }
  pendingSec = 0; state.profile.listenedSec = Math.max(0, Math.floor(sec));
  await setDoc(doc(db, 'users', state.uid), { listenedSec: state.profile.listenedSec }, { merge: true });
}
export function devOrigListened() { try { const v = localStorage.getItem('mkw.devsec.' + state.uid); return v == null ? null : Number(v); } catch { return null; } }
export function devClearBackup() { try { localStorage.removeItem('mkw.devsec.' + state.uid); } catch { /* ignore */ } }


