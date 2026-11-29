// Sends the 20:00 (Israel time) notifications. Run by GitHub Actions
// (.github/workflows/notify.yml) - free, no paid Firebase plan needed.
//
//   - "the answers are open" to both partners, when a round was completed today
//   - "the question is waiting for you" to whoever has not answered yet
//     (not on Friday/Saturday)
//   - the pill reminder, to everyone who turned it on in the settings
//
// Needs FIREBASE_SERVICE_ACCOUNT (the service account JSON) in the environment.
// Optional: NOTIFY_TEST=1 sends one test notification to everyone right away.
// NOTIFY_NOW=1 runs the evening logic immediately instead of waiting for 20:00.

import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { israelAt, israelDay, israelDateKey } from '../src/time.js';

const MIN = 60000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
if (!serviceAccount.project_id) {
  console.error('FIREBASE_SERVICE_ACCOUNT is missing.');
  process.exit(1);
}
initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();
const messaging = getMessaging();
const TEST = process.env.NOTIFY_TEST === '1';

// GitHub starts scheduled runs a bit late, so the workflow starts early and the
// script waits for 20:00 exactly. Two runs are scheduled (one is 19:xx in summer,
// the other in winter); the one that is too early just exits.
async function waitFor20() {
  const now = new Date();
  const target = israelAt(now, 20);
  const diff = target - now;
  if (diff > 75 * MIN) {
    console.log('More than 75 minutes before 20:00 - the other scheduled run will send.');
    return null;
  }
  if (diff < -3 * 60 * MIN) {
    console.log('More than 3 hours after 20:00 - skipping.');
    return null;
  }
  if (diff > 0) {
    console.log(`Waiting ${Math.round(diff / 1000)}s until 20:00 Israel time.`);
    await sleep(diff);
  }
  return target;
}

// Make sure each evening is sent once, even if both runs reach this point.
async function claimToday() {
  const ref = db.doc(`system/notify-${israelDateKey(new Date())}`);
  try {
    await ref.create({ sentAt: FieldValue.serverTimestamp() });
    return true;
  } catch {
    console.log('Already sent today.');
    return false;
  }
}

const users = new Map();
async function getUser(uid) {
  if (!users.has(uid)) {
    const snap = await db.doc(`users/${uid}`).get();
    users.set(uid, snap.exists ? snap.data() : {});
  }
  return users.get(uid);
}

let sent = 0;
async function send(uid, title, body, tag) {
  const user = await getUser(uid);
  // Question notifications can be turned off in the settings; the pill reminder has its own switch.
  if ((tag === 'reveal' || tag === 'waiting') && user.questionReminders === false) return;
  const tokens = user.fcmTokens || [];
  if (!tokens.length) return;
  const res = await messaging.sendEachForMulticast({
    tokens,
    data: { title, body, tag, url: '/' },
    webpush: { headers: { Urgency: 'high', TTL: String(6 * 3600) } },
  });
  sent += res.successCount;
  const dead = [];
  res.responses.forEach((r, i) => {
    const code = r.error?.code || '';
    if (code.includes('registration-token-not-registered') || code.includes('invalid-registration-token') || code.includes('invalid-argument')) {
      dead.push(tokens[i]);
    }
  });
  if (dead.length) {
    await db.doc(`users/${uid}`).update({ fcmTokens: FieldValue.arrayRemove(...dead) });
    console.log(`Removed ${dead.length} expired token(s).`);
  }
}

async function main() {
  if (TEST) {
    const all = await db.collection('users').get();
    for (const u of all.docs) {
      users.set(u.id, u.data());
      await send(u.id, 'בדיקה מבינינו', 'אם ההודעה הזאת הגיעה, ההתראות עובדות.', 'test');
    }
    console.log(`Test sent: ${sent}`);
    return;
  }

  // NOTIFY_NOW=1 skips the wait (for manual checks).
  const target = process.env.NOTIFY_NOW === '1' ? israelAt(new Date(), 20) : await waitFor20();
  if (!target || !(await claimToday())) return;

  const now = new Date();
  const today = israelDay(now);
  const weekday = (today + 4) % 7; // 0 = Sunday ... 5 = Friday, 6 = Saturday
  const weekend = weekday >= 5;

  const couples = await db.collection('couples').get();
  for (const c of couples.docs) {
    const couple = c.data();
    if (!couple.members || couple.members.length !== 2) continue;
    const latest = await c.ref.collection('rounds').orderBy('n', 'desc').limit(1).get();
    if (latest.empty) continue;
    const round = latest.docs[0].data();
    const names = couple.names || {};

    if (round.completedAt) {
      const completed = round.completedAt.toDate();
      // Completed today before 20:00: the answers open now.
      if (israelDay(completed) === today && completed < target) {
        for (const uid of couple.members) {
          await send(uid, 'התשובות נפתחו', round.question, 'reveal');
        }
      }
    } else if (!weekend) {
      for (const uid of couple.members) {
        if ((round.answered || []).includes(uid)) continue;
        const partner = couple.members.find((m) => m !== uid);
        const body = (round.answered || []).includes(partner)
          ? `התשובה של ${names[partner] || 'הצד השני'} כבר מחכה לך.`
          : round.question;
        await send(uid, 'השאלה עדיין מחכה', body, 'waiting');
      }
    }
  }

  const pill = await db.collection('users').where('pillReminder', '==', true).get();
  for (const u of pill.docs) {
    users.set(u.id, u.data());
    await send(u.id, 'תזכורת לגלולה', 'השעה 20:00. זה הזמן לגלולה.', 'pill');
  }

  console.log(`Done. Notifications delivered: ${sent}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
