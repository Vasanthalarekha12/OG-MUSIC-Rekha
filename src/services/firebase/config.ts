import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  browserLocalPersistence,
  indexedDBLocalPersistence,
  browserPopupRedirectResolver,
  connectAuthEmulator,
  type Auth
} from 'firebase/auth';
import { installResumeReconnect } from './resume';
import { getFirestore, initializeFirestore, connectFirestoreEmulator, Firestore } from 'firebase/firestore';
import { getDatabase, connectDatabaseEmulator, type Database } from 'firebase/database';

// Realtime Database (Singapore): the low-latency live channel for listening-room playback
const DATABASE_URL = import.meta.env.VITE_FIREBASE_DATABASE_URL
  || 'https://og-music-3b3db-default-rtdb.asia-southeast1.firebasedatabase.app';

// Local testing: `npm run emulators` + `npm run dev:emulators` runs the whole app against
// the Firebase Emulator Suite (fake users, throwaway database) — never touches production.
const USE_EMULATORS = import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true';

const firebaseConfig = USE_EMULATORS ? {
  apiKey: 'demo-api-key',
  authDomain: 'demo-og-music.firebaseapp.com',
  projectId: 'demo-og-music',
  storageBucket: 'demo-og-music.appspot.com',
  messagingSenderId: '0',
  appId: '1:0:web:0',
  measurementId: '',
} : {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyCQQ-rkBouLcw-EsR64ftZjt0eK2imaI04",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "og-music-3b3db.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "og-music-3b3db",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "og-music-3b3db.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "229513190731",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:229513190731:web:d8eae0af554d973ddc1cce",
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || "G-9HS5QE0XZN",
};

// Initialize Firebase only once to prevent duplicate app instances
let app: FirebaseApp | undefined;
let auth: Auth | undefined;
let db: Firestore | undefined;
let rtdb: Database | undefined;

try {
  if (firebaseConfig.apiKey) {
    app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

    // Use initializeAuth with robust mobile persistence (indexedDB with localStorage fallback)
    try {
      auth = initializeAuth(app, {
        persistence: [indexedDBLocalPersistence, browserLocalPersistence],
        popupRedirectResolver: browserPopupRedirectResolver,
      });
    } catch {
      // If already initialized (e.g. fast-refresh / HMR)
      auth = getAuth(app);
    }

    // ignoreUndefinedProperties: Song objects carry many optional fields (albumId, photoURL, ...).
    // Without this flag Firestore rejects the WHOLE write when any field is `undefined`,
    // which silently broke favorites, history, playlists and listening-room sync.
    try {
      db = initializeFirestore(app, { ignoreUndefinedProperties: true });
    } catch {
      // Already initialized (HMR)
      db = getFirestore(app);
    }

    try {
      rtdb = getDatabase(app, USE_EMULATORS ? 'https://demo-og-music-default-rtdb.firebaseio.com' : DATABASE_URL);
    } catch (err) {
      console.warn('Realtime Database unavailable:', err);
    }

    // Reconnect at once when the app comes back from the background (see resume.ts)
    if (db) installResumeReconnect(db);

    if (USE_EMULATORS && auth && db) {
      try {
        connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
        connectFirestoreEmulator(db, '127.0.0.1', 8080);
        if (rtdb) connectDatabaseEmulator(rtdb, '127.0.0.1', 9000);
        console.info('[Firebase] Using local emulators (auth:9099, firestore:8080)');
      } catch {
        // Already connected (HMR)
      }
    }
  } else {
    console.warn('Firebase configuration missing (VITE_FIREBASE_API_KEY not defined).');
  }
} catch (error) {
  console.error('Firebase initialization error:', error);
}

export { app, auth, db, rtdb, firebaseConfig };
