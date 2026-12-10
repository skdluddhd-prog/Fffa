import crypto from 'crypto';
import type {NextFunction, Request, Response} from 'express';
import {dualCountAllCredentials} from '../db/dualDb.ts';
import {getOwnerSecuritySync} from '../db/evolveStore.ts';

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_REVOKED_TOKENS = 2000;
const revokedTokenIds = new Map<string, number>();

function pruneRevokedTokens(now = Date.now()): void {
  for (const [jti, exp] of revokedTokenIds.entries()) {
    if (now >= exp) {
      revokedTokenIds.delete(jti);
    }
  }
  while (revokedTokenIds.size > MAX_REVOKED_TOKENS) {
    const oldest = revokedTokenIds.keys().next().value;
    if (oldest !== undefined) {
      revokedTokenIds.delete(oldest);
    } else {
      break;
    }
  }
}

export interface SessionPayload {
  jti: string;
  userId: string;
  username: string;
  displayName: string;
  authMethod: 'webauthn' | 'passcode';
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  authSession?: SessionPayload;
}

export function getSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SESSION_SECRET;
}

function signData(encodedPayload: string): string {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');
}

export function issueSessionToken(
  user: {
    id: string;
    username: string;
    display_name: string;
  },
  authMethod: 'webauthn' | 'passcode' = 'webauthn',
): {token: string; expiresAt: string; payload: SessionPayload} {
  const now = Date.now();
  const payload: SessionPayload = {
    jti: crypto.randomUUID(),
    userId: user.id,
    username: user.username,
    displayName: user.display_name,
    authMethod,
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = signData(encoded);
  return {
    token: `${encoded}.${sig}`,
    expiresAt: new Date(payload.exp).toISOString(),
    payload,
  };
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = signData(encoded);
  const sigBuf = Buffer.from(sig, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8'),
    ) as SessionPayload;
    if (
      typeof parsed.jti !== 'string' ||
      !parsed.jti ||
      typeof parsed.userId !== 'string' ||
      !parsed.userId ||
      (parsed.authMethod !== 'webauthn' && parsed.authMethod !== 'passcode') ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    const now = Date.now();
    if (now > parsed.exp) return null;
    if (revokedTokenIds.size > 0) {
      const revokedExp = revokedTokenIds.get(parsed.jti);
      if (revokedExp !== undefined) return null;
      if (revokedTokenIds.size > MAX_REVOKED_TOKENS / 2) {
        pruneRevokedTokens(now);
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): void {
  const payload = verifySessionToken(token);
  if (payload) {
    pruneRevokedTokens();
    revokedTokenIds.set(payload.jti, payload.exp);
    pruneRevokedTokens();
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

export function isPasscodeLockActive(): boolean {
  const envPass = process.env.OWNER_PASSCODE?.trim();
  if (envPass && envPass.length > 0) return true;
  const owner = getOwnerSecuritySync();
  return Boolean(owner?.passcodeHash);
}

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({error: 'Owner authentication required.'});
    return;
  }
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({error: 'Invalid or expired owner session.'});
    return;
  }
  req.authSession = session;
  next();
}

export function requireStrictOwnerAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      error: isPasscodeLockActive()
        ? 'Private workspace is locked. Unlock as Owner first.'
        : 'Claim and unlock your private Owner Lock first.',
    });
    return;
  }
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({error: 'Invalid or expired owner session.'});
    return;
  }
  req.authSession = session;
  next();
}

export async function requireAuthIfEnrolled(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractBearerToken(req);
  if (token) {
    const session = verifySessionToken(token);
    if (!session) {
      res.status(401).json({error: 'Invalid or expired owner session.'});
      return;
    }
    req.authSession = session;
    next();
    return;
  }

  let enrolledCount = 0;
  try {
    enrolledCount = await dualCountAllCredentials();
  } catch {
    res.status(503).json({
      error: 'Authentication verification store is temporarily unavailable.',
    });
    return;
  }

  if (enrolledCount > 0 || isPasscodeLockActive()) {
    res.status(401).json({
      error: 'Workspace is owner-locked. Unlock with your Passkey or Owner Passcode first.',
    });
    return;
  }

  next();
}
