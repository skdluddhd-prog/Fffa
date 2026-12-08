import type {ResearchMission} from './types';

const MISSIONS_STORAGE_KEY = 'kestrel_research_missions_v1';

export const RESEARCH_STARTER_PRESETS: Array<{
  id: string;
  label: string;
  depth: 'standard' | 'deep';
  topic: string;
}> = [
  {
    id: 'ai-infra',
    label: 'Serverless vs Persistent VMs',
    depth: 'deep',
    topic:
      'Compare edge serverless workers (Cloudflare Workers / Vercel Edge) against persistent ARM64 VMs (Oracle Always Free / Fly Machines) for hosting multi-agent AI control planes with PostgreSQL dual-sync.',
  },
  {
    id: 'vector-db',
    label: 'Hybrid RAG Architecture',
    depth: 'standard',
    topic:
      'Evaluate pgvector inside Neon PostgreSQL vs dedicated vector databases (Qdrant / Pinecone) vs local hybrid BM25 + Gemini embeddings for personal 10k-document knowledge bases.',
  },
  {
    id: 'passkey-auth',
    label: 'WebAuthn Passkeys vs OAuth',
    depth: 'standard',
    topic:
      'Analyze WebAuthn Passkeys + HMAC bearer sessions vs third-party OAuth 2.0 for single-owner private SaaS developer workspaces, covering recovery risks and cross-device sync.',
  },
  {
    id: 'bangla-saas',
    label: 'BD SaaS Payment & Pricing (BN)',
    depth: 'deep',
    topic:
      'বাংলাদেশের ডেভেলপার ও SMB SaaS প্রোডাক্টের জন্য bKash/Nagad/SSLCommerz পেমেন্ট গেটওয়ে ইন্টিগ্রেশন, প্রাইসিং টিয়ার এবং গ্লোবাল Stripe বিকল্পগুলোর তুলনামূলক বিশ্লেষণ।',
  },
];

export function createStarterResearchMission(): ResearchMission {
  const now = new Date().toISOString();
  return {
    id: 'mission-starter-architecture',
    title: 'Sample Dossier · Hybrid Edge vs ARM Control Plane',
    topic:
      'Compare edge serverless workers against persistent ARM64 VMs for hosting a private multi-AI control plane with SSE streaming and dual PostgreSQL persistence.',
    depth: 'deep',
    language: 'English',
    includeVaultContext: true,
    plan: {
      missionTitle: 'Edge Serverless vs Persistent ARM64 Control Plane',
      hypothesis:
        'A hybrid topology—edge gateway routing + persistent Node/Express worker for long-lived SSE streams—beats pure serverless on latency consistency and connection limits.',
      angles: [
        {
          id: 'track-1',
          focusTitle: 'SSE Streaming & Connection Limits',
          searchQuery: 'serverless edge worker SSE streaming timeout vs persistent Node Express',
          objective: 'Measure execution duration caps, WebSocket/SSE persistence, and cold-start overhead.',
          verificationCriteria: 'Documented platform wall-clock limits and streaming behavior.',
        },
        {
          id: 'track-2',
          focusTitle: 'Dual-DB Persistence & Failover',
          searchQuery: 'Neon serverless PostgreSQL Supabase connection pooling failover latency',
          objective: 'Compare HTTP serverless SQL drivers vs pooled TCP drivers across regions.',
          verificationCriteria: 'Connection handshake overhead and failover behavior.',
        },
        {
          id: 'track-3',
          focusTitle: 'Zero-Budget Operational Trade-offs',
          searchQuery: 'Oracle Cloud Always Free ARM A1 vs Cloudflare Workers free tier limits',
          objective: 'Surface hidden quotas, bandwidth caps, and maintenance surface area.',
          verificationCriteria: 'Published tier limits and operational reliability notes.',
        },
      ],
    },
    agentFindings: [
      {
        angleId: 'track-1',
        focusTitle: 'SSE Streaming & Connection Limits',
        searchQuery: 'serverless edge worker SSE streaming timeout vs persistent Node Express',
        usedModelLabel: 'Starter Architectural Template',
        ok: true,
        sources: [
          {title: 'MDN Server-Sent Events Reference', uri: 'https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events'},
        ],
        findings: `### Key Findings
- Long-running multi-agent synthesis and 4-seat adversarial debates frequently run 25 to 90 seconds per mission.
- Persistent Node 22 Express instances maintain unbroken HTTP chunked SSE streams without CPU-millisecond starvation between parallel sub-agent awaits.
- Edge reverse proxies excel as stateless keepalive monitors and failover health routers in front of a primary origin.`,
      },
      {
        angleId: 'track-2',
        focusTitle: 'Dual-DB Persistence & Failover',
        searchQuery: 'Neon serverless PostgreSQL Supabase connection pooling failover latency',
        usedModelLabel: 'Starter Architectural Template',
        ok: true,
        sources: [
          {title: 'Neon Serverless Driver Documentation', uri: 'https://neon.tech/docs/serverless/serverless-driver'},
        ],
        findings: `### Key Findings
- Neon's HTTP/WebSocket serverless driver avoids TCP connection exhaustion across bursty cloud deployments.
- Mirroring writes to a Supabase backup cluster ensures read continuity even during regional maintenance windows.`,
      },
      {
        angleId: 'track-3',
        focusTitle: 'Zero-Budget Operational Trade-offs',
        searchQuery: 'Oracle Cloud Always Free ARM A1 vs Cloudflare Workers free tier limits',
        usedModelLabel: 'Starter Architectural Template',
        ok: true,
        sources: [
          {title: 'Cloudflare Workers Limits', uri: 'https://developers.cloudflare.com/workers/platform/limits/'},
        ],
        findings: `### Key Findings
- Dedicated ARM64 compute removes strict per-request CPU budgets, while Cloudflare Workers handle lightweight edge health checks cleanly within free daily request quotas.
- Trade-off: persistent VMs require automated health monitoring and snapshot backups to S3-compatible object storage.`,
      },
    ],
    factCheck: {
      claims: [
        {
          id: 'c-1',
          claim: 'Persistent Express servers sustain 60+ second multi-AI SSE streams without sub-request CPU caps.',
          verdict: 'verified',
          confidenceLabel: 'High',
          rationale: 'Standard Node HTTP keep-alive responses stream chunks as upstream AI tokens arrive without serverless CPU slice cutoffs.',
          sourceTitles: ['MDN Server-Sent Events Reference'],
        },
        {
          id: 'c-2',
          claim: 'Neon serverless driver prevents TCP socket exhaustion in stateless or hybrid runtimes.',
          verdict: 'verified',
          confidenceLabel: 'High',
          rationale: 'Queries execute over stateless HTTPS/WebSocket transport with parameterized SQL bindings.',
          sourceTitles: ['Neon Serverless Driver Documentation'],
        },
        {
          id: 'c-3',
          claim: 'Free-tier cloud VMs never experience idle reclamation or network throttling.',
          verdict: 'contested',
          confidenceLabel: 'High',
          rationale: 'Idle utilization thresholds apply on some free compute tiers, requiring keepalive probes and automated failover.',
          sourceTitles: ['Zero-Budget Operational Trade-offs'],
        },
        {
          id: 'c-4',
          claim: 'Exact p95 cross-region failover latency stays under 250ms under peak concurrent load.',
          verdict: 'needs-evidence',
          confidenceLabel: 'Medium',
          rationale: 'Actual p95 depends on chosen cloud regions between Neon, Supabase, and OCI S3.',
          sourceTitles: ['Dual-DB Persistence & Failover'],
        },
      ],
      contradictions: [
        'Pure serverless minimizes ops overhead for short API calls, but multi-stage SSE AI orchestration favors persistent origin processes.',
      ],
      blindSpots: [
        'Measured real-world cold-failover timing under your specific configured region secrets.',
      ],
    },
    dossierMarkdown: `# Executive Verdict

For multi-stage AI orchestration (Web Forge, Second Brain RAG, and Deep Research War Room), a **hybrid control plane** pairing a persistent Node 22 Express origin with stateless edge health checks and dual PostgreSQL persistence outperforms pure serverless edge functions on stream reliability.

## 1. Core Evidence & Quantitative Findings

- **Unbroken SSE Streaming:** Multi-agent pipelines run 3–5 concurrent LLM calls before streaming synthesis chunks back to the browser. Persistent Node origins avoid per-invocation CPU ceilings during parallel upstream waits.
- **Dual-Sync Persistence:** Parameterized Neon PostgreSQL writes paired with Supabase replication keep task state durable while falling back cleanly if either cluster is unreachable.
- **Immutable Artifact Storage:** S3-compatible object buckets offload heavy HTML snapshots, ZIP bundles, Vault backups, and Research Dossiers cleanly from transactional rows.

## 2. Comparative Trade-offs & Contradictions

- **Ops Maintenance vs. Stream Power:** Persistent VMs require automated health heartbeats and Terraform/cloud-init recovery scripts, whereas edge workers excel specifically as zero-ops monitors routing traffic between primary and backup origins.

## 3. Recommended Action Plan

1. Keep Express + Vite origin dedicated to streaming AI synthesis, WebAuthn verification, and hybrid RAG retrieval.
2. Mirror critical Vault and Research Dossier backups to Object Storage after high-value missions.
3. Run your own deep research topic on the left using live Search Grounding once your API key is active in **Settings > Secrets**.`,
    sources: [
      {title: 'MDN Server-Sent Events Reference', uri: 'https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events'},
      {title: 'Neon Serverless Driver Documentation', uri: 'https://neon.tech/docs/serverless/serverless-driver'},
      {title: 'Cloudflare Workers Limits', uri: 'https://developers.cloudflare.com/workers/platform/limits/'},
    ],
    updatedAt: now,
  };
}

export function createBlankResearchMission(): ResearchMission {
  return {
    id: `mission-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'New Research Mission',
    topic: '',
    depth: 'deep',
    language: 'English',
    includeVaultContext: true,
    plan: null,
    agentFindings: [],
    factCheck: null,
    dossierMarkdown: '',
    sources: [],
    updatedAt: new Date().toISOString(),
  };
}

export function loadResearchMissions(): ResearchMission[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [createStarterResearchMission()];
  }
  try {
    const raw = window.localStorage.getItem(MISSIONS_STORAGE_KEY);
    if (!raw) return [createStarterResearchMission()];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [createStarterResearchMission()];
    }
    return parsed as ResearchMission[];
  } catch {
    return [createStarterResearchMission()];
  }
}

export function saveResearchMissions(missions: ResearchMission[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(MISSIONS_STORAGE_KEY, JSON.stringify(missions.slice(0, 20)));
  } catch {
    // Ignore quota overflow cleanly
  }
}
