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
  authMethod: 'webauthn' | 'passcode' | null;
  user: AuthUser | null;
  enrolledPasskeys: number;
  lockedByPasskey: boolean;
  ownerLocked: boolean;
  ownerClaimed: boolean;
  passcodeEnvConfigured: boolean;
  ownerEmail: string;
  rpID: string;
  origin: string;
  token: string | null;
  refreshSession: (overrideToken?: string | null) => Promise<void>;
  applyAuthenticatedToken: (token: string) => Promise<void>;
  claimOwnerPasscode: (params: {
    ownerEmail: string;
    displayName: string;
    passcode: string;
  }) => Promise<{ok: boolean; error?: string}>;
  loginWithPasscode: (params: {
    passcode: string;
    ownerEmail?: string;
  }) => Promise<{ok: boolean; error?: string}>;
  updateOwnerPasscode: (params: {
    newPasscode: string;
    ownerEmail?: string;
    displayName?: string;
  }) => Promise<{ok: boolean; error?: string}>;
  logout: () => Promise<void>;
  getAuthHeaders: () => Record<string, string>;
}

const AuthContext = createContext<AuthSessionState | null>(null);

export function AuthProvider({children}: {children: ReactNode}) {
  // Token kept strictly in React memory (never persisted to localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [authMethod, setAuthMethod] = useState<'webauthn' | 'passcode' | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [enrolledPasskeys, setEnrolledPasskeys] = useState(0);
  const [lockedByPasskey, setLockedByPasskey] = useState(false);
  const [ownerLocked, setOwnerLocked] = useState(false);
  const [ownerClaimed, setOwnerClaimed] = useState(false);
  const [passcodeEnvConfigured, setPasscodeEnvConfigured] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState('');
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
            setOwnerLocked(true);
          }
          throw new Error('Failed to load session');
        }
        const data = (await resp.json()) as {
          authenticated: boolean;
          authMethod?: 'webauthn' | 'passcode' | null;
          user: AuthUser | null;
          enrolledPasskeys: number;
          lockedByPasskey: boolean;
          ownerLocked?: boolean;
          ownerClaimed?: boolean;
          passcodeEnvConfigured?: boolean;
          ownerEmail?: string;
          rpID: string;
          origin: string;
        };
        if (reqId !== sessionReqIdRef.current) return;
        const effectiveOwnerLocked = Boolean(data.ownerLocked ?? data.lockedByPasskey);
        setAuthenticated(Boolean(data.authenticated));
        setAuthMethod(data.authMethod ?? null);
        setUser(data.user ?? null);
        setEnrolledPasskeys(data.enrolledPasskeys ?? 0);
        setLockedByPasskey(effectiveOwnerLocked);
        setOwnerLocked(effectiveOwnerLocked);
        setOwnerClaimed(Boolean(data.ownerClaimed));
        setPasscodeEnvConfigured(Boolean(data.passcodeEnvConfigured));
        setOwnerEmail(data.ownerEmail ?? '');
        setRpID(data.rpID ?? '');
        setOrigin(data.origin ?? '');
        if (!data.authenticated && activeToken) {
          setToken(null);
        }
      } catch {
        if (reqId !== sessionReqIdRef.current) return;
        setAuthenticated(false);
        setAuthMethod(null);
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

  const claimOwnerPasscode = useCallback(
    async (params: {ownerEmail: string; displayName: string; passcode: string}) => {
      try {
        const resp = await fetch('/api/auth/owner/claim', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(params),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          claimed?: boolean;
          token?: string;
          error?: string;
        };
        if (!resp.ok || !data.token) {
          return {ok: false, error: data.error || 'Unable to claim Owner Lock.'};
        }
        await applyAuthenticatedToken(data.token);
        return {ok: true};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Network error claiming Owner Lock.',
        };
      }
    },
    [applyAuthenticatedToken],
  );

  const loginWithPasscode = useCallback(
    async (params: {passcode: string; ownerEmail?: string}) => {
      try {
        const resp = await fetch('/api/auth/owner/login', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(params),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          authenticated?: boolean;
          token?: string;
          error?: string;
        };
        if (!resp.ok || !data.token) {
          return {ok: false, error: data.error || 'Owner passcode sign-in failed.'};
        }
        await applyAuthenticatedToken(data.token);
        return {ok: true};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Network error signing in.',
        };
      }
    },
    [applyAuthenticatedToken],
  );

  const updateOwnerPasscode = useCallback(
    async (params: {newPasscode: string; ownerEmail?: string; displayName?: string}) => {
      if (!token) {
        return {ok: false, error: 'Unlock your Owner session first.'};
      }
      try {
        const resp = await fetch('/api/auth/owner/passcode', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(params),
        });
        const data = (await resp.json().catch(() => ({}))) as {ok?: boolean; error?: string};
        if (!resp.ok || !data.ok) {
          return {ok: false, error: data.error || 'Unable to update Owner passcode.'};
        }
        await refreshSession(token);
        return {ok: true};
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Network error updating passcode.',
        };
      }
    },
    [token, refreshSession],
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
        authMethod,
        user,
        enrolledPasskeys,
        lockedByPasskey,
        ownerLocked,
        ownerClaimed,
        passcodeEnvConfigured,
        ownerEmail,
        rpID,
        origin,
        token,
        refreshSession,
        applyAuthenticatedToken,
        claimOwnerPasscode,
        loginWithPasscode,
        updateOwnerPasscode,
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
