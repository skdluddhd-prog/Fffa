/**
 * Kestrel Lightweight Cloudflare Edge Worker (<10ms CPU)
 * - Verifies HMAC-SHA256 Bearer session tokens at the edge (/api/auth/check)
 * - Proxies API requests to Primary (Oracle VM) with automatic failover to Backup API (Render)
 */

export interface Env {
  SESSION_SECRET?: string;
  PRIMARY_API_ORIGIN?: string;
  BACKUP_API_ORIGIN?: string;
  ALLOWED_ORIGIN?: string;
}

interface TokenPayload {
  jti: string;
  userId: string;
  username: string;
  displayName: string;
  authMethod: 'webauthn';
  iat?: number;
  exp: number;
}

function base64UrlToUint8Array(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function verifyBearerEdge(token: string, secret: string): Promise<TokenPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign'],
  );

  const expectedMac = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded)),
  );
  const expectedB64 = uint8ArrayToBase64Url(expectedMac);

  if (expectedB64.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < expectedB64.length; i++) {
    diff |= expectedB64.charCodeAt(i) ^ sig.charCodeAt(i);
  }
  if (diff !== 0) return null;

  try {
    const jsonBytes = base64UrlToUint8Array(encoded);
    const payload = JSON.parse(new TextDecoder().decode(jsonBytes)) as TokenPayload;
    if (
      typeof payload.jti !== 'string' ||
      !payload.jti ||
      typeof payload.userId !== 'string' ||
      !payload.userId ||
      payload.authMethod !== 'webauthn' ||
      typeof payload.exp !== 'number' ||
      Date.now() > payload.exp
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const allowed = env.ALLOWED_ORIGIN?.trim().replace(/\/+$/, '');
  if (allowed && origin === allowed) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Orchestrator-Token',
      Vary: 'Origin',
    };
  }
  return {};
}

function withEdgeHeaders(upstream: Response, extraHeaders: Record<string, string>, layer: string): Response {
  const merged = new Headers(upstream.headers);
  for (const [k, v] of Object.entries(extraHeaders)) {
    merged.set(k, v);
  }
  merged.set('X-Kestrel-Edge-Layer', layer);
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: merged,
  });
}

function isSafeHttpsOrigin(raw?: string): string | null {
  const trimmed = raw?.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const start = Date.now();
    const url = new URL(request.url);
    const headers = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, {status: 204, headers});
    }

    if (url.pathname === '/api/edge/health') {
      return Response.json(
        {
          ok: true,
          layer: 'cloudflare-worker',
          cpuBudgetMs: 10,
          elapsedMs: Date.now() - start,
          timestamp: new Date().toISOString(),
        },
        {headers},
      );
    }

    if (url.pathname === '/api/auth/check') {
      const authHeader = request.headers.get('Authorization') || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const secret = env.SESSION_SECRET?.trim() || '';

      if (!token || !secret) {
        return Response.json(
          {
            authenticated: false,
            layer: 'cloudflare-worker',
            reason: !token ? 'Missing Bearer token' : 'SESSION_SECRET not bound to Worker',
            elapsedMs: Date.now() - start,
          },
          {status: 401, headers},
        );
      }

      const session = await verifyBearerEdge(token, secret);
      if (!session) {
        return Response.json(
          {
            authenticated: false,
            layer: 'cloudflare-worker',
            reason: 'Invalid or expired token',
            elapsedMs: Date.now() - start,
          },
          {status: 401, headers},
        );
      }

      return Response.json(
        {
          authenticated: true,
          layer: 'cloudflare-worker',
          user: {
            id: session.userId,
            username: session.username,
            displayName: session.displayName,
          },
          elapsedMs: Date.now() - start,
        },
        {headers},
      );
    }

    // Failover proxy: Primary (Oracle VM) -> Backup (Render Read-Only API)
    const primary = isSafeHttpsOrigin(env.PRIMARY_API_ORIGIN);
    const backup = isSafeHttpsOrigin(env.BACKUP_API_ORIGIN);

    if (primary) {
      try {
        const upstream = await fetch(`${primary}${url.pathname}${url.search}`, {
          method: request.method,
          headers: request.headers,
          body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
          signal: AbortSignal.timeout(8000),
        });
        if (upstream.status < 502) {
          return withEdgeHeaders(upstream, headers, 'primary-origin');
        }
      } catch {
        // Fall through to Render Backup API
      }
    }

    if (backup && (request.method === 'GET' || request.method === 'HEAD')) {
      try {
        const backupResp = await fetch(`${backup}${url.pathname}${url.search}`, {
          method: request.method,
          headers: request.headers,
          signal: AbortSignal.timeout(8000),
        });
        return withEdgeHeaders(backupResp, headers, 'render-backup');
      } catch {
        // Fall through to 503
      }
    }

    return Response.json(
      {error: 'Primary and backup API origins unavailable.'},
      {status: 503, headers},
    );
  },
};
