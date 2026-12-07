import crypto from 'crypto';
import express from 'express';
import type {Request, Response} from 'express';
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
  issueSessionToken,
  requireAuth,
  revokeSessionToken,
  verifySessionToken,
  type AuthenticatedRequest,
} from './authSession.ts';

interface PendingChallenge {
  challenge: string;
  userId: string;
  username: string;
  rpID: string;
  origin: string;
  expiresAt: number;
}

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const pendingChallenges = new Map<string, PendingChallenge>();

function pruneExpiredChallenges() {
  const now = Date.now();
  for (const [key, value] of pendingChallenges.entries()) {
    if (now > value.expiresAt) {
      pendingChallenges.delete(key);
    }
  }
}

function resolveRpContext(req: Request): {rpID: string; origin: string; rpName: string} {
  const rpName = 'Kestrel Private OS';
  const configuredOrigin = process.env.WEBAUTHN_ORIGIN?.trim();
  const configuredRpId = process.env.WEBAUTHN_RP_ID?.trim();

  const forwardedHost = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim();
  const hostHeader = forwardedHost || req.headers.host || 'localhost:3000';
  const hostname = hostHeader.split(':')[0] || 'localhost';

  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  const proto = forwardedProto || (hostname === 'localhost' || hostname === '127.0.0.1' ? 'http' : 'https');

  const origin = configuredOrigin || originHeader || `${proto}://${hostHeader}`;
  let rpID = configuredRpId || hostname;
  if (!configuredRpId && originHeader) {
    try {
      rpID = new URL(originHeader).hostname;
    } catch {
      rpID = hostname;
    }
  }

  return {rpID, origin, rpName};
}

export const authRouter = express.Router();

authRouter.get('/session', async (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  const session = token ? verifySessionToken(token) : null;
  const enrolledCount = await dualCountAllCredentials();
  const rp = resolveRpContext(req);

  res.json({
    authenticated: Boolean(session),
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
    rpID: rp.rpID,
    origin: rp.origin,
  });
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

authRouter.post('/webauthn/register/options', async (req: Request, res: Response) => {
  const body = req.body as {username?: unknown; displayName?: unknown};
  const username =
    typeof body?.username === 'string' && body.username.trim()
      ? body.username.trim().toLowerCase().slice(0, 80)
      : 'owner';
  const displayName =
    typeof body?.displayName === 'string' && body.displayName.trim()
      ? body.displayName.trim().slice(0, 80)
      : 'Workspace Owner';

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
});

authRouter.post('/webauthn/register/verify', async (req: Request, res: Response) => {
  const body = req.body as {
    challengeId?: unknown;
    response?: RegistrationResponseJSON;
  };

  if (typeof body?.challengeId !== 'string' || !body.response) {
    res.status(400).json({error: 'challengeId and registration response are required.'});
    return;
  }

  const pending = pendingChallenges.get(body.challengeId);
  pendingChallenges.delete(body.challengeId);

  if (!pending || Date.now() > pending.expiresAt) {
    res.status(400).json({error: 'Registration challenge expired or invalid.'});
    return;
  }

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
});

authRouter.post('/webauthn/login/options', async (req: Request, res: Response) => {
  const body = req.body as {username?: unknown};
  const username =
    typeof body?.username === 'string' && body.username.trim()
      ? body.username.trim().toLowerCase().slice(0, 80)
      : 'owner';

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

authRouter.post('/webauthn/login/verify', async (req: Request, res: Response) => {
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
      res.json({deleted: true});
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete passkey.',
      });
    }
  },
);
