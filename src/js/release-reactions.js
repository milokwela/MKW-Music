// One vote per authenticated listener; counts fetched only for an expanded release.
import { db } from './firebase.js';
import { collection, doc, getDoc, getCountFromServer, query, where, setDoc, deleteDoc } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { h, toast } from './ui.js';
import { mi } from './icons2.js';
import * as store from './store.js';

const cache = new Map();
export function releaseReactions(id, details) {
  const key = id.replace(/[^a-z0-9._-]/gi, '-').slice(0, 80);
  const box = h('div', { class: 'release-reactions' });
  const up = h('button', { type: 'button', 'aria-label': 'Нравится обновление', 'aria-pressed': 'false', disabled: true }, '↑ —');
  const down = h('button', { type: 'button', 'aria-label': 'Не нравится обновление', 'aria-pressed': 'false', disabled: true }, '↓ —');
  const label = h('small', { text: 'Как вам обновление?' });
  box.append(label, up, down);
  let busy = false, loaded = false, state = null;
  // Use the existing deployed poll permissions; no new Firebase rules or admin key required.
  const votes = collection(db, 'polls', 'release-' + key, 'votes');
  function paint() {
    up.replaceChildren(mi('thumb-up'), h('span',{text:String(state?.up ?? '—')}));
    down.replaceChildren(mi('thumb-down'), h('span',{text:String(state?.down ?? '—')}));
    up.setAttribute('aria-pressed', String(state?.mine === 1));
    down.setAttribute('aria-pressed', String(state?.mine === -1));
    up.disabled = down.disabled = busy || !store.state.uid || !loaded;
  }
  async function load(force = false) {
    const uid = store.state.uid;
    if (!uid || busy) return;
    const ck = key + ':' + uid;
    const hit = cache.get(ck);
    if (!force && hit && Date.now() - hit.at < 120000) { state = {...hit}; loaded = true; paint(); return; }
    busy = true; paint();
    try {
      const [u,d,m] = await Promise.all([getCountFromServer(query(votes, where('o','==',1))),getCountFromServer(query(votes, where('o','==',0))),getDoc(doc(votes,uid))]);
      if (store.state.uid !== uid) return;
      state = {up:u.data().count, down:d.data().count, mine:m.exists() ? (m.data().o===1?1:m.data().o===0?-1:0) : 0, at:Date.now()};
      cache.set(ck,{...state}); loaded = true; label.textContent = 'Как вам обновление?';
    } catch { label.textContent = 'Реакции недоступны · откройте версию ещё раз'; loaded = false; }
    finally { busy = false; paint(); }
  }
  async function vote(value) {
    const uid = store.state.uid;
    if (busy || !uid || !loaded) return;
    busy = true; paint();
    try {
      const old = state.mine || 0, next = old === value ? 0 : value;
      if (next) await setDoc(doc(votes,uid),{o:next===1?1:0,at:Date.now()}); else await deleteDoc(doc(votes,uid));
      if (store.state.uid !== uid) return;
      state.up = Math.max(0,state.up + Number(next===1)-Number(old===1));
      state.down = Math.max(0,state.down + Number(next===-1)-Number(old===-1));
      state.mine = next; state.at = Date.now(); cache.set(key+':'+uid,{...state});
    } catch { toast('Не удалось сохранить реакцию. Попробуйте ещё раз.'); }
    finally { busy = false; paint(); }
  }
  up.addEventListener('click',()=>vote(1)); down.addEventListener('click',()=>vote(-1));
  const activate = () => { if (details.open && details.getClientRects().length) load(); };
  details.addEventListener('toggle', activate);
  // The current release can already be expanded while the About pane is hidden.
  const paneObserver = new IntersectionObserver(entries => { if (entries.some(e=>e.isIntersecting)) activate(); });
  paneObserver.observe(box);
  paint();
  return box;
}
