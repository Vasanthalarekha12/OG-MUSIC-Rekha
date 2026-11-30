import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import type { User } from '../types';
import { recommendationService } from '../services/recommendationService';
import { authService, getAuthErrorMessage } from '../services/firebase/authService';
import type { ProfileUpdate } from '../services/firebase/authService';
import { friendsService } from '../services/friends/friendsService';

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  authError: string | null;
  setAuthError: (error: string | null) => void;
  isConfigured: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (email: string, password: string, displayName?: string) => Promise<User>;
  loginWithGoogle: () => Promise<User>;
  logout: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  confirmPasswordReset: (oobCode: string, newPassword: string) => Promise<void>;
  verifyResetCode: (oobCode: string) => Promise<string>;
  /** Change name and/or photo; everyone (friends, rooms) sees the new one */
  updateProfile: (update: ProfileUpdate) => Promise<User>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const isConfigured = authService.isConfigured();
  const userRef = useRef<User | null>(null);
  useEffect(() => { userRef.current = user; }, [user]);

  useEffect(() => {
    let isMounted = true;
    let redirectResolved = false;
    let initialAuthFired = false;
    let redirectUserFound: User | null = null;

    const finishLoadingIfReady = () => {
      if (isMounted && redirectResolved && initialAuthFired) {
        setIsLoading(false);
      }
    };

    // 1. Process Google OAuth redirect completion if returning from mobile Google sign-in
    authService.handleRedirectResult()
      .then(redirectUser => {
        if (!isMounted) return;
        redirectResolved = true;
        if (redirectUser) {
          redirectUserFound = redirectUser;
          setUser(redirectUser);
          recommendationService.setUser(redirectUser.id);
          setIsLoading(false);
        } else {
          finishLoadingIfReady();
        }
      })
      .catch(err => {
        if (!isMounted) return;
        redirectResolved = true;
        console.error('Google redirect resolution error:', err);
        // Ignore user cancellation, otherwise surface actionable error
        if (err?.code !== 'auth/redirect-cancelled-by-user' && err?.code !== 'auth/popup-closed-by-user') {
          setAuthError(getAuthErrorMessage(err));
        }
        finishLoadingIfReady();
      });

    // 2. Subscribe to Firebase real auth state
    const unsubscribe = authService.onAuthStateChanged((currentUser) => {
      if (!isMounted) return;
      initialAuthFired = true;

      if (currentUser) {
        setUser(currentUser);
        recommendationService.setUser(currentUser.id);
        setIsLoading(false);
      } else {
        // If redirect already found a user, don't clear it
        if (!redirectUserFound) {
          setUser(null);
          recommendationService.setUser(undefined);
        }
        finishLoadingIfReady();
      }
    });

    // Safety timeout: if auth state stalls, resolve loading after 2.5s, but only once the
    // Google redirect check has settled (otherwise the login form flashes mid-redirect).
    const safetyTimer = setTimeout(() => {
      if (isMounted) {
        initialAuthFired = true;
        finishLoadingIfReady();
      }
    }, 2500);
    // Hard cap: never stay in loading for more than 8s
    const hardTimer = setTimeout(() => {
      if (isMounted) {
        redirectResolved = true;
        initialAuthFired = true;
        setIsLoading(false);
      }
    }, 8000);

    return () => {
      isMounted = false;
      unsubscribe();
      clearTimeout(safetyTimer);
      clearTimeout(hardTimer);
    };
  }, []);

  const login = useCallback(async (email: string, password: string): Promise<User> => {
    const loggedUser = await authService.signIn(email, password);
    setUser(loggedUser);
    recommendationService.setUser(loggedUser.id);
    return loggedUser;
  }, []);

  const register = useCallback(async (email: string, password: string, displayName?: string): Promise<User> => {
    const newUser = await authService.signUp(email, password, displayName);
    setUser(newUser);
    recommendationService.setUser(newUser.id);
    return newUser;
  }, []);

  const loginWithGoogle = useCallback(async (): Promise<User> => {
    const googleUser = await authService.signInWithGoogle();
    setUser(googleUser);
    recommendationService.setUser(googleUser.id);
    return googleUser;
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    await authService.signOut();
    setUser(null);
    recommendationService.setUser(undefined);
  }, []);

  const resetPassword = useCallback(async (email: string): Promise<void> => {
    await authService.sendPasswordReset(email);
  }, []);

  const confirmPasswordReset = useCallback(async (oobCode: string, newPassword: string): Promise<void> => {
    await authService.confirmPasswordReset(oobCode, newPassword);
  }, []);

  const verifyResetCode = useCallback(async (oobCode: string): Promise<string> => {
    return authService.verifyResetCode(oobCode);
  }, []);

  const updateProfile = useCallback(async (update: ProfileUpdate): Promise<User> => {
    // Everyone sees the change at once: the listening room is updated in parallel with saving
    // the profile (not after it), and this screen updates immediately.
    const prev = userRef.current;
    if (prev) {
      const next: User = { ...prev };
      const name = update.displayName?.trim();
      if (name) next.displayName = name;
      if (update.photo === null) { delete next.photoURL; delete next.photoThumbURL; }
      else if (update.photo) { next.photoURL = update.photo.full; next.photoThumbURL = update.photo.thumb; }
      setUser(next);
      const roomId = localStorage.getItem('og_music_active_room_id');
      if (roomId) friendsService.updateMyRoomProfile(roomId, next).catch(() => {});
    }
    try {
      const updated = await authService.updateUserProfile(update);
      setUser(updated);
      friendsService.syncProfileToFriends(updated).catch(() => {});
      return updated;
    } catch (err) {
      // Saving failed: go back to what is really stored
      authService.getCurrentUser().then(u => { if (u) setUser(u); }).catch(() => {});
      throw err;
    }
  }, []);

  const value = useMemo<AuthContextType>(() => ({
    user,
    isLoading,
    authError,
    setAuthError,
    isConfigured,
    login,
    register,
    loginWithGoogle,
    logout,
    resetPassword,
    confirmPasswordReset,
    verifyResetCode,
    updateProfile
  }), [user, isLoading, authError, isConfigured, login, register, loginWithGoogle, logout, resetPassword, confirmPasswordReset, verifyResetCode, updateProfile]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

