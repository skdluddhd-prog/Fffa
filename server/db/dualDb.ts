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
const MAX_MEMORY_RECORDS = 250;
const MAX_LOGS_PER_TASK = 200;
const memoryUsers = new Map<string, AppUserRecord>();
const memoryCredentials = new Map<string, WebAuthnCredentialRecord>();
const memoryTasks = new Map<string, OrchestrationTaskRecord>();
const memoryLogs = new Map<string, TaskLogRecord[]>();
const memoryArtifacts = new Map<string, StorageArtifactRecord>();

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, max = MAX_MEMORY_RECORDS): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) {
      map.delete(oldest);
    }
  }
  map.set(key, value);
}

function getPostgresClient(rawUrl: string | undefined) {
  const url = rawUrl?.trim();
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

export function getNeonClient() {
  return getPostgresClient(process.env.NEON_DATABASE_URL);
}

export function getSupabaseSqlClient() {
  return getPostgresClient(process.env.SUPABASE_DATABASE_URL);
}

export function getSupabaseClient(): SupabaseClient | null {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!isRealSecret(rawUrl) || !isRealSecret(key)) return null;
  const safeUrl = validateSafeBaseUrl(rawUrl);
  if (!safeUrl) return null;
  return createClient(safeUrl, key, {
    auth: {persistSession: false, autoRefreshToken: false},
  });
}

function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

function normalizeTaskRow(row: Record<string, unknown>): OrchestrationTaskRecord {
  return {
    id: String(row.id),
    title: String(row.title ?? ''),
    prompt: String(row.prompt ?? ''),
    route_target: row.route_target as TaskRouteTarget,
    status: row.status as TaskStatus,
    priority: String(row.priority ?? 'normal'),
    payload_json:
      row.payload_json && typeof row.payload_json === 'object' && !Array.isArray(row.payload_json)
        ? (row.payload_json as Record<string, unknown>)
        : {},
    result_json:
      row.result_json && typeof row.result_json === 'object' && !Array.isArray(row.result_json)
        ? (row.result_json as Record<string, unknown>)
        : null,
    storage_key: row.storage_key ? String(row.storage_key) : null,
    error_message: row.error_message ? String(row.error_message) : null,
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  };
}

function normalizeTaskLogRow(row: Record<string, unknown>): TaskLogRecord {
  return {
    id: String(row.id),
    task_id: String(row.task_id),
    level: row.level as LogLevel,
    message: String(row.message ?? ''),
    source_layer: String(row.source_layer ?? ''),
    created_at: toIsoString(row.created_at),
  };
}

function normalizeArtifactRow(row: Record<string, unknown>): StorageArtifactRecord {
  return {
    id: String(row.id),
    task_id: row.task_id ? String(row.task_id) : null,
    object_key: String(row.object_key),
    file_name: String(row.file_name ?? ''),
    content_type: String(row.content_type ?? 'application/octet-stream'),
    size_bytes: Number(row.size_bytes ?? 0),
    provider: String(row.provider ?? 'oracle-s3'),
    etag: row.etag ? String(row.etag) : null,
    created_at: toIsoString(row.created_at),
  };
}

function normalizeUserRow(row: Record<string, unknown>): AppUserRecord {
  return {
    id: String(row.id),
    username: String(row.username),
    display_name: String(row.display_name ?? row.username ?? ''),
    created_at: toIsoString(row.created_at),
  };
}

function normalizeCredentialRow(row: Record<string, unknown>): WebAuthnCredentialRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    credential_id: String(row.credential_id),
    public_key: String(row.public_key),
    counter: Number(row.counter ?? 0),
    transports: Array.isArray(row.transports) ? (row.transports as string[]) : [],
    device_type: row.device_type ? String(row.device_type) : null,
    backed_up: Boolean(row.backed_up),
    created_at: toIsoString(row.created_at),
  };
}

export function getDbConfigStatus(): DbConfigStatus {
  const neonConfigured = Boolean(getNeonClient());
  const supabaseConfigured = Boolean(getSupabaseClient());
  const supabasePostgresUrlConfigured = Boolean(getSupabaseSqlClient());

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

type NeonSqlClient = ReturnType<typeof neon<false, false>>;

async function applyCanonicalSchema(sql: NeonSqlClient): Promise<void> {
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
      route_target TEXT NOT NULL CHECK (route_target IN ('github-actions', 'browserpod', 'oracle-crud')),
      status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'retried')),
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
      level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error', 'success')),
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
  await sql`
    CREATE TABLE IF NOT EXISTS owner_security_config (
      id TEXT PRIMARY KEY,
      owner_email TEXT NOT NULL,
      display_name TEXT NOT NULL,
      passcode_hash TEXT,
      claimed_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS ai_provider_vault (
      id TEXT PRIMARY KEY,
      preset_id TEXT NOT NULL,
      provider TEXT NOT NULL CHECK (provider IN ('gemini', 'anthropic', 'openai-compatible')),
      provider_name TEXT NOT NULL,
      label TEXT NOT NULL,
      base_url TEXT,
      default_models JSONB NOT NULL DEFAULT '[]'::jsonb,
      encrypted_key TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      masked_key TEXT NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      last_verified_ok BOOLEAN NOT NULL DEFAULT FALSE,
      last_status_message TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS evolve_ui_state (
      id TEXT PRIMARY KEY,
      version INTEGER NOT NULL DEFAULT 1,
      config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_by TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS evolve_ui_snapshots (
      id TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      summary TEXT NOT NULL,
      config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS evolve_sandbox_modules (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      prompt TEXT NOT NULL,
      runtime TEXT NOT NULL CHECK (runtime IN ('browser-worker', 'server-sandbox')),
      code TEXT NOT NULL,
      input_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
      pinned_to TEXT,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      last_output JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS evolve_ast_runs (
      id TEXT PRIMARY KEY,
      prompt TEXT NOT NULL,
      status TEXT NOT NULL,
      plan_summary TEXT NOT NULL,
      diffs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      snapshots_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      verification_log TEXT NOT NULL DEFAULT '',
      playwright_spec TEXT NOT NULL DEFAULT '',
      github_branch TEXT,
      github_pr_url TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS ai_memory_entries (
      id TEXT PRIMARY KEY,
      fact TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'preference',
      source_chat_id TEXT,
      source_chat_title TEXT,
      importance INTEGER NOT NULL DEFAULT 4,
      pinned BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`CREATE INDEX IF NOT EXISTS idx_webauthn_user_id ON webauthn_credentials(user_id)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_orchestration_tasks_created_at ON orchestration_tasks(created_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_orchestration_tasks_status ON orchestration_tasks(status)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_task_logs_task_id ON task_logs(task_id, created_at ASC)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_storage_artifacts_created_at ON storage_artifacts(created_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_evolve_ui_snapshots_created_at ON evolve_ui_snapshots(created_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_evolve_ast_runs_created_at ON evolve_ast_runs(created_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_ai_memory_updated_at ON ai_memory_entries(updated_at DESC)`;
}

export async function initNeonSchema(): Promise<{
  ok: boolean;
  message: string;
  neon?: {configured: boolean; ok: boolean; message: string};
  supabase?: {configured: boolean; ok: boolean; message: string};
}> {
  const neonSql = getNeonClient();
  const supaSql = getSupabaseSqlClient();

  if (!neonSql && !supaSql) {
    return {
      ok: false,
      message:
        'Neither NEON_DATABASE_URL nor SUPABASE_DATABASE_URL is configured. Run deploy/db/schema.sql after setting them.',
    };
  }

  const neonStatus = {
    configured: Boolean(neonSql),
    ok: false,
    message: neonSql ? '' : 'NEON_DATABASE_URL not configured.',
  };
  if (neonSql) {
    try {
      await applyCanonicalSchema(neonSql);
      neonStatus.ok = true;
      neonStatus.message = 'Neon tables and indexes initialized.';
    } catch (err) {
      neonStatus.message = err instanceof Error ? err.message : 'Neon schema init failed.';
    }
  }

  const supabaseStatus = {
    configured: Boolean(supaSql),
    ok: false,
    message: supaSql ? '' : 'SUPABASE_DATABASE_URL not configured (apply deploy/db/schema.sql in Supabase SQL editor).',
  };
  if (supaSql) {
    try {
      await applyCanonicalSchema(supaSql);
      supabaseStatus.ok = true;
      supabaseStatus.message = 'Supabase tables and indexes initialized.';
    } catch (err) {
      supabaseStatus.message = err instanceof Error ? err.message : 'Supabase schema init failed.';
    }
  }

  const anyOk = neonStatus.ok || supabaseStatus.ok;
  const parts = [neonStatus.ok ? neonStatus.message : null, supabaseStatus.ok ? supabaseStatus.message : null].filter(Boolean);
  const errors = [!neonStatus.ok && neonStatus.configured ? neonStatus.message : null, !supabaseStatus.ok && supabaseStatus.configured ? supabaseStatus.message : null].filter(Boolean);

  return {
    ok: anyOk,
    message:
      parts.length > 0
        ? `${parts.join(' ')}${errors.length > 0 ? ` Warnings: ${errors.join('; ')}` : ''}`
        : errors.join('; ') || 'Schema initialization failed.',
    neon: neonStatus,
    supabase: supabaseStatus,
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
  setBounded(memoryTasks, record.id, record);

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

  setBounded(memoryTasks, id, updated);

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
      `) as Array<Record<string, unknown>>;
      return {tasks: rows.map(normalizeTaskRow), source: 'neon-primary'};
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
        tasks: ((data ?? []) as Array<Record<string, unknown>>).map(normalizeTaskRow),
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
      `) as Array<Record<string, unknown>>;
      if (rows[0]) {
        return {task: normalizeTaskRow(rows[0]), source: 'neon-primary'};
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
        return {task: normalizeTaskRow(data as Record<string, unknown>), source: 'supabase-failover'};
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
  if (existing.length > MAX_LOGS_PER_TASK) {
    existing.splice(0, existing.length - MAX_LOGS_PER_TASK);
  }
  setBounded(memoryLogs, record.task_id, existing);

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
      `) as Array<Record<string, unknown>>;
      return {logs: rows.map(normalizeTaskLogRow), source: 'neon-primary'};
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
        return {
          logs: (data as Array<Record<string, unknown>>).map(normalizeTaskLogRow),
          source: 'supabase-failover',
        };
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
  const warnings: string[] = [];
  let resolvedTaskId: string | null = input.task_id?.trim() ? input.task_id.trim() : null;
  if (resolvedTaskId) {
    const existingTask = await dualGetTaskById(resolvedTaskId);
    if (!existingTask.task) {
      warnings.push(`Referenced task_id "${resolvedTaskId}" not found; storing artifact unlinked.`);
      resolvedTaskId = null;
    }
  }

  const record: StorageArtifactRecord = {
    id: `art-${crypto.randomUUID()}`,
    task_id: resolvedTaskId,
    object_key: input.object_key,
    file_name: input.file_name,
    content_type: input.content_type,
    size_bytes: Number(input.size_bytes),
    provider: input.provider,
    etag: input.etag ?? null,
    created_at: new Date().toISOString(),
  };

  let neonOk = false;
  let supabaseOk = false;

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
          task_id = COALESCE(EXCLUDED.task_id, storage_artifacts.task_id),
          file_name = EXCLUDED.file_name,
          size_bytes = EXCLUDED.size_bytes,
          provider = EXCLUDED.provider,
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

  setBounded(memoryArtifacts, record.object_key, record);
  return {artifact: record, meta: resolveWriteMeta(neonOk, supabaseOk, warnings)};
}

export async function dualDeleteArtifactByKey(objectKey: string): Promise<{
  deleted: boolean;
  meta: DualWriteMeta;
}> {
  let neonOk = false;
  let supabaseOk = false;
  let anyDeleted = false;
  const warnings: string[] = [];

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      const rows = (await neonSql`
        DELETE FROM storage_artifacts
        WHERE object_key = ${objectKey}
        RETURNING id
      `) as Array<{id: string}>;
      neonOk = true;
      if (rows.length > 0) anyDeleted = true;
    } catch (err) {
      warnings.push(
        `Neon artifact delete failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('storage_artifacts')
        .delete()
        .eq('object_key', objectKey)
        .select('id');
      if (error) throw new Error(error.message);
      supabaseOk = true;
      if (data && data.length > 0) anyDeleted = true;
    } catch (err) {
      warnings.push(
        `Supabase artifact delete failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    }
  }

  if (memoryArtifacts.delete(objectKey)) {
    anyDeleted = true;
  }

  return {
    deleted: anyDeleted,
    meta: resolveWriteMeta(neonOk, supabaseOk, warnings),
  };
}

export async function dualReadQueuedTasksByRoute(
  routeTarget: TaskRouteTarget,
  limit = 50,
): Promise<OrchestrationTaskRecord[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      const rows = (await neonSql`
        SELECT id, title, prompt, route_target, status, priority,
               payload_json, result_json, storage_key, error_message,
               created_at, updated_at
        FROM orchestration_tasks
        WHERE route_target = ${routeTarget} AND status = 'queued'
        ORDER BY created_at ASC
        LIMIT ${safeLimit}
      `) as Array<Record<string, unknown>>;
      return rows.map(normalizeTaskRow);
    } catch {
      // Fallback to Supabase
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {data, error} = await supabase
        .from('orchestration_tasks')
        .select('*')
        .eq('route_target', routeTarget)
        .eq('status', 'queued')
        .order('created_at', {ascending: true})
        .limit(safeLimit);
      if (!error && data) {
        return (data as Array<Record<string, unknown>>).map(normalizeTaskRow);
      }
    } catch {
      // Fallback to memory
    }
  }

  return Array.from(memoryTasks.values())
    .filter((t) => t.route_target === routeTarget && t.status === 'queued')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .slice(0, safeLimit);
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
      `) as Array<Record<string, unknown>>;
      return {artifacts: rows.map(normalizeArtifactRow), source: 'neon-primary'};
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
        return {
          artifacts: (data as Array<Record<string, unknown>>).map(normalizeArtifactRow),
          source: 'supabase-failover',
        };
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

// User & WebAuthn Credential Helpers (used by Passkey Auth)
export async function dualGetOrCreateUser(
  username: string,
  displayName?: string,
): Promise<AppUserRecord> {
  const normalized = username.trim().toLowerCase();
  const desiredDisplayName = displayName?.trim() || normalized;
  const neonSql = getNeonClient();

  if (neonSql) {
    try {
      const candidateId = `usr-${crypto.randomUUID()}`;
      const rows = (await neonSql`
        INSERT INTO app_users (id, username, display_name, created_at)
        VALUES (${candidateId}, ${normalized}, ${desiredDisplayName}, ${new Date().toISOString()}::timestamptz)
        ON CONFLICT (username) DO UPDATE SET
          display_name = COALESCE(NULLIF(app_users.display_name, ''), EXCLUDED.display_name)
        RETURNING id, username, display_name, created_at
      `) as Array<Record<string, unknown>>;
      if (rows[0]) {
        const persisted = normalizeUserRow(rows[0]);
        const supabase = getSupabaseClient();
        if (supabase) {
          try {
            await supabase.from('app_users').upsert(persisted, {onConflict: 'username'});
          } catch {
            // Keep Neon canonical result
          }
        }
        setBounded(memoryUsers, normalized, persisted);
        return persisted;
      }
    } catch {
      // Fall through to Supabase or memory
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const {data: existing} = await supabase
        .from('app_users')
        .select('*')
        .eq('username', normalized)
        .maybeSingle();
      if (existing) {
        const persisted = normalizeUserRow(existing as Record<string, unknown>);
        setBounded(memoryUsers, normalized, persisted);
        return persisted;
      }

      const candidate: AppUserRecord = {
        id: `usr-${crypto.randomUUID()}`,
        username: normalized,
        display_name: desiredDisplayName,
        created_at: new Date().toISOString(),
      };
      const {data: inserted} = await supabase
        .from('app_users')
        .upsert(candidate, {onConflict: 'username'})
        .select('*')
        .maybeSingle();
      const persisted = inserted
        ? normalizeUserRow(inserted as Record<string, unknown>)
        : candidate;
      setBounded(memoryUsers, normalized, persisted);
      return persisted;
    } catch {
      // Fall through to memory
    }
  }

  const cached = memoryUsers.get(normalized);
  if (cached) return cached;

  const user: AppUserRecord = {
    id: `usr-${crypto.randomUUID()}`,
    username: normalized,
    display_name: desiredDisplayName,
    created_at: new Date().toISOString(),
  };
  setBounded(memoryUsers, normalized, user);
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
      `) as Array<Record<string, unknown>>;
      return rows.map(normalizeCredentialRow);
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
        return (data as Array<Record<string, unknown>>).map(normalizeCredentialRow);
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

  setBounded(memoryCredentials, record.credential_id, record);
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
      `) as Array<Record<string, unknown>>;
      if (rows[0]) return normalizeCredentialRow(rows[0]);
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
        return normalizeCredentialRow(data as Record<string, unknown>);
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
  const supabase = getSupabaseClient();
  const hasExternalDb = Boolean(neonSql || supabase);

  if (neonSql) {
    try {
      const rows = (await neonSql`
        SELECT COUNT(*)::int AS total FROM webauthn_credentials
      `) as Array<{total: number}>;
      return Number(rows[0]?.total ?? 0);
    } catch {
      // Fallback to Supabase if configured
    }
  }

  if (supabase) {
    try {
      const {count, error} = await supabase
        .from('webauthn_credentials')
        .select('id', {count: 'exact', head: true});
      if (!error && typeof count === 'number') {
        return count;
      }
    } catch {
      // External DB check failed
    }
  }

  if (hasExternalDb) {
    throw new Error('Unable to verify passkey enrollment against configured external database.');
  }

  return memoryCredentials.size;
}


