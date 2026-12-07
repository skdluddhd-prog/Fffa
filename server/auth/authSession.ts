import crypto from 'crypto';
import type {NextFunction, Request, Response} from 'express';
import {dualCountAllCredentials} from '../db/dualDb.ts';

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const revokedTokenIds = new Set<string>();

export interface SessionPayload {
  jti: string;
  userId: string;
  username: string;
  displayName: string;
  authMethod: 'webauthn';
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  authSession?: SessionPayload;
}

function getSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SESSION_SECRET;
}

function signData(encodedPayload: string): string {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');
}

export function issueSessionToken(user: {
  id: string;
  username: string;
  display_name: string;
}): {token: string; expiresAt: string; payload: SessionPayload} {
  const now = Date.now();
  const payload: SessionPayload = {
    jti: crypto.randomUUID(),
    userId: user.id,
    username: user.username,
    displayName: user.display_name,
    authMethod: 'webauthn',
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
    if (!parsed.jti || !parsed.userId || !parsed.exp) return null;
    if (Date.now() > parsed.exp) return null;
    if (revokedTokenIds.has(parsed.jti)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): void {
  const payload = verifySessionToken(token);
  if (payload) {
    revokedTokenIds.add(payload.jti);
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

export function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({error: 'Passkey authentication required.'});
    return;
  }
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({error: 'Invalid or expired passkey session.'});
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
      res.status(401).json({error: 'Invalid or expired passkey session.'});
      return;
    }
    req.authSession = session;
    next();
    return;
  }

  const enrolledCount = await dualCountAllCredentials();
  if (enrolledCount > 0) {
    res.status(401).json({
      error: 'Workspace is passkey-protected. Unlock with your Passkey first.',
    });
    return;
  }

  next();
}
