import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyA6Jq-yQsqcTslMGQrgGdV7ChqFXAr7z3g',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'scraper-37c72.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'scraper-37c72',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'scraper-37c72.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '408929028308',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:408929028308:web:fe3a4a5409cd1f1db5d341'
};

export const adminFirebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const adminFirebaseAuth = getAuth(adminFirebaseApp);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({
  prompt: 'select_account',
  login_hint: 'manojkadiyala8@gmail.com'
});

export async function signInAdminWithGooglePopup() {
  const cred = await signInWithPopup(adminFirebaseAuth, provider);
  const idToken = await cred.user.getIdToken();
  return { user: cred.user, idToken };
}

export async function adminFirebaseLogout() {
  try { await signOut(adminFirebaseAuth); } catch (_) {}
}
