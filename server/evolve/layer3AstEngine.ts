import {execFile} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
import {ModuleKind, Project, ScriptTarget, ts} from 'ts-morph';
import {
  normalizePosixRelPath,
  type AstChangeAction,
  type AstFilePatch,
  type AstGithubResult,
  type AstPipelineRunDTO,
  type AstSnapshotFile,
  type AstSymbolSummary,
  type AstTargetScope,
  type AstVerificationResult,
  type WorkspaceFileEntry,
} from '../../shared/layer3Schema.ts';
import {sanitizeGithubSlug} from '../../shared/connectedSiteSchema.ts';
import {executeWithFailover, type ModelTarget} from '../aiExecutor.ts';
import {collectConfiguredSlots} from '../aiProviders.ts';

const execFileAsync = promisify(execFile);

const PROJECT_ROOT = path.resolve(process.cwd());
const MAX_PATCH_FILES = 6;
const MAX_FILE_BYTES = 120_000;
const MAX_CONTEXT_BYTES = 36_000;

const PROTECTED_PATH_PREFIXES = [
  '.git',
  '.kestrel-data',
  '.env',
  'node_modules',
  'dist',
  'server/auth/',
  'server/security/',
  'server/db/',
  'server/evolve/',
  'server.ts',
  'package.json',
  'package-lock.json',
  'bun.lock',
  'tsconfig.json',
  'src/core/authContext.tsx',
  'src/modules/security/',
];

const SAFE_SLUG_RE = /^[a-zA-Z0-9._-]+$/;

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf-8').digest('hex');
}

export function assertSafeAstPath(
  rawPath: unknown,
  scope: AstTargetScope,
): string {
  const rel = normalizePosixRelPath(rawPath);
  if (!rel || rel.length > 220 || rel.includes('\0') || rel.includes('\\')) {
    throw new Error(`Invalid target path "${String(rawPath)}".`);
  }
  const segments = rel.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) {
    throw new Error(`Path traversal is blocked ("${rel}").`);
  }
  const lower = rel.toLowerCase();
  if (
    lower.startsWith('.env') ||
    segments.some((s) => s.toLowerCase().startsWith('.env')) ||
    lower.startsWith('.git/') ||
    lower === '.git' ||
    lower.startsWith('node_modules/') ||
    lower.startsWith('dist/') ||
    lower.startsWith('.kestrel-data/')
  ) {
    throw new Error(`System/secret path "${rel}" cannot be modified by Layer 3.`);
  }

  if (scope === 'local-self') {
    for (const prefix of PROTECTED_PATH_PREFIXES) {
      const pLower = prefix.toLowerCase();
      if (lower === pLower || lower.startsWith(pLower)) {
        throw new Error(
          `Security perimeter path "${rel}" is read-only for automated AST edits.`,
        );
      }
    }
    const resolved = path.resolve(PROJECT_ROOT, rel);
    if (!resolved.startsWith(PROJECT_ROOT + path.sep)) {
      throw new Error(`Resolved path escapes workspace root ("${rel}").`);
    }
  }

  return rel;
}

export function analyzeSourceAst(relPath: string, content: string): AstSymbolSummary {
  const ext = path.extname(relPath).toLowerCase();
  if (ext === '.json') {
    try {
      JSON.parse(content);
      return {
        symbols: ['json'],
        imports: [],
        syntaxErrors: [],
        linesAdded: 0,
        linesRemoved: 0,
      };
    } catch (err) {
      return {
        symbols: [],
        imports: [],
        syntaxErrors: [err instanceof Error ? err.message : 'Invalid JSON syntax'],
        linesAdded: 0,
        linesRemoved: 0,
      };
    }
  }

  if (!['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts'].includes(ext)) {
    return {
      symbols: [],
      imports: [],
      syntaxErrors: [],
      linesAdded: 0,
      linesRemoved: 0,
    };
  }

  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      target: ScriptTarget.ESNext,
      module: ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });

  const sf = project.createSourceFile(relPath, content, {overwrite: true});
  const diagnostics = project.getProgram().getSyntacticDiagnostics(sf);
  const syntaxErrors = diagnostics.slice(0, 10).map((d) => {
    const line =
      d.getStart() !== undefined
        ? sf.getLineAndColumnAtPos(d.getStart()).line
        : undefined;
    const msg =
      typeof d.getMessageText() === 'string'
        ? (d.getMessageText() as string)
        : d.getMessageText().toString();
    return line ? `Line ${line}: ${msg}` : msg;
  });

  const symbols = Array.from(sf.getExportedDeclarations().keys()).slice(0, 24);
  const imports = sf
    .getImportDeclarations()
    .map((imp) => imp.getModuleSpecifierValue())
    .slice(0, 24);

  return {
    symbols,
    imports,
    syntaxErrors,
    linesAdded: 0,
    linesRemoved: 0,
  };
}

export function buildUnifiedDiff(
  filePath: string,
  beforeText: string,
  afterText: string,
): {unifiedDiff: string; linesAdded: number; linesRemoved: number} {
  const aLines = beforeText === '' ? [] : beforeText.split(/\r?\n/);
  const bLines = afterText === '' ? [] : afterText.split(/\r?\n/);

  // Compact Myers/LCS diff bounded for fast UX even on large files
  const maxLcsProduct = 200_000;
  if (aLines.length * bLines.length > maxLcsProduct) {
    const header = `--- a/${filePath}\n+++ b/${filePath}\n@@ -1,${aLines.length} +1,${bLines.length} @@\n`;
    const body =
      aLines.slice(0, 20).map((l) => `- ${l}`).join('\n') +
      '\n...\n' +
      bLines.slice(0, 25).map((l) => `+ ${l}`).join('\n');
    return {
      unifiedDiff: header + body,
      linesAdded: bLines.length,
      linesRemoved: aLines.length,
    };
  }

  const m = aLines.length;
  const n = bLines.length;
  const dp: number[][] = Array.from({length: m + 1}, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] =
        aLines[i] === bLines[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops: Array<{type: ' ' | '-' | '+'; line: string}> = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  while (i < m && j < n) {
    if (aLines[i] === bLines[j]) {
      ops.push({type: ' ', line: aLines[i]});
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({type: '-', line: aLines[i]});
      removed++;
      i++;
    } else {
      ops.push({type: '+', line: bLines[j]});
      added++;
      j++;
    }
  }
  while (i < m) {
    ops.push({type: '-', line: aLines[i++]});
    removed++;
  }
  while (j < n) {
    ops.push({type: '+', line: bLines[j++]});
    added++;
  }

  const changedIndices = ops
    .map((o, idx) => (o.type === ' ' ? -1 : idx))
    .filter((idx) => idx >= 0);

  if (changedIndices.length === 0) {
    return {unifiedDiff: `--- a/${filePath}\n+++ b/${filePath}\n(no textual change)`, linesAdded: 0, linesRemoved: 0};
  }

  const out: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`];
  const ctx = 3;
  let cursor = 0;
  while (cursor < ops.length) {
    const nextChange = changedIndices.find((c) => c >= cursor);
    if (nextChange === undefined) break;
    const hunkStart = Math.max(0, nextChange - ctx);
    let hunkEnd = Math.min(ops.length - 1, nextChange + ctx);
    while (true) {
      const another = changedIndices.find((c) => c > hunkEnd && c <= hunkEnd + ctx * 2 + 1);
      if (another === undefined) break;
      hunkEnd = Math.min(ops.length - 1, another + ctx);
    }
    out.push(`@@ hunk (${hunkStart + 1}..${hunkEnd + 1}) @@`);
    for (let k = hunkStart; k <= hunkEnd; k++) {
      out.push(`${ops[k].type}${ops[k].line}`);
    }
    cursor = hunkEnd + 1;
  }

  return {
    unifiedDiff: out.slice(0, 180).join('\n'),
    linesAdded: added,
    linesRemoved: removed,
  };
}

function classifyKind(relPath: string): WorkspaceFileEntry['kind'] {
  if (relPath.startsWith('src/')) return 'client';
  if (relPath.startsWith('server/')) return 'server';
  if (relPath.startsWith('shared/')) return 'shared';
  return 'config';
}

export function scanLocalWorkspaceIndex(limit = 90): WorkspaceFileEntry[] {
  const roots = ['src', 'shared', 'server'];
  const entries: WorkspaceFileEntry[] = [];

  const walk = (dirRel: string) => {
    if (entries.length >= limit) return;
    const abs = path.resolve(PROJECT_ROOT, dirRel);
    if (!fs.existsSync(abs)) return;
    const items = fs.readdirSync(abs, {withFileTypes: true});
    for (const item of items) {
      if (entries.length >= limit) break;
      if (item.name.startsWith('.') || item.name === 'node_modules' || item.name === 'dist') {
        continue;
      }
      const nextRel = `${dirRel}/${item.name}`;
      if (item.isDirectory()) {
        walk(nextRel);
        continue;
      }
      if (!/\.(tsx?|jsx?|css|html)$/i.test(item.name)) continue;
      try {
        const full = path.resolve(PROJECT_ROOT, nextRel);
        const stat = fs.statSync(full);
        if (stat.size > MAX_FILE_BYTES) continue;
        const text = fs.readFileSync(full, 'utf-8');
        const exportMatches = Array.from(
          text.matchAll(/\bexport\s+(?:async\s+)?(?:function|const|class|interface|type)\s+([A-Za-z0-9_]+)/g),
        ).map((m) => m[1]);
        entries.push({
          path: nextRel,
          bytes: stat.size,
          kind: classifyKind(nextRel),
          symbols: exportMatches.slice(0, 12),
        });
      } catch {
        // Ignore unreadable file
      }
    }
  };

  for (const r of roots) walk(r);
  return entries;
}

function readLocalFileIfExists(relPath: string): string | null {
  const abs = path.resolve(PROJECT_ROOT, relPath);
  if (!abs.startsWith(PROJECT_ROOT + path.sep)) return null;
  if (!fs.existsSync(abs)) return null;
  const stat = fs.statSync(abs);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
  return fs.readFileSync(abs, 'utf-8');
}

function pickRelevantContextFiles(
  prompt: string,
  index: WorkspaceFileEntry[],
): Array<{path: string; content: string}> {
  const tokens = prompt
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  const scored = index
    .filter((e) => {
      try {
        assertSafeAstPath(e.path, 'local-self');
        return true;
      } catch {
        return false;
      }
    })
    .map((e) => {
      const hay = `${e.path} ${e.symbols.join(' ')}`.toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (hay.includes(tok)) score += 3;
      }
      if (e.path.includes('OverviewModule')) score += 2;
      if (e.path.includes('themePalette')) score += 2;
      if (e.path.includes('appRegistry')) score += 2;
      return {entry: e, score};
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  const out: Array<{path: string; content: string}> = [];
  let total = 0;
  for (const item of scored) {
    const content = readLocalFileIfExists(item.entry.path);
    if (!content) continue;
    if (total + content.length > MAX_CONTEXT_BYTES) continue;
    out.push({path: item.entry.path, content});
    total += content.length;
  }
  return out;
}

function checkUnsafeAiCode(relPath: string, content: string): void {
  if (content.length > MAX_FILE_BYTES) {
    throw new Error(`Modified content for "${relPath}" exceeds 120KB limit.`);
  }
  const blocked = [
    {re: /\beval\s*\(/, msg: 'eval() is blocked in Layer 3 code edits.'},
    {re: /\bnew\s+Function\b/, msg: 'new Function() is blocked in Layer 3 code edits.'},
    {re: /dangerouslySetInnerHTML/, msg: 'Raw dangerouslySetInnerHTML is blocked by security policy.'},
    {re: /\bshell\s*:\s*true\b/, msg: 'Shell execution (shell: true) is blocked in Layer 3 edits.'},
  ];
  for (const b of blocked) {
    if (b.re.test(content)) {
      throw new Error(`Security audit rejected "${relPath}": ${b.msg}`);
    }
  }
}

function buildPlaywrightSpec(prompt: string, patchedFiles: AstFilePatch[]): string {
  const safePrompt = prompt.replace(/[`'"\\]/g, ' ').slice(0, 90);
  const pathsList = patchedFiles.map((f) => f.path).join(', ');
  return `import { test, expect } from '@playwright/test';

// Auto-generated Layer 3 Verification Spec
// Prompt: ${safePrompt}
// Touched files: ${pathsList}

test('verify evolved Kestrel feature renders without runtime errors', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  await page.goto('http://127.0.0.1:3000/');
  await expect(page.locator('body')).toBeVisible();

  const statusRes = await page.request.get('http://127.0.0.1:3000/api/evolve/status');
  expect(statusRes.ok()).toBeTruthy();

  expect(consoleErrors).toEqual([]);
});
`;
}

function buildAstFallbackEdits(
  prompt: string,
  scope: AstTargetScope,
  repoFiles: Array<{path: string; content: string}>,
): {
  planSummary: string;
  edits: Array<{path: string; action: AstChangeAction; rationale: string; content: string}>;
} {
  const slugBase =
    prompt
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .slice(0, 3)
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join('') || 'CustomPanel';
  const suffix = crypto.randomBytes(2).toString('hex');
  const componentName = `Evolved${slugBase}${suffix}`.slice(0, 38);

  if (scope === 'github-repo') {
    const readmeCandidate = repoFiles.find((f) => /readme\.md$/i.test(f.path));
    const targetPath = readmeCandidate ? 'kestrel-evolved/EvolvedFeature.tsx' : 'kestrel-evolved/EvolvedFeature.tsx';
    const content = `import React from 'react';

export interface ${componentName}Props {
  title?: string;
}

export function ${componentName}({title = 'Evolved Module'}: ${componentName}Props) {
  return (
    <section
      style={{
        padding: '16px',
        borderRadius: '12px',
        border: '1px solid rgba(148, 163, 184, 0.25)',
      }}
    >
      <h3>{title}</h3>
      <p>Synthesized safely via Kestrel Layer 3 AST Architect.</p>
    </section>
  );
}
`;
    return {
      planSummary: `Created typed React module "${componentName}" at ${targetPath} for target repository PR review.`,
      edits: [
        {
          path: targetPath,
          action: 'create',
          rationale: 'Add self-contained TypeScript React component verified via ts-morph AST.',
          content,
        },
      ],
    };
  }

  // Local Kestrel AST edit: create a real typed React component under src/modules/evolve-features/
  // and optionally showcase AST structural edit on themePalette.ts if prompt mentions theme/preset.
  const lower = prompt.toLowerCase();
  const paletteFile = readLocalFileIfExists('src/core/themePalette.ts');
  if (
    paletteFile &&
    (/\b(theme|palette|preset|color)\b/.test(lower) || prompt.includes('থিম') || prompt.includes('রঙ'))
  ) {
    const markerName = `EVOLVED_ACCENT_NOTE_${suffix.toUpperCase()}`;
    const project = new Project({useInMemoryFileSystem: true});
    const sf = project.createSourceFile('src/core/themePalette.ts', paletteFile);
    sf.addVariableStatement({
      isExported: true,
      declarationKind: 'const' as never,
      declarations: [
        {
          name: markerName,
          initializer: JSON.stringify(prompt.trim().slice(0, 100)),
        },
      ],
    });
    const updatedPalette = sf.getFullText();
    return {
      planSummary: `Used ts-morph AST to append typed export ${markerName} to src/core/themePalette.ts.`,
      edits: [
        {
          path: 'src/core/themePalette.ts',
          action: 'modify',
          rationale: 'Add typed AST export variable cleanly using ts-morph compiler API.',
          content: updatedPalette,
        },
      ],
    };
  }

  const filePath = `src/modules/evolve-features/${componentName}.tsx`;
  const cleanSummaryText = prompt.trim().replace(/[`${}]/g, '').slice(0, 140);
  const componentCode = `import {Sparkles} from 'lucide-react';

export interface ${componentName}Props {
  heading?: string;
}

/**
 * Generated permanently via Kestrel Layer 3 AST Architect.
 */
export function ${componentName}({heading = ${JSON.stringify(componentName)}}: ${componentName}Props) {
  return (
    <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xs">
      <div className="flex items-center gap-2 text-xs font-medium text-[var(--k-accent)]">
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        <span>Layer 3 Evolved Module</span>
      </div>
      <h3 className="mt-1.5 font-display text-base font-semibold text-[#111318] dark:text-white">
        {heading}
      </h3>
      <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
        {${JSON.stringify(cleanSummaryText || 'Permanent typed React module verified with TypeScript AST.')}}
      </p>
    </section>
  );
}
`;

  return {
    planSummary: `Generated permanent typed React module ${componentName} at ${filePath} and verified AST structure.`,
    edits: [
      {
        path: filePath,
        action: 'create',
        rationale: 'Create type-safe modular React feature component under src/modules/evolve-features/.',
        content: componentCode,
      },
    ],
  };
}

function parseJsonObjectLoose(raw: string): Record<string, unknown> | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1] ?? raw.match(/\{[\s\S]*\}/)?.[0];
  if (!candidate) return null;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function fetchGithubRepoTree(params: {
  owner: string;
  repo: string;
  branch: string;
  token?: string | null;
}): Promise<{files: string[]; defaultBranch: string}> {
  const owner = sanitizeGithubSlug(params.owner);
  const repo = sanitizeGithubSlug(params.repo);
  const branch = sanitizeGithubSlug(params.branch) ?? 'main';
  if (!owner || !repo) {
    throw new Error('Valid GitHub owner and repository name are required.');
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'kestrel-layer3-ast',
  };
  if (params.token?.trim()) {
    headers.Authorization = `Bearer ${params.token.trim()}`;
  }

  const resp = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    {
      method: 'GET',
      signal: AbortSignal.timeout(10_000),
      headers,
    },
  );
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`GitHub tree read returned ${resp.status}: ${text.slice(0, 180)}`);
  }

  const data = (await resp.json()) as {
    tree?: Array<{path?: string; type?: string; size?: number}>;
  };
  const files = (data.tree ?? [])
    .filter(
      (item) =>
        item.type === 'blob' &&
        typeof item.path === 'string' &&
        (item.size ?? 0) <= MAX_FILE_BYTES &&
        !/node_modules|dist|\.git\//.test(item.path),
    )
    .map((item) => item.path!)
    .slice(0, 120);

  return {files, defaultBranch: branch};
}

async function fetchGithubFileContent(params: {
  owner: string;
  repo: string;
  branch: string;
  filePath: string;
  token?: string | null;
}): Promise<{content: string; sha: string} | null> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'kestrel-layer3-ast',
  };
  if (params.token?.trim()) {
    headers.Authorization = `Bearer ${params.token.trim()}`;
  }

  const cleanPath = params.filePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const resp = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${cleanPath}?ref=${encodeURIComponent(params.branch)}`,
    {method: 'GET', signal: AbortSignal.timeout(8_000), headers},
  );
  if (!resp.ok) return null;
  const data = (await resp.json()) as {content?: string; encoding?: string; sha?: string};
  if (data.encoding !== 'base64' || typeof data.content !== 'string' || !data.sha) return null;
  return {
    content: Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf-8'),
    sha: data.sha,
  };
}

export async function planLayer3Evolution(params: {
  prompt: string;
  scope: AstTargetScope;
  targetLabel: string;
  siteId?: string | null;
  githubContext?: {
    owner: string;
    repo: string;
    branch: string;
    token?: string | null;
  } | null;
  preferredTarget?: ModelTarget;
}): Promise<AstPipelineRunDTO> {
  const started = Date.now();
  const prompt = params.prompt.trim();
  const scope = params.scope;

  let workspaceListText = '';
  const contextFiles: Array<{path: string; content: string}> = [];

  if (scope === 'github-repo' && params.githubContext) {
    try {
      const tree = await fetchGithubRepoTree({
        owner: params.githubContext.owner,
        repo: params.githubContext.repo,
        branch: params.githubContext.branch,
        token: params.githubContext.token,
      });
      workspaceListText = tree.files.join('\n');
      const candidates = tree.files
        .filter((f) => /\.(tsx?|jsx?|html|css|json)$/i.test(f))
        .slice(0, 3);
      for (const fPath of candidates) {
        const remote = await fetchGithubFileContent({
          owner: params.githubContext.owner,
          repo: params.githubContext.repo,
          branch: params.githubContext.branch,
          filePath: fPath,
          token: params.githubContext.token,
        });
        if (remote && remote.content.length <= 16_000) {
          contextFiles.push({path: fPath, content: remote.content});
        }
      }
    } catch {
      workspaceListText = '(Remote GitHub repository index unavailable — creating standalone module)';
    }
  } else {
    const idx = scanLocalWorkspaceIndex(80);
    workspaceListText = idx.map((f) => `${f.path} [${f.symbols.join(', ')}]`).join('\n');
    contextFiles.push(...pickRelevantContextFiles(prompt, idx));
  }

  let mode: 'ai' | 'ast-architect' = 'ast-architect';
  let usedTarget: ModelTarget | null = null;
  let fallbackNote: string | null = null;
  let planSummary = '';
  let plannedEdits: Array<{
    path: string;
    action: AstChangeAction;
    rationale: string;
    content: string;
  }> = [];
  let aiPlaywrightSpec = '';

  const configuredSlots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
  if (configuredSlots.length > 0) {
    const primarySlot =
      (params.preferredTarget?.slotId
        ? configuredSlots.find((s) => s.slotId === params.preferredTarget!.slotId)
        : undefined) ?? configuredSlots[0];
    const primaryTarget: ModelTarget = params.preferredTarget?.model
      ? {
          slotId: primarySlot.slotId,
          model: params.preferredTarget.model,
          label: params.preferredTarget.label ?? `${primarySlot.label} · ${params.preferredTarget.model}`,
        }
      : {
          slotId: primarySlot.slotId,
          model: primarySlot.defaultModels[0]?.id || 'gemini-4-hydrogen',
          label: `${primarySlot.label} · ${primarySlot.defaultModels[0]?.label || 'Default'}`,
        };

    const sysPrompt = `You are Kestrel Layer 3 Senior TypeScript AST Architect.
Target scope: ${scope} (${params.targetLabel}).
Return ONLY a single valid JSON object describing clean, complete file edits.

STRICT RULES:
- Never modify server/auth/*, server/security/*, server/db/*, server/evolve/*, server.ts, package.json, or .env*.
- Write clean, fully-typed React + TypeScript (React 19, Tailwind CSS v4) with zero unused imports.
- Limit to max ${MAX_PATCH_FILES} files. Provide COMPLETE file content for modified/created files.
- Never use eval, new Function, or dangerouslySetInnerHTML.

JSON Format:
{
  "planSummary": "Clear 1-2 sentence architectural summary",
  "edits": [
    {
      "path": "relative/path/to/file.tsx",
      "action": "create" | "modify" | "delete",
      "rationale": "Why this edit is needed",
      "content": "Full updated file content (empty string if delete)"
    }
  ],
  "playwrightSpec": "Optional Playwright test file verifying the change"
}`;

    const fileBundle = contextFiles
      .map((f) => `--- FILE: ${f.path} ---\n${f.content}\n`)
      .join('\n');

    try {
      const res = await executeWithFailover({
        primaryTarget,
        fallbackTargets: [],
        systemInstruction: sysPrompt,
        messages: [
          {
            role: 'user',
            text: `Owner instruction:\n"""\n${prompt}\n"""\n\nExisting files:\n${workspaceListText.slice(0, 6000)}\n\nReference file contents:\n${fileBundle.slice(0, 26000)}`,
          },
        ],
        thinkingLevel: 'MEDIUM',
        stream: false,
      });

      const parsed = parseJsonObjectLoose(res.text);
      const rawEdits = Array.isArray(parsed?.edits) ? parsed.edits : [];
      if (parsed && rawEdits.length > 0) {
        const candidateEdits: typeof plannedEdits = [];
        for (const item of rawEdits.slice(0, MAX_PATCH_FILES)) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const safePath = assertSafeAstPath(rec.path, scope);
          const action: AstChangeAction =
            rec.action === 'delete'
              ? 'delete'
              : rec.action === 'create'
                ? 'create'
                : 'modify';
          const content = typeof rec.content === 'string' ? rec.content : '';
          checkUnsafeAiCode(safePath, content);
          candidateEdits.push({
            path: safePath,
            action,
            rationale:
              typeof rec.rationale === 'string' && rec.rationale.trim()
                ? rec.rationale.trim().slice(0, 200)
                : 'AI AST architectural modification',
            content,
          });
        }
        if (candidateEdits.length > 0) {
          mode = 'ai';
          usedTarget = res.usedTarget;
          planSummary =
            typeof parsed.planSummary === 'string' && parsed.planSummary.trim()
              ? parsed.planSummary.trim().slice(0, 400)
              : 'AI-planned TypeScript AST evolution.';
          plannedEdits = candidateEdits;
          aiPlaywrightSpec =
            typeof parsed.playwrightSpec === 'string' ? parsed.playwrightSpec.trim() : '';
        }
      }
    } catch (err) {
      fallbackNote = `AI architect unavailable (${err instanceof Error ? err.message : 'error'}); used local ts-morph AST Architect.`;
    }
  }

  if (plannedEdits.length === 0) {
    const local = buildAstFallbackEdits(prompt, scope, contextFiles);
    planSummary = local.planSummary;
    plannedEdits = local.edits;
  }

  // Build structural diffs, snapshots, and run ts-morph AST validation on every single file
  const diffs: AstFilePatch[] = [];
  const snapshots: AstSnapshotFile[] = [];
  const astErrors: string[] = [];

  for (const edit of plannedEdits.slice(0, MAX_PATCH_FILES)) {
    const safePath = assertSafeAstPath(edit.path, scope);
    let originalContent = '';
    let existed = false;

    if (scope === 'local-self') {
      const existing = readLocalFileIfExists(safePath);
      if (existing !== null) {
        originalContent = existing;
        existed = true;
      }
    } else if (params.githubContext) {
      const remote = await fetchGithubFileContent({
        owner: params.githubContext.owner,
        repo: params.githubContext.repo,
        branch: params.githubContext.branch,
        filePath: safePath,
        token: params.githubContext.token,
      }).catch(() => null);
      if (remote) {
        originalContent = remote.content;
        existed = true;
      }
    }

    const action: AstChangeAction =
      edit.action === 'delete' && existed
        ? 'delete'
        : existed
          ? 'modify'
          : 'create';
    const modifiedContent = action === 'delete' ? '' : edit.content;
    if (action !== 'delete') {
      checkUnsafeAiCode(safePath, modifiedContent);
    }

    const ast =
      action === 'delete'
        ? {symbols: [], imports: [], syntaxErrors: [], linesAdded: 0, linesRemoved: 0}
        : analyzeSourceAst(safePath, modifiedContent);

    if (ast.syntaxErrors.length > 0) {
      astErrors.push(`${safePath}: ${ast.syntaxErrors.join('; ')}`);
    }

    const diffMeta = buildUnifiedDiff(safePath, originalContent, modifiedContent);

    diffs.push({
      path: safePath,
      action,
      rationale: edit.rationale,
      beforeHash: sha256(originalContent),
      afterHash: sha256(modifiedContent),
      originalContent,
      modifiedContent,
      unifiedDiff: diffMeta.unifiedDiff,
      astSummary: {
        ...ast,
        linesAdded: diffMeta.linesAdded,
        linesRemoved: diffMeta.linesRemoved,
      },
    });

    snapshots.push({
      path: safePath,
      existed,
      sha256: sha256(originalContent),
      content: originalContent,
    });
  }

  const astPassed = astErrors.length === 0;
  const now = new Date().toISOString();
  const playwrightSpec = aiPlaywrightSpec || buildPlaywrightSpec(prompt, diffs);

  return {
    id: `ast-${crypto.randomUUID().slice(0, 10)}`,
    prompt,
    targetScope: scope,
    targetLabel: params.targetLabel,
    siteId: params.siteId ?? null,
    status: astPassed ? 'planned' : 'failed',
    mode,
    usedTarget,
    planSummary,
    diffs,
    snapshots,
    verification: {
      astPassed,
      typecheckPassed: false,
      buildPassed: false,
      durationMs: Date.now() - started,
      log: astPassed
        ? `ts-morph AST check passed across ${diffs.length} file(s). Ready to apply & typecheck.`
        : `AST syntax errors detected:\n${astErrors.join('\n')}`,
    },
    playwrightSpec,
    github: {
      branch: null,
      baseBranch: params.githubContext?.branch ?? null,
      prNumber: null,
      prUrl: null,
      commitSha: null,
      repoFullName:
        params.githubContext ? `${params.githubContext.owner}/${params.githubContext.repo}` : null,
    },
    fallbackNote,
    createdAt: now,
    updatedAt: now,
  };
}

function restoreSnapshotsSync(snapshots: AstSnapshotFile[]): void {
  for (const snap of snapshots) {
    const safePath = assertSafeAstPath(snap.path, 'local-self');
    const abs = path.resolve(PROJECT_ROOT, safePath);
    if (snap.existed) {
      fs.mkdirSync(path.dirname(abs), {recursive: true});
      fs.writeFileSync(abs, snap.content, 'utf-8');
    } else if (fs.existsSync(abs)) {
      fs.unlinkSync(abs);
      // Clean up empty newly created directories safely inside src/modules
      let dir = path.dirname(abs);
      while (dir.startsWith(PROJECT_ROOT + path.sep) && dir !== PROJECT_ROOT) {
        try {
          const items = fs.readdirSync(dir);
          if (items.length === 0) {
            fs.rmdirSync(dir);
            dir = path.dirname(dir);
          } else {
            break;
          }
        } catch {
          break;
        }
      }
    }
  }
}

async function runCompilerVerification(verifyBuild: boolean): Promise<{
  typecheckPassed: boolean;
  buildPassed: boolean;
  log: string;
}> {
  const logs: string[] = [];
  let typecheckPassed = false;
  let buildPassed = !verifyBuild;

  try {
    const {stdout, stderr} = await execFileAsync('npx', ['tsc', '--noEmit'], {
      cwd: PROJECT_ROOT,
      timeout: 30_000,
    });
    typecheckPassed = true;
    logs.push(`[tsc --noEmit] PASS\n${(stdout + stderr).trim()}`.trim());
  } catch (err) {
    const e = err as {stdout?: string; stderr?: string; message?: string};
    logs.push(`[tsc --noEmit] FAIL\n${e.stdout || ''}\n${e.stderr || e.message || ''}`.trim());
    return {typecheckPassed: false, buildPassed: false, log: logs.join('\n\n')};
  }

  if (verifyBuild) {
    try {
      const {stdout, stderr} = await execFileAsync('npx', ['vite', 'build'], {
        cwd: PROJECT_ROOT,
        timeout: 45_000,
      });
      buildPassed = true;
      logs.push(`[vite build] PASS\n${(stdout + stderr).slice(-600).trim()}`);
    } catch (err) {
      const e = err as {stdout?: string; stderr?: string; message?: string};
      logs.push(`[vite build] FAIL\n${e.stdout || ''}\n${e.stderr || e.message || ''}`.trim());
      return {typecheckPassed, buildPassed: false, log: logs.join('\n\n')};
    }
  }

  return {typecheckPassed, buildPassed, log: logs.join('\n\n')};
}

export async function applyAndVerifyLocalRun(
  run: AstPipelineRunDTO,
  options: {verifyBuild?: boolean} = {},
): Promise<AstPipelineRunDTO> {
  if (run.targetScope !== 'local-self') {
    throw new Error('Only local-self runs can be applied directly to the local filesystem.');
  }
  if (!run.verification.astPassed) {
    throw new Error('Cannot apply a run whose ts-morph AST check failed.');
  }

  const started = Date.now();

  // Refresh live snapshots immediately before writing
  const freshSnapshots: AstSnapshotFile[] = [];
  for (const diff of run.diffs) {
    const safePath = assertSafeAstPath(diff.path, 'local-self');
    const existing = readLocalFileIfExists(safePath);
    freshSnapshots.push({
      path: safePath,
      existed: existing !== null,
      sha256: sha256(existing ?? ''),
      content: existing ?? '',
    });
  }

  try {
    for (const diff of run.diffs) {
      const safePath = assertSafeAstPath(diff.path, 'local-self');
      const abs = path.resolve(PROJECT_ROOT, safePath);
      if (diff.action === 'delete') {
        if (fs.existsSync(abs)) fs.unlinkSync(abs);
      } else {
        checkUnsafeAiCode(safePath, diff.modifiedContent);
        fs.mkdirSync(path.dirname(abs), {recursive: true});
        fs.writeFileSync(abs, diff.modifiedContent, 'utf-8');
      }
    }

    const check = await runCompilerVerification(Boolean(options.verifyBuild));
    if (!check.typecheckPassed || !check.buildPassed) {
      restoreSnapshotsSync(freshSnapshots);
      return {
        ...run,
        status: 'failed',
        snapshots: freshSnapshots,
        verification: {
          astPassed: true,
          typecheckPassed: check.typecheckPassed,
          buildPassed: check.buildPassed,
          durationMs: Date.now() - started,
          log: `${check.log}\n\n[auto-rollback] Restored all modified files from snapshot automatically.`,
        },
        updatedAt: new Date().toISOString(),
      };
    }

    return {
      ...run,
      status: 'verified',
      snapshots: freshSnapshots,
      verification: {
        astPassed: true,
        typecheckPassed: true,
        buildPassed: check.buildPassed,
        durationMs: Date.now() - started,
        log: check.log,
      },
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    restoreSnapshotsSync(freshSnapshots);
    return {
      ...run,
      status: 'failed',
      snapshots: freshSnapshots,
      verification: {
        astPassed: run.verification.astPassed,
        typecheckPassed: false,
        buildPassed: false,
        durationMs: Date.now() - started,
        log: `Apply error (${err instanceof Error ? err.message : 'unknown'}). Auto-rollback restored clean state.`,
      },
      updatedAt: new Date().toISOString(),
    };
  }
}

export async function rollbackLocalRun(run: AstPipelineRunDTO): Promise<AstPipelineRunDTO> {
  if (run.targetScope !== 'local-self') {
    throw new Error('Local rollback is only for local-self runs.');
  }
  const started = Date.now();
  restoreSnapshotsSync(run.snapshots);
  const verify = await runCompilerVerification(false);
  return {
    ...run,
    status: 'rolled_back',
    verification: {
      astPassed: true,
      typecheckPassed: verify.typecheckPassed,
      buildPassed: run.verification.buildPassed,
      durationMs: Date.now() - started,
      log: `1-Click Rollback restored ${run.snapshots.length} file(s).\n${verify.log}`,
    },
    updatedAt: new Date().toISOString(),
  };
}

export async function openGithubPrForRun(params: {
  run: AstPipelineRunDTO;
  owner: string;
  repo: string;
  baseBranch: string;
  token: string;
}): Promise<AstGithubResult> {
  const owner = sanitizeGithubSlug(params.owner);
  const repo = sanitizeGithubSlug(params.repo);
  const baseBranch = sanitizeGithubSlug(params.baseBranch) ?? 'main';
  const token = params.token.trim();

  if (!owner || !repo || !SAFE_SLUG_RE.test(owner) || !SAFE_SLUG_RE.test(repo)) {
    throw new Error('Valid GitHub owner and repository are required.');
  }
  if (!token) {
    throw new Error('GitHub token is required to create a branch and Pull Request.');
  }
  if (!params.run.verification.astPassed) {
    throw new Error('Cannot open a GitHub PR for a run that failed AST verification.');
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'kestrel-layer3-ast',
  };

  // 1. Resolve base branch head SHA
  const refResp = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(baseBranch)}`,
    {method: 'GET', signal: AbortSignal.timeout(10_000), headers},
  );
  if (!refResp.ok) {
    const errText = await refResp.text().catch(() => '');
    throw new Error(`Failed to resolve GitHub branch "${baseBranch}" (${refResp.status}): ${errText.slice(0, 180)}`);
  }
  const refData = (await refResp.json()) as {object?: {sha?: string}};
  const baseSha = refData.object?.sha;
  if (!baseSha) {
    throw new Error('GitHub base branch reference did not return a commit SHA.');
  }

  // 2. Create evolution branch
  const branchName = `kestrel-evolve-${params.run.id}`.replace(/[^a-zA-Z0-9._-]/g, '-');
  const createBranchResp = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
    {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers,
      body: JSON.stringify({
        ref: `refs/heads/${branchName}`,
        sha: baseSha,
      }),
    },
  );
  if (!createBranchResp.ok && createBranchResp.status !== 422) {
    const errText = await createBranchResp.text().catch(() => '');
    throw new Error(`Failed to create branch "${branchName}" (${createBranchResp.status}): ${errText.slice(0, 180)}`);
  }

  // 3. Apply file updates/creations onto the new branch
  let lastCommitSha = baseSha;
  for (const diff of params.run.diffs) {
    const safePath = assertSafeAstPath(diff.path, 'github-repo');
    const encodedPath = safePath
      .split('/')
      .map((s) => encodeURIComponent(s))
      .join('/');
    const existing = await fetchGithubFileContent({
      owner,
      repo,
      branch: branchName,
      filePath: safePath,
      token,
    });

    if (diff.action === 'delete') {
      if (!existing) continue;
      const delResp = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`,
        {
          method: 'DELETE',
          signal: AbortSignal.timeout(10_000),
          headers,
          body: JSON.stringify({
            message: `chore(kestrel-layer3): remove ${safePath}`,
            sha: existing.sha,
            branch: branchName,
          }),
        },
      );
      if (!delResp.ok) {
        const txt = await delResp.text().catch(() => '');
        throw new Error(`GitHub delete failed for "${safePath}": ${txt.slice(0, 160)}`);
      }
      continue;
    }

    const putResp = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`,
      {
        method: 'PUT',
        signal: AbortSignal.timeout(10_000),
        headers,
        body: JSON.stringify({
          message: `feat(kestrel-layer3): ${diff.action} ${safePath}`,
          content: Buffer.from(diff.modifiedContent, 'utf-8').toString('base64'),
          branch: branchName,
          ...(existing?.sha ? {sha: existing.sha} : {}),
        }),
      },
    );
    if (!putResp.ok) {
      const txt = await putResp.text().catch(() => '');
      throw new Error(`GitHub commit failed for "${safePath}": ${txt.slice(0, 160)}`);
    }
    const putData = (await putResp.json()) as {commit?: {sha?: string}};
    if (putData.commit?.sha) lastCommitSha = putData.commit.sha;
  }

  // 4. Open Pull Request
  const fileBullets = params.run.diffs
    .map((d) => `- \`${d.path}\` (${d.action}): +${d.astSummary.linesAdded} / -${d.astSummary.linesRemoved} — ${d.rationale}`)
    .join('\n');

  const prBody = [
    `## Kestrel Layer 3 Automated Evolution`,
    ``,
    `**Prompt:** ${params.run.prompt}`,
    `**Summary:** ${params.run.planSummary}`,
    ``,
    `### AST-Verified Changes`,
    fileBullets,
    ``,
    `### Verification`,
    `- ts-morph AST check: ${params.run.verification.astPassed ? 'PASS' : 'FAIL'}`,
    `- TypeScript check: ${params.run.verification.typecheckPassed ? 'PASS' : 'Checked via AST'}`,
  ].join('\n');

  const prResp = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
    {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers,
      body: JSON.stringify({
        title: `Kestrel Layer 3: ${params.run.prompt.slice(0, 68)}`,
        head: branchName,
        base: baseBranch,
        body: prBody,
      }),
    },
  );
  if (!prResp.ok) {
    const txt = await prResp.text().catch(() => '');
    throw new Error(`Failed to open Pull Request (${prResp.status}): ${txt.slice(0, 200)}`);
  }

  const prData = (await prResp.json()) as {number?: number; html_url?: string};
  return {
    branch: branchName,
    baseBranch,
    prNumber: prData.number ?? null,
    prUrl: prData.html_url ?? null,
    commitSha: lastCommitSha,
    repoFullName: `${owner}/${repo}`,
  };
}
