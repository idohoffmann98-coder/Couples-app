import { getMessaging, getToken, deleteToken, isSupported } from 'firebase/messaging';
import { doc, getDoc, updateDoc, serverTimestamp, arrayRemove } from 'firebase/firestore';
import { app, db } from './firebase.js';

const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY;

export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

// 'ok' | 'not-configured' | 'needs-install' | 'unsupported'
export async function pushAvailability() {
  if (!VAPID_KEY) return 'not-configured';
  if (isIOS() && !isStandalone()) return 'needs-install';
  if (!('serviceWorker' in navigator) || !('Notification' in window)) return 'unsupported';
  if (!(await isSupported().catch(() => false))) return 'unsupported';
  return 'ok';
}

export const permission = () => ('Notification' in window ? Notification.permission : 'denied');

const OFF_KEY = 'pushOff';
const isOffHere = () => {
  try {
    return localStorage.getItem(OFF_KEY) === '1';
  } catch {
    return false;
  }
};
const setOffHere = (off) => {
  try {
    if (off) localStorage.setItem(OFF_KEY, '1');
    else localStorage.removeItem(OFF_KEY);
  } catch {
    /* ignore */
  }
};

// The token of this device, if notifications are on here.
let currentToken = null;
export const thisDeviceToken = () => currentToken;

// Asks for permission and saves this device's push token on the user doc.
// Throws with a readable code when something fails, so the screen can show it.
export async function enablePush(uid) {
  const result = await Notification.requestPermission();
  if (result !== 'granted') throw new Error(result === 'denied' ? 'permission-denied' : 'permission-dismissed');
  setOffHere(false);
  const token = await registerToken(uid, true);
  if (!token) throw new Error('no-token');
  return token;
}

// Stops notifications on this device only.
export async function disablePush(uid) {
  setOffHere(true);
  const token = currentToken;
  currentToken = null;
  if (token) await updateDoc(doc(db, 'users', uid), { fcmTokens: arrayRemove(token), updatedAt: serverTimestamp() });
  await deleteToken(getMessaging(app)).catch(() => {});
}

export async function registerToken(uid, force = false) {
  if (permission() !== 'granted' || !VAPID_KEY) return null;
  if (!force && isOffHere()) return null;
  const registration = await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
  if (!token) return null;
  currentToken = token;
  const ref = doc(db, 'users', uid);
  const snap = await getDoc(ref);
  const tokens = snap.data()?.fcmTokens || [];
  if (!tokens.includes(token)) {
    await updateDoc(ref, { fcmTokens: [...tokens, token].slice(-5), updatedAt: serverTimestamp() });
  }
  return token;
}
