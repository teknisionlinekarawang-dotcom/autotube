import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import { resolvePlanFromAuthClaims, type GoogleAccountPlan } from '../utils/accountPlanTier';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  signInError: string | null;
  claimPlan: GoogleAccountPlan | null;
  signInWithGoogle: () => Promise<User | null>;
  logout: () => Promise<void>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  refreshClaims: () => Promise<GoogleAccountPlan | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [claimPlan, setClaimPlan] = useState<GoogleAccountPlan | null>(null);
  const tokenRef = useRef<string | null>(null);

  const inspectClaimsForUser = useCallback(async (target: User | null, forceRefresh = false) => {
    if (!target) {
      tokenRef.current = null;
      setClaimPlan(null);
      return null;
    }
    try {
      const tokenRes = await target.getIdTokenResult(forceRefresh);
      tokenRef.current = tokenRes.token;
      const detected = resolvePlanFromAuthClaims(tokenRes.claims as Record<string, unknown>);
      setClaimPlan(detected.detectedFromClaims ? detected.plan : null);
      return detected.detectedFromClaims ? detected.plan : null;
    } catch {
      try {
        tokenRef.current = await target.getIdToken(forceRefresh);
      } catch {
        tokenRef.current = null;
      }
      setClaimPlan(null);
      return null;
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      await inspectClaimsForUser(nextUser, false);
      setLoading(false);
    });
    return () => unsubscribe();
  }, [inspectClaimsForUser]);

  const signInWithGoogle = useCallback(async () => {
    setSignInError(null);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      await inspectClaimsForUser(result.user, false);
      return result.user;
    } catch (err: any) {
      const msg =
        err?.code === 'auth/popup-closed-by-user'
          ? 'Jendela masuk Google ditutup sebelum selesai.'
          : err?.message || 'Gagal masuk dengan Google.';
      setSignInError(msg);
      throw new Error(msg);
    }
  }, [inspectClaimsForUser]);

  const logout = useCallback(async () => {
    tokenRef.current = null;
    setClaimPlan(null);
    await signOut(auth);
  }, []);

  const getIdToken = useCallback(
    async (forceRefresh = false) => {
      const current = auth.currentUser || user;
      if (!current) {
        tokenRef.current = null;
        return null;
      }
      try {
        const fresh = await current.getIdToken(forceRefresh);
        tokenRef.current = fresh;
        return fresh;
      } catch {
        return tokenRef.current;
      }
    },
    [user]
  );

  const refreshClaims = useCallback(async () => {
    const current = auth.currentUser || user;
    return inspectClaimsForUser(current, true);
  }, [user, inspectClaimsForUser]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        signInError,
        claimPlan,
        signInWithGoogle,
        logout,
        getIdToken,
        refreshClaims,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
