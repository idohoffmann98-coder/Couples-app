import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  runTransaction,
  collection,
  query,
  where,
  arrayUnion,
  serverTimestamp,
  increment,
} from 'firebase/firestore';
import { db } from './firebase.js';
import { QUESTIONS } from './questions.js';
import { israelWeek } from './time.js';

// ---------- users & couples ----------

export async function ensureUser(user) {
  const ref = doc(db, 'users', user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      coupleId: null,
      name: user.displayName || '',
      photo: user.photoURL || '',
      updatedAt: serverTimestamp(),
    });
  }
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export const firstName = (name) => (name || '').trim().split(/\s+/)[0] || '';

export async function createCouple(user) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    const coupleRef = doc(collection(db, 'couples'));
    const b = writeBatch(db);
    b.set(coupleRef, {
      members: [user.uid],
      createdBy: user.uid,
      inviteCode: code,
      names: { [user.uid]: firstName(user.displayName) },
      createdAt: serverTimestamp(),
    });
    b.set(doc(db, 'invites', code), { coupleId: coupleRef.id, createdBy: user.uid, createdAt: serverTimestamp() });
    b.update(doc(db, 'users', user.uid), { coupleId: coupleRef.id, updatedAt: serverTimestamp() });
    try {
      await b.commit();
      return coupleRef.id;
    } catch (e) {
      // The code was already taken: try another one.
      if (e.code !== 'permission-denied') throw e;
    }
  }
  throw new Error('create-failed');
}

export function normalizeCode(code) {
  return (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export async function joinCouple(user, rawCode) {
  const code = normalizeCode(rawCode);
  if (code.length !== 6) throw new Error('bad-code');
  const invite = await getDoc(doc(db, 'invites', code));
  if (!invite.exists()) throw new Error('no-invite');
  const { coupleId, createdBy } = invite.data();
  if (createdBy === user.uid) throw new Error('own-invite');
  const b = writeBatch(db);
  b.update(doc(db, 'couples', coupleId), {
    members: arrayUnion(user.uid),
    [`names.${user.uid}`]: firstName(user.displayName),
  });
  b.update(doc(db, 'users', user.uid), { coupleId, updatedAt: serverTimestamp() });
  b.delete(doc(db, 'invites', code));
  try {
    await b.commit();
  } catch (e) {
    if (e.code === 'permission-denied') throw new Error('couple-full');
    throw e;
  }
  return coupleId;
}

export function inviteLink(code) {
  return `${location.origin}/?join=${code}`;
}

// ---------- question rounds ----------

const roundRef = (cid, n) => doc(db, 'couples', cid, 'rounds', String(n));
const answerRef = (cid, n, uid) => doc(db, 'couples', cid, 'rounds', String(n), 'answers', uid);

// Opens round `prev.n + 1` (or round 1). Questions the couple added come first,
// oldest first; otherwise the next question from the bank.
export async function openRound(cid, prev) {
  const n = prev ? prev.n + 1 : 1;
  const queued = await getDocs(query(collection(db, 'couples', cid, 'custom'), where('usedIn', '==', null)));
  const candidates = queued.docs.sort(
    (a, b) => (a.data().createdAt?.toMillis() ?? 0) - (b.data().createdAt?.toMillis() ?? 0),
  );
  const bankNext = prev ? prev.bankNext : 0;

  await runTransaction(db, async (tx) => {
    const ref = roundRef(cid, n);
    if ((await tx.get(ref)).exists()) return; // the partner already opened it
    let custom = null;
    if (candidates[0]) {
      const c = await tx.get(candidates[0].ref);
      if (c.exists() && c.data().usedIn == null) custom = c;
    }
    if (custom) {
      tx.set(ref, {
        n,
        question: custom.data().text,
        source: 'custom',
        customId: custom.id,
        bankNext,
        openedAt: serverTimestamp(),
        answered: [],
      });
      tx.update(custom.ref, { usedIn: n });
    } else {
      const idx = bankNext % QUESTIONS.length;
      tx.set(ref, {
        n,
        question: QUESTIONS[idx],
        source: 'bank',
        bankIndex: idx,
        bankNext: (idx + 1) % QUESTIONS.length,
        openedAt: serverTimestamp(),
        answered: [],
      });
    }
  });
}

export async function submitAnswer(cid, n, uid, text) {
  const clean = text.trim().slice(0, 2000);
  if (!clean) return;
  await runTransaction(db, async (tx) => {
    const rRef = roundRef(cid, n);
    const round = await tx.get(rRef);
    const answered = round.data().answered || [];
    const aRef = answerRef(cid, n, uid);
    if (answered.includes(uid)) {
      tx.update(aRef, { text: clean, updatedAt: serverTimestamp() });
      return;
    }
    tx.set(aRef, { uid, text: clean, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    const upd = { answered: [...answered, uid] };
    if (answered.length === 1) upd.completedAt = serverTimestamp();
    tx.update(rRef, upd);
  });
}

export async function getAnswer(cid, n, uid) {
  const snap = await getDoc(answerRef(cid, n, uid));
  return snap.exists() ? snap.data() : null;
}

// The last earlier round that asked the same bank question.
export async function previousRoundWithQuestion(cid, round) {
  if (round.source !== 'bank') return null;
  const snap = await getDocs(query(collection(db, 'couples', cid, 'rounds'), where('bankIndex', '==', round.bankIndex)));
  const earlier = snap.docs
    .map((d) => d.data())
    .filter((r) => r.n < round.n && r.completedAt)
    .sort((a, b) => b.n - a.n);
  return earlier[0] || null;
}

// ---------- custom questions ----------

export function addCustomQuestion(cid, uid, text) {
  const clean = text.trim().slice(0, 300);
  if (clean.length < 3) return Promise.resolve();
  return setDoc(doc(collection(db, 'couples', cid, 'custom')), {
    uid,
    text: clean,
    usedIn: null,
    createdAt: serverTimestamp(),
  });
}

export function deleteCustomQuestion(cid, id) {
  return deleteDoc(doc(db, 'couples', cid, 'custom', id));
}

// ---------- memories ----------

export async function addMemory(cid, uid, { thumb, image, width, height, text, date }) {
  const ref = doc(collection(db, 'couples', cid, 'memories'));
  const week = israelWeek(new Date());
  const bytes = thumb.length + image.length;
  const b = writeBatch(db);
  b.set(ref, {
    uid,
    text: text.trim().slice(0, 500),
    date,
    thumb,
    width,
    height,
    bytes,
    sortKey: `${date}_${Date.now().toString(36)}`,
    week,
    createdAt: serverTimestamp(),
  });
  b.set(doc(ref, 'full', 'image'), { uid, image });
  b.set(doc(db, 'couples', cid, 'usage', String(week)), { count: increment(1) }, { merge: true });
  b.set(doc(db, 'couples', cid, 'usage', 'total'), { bytes: increment(bytes), count: increment(1) }, { merge: true });
  await b.commit();
}

export async function getFullImage(cid, id) {
  const snap = await getDoc(doc(db, 'couples', cid, 'memories', id, 'full', 'image'));
  return snap.exists() ? snap.data().image : null;
}

export async function deleteMemory(cid, memory) {
  const ref = doc(db, 'couples', cid, 'memories', memory.id);
  const b = writeBatch(db);
  b.delete(ref);
  b.delete(doc(ref, 'full', 'image'));
  b.set(
    doc(db, 'couples', cid, 'usage', 'total'),
    { bytes: increment(-memory.bytes), count: increment(-1) },
    { merge: true },
  );
  await b.commit();
}

// ---------- settings ----------

export function setPillReminder(uid, on) {
  return updateDoc(doc(db, 'users', uid), { pillReminder: on, updatedAt: serverTimestamp() });
}

export function setQuestionReminders(uid, on) {
  return updateDoc(doc(db, 'users', uid), { questionReminders: on, updatedAt: serverTimestamp() });
}
