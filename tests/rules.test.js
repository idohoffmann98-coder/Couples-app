// Firestore security rules tests. Run with: npm run test:rules
import { readFileSync } from 'node:fs';
import { before, after, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  arrayUnion,
  serverTimestamp,
  collection,
  getDocs,
  query,
  orderBy,
  increment,
  Timestamp,
} from 'firebase/firestore';
import { israelParts, israelWeek } from '../src/time.js';

let env;
const CID = 'couple1';
const CODE = 'ABC234';

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-couples',
    firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
  });
});

after(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

const db = (uid) => env.authenticatedContext(uid).firestore();
const seed = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()));

async function createCouple(uid = 'alice') {
  const d = db(uid);
  const b = writeBatch(d);
  b.set(doc(d, 'couples', CID), {
    members: [uid],
    createdBy: uid,
    inviteCode: CODE,
    names: { [uid]: 'Alice' },
    createdAt: serverTimestamp(),
  });
  b.set(doc(d, 'invites', CODE), { coupleId: CID, createdBy: uid, createdAt: serverTimestamp() });
  b.set(doc(d, 'users', uid), { coupleId: CID, name: 'Alice', photo: '', updatedAt: serverTimestamp() });
  return b.commit();
}

async function join(uid = 'bob') {
  const d = db(uid);
  const b = writeBatch(d);
  b.update(doc(d, 'couples', CID), { members: arrayUnion(uid), [`names.${uid}`]: 'Bob' });
  b.set(doc(d, 'users', uid), { coupleId: CID, name: 'Bob', photo: '', updatedAt: serverTimestamp() });
  b.delete(doc(d, 'invites', CODE));
  return b.commit();
}

const roundData = (n, extra = {}) => ({
  n,
  question: 'q?',
  source: 'bank',
  bankIndex: n - 1,
  bankNext: n,
  openedAt: serverTimestamp(),
  answered: [],
  ...extra,
});

function openRound(uid, n, extra) {
  return setDoc(doc(db(uid), 'couples', CID, 'rounds', String(n)), roundData(n, extra));
}

// Answers like the app does: answer + round update in one batch.
function answer(uid, n, answeredBefore, text = 'hello') {
  const d = db(uid);
  const b = writeBatch(d);
  b.set(doc(d, 'couples', CID, 'rounds', String(n), 'answers', uid), {
    uid,
    text,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  const upd = { answered: [...answeredBefore, uid] };
  if (answeredBefore.length === 1) upd.completedAt = serverTimestamp();
  b.update(doc(d, 'couples', CID, 'rounds', String(n)), upd);
  return b.commit();
}

const partnerAnswer = (viewer, owner, n) =>
  getDoc(doc(db(viewer), 'couples', CID, 'rounds', String(n), 'answers', owner));

describe('couples and invites', () => {
  test('a user can create a couple with an invite', async () => {
    await assertSucceeds(createCouple());
  });

  test('cannot create a couple that includes someone else', async () => {
    const d = db('alice');
    const b = writeBatch(d);
    b.set(doc(d, 'couples', CID), {
      members: ['alice', 'bob'],
      createdBy: 'alice',
      inviteCode: CODE,
      names: { alice: 'Alice' },
      createdAt: serverTimestamp(),
    });
    b.set(doc(d, 'invites', CODE), { coupleId: CID, createdBy: 'alice', createdAt: serverTimestamp() });
    await assertFails(b.commit());
  });

  test('a partner can join with the code; a third person cannot', async () => {
    await createCouple();
    await assertSucceeds(getDoc(doc(db('bob'), 'invites', CODE)));
    await assertSucceeds(join('bob'));
    await assertFails(join('carol'));
  });

  test('invites cannot be listed', async () => {
    await createCouple();
    await assertFails(getDocs(collection(db('mallory'), 'invites')));
  });

  test('a non-member cannot read the couple', async () => {
    await createCouple();
    await join();
    await assertSucceeds(getDoc(doc(db('bob'), 'couples', CID)));
    await assertFails(getDoc(doc(db('mallory'), 'couples', CID)));
  });

  test('cannot point your user doc at a couple you are not in', async () => {
    await createCouple();
    await assertFails(setDoc(doc(db('mallory'), 'users', 'mallory'), { coupleId: CID, name: 'M', photo: '' }));
  });

  test('cannot remove the partner from the couple', async () => {
    await createCouple();
    await join();
    await assertFails(updateDoc(doc(db('alice'), 'couples', CID), { members: ['alice'] }));
  });

  test('can save notification settings on own user doc only', async () => {
    await createCouple();
    await assertSucceeds(
      updateDoc(doc(db('alice'), 'users', 'alice'), { fcmTokens: ['t1'], pillReminder: true }),
    );
    await assertFails(setDoc(doc(db('bob'), 'users', 'alice'), { pillReminder: false }));
  });
});

describe('question rounds', () => {
  beforeEach(async () => {
    await createCouple();
    await join();
  });

  test('outsiders cannot open or read rounds', async () => {
    await assertFails(openRound('mallory', 1));
    await openRound('alice', 1);
    await assertFails(getDoc(doc(db('mallory'), 'couples', CID, 'rounds', '1')));
  });

  test('partner answer is hidden until both answered and it is reveal time', async () => {
    await assertSucceeds(openRound('alice', 1));
    await assertSucceeds(answer('alice', 1, []));
    // bob has not answered: alice's answer is locked
    await assertFails(partnerAnswer('bob', 'alice', 1));
    // he can see that she answered
    const r = await getDoc(doc(db('bob'), 'couples', CID, 'rounds', '1'));
    assert.deepEqual(r.data().answered, ['alice']);

    await assertSucceeds(answer('bob', 1, ['alice']));
    const afterEight = israelParts(new Date()).hour >= 20;
    if (afterEight) {
      await assertSucceeds(partnerAnswer('bob', 'alice', 1));
      await assertSucceeds(partnerAnswer('alice', 'bob', 1));
    } else {
      await assertFails(partnerAnswer('bob', 'alice', 1));
      await assertFails(partnerAnswer('alice', 'bob', 1));
    }
  });

  test('answers of a round completed yesterday are revealed', async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'couples', CID, 'rounds', '1'), {
        ...roundData(1),
        openedAt: Timestamp.fromMillis(Date.now() - 3 * 86400000),
        answered: ['alice', 'bob'],
        completedAt: Timestamp.fromMillis(Date.now() - 86400000 - 60000),
      });
      for (const u of ['alice', 'bob']) {
        await setDoc(doc(d, 'couples', CID, 'rounds', '1', 'answers', u), { uid: u, text: u });
      }
    });
    await assertSucceeds(partnerAnswer('alice', 'bob', 1));
    await assertFails(partnerAnswer('mallory', 'bob', 1));
  });

  test('answers cannot be listed', async () => {
    await openRound('alice', 1);
    await answer('alice', 1, []);
    await assertFails(getDocs(collection(db('alice'), 'couples', CID, 'rounds', '1', 'answers')));
  });

  test('cannot answer for the partner', async () => {
    await openRound('alice', 1);
    await assertFails(
      setDoc(doc(db('alice'), 'couples', CID, 'rounds', '1', 'answers', 'bob'), {
        uid: 'bob',
        text: 'fake',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  });

  test('cannot mark yourself as answered without an answer', async () => {
    await openRound('alice', 1);
    await assertFails(updateDoc(doc(db('alice'), 'couples', CID, 'rounds', '1'), { answered: ['alice'] }));
  });

  test('cannot fake completion or a past completedAt', async () => {
    await openRound('alice', 1);
    const d = db('alice');
    const b = writeBatch(d);
    b.set(doc(d, 'couples', CID, 'rounds', '1', 'answers', 'alice'), {
      uid: 'alice',
      text: 'x',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    b.update(doc(d, 'couples', CID, 'rounds', '1'), {
      answered: ['alice'],
      completedAt: Timestamp.fromMillis(Date.now() - 2 * 86400000),
    });
    await assertFails(b.commit());
  });

  test('can edit own answer until both answered, then it is locked', async () => {
    await openRound('alice', 1);
    await answer('alice', 1, []);
    const ref = () => doc(db('alice'), 'couples', CID, 'rounds', '1', 'answers', 'alice');
    await assertSucceeds(updateDoc(ref(), { text: 'edited', updatedAt: serverTimestamp() }));
    await answer('bob', 1, ['alice']);
    await assertFails(updateDoc(ref(), { text: 'after', updatedAt: serverTimestamp() }));
  });

  test('the next round cannot open while the current one is unanswered', async () => {
    await openRound('alice', 1);
    await answer('alice', 1, []);
    await assertFails(openRound('alice', 2));
  });

  test('the next round cannot open on the same day it was completed', async () => {
    await openRound('alice', 1);
    await answer('alice', 1, []);
    await answer('bob', 1, ['alice']);
    await assertFails(openRound('bob', 2));
  });

  test('the next round opens from 08:00 the day after completion', async () => {
    const now = new Date();
    const { hour } = israelParts(now);
    // completed two days ago: always allowed
    await seed((d) =>
      setDoc(doc(d, 'couples', CID, 'rounds', '1'), {
        ...roundData(1),
        answered: ['alice', 'bob'],
        completedAt: Timestamp.fromMillis(now.getTime() - 2 * 86400000),
      }),
    );
    await assertSucceeds(openRound('alice', 2));
    // completed yesterday: allowed only from 08:00 today
    await seed((d) =>
      setDoc(doc(d, 'couples', CID, 'rounds', '2'), {
        ...roundData(2),
        answered: ['alice', 'bob'],
        completedAt: Timestamp.fromMillis(now.getTime() - 86400000),
      }),
    );
    if (hour >= 8) await assertSucceeds(openRound('alice', 3));
    else await assertFails(openRound('alice', 3));
  });

  test('cannot skip a round number', async () => {
    await openRound('alice', 1);
    await assertFails(openRound('alice', 5));
  });

  test('a custom question can be used by a round', async () => {
    const d = db('bob');
    await assertSucceeds(
      setDoc(doc(d, 'couples', CID, 'custom', 'c1'), {
        uid: 'bob',
        text: 'Where to next?',
        usedIn: null,
        createdAt: serverTimestamp(),
      }),
    );
    const a = db('alice');
    const b = writeBatch(a);
    b.set(doc(a, 'couples', CID, 'rounds', '1'), {
      n: 1,
      question: 'Where to next?',
      source: 'custom',
      customId: 'c1',
      bankNext: 0,
      openedAt: serverTimestamp(),
      answered: [],
    });
    b.update(doc(a, 'couples', CID, 'custom', 'c1'), { usedIn: 1 });
    await assertSucceeds(b.commit());
    // used questions cannot be deleted or reused
    await assertFails(deleteDoc(doc(d, 'couples', CID, 'custom', 'c1')));
    await assertFails(updateDoc(doc(a, 'couples', CID, 'custom', 'c1'), { usedIn: 2 }));
  });
});

describe('memories', () => {
  beforeEach(async () => {
    await createCouple();
    await join();
  });

  const week = () => String(israelWeek(new Date()));

  function addMemory(uid, id, { thumb = 'T'.repeat(100), image = 'I'.repeat(1000), asUid = uid, weekKey } = {}) {
    const d = db(uid);
    const b = writeBatch(d);
    const bytes = thumb.length + image.length;
    b.set(doc(d, 'couples', CID, 'memories', id), {
      uid: asUid,
      text: 'beach',
      date: '2026-11-28',
      thumb,
      width: 10,
      height: 10,
      bytes,
      sortKey: `2026-11-28_${id}`,
      week: Number(weekKey ?? week()),
      createdAt: serverTimestamp(),
    });
    b.set(doc(d, 'couples', CID, 'memories', id, 'full', 'image'), { uid: asUid, image });
    b.set(doc(d, 'couples', CID, 'usage', weekKey ?? week()), { count: increment(1) }, { merge: true });
    b.set(doc(d, 'couples', CID, 'usage', 'total'), { bytes: increment(bytes), count: increment(1) }, { merge: true });
    return b.commit();
  }

  function removeMemory(uid, id, bytes) {
    const d = db(uid);
    const b = writeBatch(d);
    b.delete(doc(d, 'couples', CID, 'memories', id));
    b.delete(doc(d, 'couples', CID, 'memories', id, 'full', 'image'));
    b.set(doc(d, 'couples', CID, 'usage', 'total'), { bytes: increment(-bytes), count: increment(-1) }, { merge: true });
    return b.commit();
  }

  test('members can add and list memories; outsiders cannot', async () => {
    await assertSucceeds(addMemory('alice', 'm1'));
    await assertSucceeds(
      getDocs(query(collection(db('bob'), 'couples', CID, 'memories'), orderBy('sortKey', 'desc'))),
    );
    await assertSucceeds(getDoc(doc(db('bob'), 'couples', CID, 'memories', 'm1', 'full', 'image')));
    await assertFails(getDocs(collection(db('mallory'), 'couples', CID, 'memories')));
    await assertFails(getDoc(doc(db('mallory'), 'couples', CID, 'memories', 'm1', 'full', 'image')));
    await assertFails(addMemory('mallory', 'm2'));
  });

  test('cannot upload in the partner name', async () => {
    await assertFails(addMemory('alice', 'm1', { asUid: 'bob' }));
  });

  test('only the uploader can delete, and the bytes are given back', async () => {
    await addMemory('alice', 'm1');
    await assertFails(removeMemory('bob', 'm1', 1100));
    await assertFails(removeMemory('alice', 'm1', 5)); // wrong byte count
    await assertSucceeds(removeMemory('alice', 'm1', 1100));
    const total = await getDoc(doc(db('alice'), 'couples', CID, 'usage', 'total'));
    assert.equal(total.data().bytes, 0);
  });

  test('rejects images that are too large', async () => {
    await assertFails(addMemory('alice', 'm1', { image: 'I'.repeat(460000) }));
    await assertFails(addMemory('alice', 'm1', { thumb: 'T'.repeat(90000) }));
  });

  test('weekly photo limit is enforced', async () => {
    for (let i = 0; i < 10; i++) await assertSucceeds(addMemory(i % 2 ? 'bob' : 'alice', `m${i}`));
    await assertFails(addMemory('alice', 'm10'));
  });

  test('cannot count a photo against another week', async () => {
    await assertFails(addMemory('alice', 'm1', { weekKey: String(israelWeek(new Date()) - 1) }));
  });

  test('cannot skip the counters', async () => {
    const d = db('alice');
    const b = writeBatch(d);
    b.set(doc(d, 'couples', CID, 'memories', 'm1'), {
      uid: 'alice',
      text: '',
      date: '2026-11-28',
      thumb: 'T',
      width: 1,
      height: 1,
      bytes: 2,
      sortKey: 'x',
      week: israelWeek(new Date()),
      createdAt: serverTimestamp(),
    });
    b.set(doc(d, 'couples', CID, 'memories', 'm1', 'full', 'image'), { uid: 'alice', image: 'I' });
    await assertFails(b.commit());
  });

  test('total size limit is enforced', async () => {
    await seed((d) => setDoc(doc(d, 'couples', CID, 'usage', 'total'), { bytes: 899999000, count: 2000 }));
    await assertFails(addMemory('alice', 'm1'));
    await assertSucceeds(addMemory('alice', 'm2', { thumb: 'T'.repeat(100), image: 'I'.repeat(800) }));
  });
});
