import crypto from 'crypto';
import express from 'express';
import {neon} from '@neondatabase/serverless';
import {createClient} from '@supabase/supabase-js';

const app = express();
const port = Number(process.env.PORT) || 3000;

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

function getNeon() {
  const url = process.env.NEON_DATABASE_URL?.trim();
  if (!url) return null;
  try {
    return neon(url);
  } catch {
    return null;
  }
}

function getSupabase() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: {persistSession: false, autoRefreshToken: false},
  });
}

function verifyOptionalSession(req, res, next) {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 16) {
    next();
    return;
  }

  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({error: 'Passkey session token required on backup API.'});
    return;
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    res.status(401).json({error: 'Invalid session token.'});
    return;
  }

  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    res.status(401).json({error: 'Invalid session signature.'});
    return;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8'));
    if (
      !payload.jti ||
      !payload.userId ||
      payload.authMethod !== 'webauthn' ||
      typeof payload.exp !== 'number' ||
      Date.now() > payload.exp
    ) {
      res.status(401).json({error: 'Expired or malformed session.'});
      return;
    }
    next();
  } catch {
    res.status(401).json({error: 'Malformed session payload.'});
  }
}

async function readTasksWithFailover(limit = 50) {
  const sql = getNeon();
  if (sql) {
    try {
      const rows = await sql`
        SELECT id, title, route_target, status, priority, storage_key, error_message, created_at, updated_at
        FROM orchestration_tasks
        ORDER BY created_at DESC
        LIMIT ${limit}
      `;
      return {source: 'neon-primary', tasks: rows};
    } catch {
      // Fall through to Supabase backup
    }
  }

  const supabase = getSupabase();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('orchestration_tasks')
        .select('id, title, route_target, status, priority, storage_key, error_message, created_at, updated_at')
        .order('created_at', {ascending: false})
        .limit(limit);
      if (!error) {
        return {source: 'supabase-failover', tasks: data ?? []};
      }
    } catch {
      // Fall through
    }
  }

  return null;
}

async function readArtifactsWithFailover(limit = 50) {
  const sql = getNeon();
  if (sql) {
    try {
      const rows = await sql`
        SELECT id, task_id, object_key, file_name, content_type, size_bytes, provider, etag, created_at
        FROM storage_artifacts
        ORDER BY created_at DESC
        LIMIT ${limit}
      `;
      return {source: 'neon-primary', artifacts: rows};
    } catch {
      // Fall through to Supabase
    }
  }

  const supabase = getSupabase();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('storage_artifacts')
        .select('id, task_id, object_key, file_name, content_type, size_bytes, provider, etag, created_at')
        .order('created_at', {ascending: false})
        .limit(limit);
      if (!error) {
        return {source: 'supabase-failover', artifacts: data ?? []};
      }
    } catch {
      // Fall through
    }
  }

  return null;
}

const healthHandler = (_req, res) => {
  res.json({
    ok: true,
    service: 'kestrel-render-backup-api',
    mode: 'read-only-fallback',
    neonConfigured: Boolean(process.env.NEON_DATABASE_URL),
    supabaseConfigured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
    timestamp: new Date().toISOString(),
  });
};
app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

app.get('/api/backup/tasks', verifyOptionalSession, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const result = await readTasksWithFailover(limit);
  if (!result) {
    res.status(503).json({error: 'No backup database reachable.'});
    return;
  }
  res.json(result);
});

app.get('/api/system/tasks', verifyOptionalSession, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const result = await readTasksWithFailover(limit);
  if (!result) {
    res.status(503).json({error: 'No backup database reachable.'});
    return;
  }
  res.json({...result, readOnly: true, fallback: true});
});

app.get('/api/backup/artifacts', verifyOptionalSession, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const result = await readArtifactsWithFailover(limit);
  if (!result) {
    res.status(503).json({error: 'No backup database reachable.'});
    return;
  }
  res.json(result);
});

app.get('/api/system/storage/objects', verifyOptionalSession, async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const result = await readArtifactsWithFailover(limit);
  if (!result) {
    res.status(503).json({error: 'No backup database reachable.'});
    return;
  }
  res.json({
    source: result.source,
    objects: result.artifacts,
    readOnly: true,
    fallback: true,
  });
});

app.use((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(503).json({
      error: 'Primary Oracle server offline; Render Backup API is read-only.',
    });
    return;
  }
  res.status(404).json({error: 'Route not mirrored on backup API.'});
});

app.listen(port, '0.0.0.0', () => {
  console.log(`Render backup API listening on 0.0.0.0:${port}`);
});
