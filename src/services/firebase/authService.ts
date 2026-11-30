import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  sendPasswordResetEmail,
  confirmPasswordReset,
  verifyPasswordResetCode,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  updateProfile,
  type User as FirebaseUser,
  type AuthError
} from 'firebase/auth';
import { deleteField, doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from './config';
import type { User } from '../../types';

// Map Firebase Auth error codes to user-friendly messages
export const getAuthErrorMessage = (error: unknown): string => {
  if (!error) return 'An unexpected error occurred. Please try again.';

  const authError = error as AuthError;
  const code = authError.code || '';

  switch (code) {
    case 'auth/user-not-found':
      return 'No account exists with this email address.';
    case 'auth/wrong-password':
      return 'Incorrect password. Please verify and try again.';
    case 'auth/invalid-credential':
      return 'Invalid email or password. Please check your credentials.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email. Try signing in instead.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Please sign in using your original method.';
    case 'auth/weak-password':
      return 'Password is too weak. Please use at least 6 characters.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/popup-closed-by-user':
    case 'auth/redirect-cancelled-by-user':
      return 'Google sign-in was cancelled. Please try again.';
    case 'auth/cancelled-popup-request':
      return 'Previous Google sign-in request was cancelled.';
    case 'auth/popup-blocked':
      return 'Pop-up was blocked by your browser. Please allow pop-ups for this site or use redirect.';
    case 'auth/network-request-failed':
      return 'Network connection error. Please verify your internet connection and try again.';
    case 'auth/too-many-requests':
      return 'Too many unsuccessful attempts. Access temporarily disabled. Please reset your password or try again later.';
    case 'auth/expired-action-code':
      return 'This password reset link has expired. Please request a new one.';
    case 'auth/invalid-action-code':
      return 'This password reset link is invalid or has already been used.';
    case 'auth/operation-not-allowed':
      return 'Google Sign-In is not enabled in Firebase Console. Go to Authentication > Sign-in method and enable the Google provider.';
    case 'auth/unauthorized-domain':
      return 'Domain (og-music-rekha.vercel.app) is not authorized in Firebase Console. Please add it in Firebase Authentication > Settings > Authorized Domains.';
    case 'auth/configuration-not-found':
      return 'Firebase Authentication configuration not found. Please verify Google provider is enabled in Firebase Console.';
    default:
      return authError.message || 'Authentication failed. Please try again.';
  }
};

const REDIRECT_DESTINATION_KEY = 'og_auth_redirect_from';
const PENDING_INVITE_KEY = 'og_pending_invite_url';

export const setAuthRedirectDestination = (url: string): void => {
  if (!url || url === '/login' || url === '/register') return;
  try {
    localStorage.setItem(REDIRECT_DESTINATION_KEY, url);
    sessionStorage.setItem(REDIRECT_DESTINATION_KEY, url);
  } catch {}
};

export const getAuthRedirectDestination = (): string | null => {
  try {
    const fromStorage = localStorage.getItem(REDIRECT_DESTINATION_KEY) ||
      sessionStorage.getItem(REDIRECT_DESTINATION_KEY) ||
      localStorage.getItem(PENDING_INVITE_KEY) ||
      sessionStorage.getItem(PENDING_INVITE_KEY);
    if (fromStorage && fromStorage !== '/login' && fromStorage !== '/register') {
      return fromStorage;
    }
    return null;
  } catch {
    return null;
  }
};

export const clearAuthRedirectDestination = (): void => {
  try {
    localStorage.removeItem(REDIRECT_DESTINATION_KEY);
    sessionStorage.removeItem(REDIRECT_DESTINATION_KEY);
    localStorage.removeItem(PENDING_INVITE_KEY);
    sessionStorage.removeItem(PENDING_INVITE_KEY);
  } catch {}
};

export const isFirebaseConfigured = (): boolean => {
  return Boolean(auth && auth.app.options.apiKey);
};

// Convert Firebase User to OG MUSIC User model
export const mapFirebaseUser = async (fbUser: FirebaseUser): Promise<User> => {
  let displayName = fbUser.displayName || '';
  let photoURL = fbUser.photoURL || '';
  let photoThumbURL = '';

  // Extract from providerData if top-level fields are missing
  if ((!displayName || !photoURL) && fbUser.providerData?.length) {
    for (const p of fbUser.providerData) {
      if (!displayName && p.displayName) displayName = p.displayName;
      if (!photoURL && p.photoURL) photoURL = p.photoURL;
    }
  }

  // Check if profile details exist in Firestore users collection
  if (db) {
    try {
      const userDocRef = doc(db, 'users', fbUser.uid);
      const snap = await getDoc(userDocRef);
      if (snap.exists()) {
        const data = snap.data();
        if (data.displayName && !displayName) displayName = data.displayName;
        if (data.photoURL && !photoURL) photoURL = data.photoURL;
        // What the person set in Settings always wins over Google / sign-up values
        if (data.customDisplayName) displayName = data.customDisplayName;
        if (data.customPhotoURL) {
          photoURL = data.customPhotoURL;
          photoThumbURL = data.customPhotoThumb || '';
        } else if (data.customPhotoRemoved) {
          photoURL = '';
        }
      }
    } catch {
      // Non-blocking Firestore lookup fallback
    }
  }

  return {
    id: fbUser.uid,
    email: fbUser.email || '',
    displayName: displayName || (fbUser.email ? fbUser.email.split('@')[0] : 'User'),
    photoURL: photoURL || undefined,
    ...(photoThumbURL ? { photoThumbURL } : {}),
  };
};

export interface ProfileUpdate {
  displayName?: string;
  /** New photo (already cropped & compressed), or null to remove the photo */
  photo?: { full: string; thumb: string } | null;
}

const DEV_USERS_KEY = 'og_music_dev_users';
const DEV_CURRENT_USER_KEY = 'og_music_current_user';
const devAuthListeners = new Set<(user: User | null) => void>();

const getStoredDevUsers = (): Record<string, { user: User; passwordHash: string }> => {
  try {
    const raw = localStorage.getItem(DEV_USERS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const getStoredDevCurrentUser = (): User | null => {
  try {
    const raw = localStorage.getItem(DEV_CURRENT_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const notifyDevListeners = (user: User | null) => {
  devAuthListeners.forEach(listener => {
    try {
      listener(user);
    } catch {}
  });
};

export const authService = {
  isConfigured: isFirebaseConfigured,

  // Register with email and user-chosen password
  async signUp(email: string, password: string, displayName?: string): Promise<User> {
    if (!auth) {
      // Robust local authentication fallback for testing & offline mode
      const normalizedEmail = email.trim().toLowerCase();
      const users = getStoredDevUsers();
      if (users[normalizedEmail]) {
        const error = new Error('An account already exists with this email. Try signing in instead.') as any;
        error.code = 'auth/email-already-in-use';
        throw error;
      }

      const userId = 'usr_' + Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
      const newUser: User = {
        id: userId,
        email: normalizedEmail,
        displayName: displayName?.trim() || (normalizedEmail ? normalizedEmail.split('@')[0] : 'User'),
        photoURL: `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(userId)}`
      };

      users[normalizedEmail] = { user: newUser, passwordHash: btoa(password) };
      localStorage.setItem(DEV_USERS_KEY, JSON.stringify(users));
      localStorage.setItem(DEV_CURRENT_USER_KEY, JSON.stringify(newUser));
      notifyDevListeners(newUser);
      return newUser;
    }

    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);

    // Set displayName if provided
    if (displayName && displayName.trim()) {
      try {
        await updateProfile(cred.user, { displayName: displayName.trim() });
      } catch {
        // Non-fatal
      }
    }

    // Initialize or merge Firestore user document
    if (db) {
      void setDoc(doc(db, 'users', cred.user.uid), {
        id: cred.user.uid,
        email: cred.user.email,
        displayName: displayName?.trim() || (cred.user.email ? cred.user.email.split('@')[0] : 'User'),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      }, { merge: true }).catch((err) => console.warn('Firestore user profile initialization skipped/offline:', err));
    }

    return mapFirebaseUser(cred.user);
  },

  // Sign in with email and password
  async signIn(email: string, password: string): Promise<User> {
    if (!auth) {
      const normalizedEmail = email.trim().toLowerCase();
      const users = getStoredDevUsers();
      const entry = users[normalizedEmail];
      if (!entry) {
        const error = new Error('No account exists with this email address.') as any;
        error.code = 'auth/user-not-found';
        throw error;
      }
      if (entry.passwordHash !== btoa(password)) {
        const error = new Error('Incorrect password. Please verify and try again.') as any;
        error.code = 'auth/wrong-password';
        throw error;
      }
      localStorage.setItem(DEV_CURRENT_USER_KEY, JSON.stringify(entry.user));
      notifyDevListeners(entry.user);
      return entry.user;
    }

    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);

    // Update last login timestamp in Firestore
    if (db) {
      void setDoc(doc(db, 'users', cred.user.uid), {
        lastLoginAt: serverTimestamp()
      }, { merge: true }).catch(console.warn);
    }

    return mapFirebaseUser(cred.user);
  },

  // Synchronize Google authenticated user with canonical Firestore user document
  async _syncGoogleUserProfile(fbUser: FirebaseUser): Promise<User> {
    let realDisplayName = fbUser.displayName || '';
    let realPhotoURL = fbUser.photoURL || '';

    // Extract from providerData if top-level fields are missing
    if ((!realDisplayName || !realPhotoURL) && fbUser.providerData?.length) {
      for (const p of fbUser.providerData) {
        if (!realDisplayName && p.displayName) realDisplayName = p.displayName;
        if (!realPhotoURL && p.photoURL) realPhotoURL = p.photoURL;
      }
    }

    if (!realDisplayName) {
      realDisplayName = fbUser.email ? fbUser.email.split('@')[0] : 'User';
    }

    // Save/merge the Google user profile to Firestore in the background (never block sign-in)
    if (db) {
      const firestore = db;
      const displayNameForSync = realDisplayName;
      const photoForSync = realPhotoURL;
      void (async () => {
        let existingProfile: any = null;
        try {
          const snap = await getDoc(doc(firestore, 'users', fbUser.uid));
          if (snap.exists()) existingProfile = snap.data();
        } catch (err) {
          console.warn('Firestore read error in _syncGoogleUserProfile:', err);
        }
        await setDoc(doc(firestore, 'users', fbUser.uid), {
          id: fbUser.uid,
          email: fbUser.email || existingProfile?.email || '',
          displayName: existingProfile?.displayName && !fbUser.displayName ? existingProfile.displayName : displayNameForSync,
          photoURL: photoForSync || existingProfile?.photoURL || null,
          lastLoginAt: serverTimestamp(),
          authProvider: 'google.com',
          updatedAt: serverTimestamp(),
          createdAt: existingProfile?.createdAt || serverTimestamp(),
        }, { merge: true });
      })().catch(console.warn);
    }

    const fallback: User = {
      id: fbUser.uid,
      email: fbUser.email || '',
      displayName: realDisplayName,
      photoURL: realPhotoURL || undefined,
    };
    // Includes a name / photo the person set themselves in Settings
    return mapFirebaseUser(fbUser).catch(() => fallback);
  },

  /** The signed-in person as stored now (used to undo an optimistic change that failed to save) */
  async getCurrentUser(): Promise<User | null> {
    if (!auth) return getStoredDevCurrentUser();
    return auth.currentUser ? mapFirebaseUser(auth.currentUser) : null;
  },

  /** Change the signed-in person's name and/or photo */
  async updateUserProfile(update: ProfileUpdate): Promise<User> {
    const name = update.displayName?.trim();
    if (update.displayName !== undefined && !name) throw new Error('Please enter a name.');
    if (name && name.length > 40) throw new Error('Name is too long (40 letters max).');

    if (!auth) {
      // Local test mode
      const current = getStoredDevCurrentUser();
      if (!current) throw new Error('Please sign in again.');
      const next: User = { ...current };
      if (name) next.displayName = name;
      if (update.photo === null) { delete next.photoURL; delete next.photoThumbURL; }
      else if (update.photo) { next.photoURL = update.photo.full; next.photoThumbURL = update.photo.thumb; }
      const users = getStoredDevUsers();
      const key = (current.email || '').toLowerCase();
      if (users[key]) { users[key].user = next; localStorage.setItem(DEV_USERS_KEY, JSON.stringify(users)); }
      localStorage.setItem(DEV_CURRENT_USER_KEY, JSON.stringify(next));
      notifyDevListeners(next);
      return next;
    }

    const fbUser = auth.currentUser;
    if (!fbUser) throw new Error('Please sign in again.');
    if (!db) throw new Error('Profile changes need a connection. Please try again.');

    const patch: Record<string, unknown> = { updatedAt: serverTimestamp(), profileUpdatedAt: serverTimestamp() };
    if (name) patch.customDisplayName = name;
    if (update.photo === null) {
      patch.customPhotoURL = deleteField();
      patch.customPhotoThumb = deleteField();
      patch.customPhotoRemoved = true;
    } else if (update.photo) {
      patch.customPhotoURL = update.photo.full;
      patch.customPhotoThumb = update.photo.thumb;
      patch.customPhotoRemoved = deleteField();
    }
    await setDoc(doc(db, 'users', fbUser.uid), patch, { merge: true });
    if (name) {
      // Also on the sign-in account itself (shown by Firebase / Google screens)
      try { await updateProfile(fbUser, { displayName: name }); } catch { /* Firestore copy is enough */ }
    }
    return mapFirebaseUser(fbUser);
  },

  // Process incoming redirect results when returning from Google OAuth
  async handleRedirectResult(): Promise<User | null> {
    if (!auth) return null;
    try {
      const cred = await getRedirectResult(auth);
      if (cred && cred.user) {
        return await this._syncGoogleUserProfile(cred.user);
      }
      return null;
    } catch (error) {
      console.error('Redirect result resolution error:', error);
      throw error;
    }
  },

  // Google Sign-In with popup and redirect fallback
  async signInWithGoogle(): Promise<User> {
    if (!auth) {
      throw new Error('Google Sign-In requires Firebase authentication to be configured in Vercel. Please sign in with email and password or configure Firebase credentials.');
    }

    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    provider.addScope('profile');
    provider.addScope('email');

    // Attempt popup first (works directly from user tap on iOS Safari, Android Chrome, and desktop without third-party cookie blocking)
    try {
      const cred = await signInWithPopup(auth, provider);
      return await this._syncGoogleUserProfile(cred.user);
    } catch (error: any) {
      // If user intentionally closed the popup, re-throw as cancelled
      if (error?.code === 'auth/popup-closed-by-user') {
        throw error;
      }
      // If popup was blocked by browser or environment does not support popups, fall back to redirect
      if (
        error?.code === 'auth/popup-blocked' ||
        error?.code === 'auth/cancelled-popup-request' ||
        error?.code === 'auth/operation-not-supported-in-this-environment'
      ) {
        await signInWithRedirect(auth, provider);
        throw new Error('Redirecting to Google Sign-In...');
      }
      throw error;
    }
  },

  // Send real password reset email via Firebase Auth
  async sendPasswordReset(email: string): Promise<void> {
    if (!auth) {
      throw new Error('Firebase Authentication is not configured. Please add VITE_FIREBASE_API_KEY in .env.local.');
    }

    // ActionCodeSettings routing back to the app's reset-password route
    const actionCodeSettings = {
      url: `${window.location.origin}/reset-password`,
      handleCodeInApp: true,
    };

    try {
      await sendPasswordResetEmail(auth, email.trim(), actionCodeSettings);
    } catch (err: any) {
      // For security, if auth/user-not-found is returned, we can still show a generic success in UI,
      // but re-throw if it's an invalid-email or configuration error.
      if (err?.code === 'auth/user-not-found') {
        // Return cleanly to prevent email enumeration attacks
        return;
      }
      throw err;
    }
  },

  // Verify the reset code delivered in the email link
  async verifyResetCode(oobCode: string): Promise<string> {
    if (!auth) {
      throw new Error('Firebase Authentication is not configured.');
    }
    return verifyPasswordResetCode(auth, oobCode);
  },

  // Confirm password reset with new password
  async confirmPasswordReset(oobCode: string, newPassword: string): Promise<void> {
    if (!auth) {
      throw new Error('Firebase Authentication is not configured.');
    }
    await confirmPasswordReset(auth, oobCode, newPassword);
  },

  // Sign out
  async signOut(): Promise<void> {
    if (!auth) {
      localStorage.removeItem(DEV_CURRENT_USER_KEY);
      notifyDevListeners(null);
      return;
    }
    await signOut(auth);
  },

  // Subscribe to real auth state changes
  onAuthStateChanged(callback: (user: User | null) => void): () => void {
    if (!auth) {
      const initial = getStoredDevCurrentUser();
      callback(initial);
      devAuthListeners.add(callback);
      
      const storageHandler = (e: StorageEvent) => {
        if (e.key === DEV_CURRENT_USER_KEY) {
          callback(getStoredDevCurrentUser());
        }
      };
      window.addEventListener('storage', storageHandler);

      return () => {
        devAuthListeners.delete(callback);
        window.removeEventListener('storage', storageHandler);
      };
    }

    return onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        try {
          const user = await mapFirebaseUser(fbUser);
          callback(user);
        } catch {
          callback({
            id: fbUser.uid,
            email: fbUser.email || '',
            displayName: fbUser.displayName || (fbUser.email ? fbUser.email.split('@')[0] : 'User')
          });
        }
      } else {
        callback(null);
      }
    });
  }
};
