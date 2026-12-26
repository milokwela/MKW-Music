// Счётчик слушателей и порядковый номер регистрации MKW.
import { db, auth } from './firebase.js';
import { doc, getDoc, setDoc, collection, query, where, getCountFromServer, runTransaction, Timestamp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';

const OWNER_UID = 'IqBq9kGF1oZG4Iz0m6LU1nSyx5H2';
const ym = (d) => String(d.getFullYear()) + '-' + String(d.getMonth() + 1).padStart(2, '0');

export async function registerListener(uid) {
  try {
    const ref = doc(db, 'joined', uid);
    const counterRef = doc(db, 'meta', 'registrations');
    if (uid === OWNER_UID) {
      const counter = await getDoc(counterRef);
      if (!counter.exists()) {
        const total = (await getCountFromServer(collection(db, 'joined'))).data().count;
        await setDoc(counterRef, { count: total });
      }
    }
    const created = auth.currentUser && auth.currentUser.metadata && auth.currentUser.metadata.creationTime;
    const createdDate = created ? new Date(created) : new Date();
    await runTransaction(db, async (tx) => {
      const joined = await tx.get(ref);
      const counter = await tx.get(counterRef);
      if (joined.exists()) return;
      const month = ym(createdDate);
      if (!counter.exists()) { tx.set(ref, { month }); return; }
      const next = Number(counter.data().count || 0) + 1;
      tx.set(ref, { month, number: next, registeredAt: Timestamp.fromDate(createdDate) });
      tx.update(counterRef, { count: next });
    });
  } catch (e) { console.warn('joined', e); }
}

// У новых аккаунтов номер точный. У старых маркеров есть только месяц, поэтому показываем диапазон.
export async function listenerPosition(uid) {
  try {
    const snap = await getDoc(doc(db, 'joined', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    if (Number.isInteger(data.number) && data.number > 0) return { exact: true, from: data.number, to: data.number, month: data.month || '' };
    const month = typeof data.month === 'string' ? data.month : '';
    if (!/^[0-9]{4}-[0-9]{2}$/.test(month)) return null;
    const col = collection(db, 'joined');
    const beforeQuery = query(col, where('month', '<', month));
    const sameQuery = query(col, where('month', '==', month));
    const before = await getCountFromServer(beforeQuery);
    const same = await getCountFromServer(sameQuery);
    const first = before.data().count + 1;
    const last = first + Math.max(0, same.data().count - 1);
    return { exact: first === last, from: first, to: last, month };
  } catch (e) { console.warn('registration position', e); return null; }
}

export async function listenerStats() {
  try {
    const col = collection(db, 'joined');
    const all = await getCountFromServer(col);
    const mon = await getCountFromServer(query(col, where('month', '==', ym(new Date()))));
    return { total: all.data().count, month: mon.data().count };
  } catch (e) { console.warn('stats', e); return null; }
}