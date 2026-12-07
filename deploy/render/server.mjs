import express from 'express';
import {neon} from '@neondatabase/serverless';
import {createClient} from '@supabase/supabase-js';

const app = express();
const port = Number(process.env.PORT) || 3000;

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

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'kestrel-render-backup-api',
    mode: 'read-only-fallback',
    neonConfigured: Boolean(process.env.NEON_DATABASE_URL),
    supabaseConfigured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/backup/tasks', async (_req, res) => {
  const sql = getNeon();
  if (sql) {
    try {
      const rows = await sql`
        SELECT id, title, route_target, status, storage_key, created_at, updated_at
        FROM orchestration_tasks
        ORDER BY created_at DESC
        LIMIT 50
      `;
      res.json({source: 'neon-primary', tasks: rows});
      return;
    } catch {
      // Fall through to Supabase backup
    }
  }

  const supabase = getSupabase();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('orchestration_tasks')
        .select('id, title, route_target, status, storage_key, created_at, updated_at')
        .order('created_at', {ascending: false})
        .limit(50);
      if (!error) {
        res.json({source: 'supabase-failover', tasks: data ?? []});
        return;
      }
    } catch {
      // Fall through
    }
  }

  res.status(503).json({error: 'No backup database reachable.'});
});

app.get('/api/backup/artifacts', async (_req, res) => {
  const sql = getNeon();
  if (sql) {
    try {
      const rows = await sql`
        SELECT id, task_id, object_key, file_name, content_type, size_bytes, provider, created_at
        FROM storage_artifacts
        ORDER BY created_at DESC
        LIMIT 50
      `;
      res.json({source: 'neon-primary', artifacts: rows});
      return;
    } catch {
      // Fall through to Supabase
    }
  }

  const supabase = getSupabase();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('storage_artifacts')
        .select('id, task_id, object_key, file_name, content_type, size_bytes, provider, created_at')
        .order('created_at', {ascending: false})
        .limit(50);
      if (!error) {
        res.json({source: 'supabase-failover', artifacts: data ?? []});
        return;
      }
    } catch {
      // Fall through
    }
  }

  res.status(503).json({error: 'No backup database reachable.'});
});

app.use((req, res) => {
  if (req.method !== 'GET') {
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
