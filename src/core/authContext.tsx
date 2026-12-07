import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  expiresAt?: string;
}

export interface AuthSessionState {
  loading: boolean;
  authenticated: boolean;
  user: AuthUser | null;
  enrolledPasskeys: number;
  lockedByPasskey: boolean;
  rpID: string;
  origin: string;
  token: string | null;
  refreshSession: (overrideToken?: string | null) => Promise<void>;
  applyAuthenticatedToken: (token: string) => Promise<void>;
  logout: () => Promise<void>;
  getAuthHeaders: () => Record<string, string>;
}

const AuthContext = createContext<AuthSessionState | null>(null);

export function AuthProvider({children}: {children: ReactNode}) {
  // Token kept strictly in React memory (never persisted to localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [enrolledPasskeys, setEnrolledPasskeys] = useState(0);
  const [lockedByPasskey, setLockedByPasskey] = useState(false);
  const [rpID, setRpID] = useState('');
  const [origin, setOrigin] = useState('');
  const sessionReqIdRef = useRef(0);

  const refreshSession = useCallback(
    async (overrideToken?: string | null) => {
      const reqId = ++sessionReqIdRef.current;
      const activeToken = overrideToken !== undefined ? overrideToken : token;
      setLoading(true);
      try {
        const resp = await fetch('/api/auth/session', {
          headers: activeToken ? {Authorization: `Bearer ${activeToken}`} : {},
        });
        if (!resp.ok) {
          if (resp.status === 503 && reqId === sessionReqIdRef.current) {
            setLockedByPasskey(true);
          }
          throw new Error('Failed to load session');
        }
        const data = (await resp.json()) as {
          authenticated: boolean;
          user: AuthUser | null;
          enrolledPasskeys: number;
          lockedByPasskey: boolean;
          rpID: string;
          origin: string;
        };
        if (reqId !== sessionReqIdRef.current) return;
        setAuthenticated(Boolean(data.authenticated));
        setUser(data.user ?? null);
        setEnrolledPasskeys(data.enrolledPasskeys ?? 0);
        setLockedByPasskey(Boolean(data.lockedByPasskey));
        setRpID(data.rpID ?? '');
        setOrigin(data.origin ?? '');
        if (!data.authenticated && activeToken) {
          setToken(null);
        }
      } catch {
        if (reqId !== sessionReqIdRef.current) return;
        setAuthenticated(false);
        setUser(null);
      } finally {
        if (reqId === sessionReqIdRef.current) {
          setLoading(false);
        }
      }
    },
    [token],
  );

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const applyAuthenticatedToken = useCallback(
    async (newToken: string) => {
      setToken(newToken);
      await refreshSession(newToken);
    },
    [refreshSession],
  );

  const logout = useCallback(async () => {
    if (token) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: {Authorization: `Bearer ${token}`},
        });
      } catch {
        // Clear local memory token regardless
      }
    }
    setToken(null);
    await refreshSession(null);
  }, [token, refreshSession]);

  const getAuthHeaders = useCallback((): Record<string, string> => {
    return token ? {Authorization: `Bearer ${token}`} : {};
  }, [token]);

  return (
    <AuthContext.Provider
      value={{
        loading,
        authenticated,
        user,
        enrolledPasskeys,
        lockedByPasskey,
        rpID,
        origin,
        token,
        refreshSession,
        applyAuthenticatedToken,
        logout,
        getAuthHeaders,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthSessionState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
