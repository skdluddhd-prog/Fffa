import {DEFAULT_A2UI_CONFIG, sanitizeA2uiConfig, type A2uiConfig} from './a2uiSchema.ts';

export type SiteFramework =
  | 'react'
  | 'nextjs'
  | 'static-html'
  | 'wordpress'
  | 'shopify'
  | 'other';

export type SiteConnectionMode = 'live-bridge' | 'github-repo' | 'hybrid';

export interface SiteInspectionSummary {
  title: string;
  description: string;
  themeColor: string | null;
  detectedStack: string[];
  hasVerifyMeta: boolean;
  statusCode: number;
  finalUrl: string;
  checkedAt: string;
}

export interface ConnectedSiteDTO {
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
  githubTokenSet: boolean;
  githubTokenMasked: string | null;
  siteUiConfig: A2uiConfig;
  pinnedModuleIds: string[];
  lastInspected: SiteInspectionSummary | null;
  createdAt: string;
  updatedAt: string;
}

export function sanitizeSiteFramework(val: unknown): SiteFramework {
  const valid: SiteFramework[] = [
    'react',
    'nextjs',
    'static-html',
    'wordpress',
    'shopify',
    'other',
  ];
  return typeof val === 'string' && valid.includes(val as SiteFramework)
    ? (val as SiteFramework)
    : 'other';
}

export function sanitizeSiteConnectionMode(val: unknown): SiteConnectionMode {
  const valid: SiteConnectionMode[] = ['live-bridge', 'github-repo', 'hybrid'];
  return typeof val === 'string' && valid.includes(val as SiteConnectionMode)
    ? (val as SiteConnectionMode)
    : 'hybrid';
}

export function sanitizeGithubSlug(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 100) return null;
  return /^[a-zA-Z0-9._-]+$/.test(trimmed) ? trimmed : null;
}

export function parseGithubRepoInput(raw: unknown): {
  owner: string | null;
  repo: string | null;
} {
  if (typeof raw !== 'string') return {owner: null, repo: null};
  let cleaned = raw.trim();
  if (!cleaned) return {owner: null, repo: null};

  cleaned = cleaned
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) return {owner: null, repo: null};
  const owner = sanitizeGithubSlug(parts[0]);
  const repo = sanitizeGithubSlug(parts[1]);
  if (!owner || !repo) return {owner: null, repo: null};
  return {owner, repo};
}

export function buildDefaultSiteUiConfig(): A2uiConfig {
  return sanitizeA2uiConfig(DEFAULT_A2UI_CONFIG);
}
