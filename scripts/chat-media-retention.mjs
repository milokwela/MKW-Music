import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldPath, FieldValue } from 'firebase-admin/firestore';
import { RETENTION_MS, DAY_MS, EXPIRED_LABEL, isChatMessagePath, makeMediaPlan } from './media-retention-plan.mjs';

const PROJECT = 'mkw-music';
const MAX_DOCS = 300;
const PAGE = 40;
const MAX_VIDEO_PARTS = 40;
const MAX_DEFERRED = 300;
const MAX_DELETES = 1000;
const apply = process.argv.includes('--apply');
if (apply && process.env.MKW_MEDIA_RETENTION_ENABLED !== 'true') throw Error('Apply is disabled: set MKW_MEDIA_RETENTION_ENABLED=true explicitly');
if (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== PROJECT) throw Error('Wrong project');
const db = getFirestore(initializeApp({ credential: applicationDefault(), projectId: PROJECT }));
const stateRef = db.doc('maintenance/chatMediaRetentionV1');
const cutoff = Date.now() - RETENTION_MS;
const stats = { checked: 0, photo: 0, voice: 0, circle: 0, deletedParts: 0, deferred: 0, skipped: 0 };
const projection = ['at', 'img', 'voice', 'vdur', 'vid', 'text'];

function candidate(s, upper) {
  if (!s.exists || !isChatMessagePath(s.ref.path)) return null;
  return makeMediaPlan(s.ref.path, s.data(), s.createTime.toMillis(), upper);
}
function isDeferred(s, upper) {
  const d = s.data();
  // Some clients queued messages offline with old times. Never erase before actual creation is 30 days old.
  return s.createTime.toMillis() > upper && !!makeMediaPlan(s.ref.path, d, d.at, upper);
}
async function processMessage(s, upper) {
  const plan = candidate(s, upper);
  if (!plan) { if (isDeferred(s, upper)) return 'defer'; stats.skipped++; return 'skip'; }
  const parts = plan.circle ? await s.ref.collection('v').listDocuments() : [];
  if (parts.length > MAX_VIDEO_PARTS || parts.some(p => p.path.split('/').length !== 6 ||
      !p.path.startsWith(s.ref.path + '/v/'))) throw Error('Unexpected video part count/path; no media was removed from this message');
  if (stats.deletedParts + parts.length > MAX_DELETES) return 'limit';
  for (const kind of plan.kinds) stats[kind]++;
  stats.deletedParts += parts.length;
  if (!apply) return 'processed';
  const updates = { mediaExpired: true, mediaExpiredKinds: plan.kinds };
  for (const key of plan.keys) updates[key] = FieldValue.delete();
  if (plan.fillEmptyText) updates.text = EXPIRED_LABEL;
  // Atomic, conditional update prevents deleting parts if the parent changed since it was read.
  const batch = db.batch();
  for (const part of parts) batch.delete(part);
  batch.update(s.ref, updates, { lastUpdateTime: s.updateTime });
  await batch.commit();
  return 'processed';
}
async function main() {
  // Dry-run never writes, never modifies rules, never deletes any document or attachment.
  const raw = apply ? (await stateRef.get()).data() || {} : {};
  let deferred = new Set(Array.isArray(raw.deferred) ? raw.deferred.filter(isChatMessagePath) : []);
  const upper = apply && Number.isSafeInteger(raw.inProgressCutoff) ? raw.inProgressCutoff : cutoff;
  if (upper > cutoff) throw Error('Invalid future retention checkpoint');
  const lower = Math.max(0, (Number(raw.completedThrough) || 0) - 2 * DAY_MS);
  let cursor = apply && Number.isSafeInteger(raw.cursorAt) && isChatMessagePath(raw.cursorPath)
    ? { at: raw.cursorAt, path: raw.cursorPath } : null;
  let finished = false;
  let stoppedByLimit = false;
  // Finish previous deferred work first. The private checkpoint contains only document references, never content.
  if (apply) {
    for (const path of [...deferred]) {
      if (stats.checked >= MAX_DOCS) break;
      const s = await db.doc(path).get(); stats.checked++;
      if (!s.exists) { deferred.delete(path); continue; }
      const outcome = await processMessage(s, cutoff);
      if (outcome === 'limit') { stoppedByLimit = true; break; }
      if (outcome !== 'defer') deferred.delete(path);
    }
  }
  while (stats.checked < MAX_DOCS && !stoppedByLimit) {
    let q = db.collectionGroup('msgs').where('at', '>', lower).where('at', '<=', upper)
      .orderBy('at').orderBy(FieldPath.documentId()).select(...projection);
    if (cursor) q = q.startAfter(cursor.at, db.doc(cursor.path));
    const page = await q.limit(Math.min(PAGE, MAX_DOCS - stats.checked)).get();
    if (page.empty) { finished = true; break; }
    for (const s of page.docs) {
      if (!isChatMessagePath(s.ref.path)) throw Error('Unexpected message path; stopping without modifying it');
      stats.checked++;
      const outcome = await processMessage(s, upper);
      if (outcome === 'limit') { stoppedByLimit = true; break; }
      if (outcome === 'defer') {
        if (deferred.size >= MAX_DEFERRED && !deferred.has(s.ref.path)) throw Error('Deferred queue is full; check clock drift before continuing');
        deferred.add(s.ref.path); stats.deferred++;
      }
      cursor = { at: s.get('at'), path: s.ref.path };
    }
    if (apply) await stateRef.set({ completedThrough: Number(raw.completedThrough) || 0,
      inProgressCutoff: upper, cursorAt: cursor?.at ?? null, cursorPath: cursor?.path ?? null,
      deferred: [...deferred] });
  }
  if (apply && finished) await stateRef.set({ completedThrough: upper,
    inProgressCutoff: null, cursorAt: null, cursorPath: null, deferred: [...deferred] });
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', attachmentRetentionDays: 30,
    candidateLimit: MAX_DOCS, finished, stoppedByLimit, ...stats }));
}
await main().catch(err => {
  // Do not place IDs, data URLs, credentials or message contents in public Actions logs.
  console.error('Retention check stopped (inspect permissions, collection-group index and task configuration).', err.code || err.name);
  process.exitCode = 1;
});
