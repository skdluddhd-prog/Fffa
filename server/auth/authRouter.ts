import crypto from 'crypto';
import express from 'express';
import type {NextFunction, Request, Response} from 'express';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  dualCountAllCredentials,
  dualDeleteCredential,
  dualGetCredentialById,
  dualGetOrCreateUser,
  dualListCredentialsByUser,
  dualSaveCredential,
  dualUpdateCredentialCounter,
} from '../db/dualDb.ts';
import {
  extractBearerToken,
  isPasscodeLockActive,
  issueSessionToken,
  requireAuth,
  requireAuthIfEnrolled,
  revokeSessionToken,
  verifySessionToken,
  type AuthenticatedRequest,
} from './authSession.ts';
import {getOwnerSecuritySync, saveOwnerSecurity} from '../db/evolveStore.ts';
import {
  hashPasscode,
  verifyEnvPasscode,
  verifyPasscodeHash,
} from '../security/vaultCrypto.ts';

interface PendingChallenge {
  challenge: string;
  userId: string;
  username: string;
  rpID: string;
  origin: string;
  expiresAt: number;
}

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_PENDING_CHALLENGES = 250;
const pendingChallenges = new Map<string, PendingChallenge>();

const AUTH_RATE_WINDOW_MS = 5 * 60 * 1000;
const AUTH_RATE_MAX_ATTEMPTS = 30;
const MAX_RATE_KEYS = 1000;
const authRateBuckets = new Map<string, {count: number; resetAt: number}>();

function authRateLimit(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  const key = req.ip || 'unknown';
  if (authRateBuckets.size > MAX_RATE_KEYS) {
    for (const [k, v] of authRateBuckets.entries()) {
      if (now > v.resetAt) authRateBuckets.delete(k);
    }
    if (authRateBuckets.size > MAX_RATE_KEYS) {
      const oldest = authRateBuckets.keys().next().value;
      if (oldest) authRateBuckets.delete(oldest);
    }
  }
  const bucket = authRateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    authRateBuckets.set(key, {count: 1, resetAt: now + AUTH_RATE_WINDOW_MS});
    next();
    return;
  }
  if (bucket.count >= AUTH_RATE_MAX_ATTEMPTS) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      error: 'Too many authentication attempts. Please wait a few minutes and try again.',
    });
    return;
  }
  bucket.count += 1;
  next();
}

function pruneExpiredChallenges() {
  const now = Date.now();
  for (const [key, value] of pendingChallenges.entries()) {
    if (now > value.expiresAt) {
      pendingChallenges.delete(key);
    }
  }
  while (pendingChallenges.size >= MAX_PENDING_CHALLENGES) {
    const oldest = pendingChallenges.keys().next().value;
    if (oldest) pendingChallenges.delete(oldest);
    else break;
  }
}

function normalizeHandle(raw: unknown): string {
  if (typeof raw !== 'string') return 'owner';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 80);
  return cleaned || 'owner';
}

function resolveRpContext(req: Request): {rpID: string; origin: string; rpName: string} {
  const rpName = 'Kestrel Private OS';
  const configuredOrigin = process.env.WEBAUTHN_ORIGIN?.trim();
  const configuredRpId = process.env.WEBAUTHN_RP_ID?.trim();

  const forwardedHost = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim();
  const hostHeader = (forwardedHost || req.headers.host || 'localhost:3000').trim();
  const hostname = hostHeader.split(':')[0] || 'localhost';

  const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1';
  const proto = forwardedProto || (isLoopback ? 'http' : 'https');

  let rpID = configuredRpId || hostname;
  let origin = `${proto}://${hostHeader}`;

  if (configuredOrigin) {
    try {
      const parsedConfigured = new URL(configuredOrigin);
      if (parsedConfigured.protocol === 'https:' || (parsedConfigured.protocol === 'http:' && (parsedConfigured.hostname === 'localhost' || parsedConfigured.hostname === '127.0.0.1'))) {
        origin = parsedConfigured.origin;
        if (!configuredRpId) {
          rpID = parsedConfigured.hostname;
        }
      }
    } catch {
      // Fall back to derived host origin
    }
    return {rpID, origin, rpName};
  }

  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (originHeader) {
    try {
      const parsedOrigin = new URL(originHeader);
      const originIsLoopback =
        parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1';
      const schemeOk =
        parsedOrigin.protocol === 'https:' ||
        (parsedOrigin.protocol === 'http:' && originIsLoopback);
      const hostMatchesServer =
        parsedOrigin.host.toLowerCase() === hostHeader.toLowerCase() ||
        parsedOrigin.hostname.toLowerCase() === rpID.toLowerCase();

      if (schemeOk && hostMatchesServer) {
        origin = parsedOrigin.origin;
        if (!configuredRpId) {
          rpID = parsedOrigin.hostname;
        }
      }
    } catch {
      // Ignore malformed Origin header
    }
  }

  return {rpID, origin, rpName};
}

export const authRouter = express.Router();

authRouter.get('/session', async (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  const session = token ? verifySessionToken(token) : null;
  const rp = resolveRpContext(req);
  const ownerConfig = getOwnerSecuritySync();
  const envPasscodeSet = Boolean(process.env.OWNER_PASSCODE?.trim());
  const ownerClaimed = Boolean(ownerConfig?.passcodeHash);
  const configuredOwnerEmail =
    process.env.OWNER_EMAIL?.trim().toLowerCase() ||
    ownerConfig?.ownerEmail ||
    '';

  try {
    const enrolledCount = await dualCountAllCredentials();
    const passcodeActive = isPasscodeLockActive();
    res.json({
      authenticated: Boolean(session),
      authMethod: session?.authMethod ?? null,
      user: session
        ? {
            id: session.userId,
            username: session.username,
            displayName: session.displayName,
            expiresAt: new Date(session.exp).toISOString(),
          }
        : null,
      enrolledPasskeys: enrolledCount,
      lockedByPasskey: enrolledCount > 0,
      ownerLocked: enrolledCount > 0 || passcodeActive,
      ownerClaimed,
      passcodeEnvConfigured: envPasscodeSet,
      ownerEmail: configuredOwnerEmail,
      rpID: rp.rpID,
      origin: rp.origin,
    });
  } catch {
    res.status(503).json({
      error: 'Authentication store is temporarily unavailable.',
      authenticated: false,
      authMethod: null,
      user: null,
      enrolledPasskeys: 0,
      lockedByPasskey: true,
      ownerLocked: true,
      ownerClaimed,
      passcodeEnvConfigured: envPasscodeSet,
      ownerEmail: configuredOwnerEmail,
      rpID: rp.rpID,
      origin: rp.origin,
    });
  }
});

authRouter.post('/owner/claim', authRateLimit, async (req: Request, res: Response) => {
  const envPasscodeSet = Boolean(process.env.OWNER_PASSCODE?.trim());
  if (envPasscodeSet) {
    res.status(409).json({
      error: 'OWNER_PASSCODE secret is already configured. Unlock using your Owner Passcode.',
    });
    return;
  }

  const existing = getOwnerSecuritySync();
  if (existing?.passcodeHash) {
    res.status(409).json({
      error: 'Owner Lock has already been claimed. Sign in with your Owner Passcode.',
    });
    return;
  }

  const body = req.body as {
    ownerEmail?: unknown;
    displayName?: unknown;
    passcode?: unknown;
  };
  const passcode = typeof body?.passcode === 'string' ? body.passcode.trim() : '';
  if (passcode.length < 8 || passcode.length > 128) {
    res.status(400).json({
      error: 'Owner passcode must be between 8 and 128 characters.',
    });
    return;
  }

  const rawEmail = typeof body?.ownerEmail === 'string' ? body.ownerEmail.trim().toLowerCase() : '';
  const ownerEmail = rawEmail && rawEmail.includes('@') ? rawEmail.slice(0, 120) : 'owner@kestrel.local';
  const displayName =
    typeof body?.displayName === 'string' && body.displayName.trim()
      ? body.displayName.trim().slice(0, 80)
      : 'Workspace Owner';

  try {
    const now = new Date().toISOString();
    const passcodeHash = hashPasscode(passcode);
    await saveOwnerSecurity({
      id: 'primary-owner',
      ownerEmail,
      displayName,
      passcodeHash,
      claimedAt: now,
      updatedAt: now,
    });

    const user = await dualGetOrCreateUser(ownerEmail, displayName);
    const issued = issueSessionToken(user, 'passcode');
    res.json({
      claimed: true,
      token: issued.token,
      expiresAt: issued.expiresAt,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
      },
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to claim owner lock.',
    });
  }
});

authRouter.post('/owner/login', authRateLimit, async (req: Request, res: Response) => {
  const body = req.body as {ownerEmail?: unknown; passcode?: unknown};
  const passcode = typeof body?.passcode === 'string' ? body.passcode.trim() : '';
  if (!passcode) {
    res.status(400).json({error: 'Owner passcode is required.'});
    return;
  }

  const envPass = process.env.OWNER_PASSCODE?.trim();
  const envEmail = process.env.OWNER_EMAIL?.trim().toLowerCase();
  const existing = getOwnerSecuritySync();

  if (envPass) {
    if (!verifyEnvPasscode(passcode, envPass)) {
      res.status(401).json({error: 'Invalid Owner Passcode.'});
      return;
    }
    const targetEmail =
      envEmail ||
      existing?.ownerEmail ||
      (typeof body?.ownerEmail === 'string' && body.ownerEmail.trim()
        ? body.ownerEmail.trim().toLowerCase()
        : 'owner@kestrel.local');
    const user = await dualGetOrCreateUser(targetEmail, existing?.displayName || 'Workspace Owner');
    const issued = issueSessionToken(user, 'passcode');
    res.json({
      authenticated: true,
      token: issued.token,
      expiresAt: issued.expiresAt,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
      },
    });
    return;
  }

  if (!existing?.passcodeHash) {
    res.status(404).json({
      error: 'Owner Lock is not claimed yet. Use the First-Run Owner Setup form first.',
    });
    return;
  }

  const providedEmail =
    typeof body?.ownerEmail === 'string' ? body.ownerEmail.trim().toLowerCase() : '';
  if (providedEmail && existing.ownerEmail && providedEmail !== existing.ownerEmail.toLowerCase()) {
    res.status(401).json({error: 'Owner email or passcode did not match.'});
    return;
  }

  if (!verifyPasscodeHash(passcode, existing.passcodeHash)) {
    res.status(401).json({error: 'Owner email or passcode did not match.'});
    return;
  }

  const user = await dualGetOrCreateUser(existing.ownerEmail, existing.displayName);
  const issued = issueSessionToken(user, 'passcode');
  res.json({
    authenticated: true,
    token: issued.token,
    expiresAt: issued.expiresAt,
    user: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
    },
  });
});

authRouter.post('/owner/passcode', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  if (process.env.OWNER_PASSCODE?.trim()) {
    res.status(409).json({
      error: 'OWNER_PASSCODE environment secret is overriding local passcode updates.',
    });
    return;
  }

  const body = req.body as {newPasscode?: unknown; ownerEmail?: unknown; displayName?: unknown};
  const newPasscode = typeof body?.newPasscode === 'string' ? body.newPasscode.trim() : '';
  if (newPasscode.length < 8 || newPasscode.length > 128) {
    res.status(400).json({error: 'New passcode must be between 8 and 128 characters.'});
    return;
  }

  const existing = getOwnerSecuritySync();
  const nextEmail =
    typeof body?.ownerEmail === 'string' && body.ownerEmail.includes('@')
      ? body.ownerEmail.trim().toLowerCase().slice(0, 120)
      : existing?.ownerEmail || req.authSession!.username;
  const nextDisplay =
    typeof body?.displayName === 'string' && body.displayName.trim()
      ? body.displayName.trim().slice(0, 80)
      : existing?.displayName || req.authSession!.displayName;
  const now = new Date().toISOString();

  await saveOwnerSecurity({
    id: 'primary-owner',
    ownerEmail: nextEmail,
    displayName: nextDisplay,
    passcodeHash: hashPasscode(newPasscode),
    claimedAt: existing?.claimedAt ?? now,
    updatedAt: now,
  });

  res.json({ok: true, ownerEmail: nextEmail, updatedAt: now});
});

authRouter.get('/check', (req: Request, res: Response) => {
  const start = Date.now();
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      authenticated: false,
      layer: 'origin-server',
      reason: 'Missing Bearer token',
      elapsedMs: Date.now() - start,
    });
    return;
  }
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({
      authenticated: false,
      layer: 'origin-server',
      reason: 'Invalid or expired token',
      elapsedMs: Date.now() - start,
    });
    return;
  }
  res.json({
    authenticated: true,
    layer: 'origin-server',
    user: {
      id: session.userId,
      username: session.username,
      displayName: session.displayName,
    },
    elapsedMs: Date.now() - start,
  });
});

authRouter.post('/logout', (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  if (token) {
    revokeSessionToken(token);
  }
  res.json({ok: true});
});

authRouter.post(
  '/webauthn/register/options',
  authRateLimit,
  requireAuthIfEnrolled,
  async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as {username?: unknown; displayName?: unknown};
    const username = req.authSession
      ? req.authSession.username
      : normalizeHandle(body?.username);
    const displayName =
      typeof body?.displayName === 'string' && body.displayName.trim()
        ? body.displayName.trim().slice(0, 80)
        : req.authSession?.displayName || 'Workspace Owner';

    try {
      pruneExpiredChallenges();
      const user = await dualGetOrCreateUser(username, displayName);
      const existingCreds = await dualListCredentialsByUser(user.id);
      const {rpID, origin, rpName} = resolveRpContext(req);

      const options = await generateRegistrationOptions({
        rpName,
        rpID,
        userName: user.username,
        userDisplayName: user.display_name,
        userID: new TextEncoder().encode(user.id),
        attestationType: 'none',
        excludeCredentials: existingCreds.map((c) => ({
          id: c.credential_id,
          transports: c.transports as AuthenticatorTransport[] | undefined,
        })),
        authenticatorSelection: {
          residentKey: 'preferred',
          userVerification: 'preferred',
        },
      });

      const challengeId = crypto.randomUUID();
      pendingChallenges.set(challengeId, {
        challenge: options.challenge,
        userId: user.id,
        username: user.username,
        rpID,
        origin,
        expiresAt: Date.now() + CHALLENGE_TTL_MS,
      });

      res.json({challengeId, options, rpID, origin});
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate registration options.',
      });
    }
  },
);

authRouter.post(
  '/webauthn/register/verify',
  authRateLimit,
  requireAuthIfEnrolled,
  async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as {
      challengeId?: unknown;
      response?: RegistrationResponseJSON;
    };

    if (typeof body?.challengeId !== 'string' || !body.response) {
      res.status(400).json({error: 'challengeId and registration response are required.'});
      return;
    }

    const pending = pendingChallenges.get(body.challengeId);
    if (!pending || Date.now() > pending.expiresAt) {
      pendingChallenges.delete(body.challengeId);
      res.status(400).json({error: 'Registration challenge expired or invalid.'});
      return;
    }
    if (req.authSession && pending.userId !== req.authSession.userId) {
      res.status(403).json({error: 'Registration challenge does not match the active session owner.'});
      return;
    }
    pendingChallenges.delete(body.challengeId);

    try {
      const verification = await verifyRegistrationResponse({
        response: body.response,
        expectedChallenge: pending.challenge,
        expectedOrigin: pending.origin,
        expectedRPID: pending.rpID,
        requireUserVerification: false,
      });

      if (!verification.verified || !verification.registrationInfo) {
        res.status(400).json({error: 'Passkey verification failed.'});
        return;
      }

      const {credential, credentialDeviceType, credentialBackedUp} =
        verification.registrationInfo;

      const saved = await dualSaveCredential({
        user_id: pending.userId,
        credential_id: credential.id,
        public_key: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        transports: (credential.transports ?? []) as string[],
        device_type: credentialDeviceType,
        backed_up: credentialBackedUp,
      });

      const user = await dualGetOrCreateUser(pending.username);
      const issued = issueSessionToken(user);

      res.json({
        verified: true,
        token: issued.token,
        expiresAt: issued.expiresAt,
        user: {
          id: user.id,
          username: user.username,
          displayName: user.display_name,
        },
        credential: {
          id: saved.credential.id,
          credentialId: saved.credential.credential_id,
          deviceType: saved.credential.device_type,
          backedUp: saved.credential.backed_up,
          createdAt: saved.credential.created_at,
        },
        persistence: saved.meta,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Passkey registration verification error.',
      });
    }
  },
);

authRouter.post('/webauthn/login/options', authRateLimit, async (req: Request, res: Response) => {
  const body = req.body as {username?: unknown};
  const username = normalizeHandle(body?.username);

  try {
    pruneExpiredChallenges();
    const user = await dualGetOrCreateUser(username);
    const creds = await dualListCredentialsByUser(user.id);
    if (creds.length === 0) {
      res.status(404).json({
        error: `No passkeys registered for "${user.username}". Register a passkey first.`,
      });
      return;
    }

    const {rpID, origin} = resolveRpContext(req);
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: 'preferred',
      allowCredentials: creds.map((c) => ({
        id: c.credential_id,
        transports: c.transports as AuthenticatorTransport[] | undefined,
      })),
    });

    const challengeId = crypto.randomUUID();
    pendingChallenges.set(challengeId, {
      challenge: options.challenge,
      userId: user.id,
      username: user.username,
      rpID,
      origin,
      expiresAt: Date.now() + CHALLENGE_TTL_MS,
    });

    res.json({challengeId, options, rpID, origin});
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to generate login options.',
    });
  }
});

authRouter.post('/webauthn/login/verify', authRateLimit, async (req: Request, res: Response) => {
  const body = req.body as {
    challengeId?: unknown;
    response?: AuthenticationResponseJSON;
  };

  if (typeof body?.challengeId !== 'string' || !body.response) {
    res.status(400).json({error: 'challengeId and authentication response are required.'});
    return;
  }

  const pending = pendingChallenges.get(body.challengeId);
  pendingChallenges.delete(body.challengeId);

  if (!pending || Date.now() > pending.expiresAt) {
    res.status(400).json({error: 'Login challenge expired or invalid.'});
    return;
  }

  try {
    const cred = await dualGetCredentialById(body.response.id);
    if (!cred || cred.user_id !== pending.userId) {
      res.status(401).json({error: 'Passkey credential not recognized for this user.'});
      return;
    }

    const verification = await verifyAuthenticationResponse({
      response: body.response,
      expectedChallenge: pending.challenge,
      expectedOrigin: pending.origin,
      expectedRPID: pending.rpID,
      requireUserVerification: false,
      credential: {
        id: cred.credential_id,
        publicKey: Buffer.from(cred.public_key, 'base64url'),
        counter: Number(cred.counter),
        transports: cred.transports as AuthenticatorTransport[] | undefined,
      },
    });

    if (!verification.verified) {
      res.status(401).json({error: 'Biometric passkey verification failed.'});
      return;
    }

    await dualUpdateCredentialCounter(
      cred.credential_id,
      verification.authenticationInfo.newCounter,
    );

    const user = await dualGetOrCreateUser(pending.username);
    const issued = issueSessionToken(user);

    res.json({
      verified: true,
      token: issued.token,
      expiresAt: issued.expiresAt,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
      },
    });
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Passkey authentication verification error.',
    });
  }
});

authRouter.get('/credentials', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const creds = await dualListCredentialsByUser(req.authSession!.userId);
    res.json({
      credentials: creds.map((c) => ({
        id: c.id,
        credentialId: c.credential_id,
        deviceType: c.device_type,
        backedUp: c.backed_up,
        counter: Number(c.counter),
        transports: c.transports,
        createdAt: c.created_at,
      })),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list passkeys.',
    });
  }
});

authRouter.delete(
  '/credentials/:credentialId',
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    const credentialId =
      typeof req.params.credentialId === 'string' ? req.params.credentialId.trim() : '';
    if (!credentialId) {
      res.status(400).json({error: 'credentialId is required.'});
      return;
    }

    try {
      const deleted = await dualDeleteCredential(credentialId, req.authSession!.userId);
      if (!deleted) {
        res.status(404).json({error: 'Credential not found or not owned by user.'});
        return;
      }
      const remainingPasskeys = await dualCountAllCredentials();
      res.json({deleted: true, remainingPasskeys});
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete passkey.',
      });
    }
  },
);
