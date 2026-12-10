-- Kestrel Private Distributed Workspace Schema
-- Run identically on Neon (Primary PostgreSQL) and Supabase (Backup PostgreSQL)

CREATE TABLE IF NOT EXISTS app_users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
);

CREATE INDEX IF NOT EXISTS idx_webauthn_user_id ON webauthn_credentials(user_id);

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
);

CREATE INDEX IF NOT EXISTS idx_orchestration_tasks_created_at ON orchestration_tasks(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orchestration_tasks_status ON orchestration_tasks(status);

CREATE TABLE IF NOT EXISTS task_logs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES orchestration_tasks(id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error', 'success')),
  message TEXT NOT NULL,
  source_layer TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_task_logs_task_id ON task_logs(task_id, created_at ASC);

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
);

CREATE INDEX IF NOT EXISTS idx_storage_artifacts_created_at ON storage_artifacts(created_at DESC);

CREATE TABLE IF NOT EXISTS system_keepalive (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  pinged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS owner_security_config (
  id TEXT PRIMARY KEY,
  owner_email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  passcode_hash TEXT,
  claimed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
);

CREATE TABLE IF NOT EXISTS evolve_ui_state (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS evolve_ui_snapshots (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  summary TEXT NOT NULL,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evolve_ui_snapshots_created_at ON evolve_ui_snapshots(created_at DESC);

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
);

CREATE TABLE IF NOT EXISTS evolve_ast_runs (
  id TEXT PRIMARY KEY,
  prompt TEXT NOT NULL,
  target_scope TEXT NOT NULL DEFAULT 'local-self',
  target_label TEXT NOT NULL DEFAULT 'Kestrel OS (Local)',
  site_id TEXT,
  status TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'ast-architect',
  plan_summary TEXT NOT NULL,
  diffs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  snapshots_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  verification_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  verification_log TEXT NOT NULL DEFAULT '',
  playwright_spec TEXT NOT NULL DEFAULT '',
  github_branch TEXT,
  github_pr_url TEXT,
  github_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evolve_ast_runs_created_at ON evolve_ast_runs(created_at DESC);

CREATE TABLE IF NOT EXISTS evolve_connected_sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  site_url TEXT NOT NULL,
  origin TEXT NOT NULL,
  framework TEXT NOT NULL DEFAULT 'other',
  connection_mode TEXT NOT NULL DEFAULT 'hybrid',
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  verification_token TEXT NOT NULL,
  verified_at TIMESTAMPTZ,
  github_owner TEXT,
  github_repo TEXT,
  github_branch TEXT NOT NULL DEFAULT 'main',
  encrypted_github_token TEXT,
  github_iv TEXT,
  github_auth_tag TEXT,
  github_token_masked TEXT,
  site_ui_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  pinned_module_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_inspected JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evolve_connected_sites_created_at ON evolve_connected_sites(created_at DESC);

