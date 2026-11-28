import { getMessaging, getToken, isSupported } from 'firebase/messaging';
import { doc, getDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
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

// Asks for permission and saves this device's push token on the user doc.
export async function enablePush(uid) {
  const result = await Notification.requestPermission();
  if (result !== 'granted') return false;
  await registerToken(uid);
  return true;
}

export async function registerToken(uid) {
  if (permission() !== 'granted' || !VAPID_KEY) return;
  const registration = await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
  if (!token) return;
  const ref = doc(db, 'users', uid);
  const snap = await getDoc(ref);
  const tokens = snap.data()?.fcmTokens || [];
  if (tokens.includes(token)) return;
  await updateDoc(ref, { fcmTokens: [...tokens, token].slice(-5), updatedAt: serverTimestamp() });
}
