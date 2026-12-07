import crypto from 'crypto';
import {neon} from '@neondatabase/serverless';
import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import {isRealSecret, validateSafeBaseUrl} from '../aiProviders.ts';

export type TaskRouteTarget = 'github-actions' | 'browserpod' | 'oracle-crud';
export type TaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'retried';
export type LogLevel = 'info' | 'warn' | 'error' | 'success';
export type PersistenceSource = 'neon-primary' | 'supabase-failover' | 'dual-sync' | 'memory-preview';

export interface OrchestrationTaskRecord {
  id: string;
  title: string;
  prompt: string;
  route_target: TaskRouteTarget;
  status: TaskStatus;
  priority: string;
  payload_json: Record<string, unknown>;
  result_json: Record<string, unknown> | null;
  storage_key: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskLogRecord {
  id: string;
  task_id: string;
  level: LogLevel;
  message: string;
  source_layer: string;
  created_at: string;
}

export interface StorageArtifactRecord {
  id: string;
  task_id: string | null;
  object_key: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  provider: string;
  etag: string | null;
  created_at: string;
}

export interface AppUserRecord {
  id: string;
  username: string;
  display_name: string;
  created_at: string;
}

export interface WebAuthnCredentialRecord {
  id: string;
  user_id: string;
  credential_id: string;
  public_key: string;
  counter: number;
  transports: string[];
  device_type: string | null;
  backed_up: boolean;
  created_at: string;
}

export interface DualWriteMeta {
  neonOk: boolean;
  supabaseOk: boolean;
  persistenceMode: PersistenceSource;
  warnings: string[];
}

export interface DbConfigStatus {
  neonConfigured: boolean;
  supabaseConfigured: boolean;
  supabasePostgresUrlConfigured: boolean;
  activeMode: PersistenceSource;
  missingVars: string[];
}

export interface DbPingResult {
  provider: 'neon' | 'supabase';
  configured: boolean;
  reachable: boolean;
  latencyMs: number | null;
  message: string;
}

// Ephemeral in-memory mirror used ONLY when external DB secrets are not configured yet
const memoryUsers = new Map<string, AppUserRecord>();
const memoryCredentials = new Map<string, WebAuthnCredentialRecord>();
const memoryTasks = new Map<string, OrchestrationTaskRecord>();
const memoryLogs = new Map<string, TaskLogRecord[]>();
const memoryArtifacts = new Map<string, StorageArtifactRecord>();

function getNeonClient() {
  const url = process.env.NEON_DATABASE_URL?.trim();
  if (!isRealSecret(url)) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      return null;
    }
    return neon(url);
  } catch {
    return null;
  }
}

function getSupabaseClient(): SupabaseClient | null {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!isRealSecret(rawUrl) || !isRealSecret(key)) return null;
  const safeUrl = validateSafeBaseUrl(rawUrl);
  if (!safeUrl) return null;
  return createClient(safeUrl, key, {
    auth: {persistSession: false, autoRefreshToken: false},
  });
}

export function getDbConfigStatus(): DbConfigStatus {
  const neonConfigured = Boolean(getNeonClient());
  const supabaseConfigured = Boolean(getSupabaseClient());
  const supabasePostgresUrlConfigured = isRealSecret(process.env.SUPABASE_DATABASE_URL);

  const missingVars: string[] = [];
  if (!neonConfigured) missingVars.push('NEON_DATABASE_URL');
  if (!supabaseConfigured) {
    if (!isRealSecret(process.env.SUPABASE_URL)) missingVars.push('SUPABASE_URL');
    if (!isRealSecret(process.env.SUPABASE_SERVICE_ROLE_KEY)) {
      missingVars.push('SUPABASE_SERVICE_ROLE_KEY');
    }
  }

  let activeMode: PersistenceSource = 'memory-preview';
  if (neonConfigured && supabaseConfigured) {
    activeMode = 'dual-sync';
  } else if (neonConfigured) {
    activeMode = 'neon-primary';
  } else if (supabaseConfigured) {
    activeMode = 'supabase-failover';
  }

  return {
    neonConfigured,
    supabaseConfigured,
    supabasePostgresUrlConfigured,
    activeMode,
    missingVars,
  };
}

export async function pingDatabases(): Promise<{
  neon: DbPingResult;
  supabase: DbPingResult;
}> {
  const neonSql = getNeonClient();
  let neonResult: DbPingResult;
  if (!neonSql) {
    neonResult = {
      provider: 'neon',
      configured: false,
      reachable: false,
      latencyMs: null,
      message: 'Pending NEON_DATABASE_URL secret.',
    };
  } else {
    const start = Date.now();
    try {
      await neonSql`SELECT 1 AS ok`;
      neonResult = {
        provider: 'neon',
        configured: true,
        reachable: true,
        latencyMs: Date.now() - start,
        message: 'Neon primary PostgreSQL responded to SELECT 1.',
      };
    } catch (err) {
      neonResult = {
        provider: 'neon',
        configured: true,
        reachable: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'Neon connection failed.',
      };
    }
  }

  const supabase = getSupabaseClient();
  let supabaseResult: DbPingResult;
  if (!supabase) {
    supabaseResult = {
      provider: 'supabase',
      configured: false,
      reachable: false,
      latencyMs: null,
      message: 'Pending SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY secrets.',
    };
  } else {
    const start = Date.now();
    try {
      const {error} = await supabase
        .from('system_keepalive')
        .upsert(
          {
            id: 'heartbeat-primary',
            source: 'kestrel-control-plane',
            pinged_at: new Date().toISOString(),
          },
          {onConflict: 'id'},
        );
      if (error) {
        // Fallback check if table hasn't been initialized yet
        const probe = await supabase.from('orchestration_tasks').select('id').limit(1);
        if (probe.error) {
          throw new Error(probe.error.message);
        }
      }
      supabaseResult = {
        provider: 'supabase',
        configured: true,
        reachable: true,
        latencyMs: Date.now() - start,
        message: 'Supabase backup database reachable and active.',
      };
    } catch (err) {
      supabaseResult = {
        provider: 'supabase',
        configured: true,
        reachable: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'Supabase connection failed.',
      };
    }
  }

  return {neon: neonResult, supabase: supabaseResult};
}

export async function initNeonSchema(): Promise<{ok: boolean; message: string}> {
  const sql = getNeonClient();
  if (!sql) {
    return {
      ok: false,
      message: 'NEON_DATABASE_URL is not configured. Run deploy/db/schema.sql after setting it.',
    };
  }

  await sql`
    CREATE TABLE IF NOT EXISTS app_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS webauthn_credentials (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      credential_id TEXT NOT NULL UNIQUE,
      public_key TEXT NOT NULL,
      counter BIGINT NOT NULL DEFAULT 0,
      transports JSONB NOT NULL DEFAULT '[]'::jsonb,
      device_type TEXT,
      backed_up BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS orchestration_tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      prompt TEXT NOT NULL,
      route_target TEXT NOT NULL,
      status TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal',
      payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      result_json JSONB,
      storage_key TEXT,
      error_message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS task_logs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES orchestration_tasks(id) ON DELETE CASCADE,
      level TEXT NOT NULL,
      message TEXT NOT NULL,
      source_layer TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS storage_artifacts (
      id TEXT PRIMARY KEY,
      task_id TEXT REFERENCES orchestration_tasks(id) ON DELETE SET NULL,
      object_key TEXT NOT NULL UNIQUE,
      file_name TEXT NOT NULL,
      content_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL DEFAULT 0,
      provider TEXT NOT NULL DEFAULT 'oracle-s3',
      etag TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS system_keepalive (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      pinged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`CREATE INDEX IF NOT EXISTS idx_webauthn_user_id ON webauthn_credentials(user_id)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_orchestration_tasks_created_at ON orchestration_tasks(created_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_orchestration_tasks_status ON orchestration_tasks(status)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_task_logs_task_id ON task_logs(task_id, created_at ASC)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_storage_artifacts_created_at ON storage_artifacts(created_at DESC)`;

  return {
    ok: true,
    message: 'Neon PostgreSQL tables and indexes initialized successfully.',
  };
}

function resolveWriteMeta(neonOk: boolean, supabaseOk: boolean, warnings: string[]): DualWriteMeta {
  let persistenceMode: PersistenceSource = 'memory-preview';
  if (neonOk && supabaseOk) persistenceMode = 'dual-sync';
  else if (neonOk) persistenceMode = 'neon-primary';
  else if (supabaseOk) persistenceMode = 'supabase-failover';
  return {neonOk, supabaseOk, persistenceMode, warnings};
}

export async function dualCreateTask(input: {
  id?: string;
  title: string;
  prompt: string;
  route_target: TaskRouteTarget;
  status?: TaskStatus;
  priority?: string;
  payload_json?: Record<string, unknown>;
  result_json?: Record<string, unknown> | null;
  storage_key?: string | null;
  error_message?: string | null;
}): Promise<{task: OrchestrationTaskRecord; meta: DualWriteMeta}> {
  const now = new Date().toISOString();
  const record: OrchestrationTaskRecord = {
    id: input.id || `task-${crypto.randomUUID()}`,
    title: input.title,
    prompt: input.prompt,
    route_target: input.route_target,
    status: input.status ?? 'queued',
    priority: input.priority ?? 'normal',
    payload_json: input.payload_json ?? {},
    result_json: input.result_json ?? null,
    storage_key: input.storage_key ?? null,
    error_message: input.error_message ?? null,
    created_at: now,
    updated_at: now,
  };

  let neonOk = false;
  let supabaseOk = false;
  const warnings: string[] = [];

  // 1. Write to Neon first
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO orchestration_tasks (
          id, title, prompt, route_target, status, priority,
          payload_json, result_json, storage_key, error_message, created_at, updated_at
        ) VALUES (
          ${record.id}, ${record.title}, ${record.prompt}, ${record.route_target},
          ${record.status}, ${record.priority}, ${JSON.stringify(record.payload_json)}::jsonb,
          ${record.result_json ? JSON.stringify(record.result_json) : null}::jsonb,
          ${record.storage_key}, ${record.error_message}, ${record.created_at}::timestamptz,
          ${record.updated_at}::timestamptz
        )
      `;
      neonOk = true;
    } catch (err) {
      warnings.push(
        `Neon write failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  // 2. Write to Supabase backup
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {error} = await supabase.from('orchestration_tasks').insert(record);
      if (error) throw new Error(error.message);
      supabaseOk = true;
    } catch (err) {
      warnings.push(
        `Supabase backup write failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  // Keep memory mirror updated for immediate preview continuity
  memoryTasks.set(record.id, record);

  return {
    task: record,
    meta: resolveWriteMeta(neonOk, supabaseOk, warnings),
  };
}

export async function dualUpdateTask(
  id: string,
  patch: Partial<
    Pick<
      OrchestrationTaskRecord,
      'status' | 'result_json' | 'storage_key' | 'error_message' | 'route_target'
    >
  >,
): Promise<{task: OrchestrationTaskRecord | null; meta: DualWriteMeta}> {
  const existing = await dualGetTaskById(id);
  if (!existing.task) {
    return {
      task: null,
      meta: resolveWriteMeta(false, false, ['Task not found']),
    };
  }

  const updated: OrchestrationTaskRecord = {
    ...existing.task,
    ...patch,
    updated_at: new Date().toISOString(),
  };

  let neonOk = false;
  let supabaseOk = false;
  const warnings: string[] = [];

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        UPDATE orchestration_tasks
        SET
          status = ${updated.status},
          route_target = ${updated.route_target},
          result_json = ${updated.result_json ? JSON.stringify(updated.result_json) : null}::jsonb,
          storage_key = ${updated.storage_key},
          error_message = ${updated.error_message},
          updated_at = ${updated.updated_at}::timestamptz
        WHERE id = ${id}
      `;
      neonOk = true;
    } catch (err) {
      warnings.push(
        `Neon update failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {error} = await supabase
        .from('orchestration_tasks')
        .update({
          status: updated.status,
          route_target: updated.route_target,
          result_json: updated.result_json,
          storage_key: updated.storage_key,
          error_message: updated.error_message,
          updated_at: updated.updated_at,
        })
        .eq('id', id);
      if (error) throw new Error(error.message);
      supabaseOk = true;
    } catch (err) {
      warnings.push(
        `Supabase update failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  memoryTasks.set(id, updated);

  return {
    task: updated,
    meta: resolveWriteMeta(neonOk, supabaseOk, warnings),
  };
}

export async function dualReadTasks(limit = 50): Promise<{
  tasks: OrchestrationTaskRecord[];
  source: PersistenceSource;
  failoverMessage?: string;
}> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const neonSql = getNeonClient();
  let neonError: string | undefined;

  if (neonSql) {
    try {
      const rows = (await neonSql`
        SELECT id, title, prompt, route_target, status, priority,
               payload_json, result_json, storage_key, error_message,
               created_at, updated_at
        FROM orchestration_tasks
        ORDER BY created_at DESC
        LIMIT ${safeLimit}
      `) as OrchestrationTaskRecord[];
      return {tasks: rows, source: 'neon-primary'};
    } catch (err) {
      neonError = err instanceof Error ? err.message : 'Neon read failed';
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('orchestration_tasks')
        .select('*')
        .order('created_at', {ascending: false})
        .limit(safeLimit);
      if (error) throw new Error(error.message);
      return {
        tasks: (data ?? []) as OrchestrationTaskRecord[],
        source: 'supabase-failover',
        failoverMessage: neonError
          ? `Neon unreachable (${neonError}); served from Supabase backup.`
          : undefined,
      };
    } catch (err) {
      const supaErr = err instanceof Error ? err.message : 'Supabase read failed';
      return {
        tasks: Array.from(memoryTasks.values())
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, safeLimit),
        source: 'memory-preview',
        failoverMessage: `External DBs unreachable (${neonError ?? ''} / ${supaErr}); using in-memory session cache.`,
      };
    }
  }

  return {
    tasks: Array.from(memoryTasks.values())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, safeLimit),
    source: 'memory-preview',
  };
}

export async function dualGetTaskById(id: string): Promise<{
  task: OrchestrationTaskRecord | null;
  source: PersistenceSource;
}> {
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      const rows = (await neonSql`
        SELECT id, title, prompt, route_target, status, priority,
               payload_json, result_json, storage_key, error_message,
               created_at, updated_at
        FROM orchestration_tasks
        WHERE id = ${id}
        LIMIT 1
      `) as OrchestrationTaskRecord[];
      if (rows[0]) {
        return {task: rows[0], source: 'neon-primary'};
      }
    } catch {
      // Fall through to Supabase
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('orchestration_tasks')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!error && data) {
        return {task: data as OrchestrationTaskRecord, source: 'supabase-failover'};
      }
    } catch {
      // Fall through to memory
    }
  }

  return {task: memoryTasks.get(id) ?? null, source: 'memory-preview'};
}

export async function dualAppendTaskLog(input: {
  task_id: string;
  level: LogLevel;
  message: string;
  source_layer: string;
}): Promise<{log: TaskLogRecord; meta: DualWriteMeta}> {
  const record: TaskLogRecord = {
    id: `log-${crypto.randomUUID()}`,
    task_id: input.task_id,
    level: input.level,
    message: input.message,
    source_layer: input.source_layer,
    created_at: new Date().toISOString(),
  };

  let neonOk = false;
  let supabaseOk = false;
  const warnings: string[] = [];

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO task_logs (id, task_id, level, message, source_layer, created_at)
        VALUES (
          ${record.id}, ${record.task_id}, ${record.level},
          ${record.message}, ${record.source_layer}, ${record.created_at}::timestamptz
        )
      `;
      neonOk = true;
    } catch (err) {
      warnings.push(
        `Neon log write failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {error} = await supabase.from('task_logs').insert(record);
      if (error) throw new Error(error.message);
      supabaseOk = true;
    } catch (err) {
      warnings.push(
        `Supabase log write failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  const existing = memoryLogs.get(record.task_id) ?? [];
  existing.push(record);
  memoryLogs.set(record.task_id, existing);

  return {log: record, meta: resolveWriteMeta(neonOk, supabaseOk, warnings)};
}

export async function dualReadTaskLogs(taskId: string): Promise<{
  logs: TaskLogRecord[];
  source: PersistenceSource;
}> {
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      const rows = (await neonSql`
        SELECT id, task_id, level, message, source_layer, created_at
        FROM task_logs
        WHERE task_id = ${taskId}
        ORDER BY created_at ASC
      `) as TaskLogRecord[];
      return {logs: rows, source: 'neon-primary'};
    } catch {
      // Fallback to Supabase
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('task_logs')
        .select('*')
        .eq('task_id', taskId)
        .order('created_at', {ascending: true});
      if (!error && data) {
        return {logs: data as TaskLogRecord[], source: 'supabase-failover'};
      }
    } catch {
      // Fallback to memory
    }
  }

  return {logs: memoryLogs.get(taskId) ?? [], source: 'memory-preview'};
}

export async function dualRecordArtifact(input: {
  task_id?: string | null;
  object_key: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  provider: string;
  etag?: string | null;
}): Promise<{artifact: StorageArtifactRecord; meta: DualWriteMeta}> {
  const record: StorageArtifactRecord = {
    id: `art-${crypto.randomUUID()}`,
    task_id: input.task_id ?? null,
    object_key: input.object_key,
    file_name: input.file_name,
    content_type: input.content_type,
    size_bytes: input.size_bytes,
    provider: input.provider,
    etag: input.etag ?? null,
    created_at: new Date().toISOString(),
  };

  let neonOk = false;
  let supabaseOk = false;
  const warnings: string[] = [];

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO storage_artifacts (
          id, task_id, object_key, file_name, content_type, size_bytes, provider, etag, created_at
        ) VALUES (
          ${record.id}, ${record.task_id}, ${record.object_key}, ${record.file_name},
          ${record.content_type}, ${record.size_bytes}, ${record.provider}, ${record.etag},
          ${record.created_at}::timestamptz
        )
        ON CONFLICT (object_key) DO UPDATE SET
          size_bytes = EXCLUDED.size_bytes,
          etag = EXCLUDED.etag,
          content_type = EXCLUDED.content_type
      `;
      neonOk = true;
    } catch (err) {
      warnings.push(
        `Neon artifact write failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {error} = await supabase
        .from('storage_artifacts')
        .upsert(record, {onConflict: 'object_key'});
      if (error) throw new Error(error.message);
      supabaseOk = true;
    } catch (err) {
      warnings.push(
        `Supabase artifact write failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  memoryArtifacts.set(record.object_key, record);
  return {artifact: record, meta: resolveWriteMeta(neonOk, supabaseOk, warnings)};
}

export async function dualReadArtifacts(limit = 50): Promise<{
  artifacts: StorageArtifactRecord[];
  source: PersistenceSource;
}> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      const rows = (await neonSql`
        SELECT id, task_id, object_key, file_name, content_type, size_bytes, provider, etag, created_at
        FROM storage_artifacts
        ORDER BY created_at DESC
        LIMIT ${safeLimit}
      `) as StorageArtifactRecord[];
      return {artifacts: rows, source: 'neon-primary'};
    } catch {
      // Fallback to Supabase
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('storage_artifacts')
        .select('*')
        .order('created_at', {ascending: false})
        .limit(safeLimit);
      if (!error && data) {
        return {artifacts: data as StorageArtifactRecord[], source: 'supabase-failover'};
      }
    } catch {
      // Fallback to memory
    }
  }

  return {
    artifacts: Array.from(memoryArtifacts.values())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, safeLimit),
    source: 'memory-preview',
  };
}

// User & WebAuthn Credential Helpers (used by Phase 2 Passkey Auth)
export async function dualGetOrCreateUser(
  username: string,
  displayName?: string,
): Promise<AppUserRecord> {
  const normalized = username.trim().toLowerCase();
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      const existing = (await neonSql`
        SELECT id, username, display_name, created_at
        FROM app_users
        WHERE username = ${normalized}
        LIMIT 1
      `) as AppUserRecord[];
      if (existing[0]) {
        memoryUsers.set(normalized, existing[0]);
        return existing[0];
      }
    } catch {
      // Fall through to Supabase or create
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {data} = await supabase
        .from('app_users')
        .select('*')
        .eq('username', normalized)
        .maybeSingle();
      if (data) {
        const user = data as AppUserRecord;
        memoryUsers.set(normalized, user);
        return user;
      }
    } catch {
      // Fall through
    }
  }

  const cached = memoryUsers.get(normalized);
  if (cached) return cached;

  const user: AppUserRecord = {
    id: `usr-${crypto.randomUUID()}`,
    username: normalized,
    display_name: displayName?.trim() || normalized,
    created_at: new Date().toISOString(),
  };

  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO app_users (id, username, display_name, created_at)
        VALUES (${user.id}, ${user.username}, ${user.display_name}, ${user.created_at}::timestamptz)
        ON CONFLICT (username) DO NOTHING
      `;
    } catch {
      // Keep going to backup
    }
  }
  if (supabase) {
    try {
      await supabase.from('app_users').upsert(user, {onConflict: 'username'});
    } catch {
      // Keep memory mirror
    }
  }
  memoryUsers.set(normalized, user);
  return user;
}

export async function dualListCredentialsByUser(
  userId: string,
): Promise<WebAuthnCredentialRecord[]> {
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      const rows = (await neonSql`
        SELECT id, user_id, credential_id, public_key, counter, transports, device_type, backed_up, created_at
        FROM webauthn_credentials
        WHERE user_id = ${userId}
        ORDER BY created_at DESC
      `) as WebAuthnCredentialRecord[];
      return rows;
    } catch {
      // Fallback
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('webauthn_credentials')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', {ascending: false});
      if (!error && data) {
        return data as WebAuthnCredentialRecord[];
      }
    } catch {
      // Fallback
    }
  }

  return Array.from(memoryCredentials.values()).filter((c) => c.user_id === userId);
}

export async function dualSaveCredential(
  cred: Omit<WebAuthnCredentialRecord, 'id' | 'created_at'>,
): Promise<{credential: WebAuthnCredentialRecord; meta: DualWriteMeta}> {
  const record: WebAuthnCredentialRecord = {
    ...cred,
    id: `cred-${crypto.randomUUID()}`,
    created_at: new Date().toISOString(),
  };

  let neonOk = false;
  let supabaseOk = false;
  const warnings: string[] = [];

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO webauthn_credentials (
          id, user_id, credential_id, public_key, counter, transports, device_type, backed_up, created_at
        ) VALUES (
          ${record.id}, ${record.user_id}, ${record.credential_id}, ${record.public_key},
          ${record.counter}, ${JSON.stringify(record.transports)}::jsonb,
          ${record.device_type}, ${record.backed_up}, ${record.created_at}::timestamptz
        )
      `;
      neonOk = true;
    } catch (err) {
      warnings.push(
        `Neon credential write failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {error} = await supabase.from('webauthn_credentials').insert(record);
      if (error) throw new Error(error.message);
      supabaseOk = true;
    } catch (err) {
      warnings.push(
        `Supabase credential write failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  memoryCredentials.set(record.credential_id, record);
  return {credential: record, meta: resolveWriteMeta(neonOk, supabaseOk, warnings)};
}

export async function dualUpdateCredentialCounter(
  credentialId: string,
  newCounter: number,
): Promise<void> {
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        UPDATE webauthn_credentials
        SET counter = ${newCounter}
        WHERE credential_id = ${credentialId}
      `;
    } catch {
      // Continue
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase
        .from('webauthn_credentials')
        .update({counter: newCounter})
        .eq('credential_id', credentialId);
    } catch {
      // Continue
    }
  }

  const existing = memoryCredentials.get(credentialId);
  if (existing) {
    memoryCredentials.set(credentialId, {...existing, counter: newCounter});
  }
}

export async function dualGetCredentialById(
  credentialId: string,
): Promise<WebAuthnCredentialRecord | null> {
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      const rows = (await neonSql`
        SELECT id, user_id, credential_id, public_key, counter, transports, device_type, backed_up, created_at
        FROM webauthn_credentials
        WHERE credential_id = ${credentialId}
        LIMIT 1
      `) as WebAuthnCredentialRecord[];
      if (rows[0]) return rows[0];
    } catch {
      // Fallback to Supabase
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('webauthn_credentials')
        .select('*')
        .eq('credential_id', credentialId)
        .maybeSingle();
      if (!error && data) {
        return data as WebAuthnCredentialRecord;
      }
    } catch {
      // Fallback to memory
    }
  }

  return memoryCredentials.get(credentialId) ?? null;
}

export async function dualDeleteCredential(
  credentialId: string,
  userId: string,
): Promise<boolean> {
  let deleted = false;
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      const rows = (await neonSql`
        DELETE FROM webauthn_credentials
        WHERE credential_id = ${credentialId} AND user_id = ${userId}
        RETURNING id
      `) as Array<{id: string}>;
      if (rows.length > 0) deleted = true;
    } catch {
      // Continue to Supabase
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('webauthn_credentials')
        .delete()
        .eq('credential_id', credentialId)
        .eq('user_id', userId)
        .select('id');
      if (!error && data && data.length > 0) deleted = true;
    } catch {
      // Continue
    }
  }

  const mem = memoryCredentials.get(credentialId);
  if (mem && mem.user_id === userId) {
    memoryCredentials.delete(credentialId);
    deleted = true;
  }

  return deleted;
}

export async function dualCountAllCredentials(): Promise<number> {
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      const rows = (await neonSql`
        SELECT COUNT(*)::int AS total FROM webauthn_credentials
      `) as Array<{total: number}>;
      return Number(rows[0]?.total ?? 0);
    } catch {
      // Fallback to Supabase
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {count, error} = await supabase
        .from('webauthn_credentials')
        .select('id', {count: 'exact', head: true});
      if (!error && typeof count === 'number') {
        return count;
      }
    } catch {
      // Fallback
    }
  }

  return memoryCredentials.size;
}

