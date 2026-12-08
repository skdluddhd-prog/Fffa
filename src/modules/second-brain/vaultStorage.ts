import type {VaultDocument, VaultQaEntry, VaultSourceType} from './types';

const DOCS_STORAGE_KEY = 'kestrel_second_brain_docs_v1';
const QA_STORAGE_KEY = 'kestrel_second_brain_qa_v1';
const EMB_STORAGE_KEY = 'kestrel_second_brain_emb_v1';

const VALID_SOURCE_TYPES = new Set<VaultSourceType>([
  'note',
  'url',
  'file',
  'scratchpad',
  'forge',
  'research',
]);

export function createStarterVaultDocuments(): VaultDocument[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'vault-kestrel-architecture',
      title: 'Kestrel Control Plane Architecture Notes',
      sourceType: 'note',
      tags: ['architecture', 'database', 'storage'],
      content: `Kestrel Studio runs as a unified Express + React 19 control plane on port 3000.

Persistence Layer:
- Primary relational database: Neon Serverless PostgreSQL (NEON_DATABASE_URL).
- Automatic failover database: Supabase PostgreSQL (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY).
- Binary & snapshot artifact store: Oracle Object Storage S3-compatible bucket (OCI_S3_BUCKET), with bounded in-memory preview continuity before cloud secrets are configured.

Security Model:
- WebAuthn biometric passkeys authenticate sensitive endpoints via HMAC-SHA256 bearer sessions.
- All external AI keys remain server-side only via Settings > Secrets.`,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'vault-multi-ai-routing',
      title: 'Multi-AI Ensemble & Failover Playbook',
      sourceType: 'note',
      tags: ['ai-routing', 'architecture', 'reliability'],
      content: `Kestrel orchestrates multi-provider ensembles across Google Gemini, Anthropic, OpenAI, Groq, DeepSeek, Perplexity, and custom OpenAI-compatible endpoints.

Orchestration Patterns:
- King Mode delegates specialized tasks in parallel, then synthesizes a single authoritative output.
- Debate Mode executes 4-seat structured adversarial review: Lead Architect, Devil's Advocate challenger, Watchdog security auditor, and Consensus Judge.
- Automatic failover chains catch quota exhaustion (429) or key errors and route immediately to configured backup providers.`,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'vault-web-forge-pipeline',
      title: 'Web Forge Quality & Sandbox Standards',
      sourceType: 'forge',
      tags: ['web-forge', 'security', 'accessibility'],
      content: `Web Forge compiles standalone responsive web applications through Architect -> Builder -> Watchdog stages.

Quality Gates:
- Sandbox isolation enforces allow-scripts allow-forms allow-modals without allow-same-origin on live iframes.
- Static audit verifies HTML5 doctype, responsive viewport meta tag, SEO title/description, semantic main landmark, form labels, SVG hygiene, and unsafe eval absence.
- Multi-file ZIP export builds index.html, styles.css, app.js, and README.md cleanly in-memory using RFC 1951 deflate compression.`,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function normalizeDoc(raw: unknown): VaultDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || !item.id.trim()) return null;
  if (typeof item.content !== 'string') return null;

  const tags = Array.isArray(item.tags)
    ? item.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim())
    : [];

  return {
    id: item.id,
    title: typeof item.title === 'string' && item.title.trim() ? item.title : 'Untitled Document',
    sourceType: VALID_SOURCE_TYPES.has(item.sourceType as VaultSourceType)
      ? (item.sourceType as VaultSourceType)
      : 'note',
    sourceRef: typeof item.sourceRef === 'string' ? item.sourceRef : undefined,
    tags,
    content: item.content,
    createdAt:
      typeof item.createdAt === 'string' && item.createdAt
        ? item.createdAt
        : new Date().toISOString(),
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt
        ? item.updatedAt
        : new Date().toISOString(),
  };
}

export function loadVaultDocuments(): VaultDocument[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createStarterVaultDocuments();
  }
  try {
    const raw = window.localStorage.getItem(DOCS_STORAGE_KEY);
    if (!raw) return createStarterVaultDocuments();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return createStarterVaultDocuments();
    const cleaned = parsed.map(normalizeDoc).filter((d): d is VaultDocument => d !== null);
    return cleaned.length > 0 ? cleaned : createStarterVaultDocuments();
  } catch {
    return createStarterVaultDocuments();
  }
}

export function saveVaultDocuments(docs: VaultDocument[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(DOCS_STORAGE_KEY, JSON.stringify(docs));
  } catch {
    // Ignore storage quota overflow cleanly
  }
}

export function loadVaultQaHistory(): VaultQaEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(QA_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as VaultQaEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveVaultQaHistory(entries: VaultQaEntry[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(QA_STORAGE_KEY, JSON.stringify(entries.slice(0, 25)));
  } catch {
    // Ignore quota overflow
  }
}

export function loadCachedEmbeddings(): Record<string, number[]> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(EMB_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number[]>) : {};
  } catch {
    return {};
  }
}

export function saveCachedEmbeddings(map: Record<string, number[]>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    // Bound stored vector cache to keep localStorage lightweight
    const entries = Object.entries(map).slice(-120);
    window.localStorage.setItem(EMB_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore quota overflow
  }
}
