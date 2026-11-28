import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut as fbSignOut,
  connectAuthEmulator,
  signInWithCredential,
} from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
} from 'firebase/firestore';

// Local testing against the Firebase emulators: VITE_USE_EMULATORS=1 npm run dev
const USE_EMULATORS = import.meta.env.DEV && import.meta.env.VITE_USE_EMULATORS === '1';

export let app;
export let auth;
export let db;
export let config;

// On Firebase Hosting the web config is served automatically at
// /__/firebase/init.json, so nothing has to be copied into the code.
// For local development, put the values in .env.local (see .env.example).
async function loadConfig() {
  const env = import.meta.env;
  if (USE_EMULATORS) {
    return { apiKey: 'demo-key', authDomain: 'localhost', projectId: 'demo-couples', appId: 'demo' };
  }
  if (env.VITE_FIREBASE_API_KEY) {
    return {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      appId: env.VITE_FIREBASE_APP_ID,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    };
  }
  const res = await fetch('/__/firebase/init.json');
  if (!res.ok) throw new Error('missing-config');
  return res.json();
}

export async function initFirebase() {
  config = await loadConfig();
  // When the app is opened on <project>.firebaseapp.com, sign-in runs on the
  // same domain, which keeps redirect sign-in working on iPhone home-screen apps.
  if (location.hostname.endsWith('.firebaseapp.com')) config.authDomain = location.hostname;
  app = initializeApp(config);
  auth = getAuth(app);
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
  if (USE_EMULATORS) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    // Test helper: sign in as a fake Google user on the auth emulator.
    window.__testSignIn = (name, email) =>
      signInWithCredential(
        auth,
        GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true, name })),
      );
  }
  getRedirectResult(auth).catch(() => {});
}

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

export async function signIn() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  // Installed home-screen apps on iPhone block popups; use a redirect there.
  if (isStandalone() && location.hostname === config.authDomain) {
    return signInWithRedirect(auth, provider);
  }
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') {
      return signInWithRedirect(auth, provider);
    }
    if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') throw e;
  }
}

export const signOut = () => fbSignOut(auth);
