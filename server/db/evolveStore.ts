import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {getNeonClient, getSupabaseClient} from './dualDb.ts';
import {decryptSecret, encryptSecret, maskApiKey} from '../security/vaultCrypto.ts';
import {
  DEFAULT_A2UI_CONFIG,
  sanitizeA2uiConfig,
  type A2uiConfig,
} from '../../shared/a2uiSchema.ts';
import {
  sanitizeSandboxInputSchema,
  sanitizeSandboxPinTarget,
  sanitizeSandboxRuntime,
  type SandboxExecutionOutput,
  type SandboxInputField,
  type SandboxModuleDTO,
  type SandboxPinTarget,
  type SandboxRuntime,
} from '../../shared/layer2Schema.ts';
import {
  sanitizeTargetScope,
  type AstFilePatch,
  type AstGithubResult,
  type AstPipelineRunDTO,
  type AstRunStatus,
  type AstSnapshotFile,
  type AstTargetScope,
  type AstVerificationResult,
} from '../../shared/layer3Schema.ts';
import {
  buildDefaultSiteUiConfig,
  sanitizeGithubSlug,
  sanitizeSiteConnectionMode,
  sanitizeSiteFramework,
  type ConnectedSiteDTO,
  type SiteConnectionMode,
  type SiteFramework,
  type SiteInspectionSummary,
} from '../../shared/connectedSiteSchema.ts';

export type VaultProviderKind = 'gemini' | 'anthropic' | 'openai-compatible';

export interface VaultModelSeed {
  id: string;
  label: string;
  description: string;
  supportsThinking: boolean;
  supportsSearch: boolean;
  supportsImages: boolean;
}

export interface VaultProviderRecord {
  id: string;
  presetId: string;
  provider: VaultProviderKind;
  providerName: string;
  label: string;
  baseUrl: string | null;
  defaultModels: VaultModelSeed[];
  encryptedKey: string;
  iv: string;
  authTag: string;
  maskedKey: string;
  enabled: boolean;
  lastVerifiedOk: boolean;
  lastStatusMessage: string;
  createdAt: string;
  updatedAt: string;
}

export interface VaultProviderPublic {
  id: string;
  presetId: string;
  provider: VaultProviderKind;
  providerName: string;
  label: string;
  baseUrl: string | null;
  defaultModels: VaultModelSeed[];
  maskedKey: string;
  enabled: boolean;
  decryptable: boolean;
  lastVerifiedOk: boolean;
  lastStatusMessage: string;
  createdAt: string;
  updatedAt: string;
}

export interface OwnerSecurityRecord {
  id: 'primary-owner';
  ownerEmail: string;
  displayName: string;
  passcodeHash: string | null;
  claimedAt: string | null;
  updatedAt: string;
}

export interface EvolveUiStateRecord {
  id: 'active';
  version: number;
  config: Record<string, unknown>;
  updatedBy: string;
  updatedAt: string;
}

export interface EvolveUiSnapshotRecord {
  id: string;
  version: number;
  summary: string;
  config: Record<string, unknown>;
  createdBy: string;
  createdAt: string;
}

export interface EvolveSandboxModuleRecord {
  id: string;
  title: string;
  prompt: string;
  runtime: 'browser-worker' | 'server-sandbox';
  code: string;
  inputSchema: Array<Record<string, unknown>>;
  pinnedTo: string | null;
  enabled: boolean;
  lastOutput: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface EvolveAstRunRecord {
  id: string;
  prompt: string;
  targetScope: AstTargetScope;
  targetLabel: string;
  siteId: string | null;
  status: string;
  mode: 'ai' | 'ast-architect';
  usedTarget: AstPipelineRunDTO['usedTarget'];
  planSummary: string;
  diffs: Array<Record<string, unknown>>;
  snapshots: Array<Record<string, unknown>>;
  verification: Record<string, unknown>;
  verificationLog: string;
  playwrightSpec: string;
  githubBranch: string | null;
  githubPrUrl: string | null;
  github: Record<string, unknown>;
  fallbackNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EvolveConnectedSiteRecord {
  id: string;
  name: string;
  siteUrl: string;
  origin: string;
  framework: SiteFramework;
  connectionMode: SiteConnectionMode;
  verified: boolean;
  verificationToken: string;
  verifiedAt: string | null;
  githubOwner: string | null;
  githubRepo: string | null;
  githubBranch: string;
  encryptedGithubToken: string | null;
  githubIv: string | null;
  githubAuthTag: string | null;
  githubTokenMasked: string | null;
  siteUiConfig: Record<string, unknown>;
  pinnedModuleIds: string[];
  lastInspected: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export type AiMemoryCategory = 'preference' | 'project' | 'person' | 'decision' | 'summary';

export interface AiMemoryEntry {
  id: string;
  fact: string;
  category: AiMemoryCategory;
  sourceChatId: string | null;
  sourceChatTitle: string | null;
  importance: number;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

interface LocalEvolveStateFile {
  ownerSecurity: OwnerSecurityRecord | null;
  vaultEntries: VaultProviderRecord[];
  uiState: EvolveUiStateRecord;
  uiSnapshots: EvolveUiSnapshotRecord[];
  sandboxModules: EvolveSandboxModuleRecord[];
  astRuns: EvolveAstRunRecord[];
  connectedSites: EvolveConnectedSiteRecord[];
  aiMemories: AiMemoryEntry[];
}

const DATA_DIR = path.resolve(process.cwd(), '.kestrel-data');
const STATE_FILE = path.join(DATA_DIR, 'evolve-state.json');

const DEFAULT_UI_STATE: EvolveUiStateRecord = {
  id: 'active',
  version: 1,
  config: DEFAULT_A2UI_CONFIG as unknown as Record<string, unknown>,
  updatedBy: 'system',
  updatedAt: new Date().toISOString(),
};

let storeState: LocalEvolveStateFile = {
  ownerSecurity: null,
  vaultEntries: [],
  uiState: DEFAULT_UI_STATE,
  uiSnapshots: [],
  sandboxModules: [],
  astRuns: [],
  connectedSites: [],
  aiMemories: [],
};

let hydrated = false;

function persistLocalStateSafe(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, {recursive: true, mode: 0o700});
    }
    const tmpFile = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(storeState, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    });
    fs.renameSync(tmpFile, STATE_FILE);
  } catch (err) {
    console.warn(
      '[evolveStore] Unable to persist local state file:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

function loadLocalStateSafe(): void {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const raw = fs.readFileSync(STATE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LocalEvolveStateFile>;
    const normalizedUiConfig = sanitizeA2uiConfig(parsed.uiState?.config);
    storeState = {
      ownerSecurity: parsed.ownerSecurity ?? null,
      vaultEntries: Array.isArray(parsed.vaultEntries) ? parsed.vaultEntries : [],
      uiState: parsed.uiState
        ? {
            id: 'active',
            version: Number(parsed.uiState.version ?? 1),
            config: normalizedUiConfig as unknown as Record<string, unknown>,
            updatedBy: String(parsed.uiState.updatedBy ?? 'system'),
            updatedAt: toIso(parsed.uiState.updatedAt),
          }
        : DEFAULT_UI_STATE,
      uiSnapshots: Array.isArray(parsed.uiSnapshots) ? parsed.uiSnapshots : [],
      sandboxModules: Array.isArray(parsed.sandboxModules) ? parsed.sandboxModules : [],
      astRuns: Array.isArray(parsed.astRuns) ? parsed.astRuns : [],
      connectedSites: Array.isArray(parsed.connectedSites) ? parsed.connectedSites : [],
      aiMemories: Array.isArray(parsed.aiMemories) ? parsed.aiMemories : [],
    };
  } catch {
    // Keep default in-memory state if local file is missing or corrupt
  }
}

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

export async function hydrateEvolveStore(): Promise<void> {
  if (hydrated) return;
  loadLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      const ownerRows = (await neonSql`
        SELECT id, owner_email, display_name, passcode_hash, claimed_at, updated_at
        FROM owner_security_config
        WHERE id = 'primary-owner'
        LIMIT 1
      `) as Array<Record<string, unknown>>;
      if (ownerRows[0]) {
        storeState.ownerSecurity = {
          id: 'primary-owner',
          ownerEmail: String(ownerRows[0].owner_email ?? ''),
          displayName: String(ownerRows[0].display_name ?? 'Workspace Owner'),
          passcodeHash: ownerRows[0].passcode_hash ? String(ownerRows[0].passcode_hash) : null,
          claimedAt: ownerRows[0].claimed_at ? toIso(ownerRows[0].claimed_at) : null,
          updatedAt: toIso(ownerRows[0].updated_at),
        };
      }

      const vaultRows = (await neonSql`
        SELECT id, preset_id, provider, provider_name, label, base_url, default_models,
               encrypted_key, iv, auth_tag, masked_key, enabled, last_verified_ok,
               last_status_message, created_at, updated_at
        FROM ai_provider_vault
        ORDER BY created_at ASC
      `) as Array<Record<string, unknown>>;
      if (vaultRows.length > 0) {
        storeState.vaultEntries = vaultRows.map((r) => ({
          id: String(r.id),
          presetId: String(r.preset_id),
          provider: r.provider as VaultProviderKind,
          providerName: String(r.provider_name),
          label: String(r.label),
          baseUrl: r.base_url ? String(r.base_url) : null,
          defaultModels: Array.isArray(r.default_models)
            ? (r.default_models as VaultModelSeed[])
            : [],
          encryptedKey: String(r.encrypted_key),
          iv: String(r.iv),
          authTag: String(r.auth_tag),
          maskedKey: String(r.masked_key),
          enabled: Boolean(r.enabled),
          lastVerifiedOk: Boolean(r.last_verified_ok),
          lastStatusMessage: String(r.last_status_message ?? ''),
          createdAt: toIso(r.created_at),
          updatedAt: toIso(r.updated_at),
        }));
      }

      const uiRows = (await neonSql`
        SELECT id, version, config_json, updated_by, updated_at
        FROM evolve_ui_state
        WHERE id = 'active'
        LIMIT 1
      `) as Array<Record<string, unknown>>;
      if (uiRows[0]) {
        const sanitized = sanitizeA2uiConfig(uiRows[0].config_json);
        storeState.uiState = {
          id: 'active',
          version: Number(uiRows[0].version ?? 1),
          config: sanitized as unknown as Record<string, unknown>,
          updatedBy: String(uiRows[0].updated_by ?? 'system'),
          updatedAt: toIso(uiRows[0].updated_at),
        };
      }

      const snapRows = (await neonSql`
        SELECT id, version, summary, config_json, created_by, created_at
        FROM evolve_ui_snapshots
        ORDER BY created_at DESC
        LIMIT 50
      `) as Array<Record<string, unknown>>;
      if (snapRows.length > 0) {
        storeState.uiSnapshots = snapRows.map((r) => ({
          id: String(r.id),
          version: Number(r.version ?? 1),
          summary: String(r.summary ?? ''),
          config:
            r.config_json && typeof r.config_json === 'object'
              ? (r.config_json as Record<string, unknown>)
              : {},
          createdBy: String(r.created_by ?? 'owner'),
          createdAt: toIso(r.created_at),
        }));
      }

      const sandboxRows = (await neonSql`
        SELECT id, title, prompt, runtime, code, input_schema, pinned_to, enabled,
               last_output, created_at, updated_at
        FROM evolve_sandbox_modules
        ORDER BY created_at DESC
        LIMIT 100
      `) as Array<Record<string, unknown>>;
      if (sandboxRows.length > 0) {
        storeState.sandboxModules = sandboxRows.map((r) => ({
          id: String(r.id),
          title: String(r.title),
          prompt: String(r.prompt),
          runtime: r.runtime as 'browser-worker' | 'server-sandbox',
          code: String(r.code),
          inputSchema: Array.isArray(r.input_schema)
            ? (r.input_schema as Array<Record<string, unknown>>)
            : [],
          pinnedTo: r.pinned_to ? String(r.pinned_to) : null,
          enabled: Boolean(r.enabled),
          lastOutput:
            r.last_output && typeof r.last_output === 'object'
              ? (r.last_output as Record<string, unknown>)
              : null,
          createdAt: toIso(r.created_at),
          updatedAt: toIso(r.updated_at),
        }));
      }

      const astRows = (await neonSql`
        SELECT id, prompt, target_scope, target_label, site_id, status, mode,
               plan_summary, diffs_json, snapshots_json, verification_json,
               verification_log, playwright_spec, github_branch, github_pr_url,
               github_json, created_at, updated_at
        FROM evolve_ast_runs
        ORDER BY created_at DESC
        LIMIT 50
      `) as Array<Record<string, unknown>>;
      if (astRows.length > 0) {
        storeState.astRuns = astRows.map((r) => ({
          id: String(r.id),
          prompt: String(r.prompt),
          targetScope: sanitizeTargetScope(r.target_scope),
          targetLabel: String(r.target_label ?? 'Kestrel OS (Local)'),
          siteId: r.site_id ? String(r.site_id) : null,
          status: String(r.status),
          mode: r.mode === 'ai' ? 'ai' : 'ast-architect',
          usedTarget: null,
          planSummary: String(r.plan_summary),
          diffs: Array.isArray(r.diffs_json)
            ? (r.diffs_json as Array<Record<string, unknown>>)
            : [],
          snapshots: Array.isArray(r.snapshots_json)
            ? (r.snapshots_json as Array<Record<string, unknown>>)
            : [],
          verification:
            r.verification_json && typeof r.verification_json === 'object'
              ? (r.verification_json as Record<string, unknown>)
              : {},
          verificationLog: String(r.verification_log ?? ''),
          playwrightSpec: String(r.playwright_spec ?? ''),
          githubBranch: r.github_branch ? String(r.github_branch) : null,
          githubPrUrl: r.github_pr_url ? String(r.github_pr_url) : null,
          github:
            r.github_json && typeof r.github_json === 'object'
              ? (r.github_json as Record<string, unknown>)
              : {},
          fallbackNote: null,
          createdAt: toIso(r.created_at),
          updatedAt: toIso(r.updated_at),
        }));
      }

      const siteRows = (await neonSql`
        SELECT id, name, site_url, origin, framework, connection_mode, verified,
               verification_token, verified_at, github_owner, github_repo, github_branch,
               encrypted_github_token, github_iv, github_auth_tag, github_token_masked,
               site_ui_config, pinned_module_ids, last_inspected, created_at, updated_at
        FROM evolve_connected_sites
        ORDER BY created_at DESC
        LIMIT 50
      `) as Array<Record<string, unknown>>;
      if (siteRows.length > 0) {
        storeState.connectedSites = siteRows.map((r) => ({
          id: String(r.id),
          name: String(r.name),
          siteUrl: String(r.site_url),
          origin: String(r.origin),
          framework: sanitizeSiteFramework(r.framework),
          connectionMode: sanitizeSiteConnectionMode(r.connection_mode),
          verified: Boolean(r.verified),
          verificationToken: String(r.verification_token),
          verifiedAt: r.verified_at ? toIso(r.verified_at) : null,
          githubOwner: r.github_owner ? String(r.github_owner) : null,
          githubRepo: r.github_repo ? String(r.github_repo) : null,
          githubBranch: String(r.github_branch ?? 'main'),
          encryptedGithubToken: r.encrypted_github_token ? String(r.encrypted_github_token) : null,
          githubIv: r.github_iv ? String(r.github_iv) : null,
          githubAuthTag: r.github_auth_tag ? String(r.github_auth_tag) : null,
          githubTokenMasked: r.github_token_masked ? String(r.github_token_masked) : null,
          siteUiConfig:
            r.site_ui_config && typeof r.site_ui_config === 'object'
              ? (r.site_ui_config as Record<string, unknown>)
              : {},
          pinnedModuleIds: Array.isArray(r.pinned_module_ids)
            ? (r.pinned_module_ids as string[])
            : [],
          lastInspected:
            r.last_inspected && typeof r.last_inspected === 'object'
              ? (r.last_inspected as Record<string, unknown>)
              : null,
          createdAt: toIso(r.created_at),
          updatedAt: toIso(r.updated_at),
        }));
      }
      persistLocalStateSafe();
    } catch {
      // Fallback to local state / memory if Neon tables aren't initialized yet
    }
  } else {
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const [ownerRes, vaultRes, uiRes, snapRes, sandboxRes, astRes] = await Promise.all([
          supabase.from('owner_security_config').select('*').eq('id', 'primary-owner').maybeSingle(),
          supabase.from('ai_provider_vault').select('*').order('created_at', {ascending: true}),
          supabase.from('evolve_ui_state').select('*').eq('id', 'active').maybeSingle(),
          supabase
            .from('evolve_ui_snapshots')
            .select('*')
            .order('created_at', {ascending: false})
            .limit(50),
          supabase
            .from('evolve_sandbox_modules')
            .select('*')
            .order('created_at', {ascending: false})
            .limit(100),
          supabase
            .from('evolve_ast_runs')
            .select('*')
            .order('created_at', {ascending: false})
            .limit(50),
        ]);
        if (ownerRes.data) {
          const r = ownerRes.data as Record<string, unknown>;
          storeState.ownerSecurity = {
            id: 'primary-owner',
            ownerEmail: String(r.owner_email ?? ''),
            displayName: String(r.display_name ?? 'Workspace Owner'),
            passcodeHash: r.passcode_hash ? String(r.passcode_hash) : null,
            claimedAt: r.claimed_at ? toIso(r.claimed_at) : null,
            updatedAt: toIso(r.updated_at),
          };
        }
        if (Array.isArray(vaultRes.data) && vaultRes.data.length > 0) {
          storeState.vaultEntries = (vaultRes.data as Array<Record<string, unknown>>).map((r) => ({
            id: String(r.id),
            presetId: String(r.preset_id),
            provider: r.provider as VaultProviderKind,
            providerName: String(r.provider_name),
            label: String(r.label),
            baseUrl: r.base_url ? String(r.base_url) : null,
            defaultModels: Array.isArray(r.default_models)
              ? (r.default_models as VaultModelSeed[])
              : [],
            encryptedKey: String(r.encrypted_key),
            iv: String(r.iv),
            authTag: String(r.auth_tag),
            maskedKey: String(r.masked_key),
            enabled: Boolean(r.enabled),
            lastVerifiedOk: Boolean(r.last_verified_ok),
            lastStatusMessage: String(r.last_status_message ?? ''),
            createdAt: toIso(r.created_at),
            updatedAt: toIso(r.updated_at),
          }));
        }
        if (uiRes.data) {
          const r = uiRes.data as Record<string, unknown>;
          const sanitized = sanitizeA2uiConfig(r.config_json);
          storeState.uiState = {
            id: 'active',
            version: Number(r.version ?? 1),
            config: sanitized as unknown as Record<string, unknown>,
            updatedBy: String(r.updated_by ?? 'system'),
            updatedAt: toIso(r.updated_at),
          };
        }
        if (Array.isArray(snapRes.data) && snapRes.data.length > 0) {
          storeState.uiSnapshots = (snapRes.data as Array<Record<string, unknown>>).map((r) => ({
            id: String(r.id),
            version: Number(r.version ?? 1),
            summary: String(r.summary ?? ''),
            config:
              r.config_json && typeof r.config_json === 'object'
                ? (r.config_json as Record<string, unknown>)
                : {},
            createdBy: String(r.created_by ?? 'owner'),
            createdAt: toIso(r.created_at),
          }));
        }
        if (Array.isArray(sandboxRes.data) && sandboxRes.data.length > 0) {
          storeState.sandboxModules = (sandboxRes.data as Array<Record<string, unknown>>).map((r) => ({
            id: String(r.id),
            title: String(r.title),
            prompt: String(r.prompt),
            runtime: r.runtime as 'browser-worker' | 'server-sandbox',
            code: String(r.code),
            inputSchema: Array.isArray(r.input_schema)
              ? (r.input_schema as Array<Record<string, unknown>>)
              : [],
            pinnedTo: r.pinned_to ? String(r.pinned_to) : null,
            enabled: Boolean(r.enabled),
            lastOutput:
              r.last_output && typeof r.last_output === 'object'
                ? (r.last_output as Record<string, unknown>)
                : null,
            createdAt: toIso(r.created_at),
            updatedAt: toIso(r.updated_at),
          }));
        }
        if (Array.isArray(astRes.data) && astRes.data.length > 0) {
          storeState.astRuns = (astRes.data as Array<Record<string, unknown>>).map((r) => ({
            id: String(r.id),
            prompt: String(r.prompt),
            targetScope: sanitizeTargetScope(r.target_scope),
            targetLabel: String(r.target_label ?? 'Kestrel OS (Local)'),
            siteId: r.site_id ? String(r.site_id) : null,
            status: String(r.status),
            mode: r.mode === 'ai' ? 'ai' : 'ast-architect',
            usedTarget: null,
            planSummary: String(r.plan_summary),
            diffs: Array.isArray(r.diffs_json)
              ? (r.diffs_json as Array<Record<string, unknown>>)
              : [],
            snapshots: Array.isArray(r.snapshots_json)
              ? (r.snapshots_json as Array<Record<string, unknown>>)
              : [],
            verification:
              r.verification_json && typeof r.verification_json === 'object'
                ? (r.verification_json as Record<string, unknown>)
                : {},
            verificationLog: String(r.verification_log ?? ''),
            playwrightSpec: String(r.playwright_spec ?? ''),
            githubBranch: r.github_branch ? String(r.github_branch) : null,
            githubPrUrl: r.github_pr_url ? String(r.github_pr_url) : null,
            github:
              r.github_json && typeof r.github_json === 'object'
                ? (r.github_json as Record<string, unknown>)
                : {},
            fallbackNote: null,
            createdAt: toIso(r.created_at),
            updatedAt: toIso(r.updated_at),
          }));
        }

        const sitesRes = await supabase
          .from('evolve_connected_sites')
          .select('*')
          .order('created_at', {ascending: false})
          .limit(50);
        if (Array.isArray(sitesRes.data) && sitesRes.data.length > 0) {
          storeState.connectedSites = (sitesRes.data as Array<Record<string, unknown>>).map((r) => ({
            id: String(r.id),
            name: String(r.name),
            siteUrl: String(r.site_url),
            origin: String(r.origin),
            framework: sanitizeSiteFramework(r.framework),
            connectionMode: sanitizeSiteConnectionMode(r.connection_mode),
            verified: Boolean(r.verified),
            verificationToken: String(r.verification_token),
            verifiedAt: r.verified_at ? toIso(r.verified_at) : null,
            githubOwner: r.github_owner ? String(r.github_owner) : null,
            githubRepo: r.github_repo ? String(r.github_repo) : null,
            githubBranch: String(r.github_branch ?? 'main'),
            encryptedGithubToken: r.encrypted_github_token ? String(r.encrypted_github_token) : null,
            githubIv: r.github_iv ? String(r.github_iv) : null,
            githubAuthTag: r.github_auth_tag ? String(r.github_auth_tag) : null,
            githubTokenMasked: r.github_token_masked ? String(r.github_token_masked) : null,
            siteUiConfig:
              r.site_ui_config && typeof r.site_ui_config === 'object'
                ? (r.site_ui_config as Record<string, unknown>)
                : {},
            pinnedModuleIds: Array.isArray(r.pinned_module_ids)
              ? (r.pinned_module_ids as string[])
              : [],
            lastInspected:
              r.last_inspected && typeof r.last_inspected === 'object'
                ? (r.last_inspected as Record<string, unknown>)
                : null,
            createdAt: toIso(r.created_at),
            updatedAt: toIso(r.updated_at),
          }));
        }
        persistLocalStateSafe();
      } catch {
        // Fallback to local state
      }
    }
  }

  hydrated = true;
}

// --- Owner Security Helpers ---

export function getOwnerSecuritySync(): OwnerSecurityRecord | null {
  if (!hydrated) loadLocalStateSafe();
  return storeState.ownerSecurity;
}

export async function saveOwnerSecurity(record: OwnerSecurityRecord): Promise<OwnerSecurityRecord> {
  storeState.ownerSecurity = record;
  persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO owner_security_config (id, owner_email, display_name, passcode_hash, claimed_at, updated_at)
        VALUES (
          ${record.id}, ${record.ownerEmail}, ${record.displayName},
          ${record.passcodeHash}, ${record.claimedAt}::timestamptz, ${record.updatedAt}::timestamptz
        )
        ON CONFLICT (id) DO UPDATE SET
          owner_email = EXCLUDED.owner_email,
          display_name = EXCLUDED.display_name,
          passcode_hash = EXCLUDED.passcode_hash,
          claimed_at = COALESCE(owner_security_config.claimed_at, EXCLUDED.claimed_at),
          updated_at = EXCLUDED.updated_at
      `;
    } catch {
      // Non-fatal if DB table hasn't been initialized yet
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('owner_security_config').upsert(
        {
          id: record.id,
          owner_email: record.ownerEmail,
          display_name: record.displayName,
          passcode_hash: record.passcodeHash,
          claimed_at: record.claimedAt,
          updated_at: record.updatedAt,
        },
        {onConflict: 'id'},
      );
    } catch {
      // Non-fatal fallback
    }
  }

  return record;
}

// --- AI Provider Vault Helpers ---

function toPublicVaultRecord(rec: VaultProviderRecord): VaultProviderPublic {
  const plain = decryptSecret(rec.encryptedKey, rec.iv, rec.authTag);
  return {
    id: rec.id,
    presetId: rec.presetId,
    provider: rec.provider,
    providerName: rec.providerName,
    label: rec.label,
    baseUrl: rec.baseUrl,
    defaultModels: rec.defaultModels,
    maskedKey: rec.maskedKey,
    enabled: rec.enabled,
    decryptable: Boolean(plain),
    lastVerifiedOk: rec.lastVerifiedOk,
    lastStatusMessage: plain
      ? rec.lastStatusMessage
      : 'Session key rotated — re-enter this API key in AI Key Vault or set SESSION_SECRET.',
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

export function listVaultProvidersPublic(): VaultProviderPublic[] {
  if (!hydrated) loadLocalStateSafe();
  return storeState.vaultEntries.map(toPublicVaultRecord);
}

export function getDecryptedVaultEntriesSync(): Array<{
  record: VaultProviderRecord;
  apiKey: string;
}> {
  if (!hydrated) loadLocalStateSafe();
  const active: Array<{record: VaultProviderRecord; apiKey: string}> = [];
  for (const entry of storeState.vaultEntries) {
    if (!entry.enabled) continue;
    const plain = decryptSecret(entry.encryptedKey, entry.iv, entry.authTag);
    if (plain) {
      active.push({record: entry, apiKey: plain});
    }
  }
  return active;
}

export async function addVaultProvider(input: {
  presetId: string;
  provider: VaultProviderKind;
  providerName: string;
  label: string;
  baseUrl: string | null;
  defaultModels: VaultModelSeed[];
  apiKey: string;
}): Promise<VaultProviderRecord> {
  const now = new Date().toISOString();
  const {encryptedKey, iv, authTag} = encryptSecret(input.apiKey.trim());
  const record: VaultProviderRecord = {
    id: `vault-${crypto.randomUUID().slice(0, 12)}`,
    presetId: input.presetId,
    provider: input.provider,
    providerName: input.providerName,
    label: input.label,
    baseUrl: input.baseUrl,
    defaultModels: input.defaultModels,
    encryptedKey,
    iv,
    authTag,
    maskedKey: maskApiKey(input.apiKey),
    enabled: true,
    lastVerifiedOk: false,
    lastStatusMessage: 'Saved in encrypted vault — verifying...',
    createdAt: now,
    updatedAt: now,
  };

  storeState.vaultEntries = [...storeState.vaultEntries, record];
  persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO ai_provider_vault (
          id, preset_id, provider, provider_name, label, base_url, default_models,
          encrypted_key, iv, auth_tag, masked_key, enabled, last_verified_ok,
          last_status_message, created_at, updated_at
        ) VALUES (
          ${record.id}, ${record.presetId}, ${record.provider}, ${record.providerName},
          ${record.label}, ${record.baseUrl}, ${JSON.stringify(record.defaultModels)}::jsonb,
          ${record.encryptedKey}, ${record.iv}, ${record.authTag}, ${record.maskedKey},
          ${record.enabled}, ${record.lastVerifiedOk}, ${record.lastStatusMessage},
          ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz
        )
      `;
    } catch {
      // Local state still persists cleanly
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('ai_provider_vault').insert({
        id: record.id,
        preset_id: record.presetId,
        provider: record.provider,
        provider_name: record.providerName,
        label: record.label,
        base_url: record.baseUrl,
        default_models: record.defaultModels,
        encrypted_key: record.encryptedKey,
        iv: record.iv,
        auth_tag: record.authTag,
        masked_key: record.maskedKey,
        enabled: record.enabled,
        last_verified_ok: record.lastVerifiedOk,
        last_status_message: record.lastStatusMessage,
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      });
    } catch {
      // Non-fatal
    }
  }

  return record;
}

export async function updateVaultProvider(
  id: string,
  patch: Partial<
    Pick<
      VaultProviderRecord,
      | 'label'
      | 'enabled'
      | 'baseUrl'
      | 'defaultModels'
      | 'lastVerifiedOk'
      | 'lastStatusMessage'
    >
  > & {newApiKey?: string},
): Promise<VaultProviderRecord | null> {
  const idx = storeState.vaultEntries.findIndex((e) => e.id === id);
  if (idx < 0) return null;

  const existing = storeState.vaultEntries[idx];
  let cryptoPatch: Partial<VaultProviderRecord> = {};
  if (patch.newApiKey && patch.newApiKey.trim()) {
    const enc = encryptSecret(patch.newApiKey.trim());
    cryptoPatch = {
      encryptedKey: enc.encryptedKey,
      iv: enc.iv,
      authTag: enc.authTag,
      maskedKey: maskApiKey(patch.newApiKey),
    };
  }

  const updated: VaultProviderRecord = {
    ...existing,
    ...(patch.label !== undefined ? {label: patch.label} : {}),
    ...(patch.enabled !== undefined ? {enabled: patch.enabled} : {}),
    ...(patch.baseUrl !== undefined ? {baseUrl: patch.baseUrl} : {}),
    ...(patch.defaultModels !== undefined ? {defaultModels: patch.defaultModels} : {}),
    ...(patch.lastVerifiedOk !== undefined ? {lastVerifiedOk: patch.lastVerifiedOk} : {}),
    ...(patch.lastStatusMessage !== undefined ? {lastStatusMessage: patch.lastStatusMessage} : {}),
    ...cryptoPatch,
    updatedAt: new Date().toISOString(),
  };

  storeState.vaultEntries[idx] = updated;
  persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        UPDATE ai_provider_vault
        SET
          label = ${updated.label},
          enabled = ${updated.enabled},
          base_url = ${updated.baseUrl},
          default_models = ${JSON.stringify(updated.defaultModels)}::jsonb,
          encrypted_key = ${updated.encryptedKey},
          iv = ${updated.iv},
          auth_tag = ${updated.authTag},
          masked_key = ${updated.maskedKey},
          last_verified_ok = ${updated.lastVerifiedOk},
          last_status_message = ${updated.lastStatusMessage},
          updated_at = ${updated.updatedAt}::timestamptz
        WHERE id = ${id}
      `;
    } catch {
      // Continue
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase
        .from('ai_provider_vault')
        .update({
          label: updated.label,
          enabled: updated.enabled,
          base_url: updated.baseUrl,
          default_models: updated.defaultModels,
          encrypted_key: updated.encryptedKey,
          iv: updated.iv,
          auth_tag: updated.authTag,
          masked_key: updated.maskedKey,
          last_verified_ok: updated.lastVerifiedOk,
          last_status_message: updated.lastStatusMessage,
          updated_at: updated.updatedAt,
        })
        .eq('id', id);
    } catch {
      // Continue
    }
  }

  return updated;
}

export async function deleteVaultProvider(id: string): Promise<boolean> {
  const before = storeState.vaultEntries.length;
  storeState.vaultEntries = storeState.vaultEntries.filter((e) => e.id !== id);
  const removed = storeState.vaultEntries.length < before;
  if (removed) {
    persistLocalStateSafe();
  }

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`DELETE FROM ai_provider_vault WHERE id = ${id}`;
    } catch {
      // Continue
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('ai_provider_vault').delete().eq('id', id);
    } catch {
      // Continue
    }
  }

  return removed;
}

export function getVaultRecordById(id: string): VaultProviderRecord | null {
  if (!hydrated) loadLocalStateSafe();
  return storeState.vaultEntries.find((e) => e.id === id) ?? null;
}

// --- Layer 1 UI Token & Snapshot Store ---

async function persistUiSnapshotDb(snapshot: EvolveUiSnapshotRecord): Promise<void> {
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO evolve_ui_snapshots (id, version, summary, config_json, created_by, created_at)
        VALUES (
          ${snapshot.id},
          ${snapshot.version},
          ${snapshot.summary},
          ${JSON.stringify(snapshot.config)}::jsonb,
          ${snapshot.createdBy},
          ${snapshot.createdAt}::timestamptz
        )
        ON CONFLICT (id) DO NOTHING
      `;
    } catch {
      // Non-fatal fallback
    }
  }
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('evolve_ui_snapshots').upsert(
        {
          id: snapshot.id,
          version: snapshot.version,
          summary: snapshot.summary,
          config_json: snapshot.config,
          created_by: snapshot.createdBy,
          created_at: snapshot.createdAt,
        },
        {onConflict: 'id'},
      );
    } catch {
      // Non-fatal fallback
    }
  }
}

async function persistUiStateDb(state: EvolveUiStateRecord): Promise<void> {
  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO evolve_ui_state (id, version, config_json, updated_by, updated_at)
        VALUES (
          'active',
          ${state.version},
          ${JSON.stringify(state.config)}::jsonb,
          ${state.updatedBy},
          ${state.updatedAt}::timestamptz
        )
        ON CONFLICT (id) DO UPDATE SET
          version = EXCLUDED.version,
          config_json = EXCLUDED.config_json,
          updated_by = EXCLUDED.updated_by,
          updated_at = EXCLUDED.updated_at
      `;
    } catch {
      // Non-fatal fallback
    }
  }
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('evolve_ui_state').upsert(
        {
          id: 'active',
          version: state.version,
          config_json: state.config,
          updated_by: state.updatedBy,
          updated_at: state.updatedAt,
        },
        {onConflict: 'id'},
      );
    } catch {
      // Non-fatal fallback
    }
  }
}

export function getUiStateSync(): {
  id: 'active';
  version: number;
  config: A2uiConfig;
  updatedBy: string;
  updatedAt: string;
} {
  if (!hydrated) loadLocalStateSafe();
  return {
    id: 'active',
    version: storeState.uiState.version,
    config: sanitizeA2uiConfig(storeState.uiState.config),
    updatedBy: storeState.uiState.updatedBy,
    updatedAt: storeState.uiState.updatedAt,
  };
}

export function listUiSnapshotsSync(limit = 30): EvolveUiSnapshotRecord[] {
  if (!hydrated) loadLocalStateSafe();
  return storeState.uiSnapshots.slice(0, limit);
}

export async function commitUiStateUpdate(
  nextConfigInput: unknown,
  summary: string,
  actor = 'owner',
): Promise<{
  state: {
    id: 'active';
    version: number;
    config: A2uiConfig;
    updatedBy: string;
    updatedAt: string;
  };
  snapshot: EvolveUiSnapshotRecord;
}> {
  if (!hydrated) loadLocalStateSafe();
  const currentConfig = sanitizeA2uiConfig(storeState.uiState.config);
  const sanitizedNext = sanitizeA2uiConfig(nextConfigInput, currentConfig);

  // Preserve baseline v1 snapshot automatically before first mutation
  const createdSnaps: EvolveUiSnapshotRecord[] = [];
  if (storeState.uiSnapshots.length === 0) {
    const baselineSnap: EvolveUiSnapshotRecord = {
      id: `uisnap-v${storeState.uiState.version}-${crypto.randomUUID().slice(0, 6)}`,
      version: storeState.uiState.version,
      summary: 'Initial Factory Default',
      config: currentConfig as unknown as Record<string, unknown>,
      createdBy: storeState.uiState.updatedBy || 'system',
      createdAt: storeState.uiState.updatedAt || new Date().toISOString(),
    };
    createdSnaps.push(baselineSnap);
  }

  const now = new Date().toISOString();
  const nextVersion = storeState.uiState.version + 1;
  const nextStateRecord: EvolveUiStateRecord = {
    id: 'active',
    version: nextVersion,
    config: sanitizedNext as unknown as Record<string, unknown>,
    updatedBy: actor,
    updatedAt: now,
  };
  const nextSnap: EvolveUiSnapshotRecord = {
    id: `uisnap-v${nextVersion}-${crypto.randomUUID().slice(0, 6)}`,
    version: nextVersion,
    summary: summary.trim().slice(0, 140) || `UI Update v${nextVersion}`,
    config: sanitizedNext as unknown as Record<string, unknown>,
    createdBy: actor,
    createdAt: now,
  };

  storeState.uiState = nextStateRecord;
  storeState.uiSnapshots = [nextSnap, ...createdSnaps, ...storeState.uiSnapshots].slice(0, 50);
  persistLocalStateSafe();

  for (const s of createdSnaps) {
    await persistUiSnapshotDb(s);
  }
  await persistUiSnapshotDb(nextSnap);
  await persistUiStateDb(nextStateRecord);

  return {
    state: {
      id: 'active',
      version: nextVersion,
      config: sanitizedNext,
      updatedBy: actor,
      updatedAt: now,
    },
    snapshot: nextSnap,
  };
}

export async function rollbackUiState(
  snapshotId: string,
  actor = 'owner',
): Promise<{
  state: {
    id: 'active';
    version: number;
    config: A2uiConfig;
    updatedBy: string;
    updatedAt: string;
  };
  snapshot: EvolveUiSnapshotRecord;
  restoredFromVersion: number;
} | null> {
  if (!hydrated) loadLocalStateSafe();
  const target = storeState.uiSnapshots.find((s) => s.id === snapshotId);
  if (!target) return null;

  const restoredConfig = sanitizeA2uiConfig(target.config);
  const res = await commitUiStateUpdate(
    restoredConfig,
    `Rolled back to v${target.version} (${target.summary})`,
    actor,
  );
  return {
    ...res,
    restoredFromVersion: target.version,
  };
}

export async function resetUiStateToDefault(actor = 'owner') {
  return commitUiStateUpdate(DEFAULT_A2UI_CONFIG, 'Reset to Factory Default UI', actor);
}

// --- Layer 2 Isolated Sandbox Module Store ---

function toSandboxDto(rec: EvolveSandboxModuleRecord): SandboxModuleDTO {
  const rawDesc = (rec as EvolveSandboxModuleRecord & {description?: string}).description;
  const fallbackDesc = rec.prompt ? `Prompt: ${rec.prompt.slice(0, 120)}` : 'Isolated sandbox micro-app';
  return {
    id: rec.id,
    title: rec.title,
    description: typeof rawDesc === 'string' && rawDesc.trim() ? rawDesc : fallbackDesc,
    prompt: rec.prompt,
    runtime: sanitizeSandboxRuntime(rec.runtime),
    code: rec.code,
    inputSchema: sanitizeSandboxInputSchema(rec.inputSchema),
    pinnedTo: sanitizeSandboxPinTarget(rec.pinnedTo),
    enabled: Boolean(rec.enabled),
    lastOutput: rec.lastOutput
      ? (rec.lastOutput as unknown as SandboxExecutionOutput)
      : null,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

export function listSandboxModulesSync(): SandboxModuleDTO[] {
  if (!hydrated) loadLocalStateSafe();
  return storeState.sandboxModules.map(toSandboxDto);
}

export function getSandboxModuleByIdSync(id: string): SandboxModuleDTO | null {
  if (!hydrated) loadLocalStateSafe();
  const found = storeState.sandboxModules.find((m) => m.id === id);
  return found ? toSandboxDto(found) : null;
}

export async function createSandboxModule(input: {
  title: string;
  description?: string;
  prompt: string;
  runtime: SandboxRuntime;
  code: string;
  inputSchema: SandboxInputField[];
  pinnedTo?: SandboxPinTarget;
  enabled?: boolean;
  lastOutput?: SandboxExecutionOutput | null;
}): Promise<SandboxModuleDTO> {
  if (!hydrated) loadLocalStateSafe();
  const now = new Date().toISOString();
  const pinned = sanitizeSandboxPinTarget(input.pinnedTo);
  const record: EvolveSandboxModuleRecord & {description?: string} = {
    id: `sbx-${crypto.randomUUID().slice(0, 12)}`,
    title: input.title.trim().slice(0, 80) || 'Sandbox Micro-App',
    description: input.description?.trim().slice(0, 200) || undefined,
    prompt: input.prompt.trim().slice(0, 1500),
    runtime: sanitizeSandboxRuntime(input.runtime),
    code: input.code,
    inputSchema: sanitizeSandboxInputSchema(input.inputSchema) as unknown as Array<
      Record<string, unknown>
    >,
    pinnedTo: pinned === 'none' ? null : pinned,
    enabled: input.enabled !== false,
    lastOutput: input.lastOutput ? (input.lastOutput as unknown as Record<string, unknown>) : null,
    createdAt: now,
    updatedAt: now,
  };

  storeState.sandboxModules = [record, ...storeState.sandboxModules].slice(0, 100);
  persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO evolve_sandbox_modules (
          id, title, prompt, runtime, code, input_schema, pinned_to, enabled,
          last_output, created_at, updated_at
        ) VALUES (
          ${record.id}, ${record.title}, ${record.prompt}, ${record.runtime}, ${record.code},
          ${JSON.stringify(record.inputSchema)}::jsonb, ${record.pinnedTo}, ${record.enabled},
          ${record.lastOutput ? JSON.stringify(record.lastOutput) : null}::jsonb,
          ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz
        )
      `;
    } catch {
      // Non-fatal fallback
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('evolve_sandbox_modules').insert({
        id: record.id,
        title: record.title,
        prompt: record.prompt,
        runtime: record.runtime,
        code: record.code,
        input_schema: record.inputSchema,
        pinned_to: record.pinnedTo,
        enabled: record.enabled,
        last_output: record.lastOutput,
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      });
    } catch {
      // Non-fatal fallback
    }
  }

  return toSandboxDto(record);
}

export async function updateSandboxModule(
  id: string,
  patch: {
    title?: string;
    description?: string;
    runtime?: SandboxRuntime;
    code?: string;
    inputSchema?: SandboxInputField[];
    pinnedTo?: SandboxPinTarget;
    enabled?: boolean;
    lastOutput?: SandboxExecutionOutput | null;
  },
): Promise<SandboxModuleDTO | null> {
  if (!hydrated) loadLocalStateSafe();
  const idx = storeState.sandboxModules.findIndex((m) => m.id === id);
  if (idx < 0) return null;

  const existing = storeState.sandboxModules[idx] as EvolveSandboxModuleRecord & {
    description?: string;
  };
  const nextPinned =
    patch.pinnedTo !== undefined
      ? sanitizeSandboxPinTarget(patch.pinnedTo)
      : sanitizeSandboxPinTarget(existing.pinnedTo);

  const updated: EvolveSandboxModuleRecord & {description?: string} = {
    ...existing,
    ...(patch.title !== undefined ? {title: patch.title.trim().slice(0, 80) || existing.title} : {}),
    ...(patch.description !== undefined
      ? {description: patch.description.trim().slice(0, 200)}
      : {}),
    ...(patch.runtime !== undefined ? {runtime: sanitizeSandboxRuntime(patch.runtime)} : {}),
    ...(patch.code !== undefined ? {code: patch.code} : {}),
    ...(patch.inputSchema !== undefined
      ? {
          inputSchema: sanitizeSandboxInputSchema(patch.inputSchema) as unknown as Array<
            Record<string, unknown>
          >,
        }
      : {}),
    pinnedTo: nextPinned === 'none' ? null : nextPinned,
    ...(patch.enabled !== undefined ? {enabled: Boolean(patch.enabled)} : {}),
    ...(patch.lastOutput !== undefined
      ? {
          lastOutput: patch.lastOutput
            ? (patch.lastOutput as unknown as Record<string, unknown>)
            : null,
        }
      : {}),
    updatedAt: new Date().toISOString(),
  };

  storeState.sandboxModules[idx] = updated;
  persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        UPDATE evolve_sandbox_modules
        SET
          title = ${updated.title},
          runtime = ${updated.runtime},
          code = ${updated.code},
          input_schema = ${JSON.stringify(updated.inputSchema)}::jsonb,
          pinned_to = ${updated.pinnedTo},
          enabled = ${updated.enabled},
          last_output = ${updated.lastOutput ? JSON.stringify(updated.lastOutput) : null}::jsonb,
          updated_at = ${updated.updatedAt}::timestamptz
        WHERE id = ${id}
      `;
    } catch {
      // Non-fatal fallback
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase
        .from('evolve_sandbox_modules')
        .update({
          title: updated.title,
          runtime: updated.runtime,
          code: updated.code,
          input_schema: updated.inputSchema,
          pinned_to: updated.pinnedTo,
          enabled: updated.enabled,
          last_output: updated.lastOutput,
          updated_at: updated.updatedAt,
        })
        .eq('id', id);
    } catch {
      // Non-fatal fallback
    }
  }

  return toSandboxDto(updated);
}

export async function deleteSandboxModule(id: string): Promise<boolean> {
  if (!hydrated) loadLocalStateSafe();
  const before = storeState.sandboxModules.length;
  storeState.sandboxModules = storeState.sandboxModules.filter((m) => m.id !== id);
  const removed = storeState.sandboxModules.length < before;
  if (removed) {
    persistLocalStateSafe();
  }

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`DELETE FROM evolve_sandbox_modules WHERE id = ${id}`;
    } catch {
      // Non-fatal
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('evolve_sandbox_modules').delete().eq('id', id);
    } catch {
      // Non-fatal
    }
  }

  return removed;
}

// --- Layer 3 AST Runs Store ---

function toAstRunDto(rec: EvolveAstRunRecord): AstPipelineRunDTO {
  const verObj = rec.verification as Partial<AstVerificationResult> | undefined;
  const ghObj = rec.github as Partial<AstGithubResult> | undefined;
  return {
    id: rec.id,
    prompt: rec.prompt,
    targetScope: sanitizeTargetScope(rec.targetScope),
    targetLabel: rec.targetLabel || 'Kestrel OS (Local)',
    siteId: rec.siteId ?? null,
    status: (rec.status as AstRunStatus) || 'planned',
    mode: rec.mode === 'ai' ? 'ai' : 'ast-architect',
    usedTarget: rec.usedTarget ?? null,
    planSummary: rec.planSummary,
    diffs: (rec.diffs ?? []) as unknown as AstFilePatch[],
    snapshots: (rec.snapshots ?? []) as unknown as AstSnapshotFile[],
    verification: {
      astPassed: Boolean(verObj?.astPassed ?? true),
      typecheckPassed: Boolean(verObj?.typecheckPassed ?? false),
      buildPassed: Boolean(verObj?.buildPassed ?? false),
      durationMs: Number(verObj?.durationMs ?? 0),
      log: String(verObj?.log ?? rec.verificationLog ?? ''),
    },
    playwrightSpec: rec.playwrightSpec,
    github: {
      branch: ghObj?.branch ?? rec.githubBranch ?? null,
      baseBranch: ghObj?.baseBranch ?? null,
      prNumber: ghObj?.prNumber ?? null,
      prUrl: ghObj?.prUrl ?? rec.githubPrUrl ?? null,
      commitSha: ghObj?.commitSha ?? null,
      repoFullName: ghObj?.repoFullName ?? null,
    },
    fallbackNote: rec.fallbackNote ?? null,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

function toAstRunRecord(dto: AstPipelineRunDTO): EvolveAstRunRecord {
  return {
    id: dto.id,
    prompt: dto.prompt,
    targetScope: dto.targetScope,
    targetLabel: dto.targetLabel,
    siteId: dto.siteId,
    status: dto.status,
    mode: dto.mode,
    usedTarget: dto.usedTarget,
    planSummary: dto.planSummary,
    diffs: dto.diffs as unknown as Array<Record<string, unknown>>,
    snapshots: dto.snapshots as unknown as Array<Record<string, unknown>>,
    verification: dto.verification as unknown as Record<string, unknown>,
    verificationLog: dto.verification.log,
    playwrightSpec: dto.playwrightSpec,
    githubBranch: dto.github.branch,
    githubPrUrl: dto.github.prUrl,
    github: dto.github as unknown as Record<string, unknown>,
    fallbackNote: dto.fallbackNote ?? null,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

export function listAstRunsSync(): AstPipelineRunDTO[] {
  if (!hydrated) loadLocalStateSafe();
  return storeState.astRuns.map(toAstRunDto);
}

export function getAstRunByIdSync(id: string): AstPipelineRunDTO | null {
  if (!hydrated) loadLocalStateSafe();
  const found = storeState.astRuns.find((r) => r.id === id);
  return found ? toAstRunDto(found) : null;
}

export async function saveAstRun(dto: AstPipelineRunDTO): Promise<AstPipelineRunDTO> {
  if (!hydrated) loadLocalStateSafe();
  const rec = toAstRunRecord(dto);
  const idx = storeState.astRuns.findIndex((r) => r.id === dto.id);
  if (idx >= 0) {
    storeState.astRuns[idx] = rec;
  } else {
    storeState.astRuns = [rec, ...storeState.astRuns].slice(0, 50);
  }
  persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO evolve_ast_runs (
          id, prompt, target_scope, target_label, site_id, status, mode,
          plan_summary, diffs_json, snapshots_json, verification_json,
          verification_log, playwright_spec, github_branch, github_pr_url,
          github_json, created_at, updated_at
        ) VALUES (
          ${rec.id}, ${rec.prompt}, ${rec.targetScope}, ${rec.targetLabel}, ${rec.siteId},
          ${rec.status}, ${rec.mode}, ${rec.planSummary},
          ${JSON.stringify(rec.diffs)}::jsonb, ${JSON.stringify(rec.snapshots)}::jsonb,
          ${JSON.stringify(rec.verification)}::jsonb, ${rec.verificationLog}, ${rec.playwrightSpec},
          ${rec.githubBranch}, ${rec.githubPrUrl}, ${JSON.stringify(rec.github)}::jsonb,
          ${rec.createdAt}::timestamptz, ${rec.updatedAt}::timestamptz
        )
        ON CONFLICT (id) DO UPDATE SET
          status = EXCLUDED.status,
          snapshots_json = EXCLUDED.snapshots_json,
          verification_json = EXCLUDED.verification_json,
          verification_log = EXCLUDED.verification_log,
          github_branch = EXCLUDED.github_branch,
          github_pr_url = EXCLUDED.github_pr_url,
          github_json = EXCLUDED.github_json,
          updated_at = EXCLUDED.updated_at
      `;
    } catch {
      // Non-fatal fallback
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('evolve_ast_runs').upsert(
        {
          id: rec.id,
          prompt: rec.prompt,
          target_scope: rec.targetScope,
          target_label: rec.targetLabel,
          site_id: rec.siteId,
          status: rec.status,
          mode: rec.mode,
          plan_summary: rec.planSummary,
          diffs_json: rec.diffs,
          snapshots_json: rec.snapshots,
          verification_json: rec.verification,
          verification_log: rec.verificationLog,
          playwright_spec: rec.playwrightSpec,
          github_branch: rec.githubBranch,
          github_pr_url: rec.githubPrUrl,
          github_json: rec.github,
          created_at: rec.createdAt,
          updated_at: rec.updatedAt,
        },
        {onConflict: 'id'},
      );
    } catch {
      // Non-fatal fallback
    }
  }

  return dto;
}

// --- External Connected Sites Store ---

function toConnectedSiteDto(rec: EvolveConnectedSiteRecord): ConnectedSiteDTO {
  return {
    id: rec.id,
    name: rec.name,
    siteUrl: rec.siteUrl,
    origin: rec.origin,
    framework: sanitizeSiteFramework(rec.framework),
    connectionMode: sanitizeSiteConnectionMode(rec.connectionMode),
    verified: Boolean(rec.verified),
    verificationToken: rec.verificationToken,
    verifiedAt: rec.verifiedAt,
    githubOwner: rec.githubOwner,
    githubRepo: rec.githubRepo,
    githubBranch: rec.githubBranch || 'main',
    githubTokenSet: Boolean(rec.encryptedGithubToken),
    githubTokenMasked: rec.githubTokenMasked,
    siteUiConfig: sanitizeA2uiConfig(rec.siteUiConfig),
    pinnedModuleIds: Array.isArray(rec.pinnedModuleIds) ? rec.pinnedModuleIds : [],
    lastInspected: rec.lastInspected
      ? (rec.lastInspected as unknown as SiteInspectionSummary)
      : null,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

export function listConnectedSitesPublicSync(): ConnectedSiteDTO[] {
  if (!hydrated) loadLocalStateSafe();
  return storeState.connectedSites.map(toConnectedSiteDto);
}

export function getConnectedSitePublicByIdSync(id: string): ConnectedSiteDTO | null {
  if (!hydrated) loadLocalStateSafe();
  const found = storeState.connectedSites.find((s) => s.id === id);
  return found ? toConnectedSiteDto(found) : null;
}

export function decryptSiteGithubTokenSync(id: string): string | null {
  if (!hydrated) loadLocalStateSafe();
  const found = storeState.connectedSites.find((s) => s.id === id);
  if (!found || !found.encryptedGithubToken || !found.githubIv || !found.githubAuthTag) {
    return null;
  }
  return decryptSecret(found.encryptedGithubToken, found.githubIv, found.githubAuthTag);
}

export async function createConnectedSite(input: {
  name: string;
  siteUrl: string;
  origin: string;
  framework: SiteFramework;
  connectionMode: SiteConnectionMode;
  githubOwner?: string | null;
  githubRepo?: string | null;
  githubBranch?: string;
  githubToken?: string | null;
}): Promise<ConnectedSiteDTO> {
  if (!hydrated) loadLocalStateSafe();
  const now = new Date().toISOString();

  let encToken: string | null = null;
  let iv: string | null = null;
  let tag: string | null = null;
  let masked: string | null = null;
  if (input.githubToken && input.githubToken.trim()) {
    const enc = encryptSecret(input.githubToken.trim());
    encToken = enc.encryptedKey;
    iv = enc.iv;
    tag = enc.authTag;
    masked = maskApiKey(input.githubToken.trim());
  }

  const record: EvolveConnectedSiteRecord = {
    id: `site-${crypto.randomUUID().slice(0, 10)}`,
    name: input.name.trim().slice(0, 80) || 'My Website',
    siteUrl: input.siteUrl,
    origin: input.origin,
    framework: sanitizeSiteFramework(input.framework),
    connectionMode: sanitizeSiteConnectionMode(input.connectionMode),
    verified: false,
    verificationToken: `kestrel-verify-${crypto.randomBytes(10).toString('hex')}`,
    verifiedAt: null,
    githubOwner: sanitizeGithubSlug(input.githubOwner ?? null),
    githubRepo: sanitizeGithubSlug(input.githubRepo ?? null),
    githubBranch: sanitizeGithubSlug(input.githubBranch ?? 'main') ?? 'main',
    encryptedGithubToken: encToken,
    githubIv: iv,
    githubAuthTag: tag,
    githubTokenMasked: masked,
    siteUiConfig: buildDefaultSiteUiConfig() as unknown as Record<string, unknown>,
    pinnedModuleIds: [],
    lastInspected: null,
    createdAt: now,
    updatedAt: now,
  };

  storeState.connectedSites = [record, ...storeState.connectedSites].slice(0, 50);
  persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO evolve_connected_sites (
          id, name, site_url, origin, framework, connection_mode, verified,
          verification_token, verified_at, github_owner, github_repo, github_branch,
          encrypted_github_token, github_iv, github_auth_tag, github_token_masked,
          site_ui_config, pinned_module_ids, last_inspected, created_at, updated_at
        ) VALUES (
          ${record.id}, ${record.name}, ${record.siteUrl}, ${record.origin},
          ${record.framework}, ${record.connectionMode}, ${record.verified},
          ${record.verificationToken}, ${record.verifiedAt},
          ${record.githubOwner}, ${record.githubRepo}, ${record.githubBranch},
          ${record.encryptedGithubToken}, ${record.githubIv}, ${record.githubAuthTag},
          ${record.githubTokenMasked}, ${JSON.stringify(record.siteUiConfig)}::jsonb,
          ${JSON.stringify(record.pinnedModuleIds)}::jsonb, null,
          ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz
        )
      `;
    } catch {
      // Non-fatal fallback
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('evolve_connected_sites').insert({
        id: record.id,
        name: record.name,
        site_url: record.siteUrl,
        origin: record.origin,
        framework: record.framework,
        connection_mode: record.connectionMode,
        verified: record.verified,
        verification_token: record.verificationToken,
        verified_at: record.verifiedAt,
        github_owner: record.githubOwner,
        github_repo: record.githubRepo,
        github_branch: record.githubBranch,
        encrypted_github_token: record.encryptedGithubToken,
        github_iv: record.githubIv,
        github_auth_tag: record.githubAuthTag,
        github_token_masked: record.githubTokenMasked,
        site_ui_config: record.siteUiConfig,
        pinned_module_ids: record.pinnedModuleIds,
        last_inspected: record.lastInspected,
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      });
    } catch {
      // Non-fatal fallback
    }
  }

  return toConnectedSiteDto(record);
}

export async function updateConnectedSite(
  id: string,
  patch: {
    name?: string;
    framework?: SiteFramework;
    connectionMode?: SiteConnectionMode;
    verified?: boolean;
    verifiedAt?: string | null;
    githubOwner?: string | null;
    githubRepo?: string | null;
    githubBranch?: string;
    newGithubToken?: string | null;
    siteUiConfig?: A2uiConfig;
    pinnedModuleIds?: string[];
    lastInspected?: SiteInspectionSummary | null;
  },
): Promise<ConnectedSiteDTO | null> {
  if (!hydrated) loadLocalStateSafe();
  const idx = storeState.connectedSites.findIndex((s) => s.id === id);
  if (idx < 0) return null;

  const existing = storeState.connectedSites[idx];
  let tokenPatch: Partial<EvolveConnectedSiteRecord> = {};
  if (patch.newGithubToken !== undefined) {
    if (patch.newGithubToken && patch.newGithubToken.trim()) {
      const enc = encryptSecret(patch.newGithubToken.trim());
      tokenPatch = {
        encryptedGithubToken: enc.encryptedKey,
        githubIv: enc.iv,
        githubAuthTag: enc.authTag,
        githubTokenMasked: maskApiKey(patch.newGithubToken.trim()),
      };
    } else {
      tokenPatch = {
        encryptedGithubToken: null,
        githubIv: null,
        githubAuthTag: null,
        githubTokenMasked: null,
      };
    }
  }

  const updated: EvolveConnectedSiteRecord = {
    ...existing,
    ...(patch.name !== undefined ? {name: patch.name.trim().slice(0, 80) || existing.name} : {}),
    ...(patch.framework !== undefined ? {framework: sanitizeSiteFramework(patch.framework)} : {}),
    ...(patch.connectionMode !== undefined
      ? {connectionMode: sanitizeSiteConnectionMode(patch.connectionMode)}
      : {}),
    ...(patch.verified !== undefined ? {verified: Boolean(patch.verified)} : {}),
    ...(patch.verifiedAt !== undefined ? {verifiedAt: patch.verifiedAt} : {}),
    ...(patch.githubOwner !== undefined ? {githubOwner: sanitizeGithubSlug(patch.githubOwner)} : {}),
    ...(patch.githubRepo !== undefined ? {githubRepo: sanitizeGithubSlug(patch.githubRepo)} : {}),
    ...(patch.githubBranch !== undefined
      ? {githubBranch: sanitizeGithubSlug(patch.githubBranch) ?? existing.githubBranch}
      : {}),
    ...(patch.siteUiConfig !== undefined
      ? {
          siteUiConfig: sanitizeA2uiConfig(patch.siteUiConfig) as unknown as Record<
            string,
            unknown
          >,
        }
      : {}),
    ...(patch.pinnedModuleIds !== undefined
      ? {pinnedModuleIds: patch.pinnedModuleIds.slice(0, 12)}
      : {}),
    ...(patch.lastInspected !== undefined
      ? {
          lastInspected: patch.lastInspected
            ? (patch.lastInspected as unknown as Record<string, unknown>)
            : null,
        }
      : {}),
    ...tokenPatch,
    updatedAt: new Date().toISOString(),
  };

  storeState.connectedSites[idx] = updated;
  persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        UPDATE evolve_connected_sites
        SET
          name = ${updated.name},
          framework = ${updated.framework},
          connection_mode = ${updated.connectionMode},
          verified = ${updated.verified},
          verified_at = ${updated.verifiedAt}::timestamptz,
          github_owner = ${updated.githubOwner},
          github_repo = ${updated.githubRepo},
          github_branch = ${updated.githubBranch},
          encrypted_github_token = ${updated.encryptedGithubToken},
          github_iv = ${updated.githubIv},
          github_auth_tag = ${updated.githubAuthTag},
          github_token_masked = ${updated.githubTokenMasked},
          site_ui_config = ${JSON.stringify(updated.siteUiConfig)}::jsonb,
          pinned_module_ids = ${JSON.stringify(updated.pinnedModuleIds)}::jsonb,
          last_inspected = ${updated.lastInspected ? JSON.stringify(updated.lastInspected) : null}::jsonb,
          updated_at = ${updated.updatedAt}::timestamptz
        WHERE id = ${id}
      `;
    } catch {
      // Non-fatal
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase
        .from('evolve_connected_sites')
        .update({
          name: updated.name,
          framework: updated.framework,
          connection_mode: updated.connectionMode,
          verified: updated.verified,
          verified_at: updated.verifiedAt,
          github_owner: updated.githubOwner,
          github_repo: updated.githubRepo,
          github_branch: updated.githubBranch,
          encrypted_github_token: updated.encryptedGithubToken,
          github_iv: updated.githubIv,
          github_auth_tag: updated.githubAuthTag,
          github_token_masked: updated.githubTokenMasked,
          site_ui_config: updated.siteUiConfig,
          pinned_module_ids: updated.pinnedModuleIds,
          last_inspected: updated.lastInspected,
          updated_at: updated.updatedAt,
        })
        .eq('id', id);
    } catch {
      // Non-fatal
    }
  }

  return toConnectedSiteDto(updated);
}

export async function deleteConnectedSite(id: string): Promise<boolean> {
  if (!hydrated) loadLocalStateSafe();
  const before = storeState.connectedSites.length;
  storeState.connectedSites = storeState.connectedSites.filter((s) => s.id !== id);
  const removed = storeState.connectedSites.length < before;
  if (removed) persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`DELETE FROM evolve_connected_sites WHERE id = ${id}`;
    } catch {
      // Non-fatal
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('evolve_connected_sites').delete().eq('id', id);
    } catch {
      // Non-fatal
    }
  }

  return removed;
}

// --- Layer 1, 2, 3 Snapshot & Foundation Counts ---

export function getEvolveStoreSummary(): {
  uiState: EvolveUiStateRecord;
  uiSnapshotCount: number;
  sandboxModuleCount: number;
  astRunCount: number;
  connectedSiteCount: number;
  vaultKeyCount: number;
  vaultDecryptableCount: number;
  aiMemoryCount: number;
} {
  if (!hydrated) loadLocalStateSafe();
  const decryptableCount = getDecryptedVaultEntriesSync().length;
  return {
    uiState: storeState.uiState,
    uiSnapshotCount: storeState.uiSnapshots.length,
    sandboxModuleCount: storeState.sandboxModules.length,
    astRunCount: storeState.astRuns.length,
    connectedSiteCount: storeState.connectedSites.length,
    vaultKeyCount: storeState.vaultEntries.length,
    vaultDecryptableCount: decryptableCount,
    aiMemoryCount: storeState.aiMemories.length,
  };
}

// --- Cross-Chat Persistent AI Memory Store ---

const VALID_MEMORY_CATEGORIES = new Set<AiMemoryCategory>([
  'preference',
  'project',
  'person',
  'decision',
  'summary',
]);

function sanitizeMemoryCategory(raw: unknown): AiMemoryCategory {
  if (typeof raw === 'string' && VALID_MEMORY_CATEGORIES.has(raw as AiMemoryCategory)) {
    return raw as AiMemoryCategory;
  }
  return 'project';
}

function wordTokens(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/);
  return new Set(words.filter((w) => w.length >= 2));
}

function computeSimilarity(a: string, b: string): number {
  const setA = wordTokens(a);
  const setB = wordTokens(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function listAiMemoriesSync(): AiMemoryEntry[] {
  if (!hydrated) loadLocalStateSafe();
  return [...storeState.aiMemories].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

export async function upsertAiMemory(item: {
  fact: string;
  category?: AiMemoryCategory;
  sourceChatId?: string | null;
  sourceChatTitle?: string | null;
  importance?: number;
  pinned?: boolean;
}): Promise<AiMemoryEntry> {
  if (!hydrated) loadLocalStateSafe();
  const rawFact = item.fact.trim();
  const category = sanitizeMemoryCategory(item.category);
  const importance = Math.max(1, Math.min(5, Math.round(Number(item.importance ?? 4))));
  const pinned = Boolean(item.pinned);
  const now = new Date().toISOString();

  // Deduplicate near-identical memory facts (>0.75 Jaccard overlap)
  const existing = storeState.aiMemories.find(
    (m) => computeSimilarity(m.fact, rawFact) >= 0.75 || m.fact.toLowerCase() === rawFact.toLowerCase(),
  );

  let record: AiMemoryEntry;
  if (existing) {
    existing.fact = rawFact;
    existing.category = category;
    existing.importance = Math.max(existing.importance, importance);
    if (pinned) existing.pinned = true;
    if (item.sourceChatId) existing.sourceChatId = item.sourceChatId;
    if (item.sourceChatTitle) existing.sourceChatTitle = item.sourceChatTitle;
    existing.updatedAt = now;
    record = existing;
  } else {
    record = {
      id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      fact: rawFact,
      category,
      sourceChatId: item.sourceChatId ?? null,
      sourceChatTitle: item.sourceChatTitle ?? null,
      importance,
      pinned,
      createdAt: now,
      updatedAt: now,
    };
    storeState.aiMemories.unshift(record);
    if (storeState.aiMemories.length > 500) {
      storeState.aiMemories = storeState.aiMemories.slice(0, 500);
    }
  }

  persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        INSERT INTO ai_memory_entries (
          id, fact, category, source_chat_id, source_chat_title, importance, pinned, created_at, updated_at
        ) VALUES (
          ${record.id}, ${record.fact}, ${record.category}, ${record.sourceChatId},
          ${record.sourceChatTitle}, ${record.importance}, ${record.pinned},
          ${record.createdAt}, ${record.updatedAt}
        )
        ON CONFLICT (id) DO UPDATE SET
          fact = EXCLUDED.fact,
          category = EXCLUDED.category,
          source_chat_id = EXCLUDED.source_chat_id,
          source_chat_title = EXCLUDED.source_chat_title,
          importance = EXCLUDED.importance,
          pinned = EXCLUDED.pinned,
          updated_at = EXCLUDED.updated_at
      `;
    } catch {
      // Non-fatal
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('ai_memory_entries').upsert({
        id: record.id,
        fact: record.fact,
        category: record.category,
        source_chat_id: record.sourceChatId,
        source_chat_title: record.sourceChatTitle,
        importance: record.importance,
        pinned: record.pinned,
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      });
    } catch {
      // Non-fatal
    }
  }

  return record;
}

export async function updateAiMemory(
  id: string,
  patch: Partial<Pick<AiMemoryEntry, 'fact' | 'category' | 'importance' | 'pinned'>>,
): Promise<AiMemoryEntry | null> {
  if (!hydrated) loadLocalStateSafe();
  const entry = storeState.aiMemories.find((m) => m.id === id);
  if (!entry) return null;

  if (typeof patch.fact === 'string' && patch.fact.trim().length >= 4) {
    entry.fact = patch.fact.trim();
  }
  if (patch.category) entry.category = sanitizeMemoryCategory(patch.category);
  if (patch.importance !== undefined) {
    entry.importance = Math.max(1, Math.min(5, Math.round(Number(patch.importance))));
  }
  if (patch.pinned !== undefined) entry.pinned = Boolean(patch.pinned);
  entry.updatedAt = new Date().toISOString();

  persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`
        UPDATE ai_memory_entries
        SET fact = ${entry.fact},
            category = ${entry.category},
            importance = ${entry.importance},
            pinned = ${entry.pinned},
            updated_at = ${entry.updatedAt}
        WHERE id = ${id}
      `;
    } catch {
      // Non-fatal
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('ai_memory_entries').update({
        fact: entry.fact,
        category: entry.category,
        importance: entry.importance,
        pinned: entry.pinned,
        updated_at: entry.updatedAt,
      }).eq('id', id);
    } catch {
      // Non-fatal
    }
  }

  return entry;
}

export async function deleteAiMemory(id: string): Promise<boolean> {
  if (!hydrated) loadLocalStateSafe();
  const before = storeState.aiMemories.length;
  storeState.aiMemories = storeState.aiMemories.filter((m) => m.id !== id);
  const removed = storeState.aiMemories.length < before;
  if (removed) persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`DELETE FROM ai_memory_entries WHERE id = ${id}`;
    } catch {
      // Non-fatal
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('ai_memory_entries').delete().eq('id', id);
    } catch {
      // Non-fatal
    }
  }

  return removed;
}

export async function clearAiMemories(): Promise<void> {
  if (!hydrated) loadLocalStateSafe();
  storeState.aiMemories = [];
  persistLocalStateSafe();

  const neonSql = getNeonClient();
  if (neonSql) {
    try {
      await neonSql`TRUNCATE TABLE ai_memory_entries`;
    } catch {
      // Non-fatal
    }
  }

  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      await supabase.from('ai_memory_entries').delete().neq('id', '');
    } catch {
      // Non-fatal
    }
  }
}

export function retrieveRelevantMemories(
  queryText: string,
  currentSessionId?: string,
  limit = 6,
): AiMemoryEntry[] {
  if (!hydrated) loadLocalStateSafe();
  const list = storeState.aiMemories;
  if (list.length === 0) return [];

  const queryTokens = wordTokens(queryText);

  const scored = list.map((mem) => {
    let score = 0;
    if (mem.pinned) score += 6;
    score += mem.importance * 1.5;

    // Cross-chat boost: facts learned from other sessions are high value
    if (currentSessionId && mem.sourceChatId && mem.sourceChatId !== currentSessionId) {
      score += 3;
    }

    const memTokens = wordTokens(mem.fact);
    let matched = 0;
    for (const t of memTokens) {
      if (queryTokens.has(t)) matched++;
    }
    score += matched * 3;

    // Recency scoring: fresh facts get small boost
    const ageHours = (Date.now() - new Date(mem.updatedAt).getTime()) / (1000 * 3600);
    if (ageHours < 24) score += 2;
    else if (ageHours < 72) score += 1;

    return {mem, score};
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.mem);
}

export function buildMemoryPromptBlock(
  queryText: string,
  currentSessionId?: string,
): {block: string; memoriesUsed: AiMemoryEntry[]} {
  const memoriesUsed = retrieveRelevantMemories(queryText, currentSessionId, 6);
  if (memoriesUsed.length === 0) {
    return {block: '', memoriesUsed: []};
  }

  const lines = memoriesUsed.map(
    (m) => `- [${m.category.toUpperCase()}${m.pinned ? ' / PINNED' : ''}]: ${m.fact}`,
  );
  const block = `[CROSS-CHAT PERSISTENT MEMORY CONTEXT]:
The following verified facts and user preferences were recalled from previous conversations in this workspace. Incorporate them seamlessly without explicitly announcing or repeating this block unless asked:
${lines.join('\n')}`;

  return {block, memoriesUsed};
}

export function extractDeterministicTurnMemories(params: {
  userText: string;
  assistantText: string;
  sessionId?: string;
  sessionTitle?: string;
}): Array<{fact: string; category: AiMemoryCategory; importance: number; pinned: boolean}> {
  const user = params.userText.trim();
  const results: Array<{fact: string; category: AiMemoryCategory; importance: number; pinned: boolean}> = [];

  // 1. Identity & Name extraction (English & Bengali)
  const nameMatch = user.match(
    /\b(?:my name is|i am|call me|i'm)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/i,
  ) || user.match(/আমার নাম\s+([^\s,।.]+)/);
  if (nameMatch && nameMatch[1]) {
    results.push({
      fact: `User's name is ${nameMatch[1].trim()}.`,
      category: 'person',
      importance: 5,
      pinned: true,
    });
  }

  // 2. Preferences & Style
  const prefMatch = user.match(
    /\b(?:i prefer|always use|never use|my preference is|i like|i love)\s+([^.!?\n]{4,80})/i,
  ) || user.match(/(?:আমি পছন্দ করি|সবসময় ব্যবহার করো|কখনো ব্যবহার করবে না)\s+([^।!?\n]{4,80})/);
  if (prefMatch && prefMatch[1]) {
    results.push({
      fact: `User preference: ${prefMatch[0].trim()}.`,
      category: 'preference',
      importance: 4,
      pinned: false,
    });
  }

  // 3. Technical stack & Project declarations
  const techMatch = user.match(
    /\b(?:we are building|my project is|our stack is|the app uses|i use)\s+([^.!?\n]{6,100})/i,
  );
  if (techMatch && techMatch[1]) {
    results.push({
      fact: `Project stack: ${techMatch[0].trim()}.`,
      category: 'project',
      importance: 4,
      pinned: false,
    });
  }

  return results;
}
