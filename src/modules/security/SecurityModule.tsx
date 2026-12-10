import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  browserSupportsWebAuthn,
  platformAuthenticatorIsAvailable,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import {
  Fingerprint,
  KeyRound,
  Lock,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  LogOut,
  RefreshCw,
  CheckCircle2,
  Info,
  Eye,
  EyeOff,
} from 'lucide-react';
import type {AppModuleProps} from '@/src/core/types';
import {useAuth} from '@/src/core/authContext';

interface EnrolledCredential {
  id: string;
  credentialId: string;
  deviceType: string | null;
  backedUp: boolean;
  counter: number;
  transports: string[];
  createdAt: string;
}

export function SecurityModule(_props: AppModuleProps) {
  const {
    authenticated,
    authMethod,
    user,
    enrolledPasskeys,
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
  } = useAuth();

  const [username, setUsername] = useState('owner');
  const [displayName, setDisplayName] = useState('Workspace Owner');

  // Owner Passcode state
  const [passcodeEmailInput, setPasscodeEmailInput] = useState('');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscodeInput, setConfirmPasscodeInput] = useState('');
  const [newPasscodeInput, setNewPasscodeInput] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);

  const [busyAction, setBusyAction] = useState<
    'register' | 'login' | 'list' | 'passcode-claim' | 'passcode-login' | 'passcode-rotate' | null
  >(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<EnrolledCredential[]>([]);
  const [webauthnSupported] = useState(() => browserSupportsWebAuthn());
  const [platformBioReady, setPlatformBioReady] = useState<boolean | null>(null);
  const [inIframe] = useState(() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    if (ownerEmail && !passcodeEmailInput) {
      setPasscodeEmailInput(ownerEmail);
    }
  }, [ownerEmail, passcodeEmailInput]);

  useEffect(() => {
    if (authenticated && user?.username) {
      setUsername(user.username);
      if (user.displayName) setDisplayName(user.displayName);
    }
  }, [authenticated, user]);

  useEffect(() => {
    let active = true;
    if (webauthnSupported) {
      platformAuthenticatorIsAvailable()
        .then((avail) => {
          if (active) setPlatformBioReady(avail);
        })
        .catch(() => {
          if (active) setPlatformBioReady(false);
        });
    } else {
      setPlatformBioReady(false);
    }
    return () => {
      active = false;
    };
  }, [webauthnSupported]);

  const loadCredentials = useCallback(async () => {
    if (!token) {
      setCredentials([]);
      return;
    }
    setBusyAction('list');
    try {
      const resp = await fetch('/api/auth/credentials', {
        headers: {Authorization: `Bearer ${token}`},
      });
      if (!resp.ok) {
        throw new Error(`Unable to fetch passkeys (${resp.status})`);
      }
      const data = (await resp.json()) as {credentials: EnrolledCredential[]};
      setCredentials(data.credentials ?? []);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to load enrolled passkeys.',
      );
    } finally {
      setBusyAction(null);
    }
  }, [token]);

  useEffect(() => {
    if (authenticated && token) {
      void loadCredentials();
    } else {
      setCredentials([]);
    }
  }, [authenticated, token, loadCredentials]);

  const enrollmentLocked = ownerLocked && !authenticated;
  const passcodeAlreadyConfigured = ownerClaimed || passcodeEnvConfigured;

  const handleClaimOwner = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    if (passcodeInput.trim().length < 8) {
      setErrorMessage('Owner passcode must be at least 8 characters long.');
      return;
    }
    if (passcodeInput.trim() !== confirmPasscodeInput.trim()) {
      setErrorMessage('Passcode confirmation did not match.');
      return;
    }
    setBusyAction('passcode-claim');
    try {
      const res = await claimOwnerPasscode({
        ownerEmail: passcodeEmailInput.trim() || 'owner@kestrel.local',
        displayName: displayName.trim() || 'Workspace Owner',
        passcode: passcodeInput.trim(),
      });
      if (!res.ok) {
        setErrorMessage(res.error || 'Could not claim Owner Lock.');
        return;
      }
      setPasscodeInput('');
      setConfirmPasscodeInput('');
      setStatusMessage(
        'Owner Lock claimed and active. You can now store unlimited AI keys and enroll a backup biometric passkey.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handlePasscodeLogin = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    if (!passcodeInput.trim()) {
      setErrorMessage('Enter your Owner Passcode.');
      return;
    }
    setBusyAction('passcode-login');
    try {
      const res = await loginWithPasscode({
        passcode: passcodeInput.trim(),
        ownerEmail: passcodeEmailInput.trim() || undefined,
      });
      if (!res.ok) {
        setErrorMessage(res.error || 'Invalid Owner Passcode.');
        return;
      }
      setPasscodeInput('');
      setStatusMessage('Owner Passcode verified. Private session unlocked.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRotatePasscode = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);
    if (newPasscodeInput.trim().length < 8) {
      setErrorMessage('New Owner Passcode must be at least 8 characters.');
      return;
    }
    setBusyAction('passcode-rotate');
    try {
      const res = await updateOwnerPasscode({
        newPasscode: newPasscodeInput.trim(),
        ownerEmail: passcodeEmailInput.trim() || undefined,
        displayName: displayName.trim() || undefined,
      });
      if (!res.ok) {
        setErrorMessage(res.error || 'Failed to update passcode.');
        return;
      }
      setNewPasscodeInput('');
      setStatusMessage('Owner Passcode updated securely.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegisterPasskey = async () => {
    if (enrollmentLocked) {
      setErrorMessage('Unlock with your Owner Passcode or an existing passkey first.');
      return;
    }
    setErrorMessage(null);
    setStatusMessage(null);
    setBusyAction('register');
    try {
      const authHeaders = getAuthHeaders();
      const optResp = await fetch('/api/auth/webauthn/register/options', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...authHeaders},
        body: JSON.stringify({username, displayName}),
      });
      const optData = (await optResp.json()) as {
        challengeId?: string;
        options?: PublicKeyCredentialCreationOptionsJSON;
        error?: string;
      };
      if (!optResp.ok || !optData.challengeId || !optData.options) {
        throw new Error(optData.error || 'Could not start passkey registration.');
      }

      const attestation = await startRegistration({optionsJSON: optData.options});

      const verifyResp = await fetch('/api/auth/webauthn/register/verify', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...authHeaders},
        body: JSON.stringify({
          challengeId: optData.challengeId,
          response: attestation,
        }),
      });
      const verifyData = (await verifyResp.json()) as {
        verified?: boolean;
        token?: string;
        persistence?: {neonOk: boolean; supabaseOk: boolean; persistenceMode: string};
        error?: string;
      };
      if (!verifyResp.ok || !verifyData.verified || !verifyData.token) {
        throw new Error(verifyData.error || 'Passkey verification failed.');
      }

      await applyAuthenticatedToken(verifyData.token);
      setStatusMessage(
        `Passkey registered and active (${verifyData.persistence?.persistenceMode ?? 'verified'}).`,
      );
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Passkey registration cancelled.';
      setErrorMessage(
        raw.includes('NotAllowedError') || raw.includes('permissions')
          ? `${raw} — Note: some browsers restrict WebAuthn inside embedded preview iframes; use Owner Passcode inside iframes or open in a standalone browser tab for hardware biometrics.`
          : raw,
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handlePasskeyLogin = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setBusyAction('login');
    try {
      const optResp = await fetch('/api/auth/webauthn/login/options', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({username}),
      });
      const optData = (await optResp.json()) as {
        challengeId?: string;
        options?: PublicKeyCredentialRequestOptionsJSON;
        error?: string;
      };
      if (!optResp.ok || !optData.challengeId || !optData.options) {
        throw new Error(optData.error || 'Could not start passkey sign-in.');
      }

      const assertion = await startAuthentication({optionsJSON: optData.options});

      const verifyResp = await fetch('/api/auth/webauthn/login/verify', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          challengeId: optData.challengeId,
          response: assertion,
        }),
      });
      const verifyData = (await verifyResp.json()) as {
        verified?: boolean;
        token?: string;
        error?: string;
      };
      if (!verifyResp.ok || !verifyData.verified || !verifyData.token) {
        throw new Error(verifyData.error || 'Passkey sign-in failed.');
      }

      await applyAuthenticatedToken(verifyData.token);
      setStatusMessage('Biometric passkey verified. Private session unlocked.');
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Passkey sign-in failed.';
      setErrorMessage(raw);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeCredential = async (credentialId: string) => {
    if (!token) return;
    setErrorMessage(null);
    try {
      const resp = await fetch(
        `/api/auth/credentials/${encodeURIComponent(credentialId)}`,
        {
          method: 'DELETE',
          headers: {Authorization: `Bearer ${token}`},
        },
      );
      if (!resp.ok) {
        const err = (await resp.json()) as {error?: string};
        throw new Error(err.error || 'Could not revoke passkey.');
      }
      await loadCredentials();
      await refreshSession();
      setStatusMessage('Passkey revoked.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header Banner */}
      <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--k-accent)]">
              <Fingerprint className="h-4 w-4" aria-hidden="true" />
              <span>Owner Passcode &amp; WebAuthn Passkey Lock</span>
            </div>
            <h1 className="mt-1.5 font-display text-xl font-semibold tracking-tight text-[#111318] dark:text-white sm:text-2xl">
              Private Owner Security &amp; Access Control
            </h1>
            <p className="mt-1.5 max-w-2xl text-xs text-[#474D59] dark:text-[#B4BCC8] sm:text-sm">
              Lock your AI Key Vault and 3-Layer Self-Evolving workspace behind a scrypt-hashed
              Owner Passcode and hardware/biometric Passkeys. Synced across Neon, Supabase, and
              encrypted local storage.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            {authenticated ? (
              <div className="flex items-center gap-2 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-3 py-2 text-xs font-medium text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/40 dark:text-[#4ADE80]">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>
                  Unlocked · {user?.username} ({authMethod === 'passcode' ? 'Passcode' : 'Passkey'})
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/30 dark:text-[#FCD34D]">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                <span>
                  {ownerLocked
                    ? 'Locked — Owner Unlock Required'
                    : 'Unclaimed — Set Owner Passcode First'}
                </span>
              </div>
            )}

            {authenticated && (
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-white px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:bg-[var(--k-surface-muted)] dark:text-white dark:hover:bg-[#1F2533]"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Lock Session</span>
              </button>
            )}
          </div>
        </div>

        {/* Capability Strip */}
        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-[var(--k-border)] pt-4 text-xs sm:grid-cols-4">
          <div>
            <p className="text-[#6B7280] dark:text-[#9CA3AF]">Owner Passcode Lock</p>
            <p className="mt-0.5 font-mono font-medium text-[#111318] dark:text-white">
              {passcodeEnvConfigured
                ? 'Active (Env Secret)'
                : ownerClaimed
                  ? 'Active (scrypt Claimed)'
                  : 'Not Claimed'}
            </p>
          </div>
          <div>
            <p className="text-[#6B7280] dark:text-[#9CA3AF]">Platform Biometrics</p>
            <p className="mt-0.5 font-mono font-medium text-[#111318] dark:text-white">
              {platformBioReady === null
                ? 'Checking...'
                : platformBioReady
                  ? 'Available'
                  : webauthnSupported
                    ? 'Hardware Key Only'
                    : 'Unavailable'}
            </p>
          </div>
          <div>
            <p className="text-[#6B7280] dark:text-[#9CA3AF]">Relying Party ID</p>
            <p className="mt-0.5 truncate font-mono font-medium text-[#111318] dark:text-white">
              {rpID || '—'}
            </p>
          </div>
          <div>
            <p className="text-[#6B7280] dark:text-[#9CA3AF]">Enrolled Passkeys</p>
            <p className="mt-0.5 font-mono font-medium text-[#111318] dark:text-white tabular-nums">
              {enrolledPasskeys}
            </p>
          </div>
        </div>
      </section>

      {inIframe && (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 text-xs text-[#1E3A8A] dark:border-[#1E3A8A] dark:bg-[#172554]/40 dark:text-[#BFDBFE]">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="leading-relaxed">
            Running inside an embedded preview frame. Owner Passcode works seamlessly inside any
            preview frame, while hardware Touch ID / Face ID passkeys may require opening the app
            in its own standalone tab against <span className="font-mono">{origin}</span>.
          </p>
        </div>
      )}

      {statusMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3.5 text-xs font-medium text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/40 dark:text-[#4ADE80]">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]">
          {errorMessage}
        </div>
      )}

      {/* Owner Passcode Card (Primary Universal Lock) */}
      <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--k-border)] pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--k-accent)]">
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>Primary Owner Lock · Works Everywhere</span>
            </div>
            <h2 className="mt-1 font-display text-lg font-semibold text-[#111318] dark:text-white">
              {authenticated
                ? 'Manage Owner Passcode'
                : passcodeAlreadyConfigured
                  ? 'Unlock with Owner Passcode'
                  : 'First-Run Setup: Claim Private Owner Lock'}
            </h2>
            <p className="mt-0.5 text-xs text-[#525866] dark:text-[#9CA3AF]">
              {authenticated
                ? `Active owner handle: ${ownerEmail || user?.username || 'owner'}`
                : passcodeAlreadyConfigured
                  ? 'Enter your master Owner Passcode to issue a 12-hour in-memory Bearer session.'
                  : 'Set your master Owner Email & Passcode (min 8 chars) to lock the AI Key Vault and Self-Evolve engine.'}
            </p>
          </div>
        </div>

        {!authenticated && !passcodeAlreadyConfigured && (
          <form onSubmit={(e) => void handleClaimOwner(e)} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label
                htmlFor="owner-claim-email"
                className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
              >
                Owner Email
              </label>
              <input
                id="owner-claim-email"
                type="email"
                value={passcodeEmailInput}
                onChange={(e) => setPasscodeEmailInput(e.target.value)}
                placeholder="you@example.com"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs text-[#111318] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
              />
            </div>

            <div>
              <label
                htmlFor="owner-claim-passcode"
                className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
              >
                Master Passcode (min 8)
              </label>
              <div className="relative mt-1">
                <input
                  id="owner-claim-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Enter strong passcode..."
                  className="min-h-[44px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] pr-10 pl-3 py-2 font-mono text-xs text-[#111318] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((v) => !v)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#6B7280] hover:text-[#111318] dark:hover:text-white"
                >
                  {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="owner-claim-confirm"
                className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
              >
                Confirm Passcode
              </label>
              <input
                id="owner-claim-confirm"
                type={showPasscode ? 'text' : 'password'}
                value={confirmPasscodeInput}
                onChange={(e) => setConfirmPasscodeInput(e.target.value)}
                placeholder="Re-enter passcode..."
                className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 font-mono text-xs text-[#111318] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={busyAction !== null}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--k-accent)] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--k-accent-hover)] disabled:opacity-40"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busyAction === 'passcode-claim' ? 'Claiming...' : 'Claim Owner Lock'}</span>
              </button>
            </div>
          </form>
        )}

        {!authenticated && passcodeAlreadyConfigured && (
          <form onSubmit={(e) => void handlePasscodeLogin(e)} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="owner-login-email"
                className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
              >
                Owner Email (optional verification)
              </label>
              <input
                id="owner-login-email"
                type="email"
                value={passcodeEmailInput}
                onChange={(e) => setPasscodeEmailInput(e.target.value)}
                placeholder={ownerEmail || 'owner@kestrel.local'}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs text-[#111318] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
              />
            </div>

            <div>
              <label
                htmlFor="owner-login-passcode"
                className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
              >
                Master Passcode
              </label>
              <div className="relative mt-1">
                <input
                  id="owner-login-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Enter Owner Passcode..."
                  className="min-h-[44px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] pr-10 pl-3 py-2 font-mono text-xs text-[#111318] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((v) => !v)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[#6B7280] hover:text-[#111318] dark:hover:text-white"
                >
                  {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={busyAction !== null || !passcodeInput.trim()}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--k-accent)] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--k-accent-hover)] disabled:opacity-40"
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busyAction === 'passcode-login' ? 'Unlocking...' : 'Unlock Workspace'}</span>
              </button>
            </div>
          </form>
        )}

        {authenticated && (
          <div className="mt-4">
            {passcodeEnvConfigured ? (
              <p className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3 text-xs text-[#1E3A8A] dark:border-[#1E3A8A] dark:bg-[#172554]/30 dark:text-[#BFDBFE]">
                <code>OWNER_PASSCODE</code> environment variable is overriding local passcode
                rotation. Update <code>OWNER_PASSCODE</code> in your server environment if you wish
                to change your master passcode.
              </p>
            ) : (
              <form onSubmit={(e) => void handleRotatePasscode(e)} className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="owner-rotate-email"
                    className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
                  >
                    Owner Email
                  </label>
                  <input
                    id="owner-rotate-email"
                    type="email"
                    value={passcodeEmailInput}
                    onChange={(e) => setPasscodeEmailInput(e.target.value)}
                    placeholder="you@example.com"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs text-[#111318] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="owner-rotate-passcode"
                    className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
                  >
                    New Passcode (min 8 chars)
                  </label>
                  <input
                    id="owner-rotate-passcode"
                    type="password"
                    value={newPasscodeInput}
                    onChange={(e) => setNewPasscodeInput(e.target.value)}
                    placeholder="Enter new passcode..."
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 font-mono text-xs text-[#111318] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={busyAction !== null || newPasscodeInput.trim().length < 8}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-4 py-2 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-40 dark:text-white"
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{busyAction === 'passcode-rotate' ? 'Updating...' : 'Rotate Owner Passcode'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </section>

      {/* Main Two-Column Grid: WebAuthn Passkeys */}
      <div className="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-12">
        {/* Left: Enroll & Sign In */}
        <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs sm:p-6 lg:col-span-5">
          <h2 className="font-display text-lg font-semibold text-[#111318] dark:text-white">
            Biometric Passkeys (WebAuthn)
          </h2>
          <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
            Hardware Face ID / Touch ID public keys stored in Neon + Supabase.
          </p>

          <div className="mt-4 space-y-3.5">
            <div>
              <label
                htmlFor="passkey-username"
                className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
              >
                Owner Handle
              </label>
              <input
                id="passkey-username"
                type="text"
                value={username}
                disabled={authenticated}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="owner"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 font-mono text-base text-[#111318] focus:outline-2 focus:outline-[var(--k-accent)] disabled:opacity-60 dark:text-white sm:text-xs"
              />
            </div>

            <div>
              <label
                htmlFor="passkey-display-name"
                className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
              >
                Display Name
              </label>
              <input
                id="passkey-display-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Workspace Owner"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-base text-[#111318] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white sm:text-xs"
              />
            </div>

            {enrollmentLocked && (
              <p className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/30 dark:text-[#FCD34D]">
                Owner lock is active. Unlock with your Passcode or existing Passkey before registering
                a new biometric device.
              </p>
            )}

            <div className="grid grid-cols-1 gap-2.5 pt-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={!webauthnSupported || busyAction !== null || enrollmentLocked}
                onClick={() => void handleRegisterPasskey()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--k-accent)] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--k-accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busyAction === 'register' ? 'Enrolling...' : authenticated ? 'Add Backup Passkey' : 'Enroll Passkey'}</span>
              </button>

              <button
                type="button"
                disabled={!webauthnSupported || busyAction !== null || enrolledPasskeys === 0}
                onClick={() => void handlePasskeyLogin()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-4 py-2 text-xs font-medium text-[#111318] transition-colors hover:border-[var(--k-accent)] disabled:cursor-not-allowed disabled:opacity-40 dark:text-white"
              >
                <Fingerprint className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busyAction === 'login' ? 'Verifying...' : 'Unlock with Passkey'}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Right: Enrolled Passkeys */}
        <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs sm:p-6 lg:col-span-7">
          <div className="flex items-center justify-between gap-4 border-b border-[var(--k-border)] pb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#111318] dark:text-white">
                Registered Credentials
              </h2>
              <p className="mt-0.5 text-xs text-[#525866] dark:text-[#9CA3AF]">
                Public keys stored in Neon + Supabase; session token kept in memory only.
              </p>
            </div>
            {authenticated && (
              <button
                type="button"
                onClick={() => void loadCredentials()}
                disabled={busyAction === 'list'}
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-[#1E40AF] hover:bg-[#1E40AF]/10 dark:text-[#60A5FA]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${busyAction === 'list' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            )}
          </div>

          {!authenticated ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-[#111318] dark:text-white">
                Unlock as Owner to inspect or revoke passkeys
              </p>
              <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                Credential management routes require a verified Bearer session.
              </p>
            </div>
          ) : credentials.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-[#111318] dark:text-white">
                No biometric passkeys enrolled yet
              </p>
              <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                Optional: Click Add Backup Passkey on the left to bind Touch ID / Face ID.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--k-border)]">
              {credentials.map((cred) => (
                <li key={cred.id} className="flex items-center justify-between gap-4 py-3.5">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs font-semibold text-[#111318] dark:text-white">
                      {cred.credentialId}
                    </p>
                    <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                      Device: {cred.deviceType ?? 'unknown'} · Backup:{' '}
                      {cred.backedUp ? 'Yes' : 'No'} · Sign count:{' '}
                      <span className="font-mono tabular-nums">{cred.counter}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRevokeCredential(cred.credentialId)}
                    aria-label="Revoke passkey"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#6B7280] hover:bg-[#FEF2F2] hover:text-[#B91C1C] dark:hover:bg-[#450A0A]/40 dark:hover:text-[#FCA5A5]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
