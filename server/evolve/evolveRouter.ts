import express from 'express';
import type {Request, Response} from 'express';
import {collectConfiguredSlots} from '../aiProviders.ts';
import {
  extractBearerToken,
  isPasscodeLockActive,
  requireStrictOwnerAuth,
  verifySessionToken,
  type AuthenticatedRequest,
} from '../auth/authSession.ts';
import {dualCountAllCredentials, getDbConfigStatus} from '../db/dualDb.ts';
import {
  commitUiStateUpdate,
  createConnectedSite,
  createSandboxModule,
  decryptSiteGithubTokenSync,
  deleteConnectedSite,
  deleteSandboxModule,
  getAstRunByIdSync,
  getConnectedSitePublicByIdSync,
  getEvolveStoreSummary,
  getOwnerSecuritySync,
  getSandboxModuleByIdSync,
  getUiStateSync,
  listAstRunsSync,
  listConnectedSitesPublicSync,
  listSandboxModulesSync,
  listUiSnapshotsSync,
  resetUiStateToDefault,
  rollbackUiState,
  saveAstRun,
  updateConnectedSite,
  updateSandboxModule,
} from '../db/evolveStore.ts';
import {compileUiPrompt, diffA2uiConfigs, mergeA2uiPatch} from './layer1A2ui.ts';
import {
  auditSandboxCode,
  generateSandboxModuleDraft,
  runInServerSandbox,
} from './layer2Sandbox.ts';
import {
  applyAndVerifyLocalRun,
  openGithubPrForRun,
  planLayer3Evolution,
  rollbackLocalRun,
  scanLocalWorkspaceIndex,
} from './layer3AstEngine.ts';
import {
  buildExternalBridgeScript,
  buildSiteBridgeManifest,
  inspectExternalSite,
} from './siteBridge.ts';
import {assertSafePublicUrl} from '../security/urlGuard.ts';
import {
  sanitizeSandboxExecutionInput,
  sanitizeSandboxInputSchema,
  sanitizeSandboxPinTarget,
  sanitizeSandboxRuntime,
  type SandboxExecutionOutput,
} from '../../shared/layer2Schema.ts';
import {sanitizeTargetScope} from '../../shared/layer3Schema.ts';
import {
  parseGithubRepoInput,
  sanitizeGithubSlug,
  sanitizeSiteConnectionMode,
  sanitizeSiteFramework,
} from '../../shared/connectedSiteSchema.ts';
import type {ModelTarget} from '../aiExecutor.ts';

export const evolveRouter = express.Router();

evolveRouter.get('/status', async (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  const session = token ? verifySessionToken(token) : null;
  const dbStatus = getDbConfigStatus();
  const summary = getEvolveStoreSummary();
  const ownerConfig = getOwnerSecuritySync();
  const passcodeActive = isPasscodeLockActive();
  const passcodeEnvConfigured = Boolean(process.env.OWNER_PASSCODE?.trim());

  let enrolledPasskeys = 0;
  try {
    enrolledPasskeys = await dualCountAllCredentials();
  } catch {
    enrolledPasskeys = 0;
  }

  const ownerLocked = enrolledPasskeys > 0 || passcodeActive;
  const allSlots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
  const vaultSlotCount = allSlots.filter((s) => s.slotId.startsWith('vault-')).length;
  const envSlotCount = allSlots.length - vaultSlotCount;

  const githubConfigured = Boolean(
    process.env.GITHUB_TOKEN?.trim() &&
      process.env.GITHUB_REPO_OWNER?.trim() &&
      process.env.GITHUB_REPO_NAME?.trim(),
  );

  const revealPrivateDetails = Boolean(session) || !ownerLocked;

  res.json({
    phase: 4,
    authenticated: Boolean(session),
    authMethod: session?.authMethod ?? null,
    ownerLocked,
    ownerClaimed: Boolean(ownerConfig?.passcodeHash),
    passcodeEnvConfigured,
    enrolledPasskeys,
    ownerEmail: revealPrivateDetails ? ownerConfig?.ownerEmail ?? '' : '',
    persistence: {
      mode: dbStatus.activeMode,
      neonConfigured: dbStatus.neonConfigured,
      supabaseConfigured: dbStatus.supabaseConfigured,
      sessionSecretPersistent: Boolean(
        process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16,
      ),
    },
    aiProviders: {
      totalActiveSlots: allSlots.length,
      envSlotCount,
      vaultStoredCount: summary.vaultKeyCount,
      vaultDecryptableCount: summary.vaultDecryptableCount,
    },
    layers: {
      layer1: {
        name: 'A2UI Declarative UI & Token Store',
        phaseTarget: 'Phase 2 Active',
        ready: true,
        activeVersion: summary.uiState.version,
        snapshotCount: summary.uiSnapshotCount,
        updatedAt: summary.uiState.updatedAt,
      },
      layer2: {
        name: 'Isolated Logic Sandbox',
        phaseTarget: 'Phase 3 Active',
        ready: true,
        moduleCount: summary.sandboxModuleCount,
        runtimes: ['browser-worker', 'server-sandbox'],
      },
      layer3: {
        name: 'AST Compiler & GitHub PR Pipeline',
        phaseTarget: 'Phase 4 Active',
        ready: true,
        runCount: summary.astRunCount,
        connectedSites: summary.connectedSiteCount,
        githubConfigured,
      },
    },
  });
});

evolveRouter.post('/ping', requireStrictOwnerAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({
    ok: true,
    owner: req.authSession!.username,
    authMethod: req.authSession!.authMethod,
    expiresAt: new Date(req.authSession!.exp).toISOString(),
    timestamp: new Date().toISOString(),
  });
});

// --- Layer 1: Live A2UI Declarative UI Store, Prompt Compiler & Instant Rollback ---

evolveRouter.get('/layer1/state', (_req: Request, res: Response) => {
  const state = getUiStateSync();
  const snapshots = listUiSnapshotsSync(30);
  res.json({
    state,
    snapshots,
  });
});

evolveRouter.patch('/layer1/state', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body ?? {}) as {
    patch?: unknown;
    config?: unknown;
    summary?: string;
  };
  const current = getUiStateSync();
  const inputPatch = body.config ?? body.patch ?? req.body;
  const merged = mergeA2uiPatch(current.config, inputPatch);
  const changes = diffA2uiConfigs(current.config, merged);
  const summary =
    typeof body.summary === 'string' && body.summary.trim()
      ? body.summary.trim().slice(0, 140)
      : changes[0] ?? 'Updated workspace UI tokens';

  const result = await commitUiStateUpdate(
    merged,
    summary,
    req.authSession?.username ?? 'owner',
  );

  res.json({
    ok: true,
    state: result.state,
    snapshot: result.snapshot,
    snapshots: listUiSnapshotsSync(30),
    changes,
  });
});

evolveRouter.post('/layer1/checklist', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body ?? {}) as {widgetId?: string; itemId?: string};
  if (!body.widgetId || !body.itemId) {
    res.status(400).json({error: 'widgetId and itemId are required.'});
    return;
  }

  const current = getUiStateSync();
  const nextWidgets = current.config.slots.overviewWidgets.map((w) => {
    if (w.id !== body.widgetId || !Array.isArray(w.items)) return w;
    return {
      ...w,
      items: w.items.map((item) =>
        item.id === body.itemId ? {...item, done: !item.done} : item,
      ),
    };
  });

  const merged = mergeA2uiPatch(current.config, {
    slots: {overviewWidgets: nextWidgets},
  });
  const result = await commitUiStateUpdate(
    merged,
    'Updated interactive checklist progress',
    req.authSession?.username ?? 'owner',
  );

  res.json({
    ok: true,
    state: result.state,
    snapshots: listUiSnapshotsSync(30),
  });
});

evolveRouter.post('/layer1/evolve-prompt', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body ?? {}) as {
    prompt?: string;
    dryRun?: boolean;
    target?: ModelTarget;
  };
  const prompt = body.prompt?.trim() ?? '';
  if (!prompt || prompt.length < 2) {
    res.status(400).json({error: 'Please enter an instruction describing the UI change.'});
    return;
  }
  if (prompt.length > 1500) {
    res.status(400).json({error: 'Prompt must be 1500 characters or fewer.'});
    return;
  }

  const current = getUiStateSync();
  const compiled = await compileUiPrompt({
    prompt,
    currentConfig: current.config,
    preferredTarget: body.target,
  });

  if (body.dryRun) {
    res.json({
      ok: true,
      dryRun: true,
      mode: compiled.mode,
      usedTarget: compiled.usedTarget,
      summary: compiled.summary,
      changes: compiled.changes,
      previewConfig: compiled.config,
      fallbackNote: compiled.fallbackNote ?? null,
    });
    return;
  }

  const committed = await commitUiStateUpdate(
    compiled.config,
    compiled.summary,
    req.authSession?.username ?? 'owner',
  );

  res.json({
    ok: true,
    dryRun: false,
    mode: compiled.mode,
    usedTarget: compiled.usedTarget,
    summary: compiled.summary,
    changes: compiled.changes,
    fallbackNote: compiled.fallbackNote ?? null,
    state: committed.state,
    snapshot: committed.snapshot,
    snapshots: listUiSnapshotsSync(30),
  });
});

evolveRouter.post('/layer1/rollback', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body ?? {}) as {snapshotId?: string};
  if (!body.snapshotId?.trim()) {
    res.status(400).json({error: 'snapshotId is required for rollback.'});
    return;
  }

  const restored = await rollbackUiState(
    body.snapshotId.trim(),
    req.authSession?.username ?? 'owner',
  );
  if (!restored) {
    res.status(404).json({error: 'Snapshot not found.'});
    return;
  }

  res.json({
    ok: true,
    state: restored.state,
    snapshot: restored.snapshot,
    restoredFromVersion: restored.restoredFromVersion,
    snapshots: listUiSnapshotsSync(30),
  });
});

evolveRouter.post('/layer1/reset', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const result = await resetUiStateToDefault(req.authSession?.username ?? 'owner');
  res.json({
    ok: true,
    state: result.state,
    snapshot: result.snapshot,
    snapshots: listUiSnapshotsSync(30),
  });
});

// --- Layer 2: Zero-Risk Isolated Logic & Micro-App Sandbox ---

evolveRouter.get('/layer2/modules', (_req: Request, res: Response) => {
  res.json({
    modules: listSandboxModulesSync(),
  });
});

evolveRouter.post('/layer2/generate', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body ?? {}) as {
    prompt?: string;
    runtime?: unknown;
    dryRun?: boolean;
    pinTo?: unknown;
    target?: ModelTarget;
  };
  const prompt = body.prompt?.trim() ?? '';
  if (!prompt || prompt.length < 2) {
    res.status(400).json({error: 'Describe the micro-app or tool logic you want to build.'});
    return;
  }
  if (prompt.length > 1500) {
    res.status(400).json({error: 'Prompt must be 1500 characters or fewer.'});
    return;
  }

  const draft = await generateSandboxModuleDraft({
    prompt,
    runtime: sanitizeSandboxRuntime(body.runtime),
    preferredTarget: body.target,
  });

  if (body.dryRun) {
    res.json({
      ok: true,
      dryRun: true,
      draft,
    });
    return;
  }

  const created = await createSandboxModule({
    title: draft.title,
    description: draft.description,
    prompt,
    runtime: draft.runtime,
    code: draft.code,
    inputSchema: draft.inputSchema,
    pinnedTo: sanitizeSandboxPinTarget(body.pinTo ?? 'both'),
    enabled: true,
    lastOutput: draft.verification,
  });

  res.status(201).json({
    ok: true,
    dryRun: false,
    module: created,
    draft,
    modules: listSandboxModulesSync(),
  });
});

evolveRouter.post('/layer2/modules', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body ?? {}) as {
    title?: string;
    description?: string;
    prompt?: string;
    runtime?: unknown;
    code?: string;
    inputSchema?: unknown;
    pinnedTo?: unknown;
    enabled?: boolean;
  };
  const title = body.title?.trim() ?? '';
  const code = body.code?.trim() ?? '';
  if (!title) {
    res.status(400).json({error: 'Module title is required.'});
    return;
  }

  const audit = auditSandboxCode(code);
  if (!audit.ok) {
    res.status(400).json({error: `Sandbox security gate rejected code: ${audit.reason}`});
    return;
  }

  const created = await createSandboxModule({
    title,
    description: body.description,
    prompt: body.prompt?.trim() || title,
    runtime: sanitizeSandboxRuntime(body.runtime),
    code,
    inputSchema: sanitizeSandboxInputSchema(body.inputSchema),
    pinnedTo: sanitizeSandboxPinTarget(body.pinnedTo),
    enabled: body.enabled !== false,
  });

  res.status(201).json({
    ok: true,
    module: created,
    modules: listSandboxModulesSync(),
  });
});

evolveRouter.patch('/layer2/modules/:id', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const existing = getSandboxModuleByIdSync(id);
  if (!existing) {
    res.status(404).json({error: 'Sandbox module not found.'});
    return;
  }

  const body = (req.body ?? {}) as {
    title?: string;
    description?: string;
    runtime?: unknown;
    code?: string;
    inputSchema?: unknown;
    pinnedTo?: unknown;
    enabled?: boolean;
    lastOutput?: SandboxExecutionOutput | null;
  };

  if (typeof body.code === 'string') {
    const audit = auditSandboxCode(body.code);
    if (!audit.ok) {
      res.status(400).json({error: `Sandbox security gate rejected code: ${audit.reason}`});
      return;
    }
  }

  const updated = await updateSandboxModule(id, {
    ...(typeof body.title === 'string' ? {title: body.title} : {}),
    ...(typeof body.description === 'string' ? {description: body.description} : {}),
    ...(body.runtime !== undefined ? {runtime: sanitizeSandboxRuntime(body.runtime)} : {}),
    ...(typeof body.code === 'string' ? {code: body.code} : {}),
    ...(body.inputSchema !== undefined
      ? {inputSchema: sanitizeSandboxInputSchema(body.inputSchema)}
      : {}),
    ...(body.pinnedTo !== undefined ? {pinnedTo: sanitizeSandboxPinTarget(body.pinnedTo)} : {}),
    ...(typeof body.enabled === 'boolean' ? {enabled: body.enabled} : {}),
    ...(body.lastOutput !== undefined ? {lastOutput: body.lastOutput} : {}),
  });

  res.json({
    ok: true,
    module: updated,
    modules: listSandboxModulesSync(),
  });
});

evolveRouter.delete('/layer2/modules/:id', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const removed = await deleteSandboxModule(id);
  if (!removed) {
    res.status(404).json({error: 'Sandbox module not found.'});
    return;
  }
  res.json({
    ok: true,
    modules: listSandboxModulesSync(),
  });
});

evolveRouter.post('/layer2/modules/:id/run', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const mod = getSandboxModuleByIdSync(id);
  if (!mod) {
    res.status(404).json({error: 'Sandbox module not found.'});
    return;
  }
  if (!mod.enabled) {
    res.status(400).json({error: 'This sandbox module is currently paused.'});
    return;
  }

  const safeInput = sanitizeSandboxExecutionInput(req.body?.input, mod.inputSchema);
  const output = await runInServerSandbox(mod.code, safeInput);
  const updated = await updateSandboxModule(id, {lastOutput: output});

  res.json({
    ok: output.ok,
    output,
    module: updated,
    modules: listSandboxModulesSync(),
  });
});

evolveRouter.post('/layer2/run-ad-hoc', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body ?? {}) as {
    code?: string;
    input?: unknown;
  };
  const code = typeof body.code === 'string' ? body.code : '';
  const audit = auditSandboxCode(code);
  if (!audit.ok) {
    res.status(400).json({error: `Sandbox security gate rejected code: ${audit.reason}`});
    return;
  }

  const safeInput = sanitizeSandboxExecutionInput(body.input, []);
  const output = await runInServerSandbox(code, safeInput);
  res.json({
    ok: output.ok,
    output,
  });
});

// --- Layer 3: AST Code Surgeon, Verification & GitHub PR Pipeline ---

evolveRouter.get('/layer3/workspace', requireStrictOwnerAuth, (_req: Request, res: Response) => {
  res.json({
    files: scanLocalWorkspaceIndex(80),
  });
});

evolveRouter.get('/layer3/runs', requireStrictOwnerAuth, (_req: Request, res: Response) => {
  res.json({
    runs: listAstRunsSync(),
  });
});

evolveRouter.post('/layer3/plan', requireStrictOwnerAuth, async (req: AuthenticatedRequest, res: Response) => {
  const body = (req.body ?? {}) as {
    prompt?: string;
    scope?: string;
    siteId?: string;
    target?: ModelTarget;
    dryRun?: boolean;
  };
  const prompt = body.prompt?.trim() ?? '';
  if (prompt.length < 3 || prompt.length > 2000) {
    res.status(400).json({error: 'Prompt must be between 3 and 2000 characters.'});
    return;
  }

  const scope = sanitizeTargetScope(body.scope);
  let targetLabel = 'Kestrel OS (This App)';
  let siteId: string | null = null;
  let githubContext: {
    owner: string;
    repo: string;
    branch: string;
    token?: string | null;
  } | null = null;

  if (scope === 'github-repo') {
    if (typeof body.siteId === 'string' && body.siteId.trim()) {
      const site = getConnectedSitePublicByIdSync(body.siteId.trim());
      if (!site) {
        res.status(404).json({error: 'Connected target website not found.'});
        return;
      }
      if (!site.githubOwner || !site.githubRepo) {
        res.status(400).json({
          error: `Connected site "${site.name}" has no GitHub owner/repo configured.`,
        });
        return;
      }
      siteId = site.id;
      targetLabel = `${site.name} (${site.githubOwner}/${site.githubRepo}@${site.githubBranch})`;
      githubContext = {
        owner: site.githubOwner,
        repo: site.githubRepo,
        branch: site.githubBranch,
        token: decryptSiteGithubTokenSync(site.id) ?? process.env.GITHUB_TOKEN?.trim() ?? null,
      };
    } else {
      const owner = sanitizeGithubSlug(process.env.GITHUB_REPO_OWNER);
      const repo = sanitizeGithubSlug(process.env.GITHUB_REPO_NAME);
      const branch = sanitizeGithubSlug(process.env.GITHUB_REF) ?? 'main';
      if (!owner || !repo) {
        res.status(400).json({
          error:
            'Select a connected GitHub site or configure GITHUB_REPO_OWNER / GITHUB_REPO_NAME first.',
        });
        return;
      }
      targetLabel = `${owner}/${repo}@${branch}`;
      githubContext = {
        owner,
        repo,
        branch,
        token: process.env.GITHUB_TOKEN?.trim() ?? null,
      };
    }
  }

  try {
    const run = await planLayer3Evolution({
      prompt,
      scope,
      targetLabel,
      siteId,
      githubContext,
      preferredTarget: body.target,
    });

    if (body.dryRun) {
      res.json({
        ok: run.verification.astPassed,
        dryRun: true,
        run,
      });
      return;
    }

    await saveAstRun(run);
    res.status(201).json({
      ok: run.verification.astPassed,
      dryRun: false,
      run,
      runs: listAstRunsSync(),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Layer 3 AST planning failed.',
    });
  }
});

evolveRouter.post('/layer3/runs/:id/apply', requireStrictOwnerAuth, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const run = getAstRunByIdSync(id);
  if (!run) {
    res.status(404).json({error: 'Layer 3 evolution run not found.'});
    return;
  }
  const verifyBuild = Boolean((req.body as {verifyBuild?: unknown} | undefined)?.verifyBuild);

  try {
    const updated = await applyAndVerifyLocalRun(run, {verifyBuild});
    await saveAstRun(updated);
    res.json({
      ok: updated.status === 'verified',
      run: updated,
      runs: listAstRunsSync(),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to apply AST run.',
    });
  }
});

evolveRouter.post('/layer3/runs/:id/rollback', requireStrictOwnerAuth, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const run = getAstRunByIdSync(id);
  if (!run) {
    res.status(404).json({error: 'Layer 3 evolution run not found.'});
    return;
  }
  try {
    const updated = await rollbackLocalRun(run);
    await saveAstRun(updated);
    res.json({
      ok: true,
      run: updated,
      runs: listAstRunsSync(),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to rollback AST run.',
    });
  }
});

evolveRouter.post('/layer3/runs/:id/pr', requireStrictOwnerAuth, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const run = getAstRunByIdSync(id);
  if (!run) {
    res.status(404).json({error: 'Layer 3 evolution run not found.'});
    return;
  }

  let owner = sanitizeGithubSlug(process.env.GITHUB_REPO_OWNER);
  let repo = sanitizeGithubSlug(process.env.GITHUB_REPO_NAME);
  let baseBranch = sanitizeGithubSlug(process.env.GITHUB_REF) ?? 'main';
  let token = process.env.GITHUB_TOKEN?.trim() ?? '';

  if (run.siteId) {
    const site = getConnectedSitePublicByIdSync(run.siteId);
    if (site?.githubOwner && site?.githubRepo) {
      owner = site.githubOwner;
      repo = site.githubRepo;
      baseBranch = site.githubBranch || baseBranch;
      const siteToken = decryptSiteGithubTokenSync(site.id);
      if (siteToken) token = siteToken;
    }
  }

  const body = (req.body ?? {}) as {repoSlug?: string; baseBranch?: string};
  if (typeof body.repoSlug === 'string' && body.repoSlug.trim()) {
    const parsed = parseGithubRepoInput(body.repoSlug);
    if (parsed.owner && parsed.repo) {
      owner = parsed.owner;
      repo = parsed.repo;
    }
  }
  if (typeof body.baseBranch === 'string' && sanitizeGithubSlug(body.baseBranch)) {
    baseBranch = sanitizeGithubSlug(body.baseBranch)!;
  }

  if (!owner || !repo || !token) {
    res.status(400).json({
      error:
        'GitHub repository and token are required. Connect a site with GitHub Token or configure GITHUB_TOKEN env secret.',
    });
    return;
  }

  try {
    const github = await openGithubPrForRun({
      run,
      owner,
      repo,
      baseBranch,
      token,
    });
    const updated = {
      ...run,
      status: 'pr_opened' as const,
      github,
      updatedAt: new Date().toISOString(),
    };
    await saveAstRun(updated);
    res.json({
      ok: true,
      github,
      run: updated,
      runs: listAstRunsSync(),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to create GitHub Pull Request.',
    });
  }
});

// --- External Website Federation & Live Evolution Bridge ---

evolveRouter.get('/sites', requireStrictOwnerAuth, (_req: Request, res: Response) => {
  res.json({
    sites: listConnectedSitesPublicSync(),
  });
});

evolveRouter.post('/sites', requireStrictOwnerAuth, async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as {
    name?: string;
    siteUrl?: string;
    framework?: string;
    connectionMode?: string;
    githubRepo?: string;
    githubBranch?: string;
    githubToken?: string;
  };

  const name = body.name?.trim() ?? '';
  const rawUrl = body.siteUrl?.trim() ?? '';
  if (!name || name.length < 2) {
    res.status(400).json({error: 'Website name (at least 2 characters) is required.'});
    return;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = await assertSafePublicUrl(rawUrl);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Enter a valid public https:// website URL.',
    });
    return;
  }

  const gh = parseGithubRepoInput(body.githubRepo);
  const created = await createConnectedSite({
    name,
    siteUrl: parsedUrl.toString(),
    origin: parsedUrl.origin,
    framework: sanitizeSiteFramework(body.framework),
    connectionMode: sanitizeSiteConnectionMode(body.connectionMode),
    githubOwner: gh.owner,
    githubRepo: gh.repo,
    githubBranch: sanitizeGithubSlug(body.githubBranch) ?? 'main',
    githubToken: typeof body.githubToken === 'string' ? body.githubToken.trim() : null,
  });

  res.status(201).json({
    ok: true,
    site: created,
    sites: listConnectedSitesPublicSync(),
  });
});

evolveRouter.patch('/sites/:id', requireStrictOwnerAuth, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const existing = getConnectedSitePublicByIdSync(id);
  if (!existing) {
    res.status(404).json({error: 'Connected website not found.'});
    return;
  }

  const body = (req.body ?? {}) as {
    name?: string;
    framework?: string;
    connectionMode?: string;
    githubRepo?: string;
    githubBranch?: string;
    githubToken?: string;
    pinnedModuleIds?: unknown;
  };

  const gh =
    body.githubRepo !== undefined ? parseGithubRepoInput(body.githubRepo) : undefined;
  const pinnedModuleIds = Array.isArray(body.pinnedModuleIds)
    ? body.pinnedModuleIds.filter((x): x is string => typeof x === 'string')
    : undefined;

  const updated = await updateConnectedSite(id, {
    ...(body.name !== undefined ? {name: body.name} : {}),
    ...(body.framework !== undefined ? {framework: sanitizeSiteFramework(body.framework)} : {}),
    ...(body.connectionMode !== undefined
      ? {connectionMode: sanitizeSiteConnectionMode(body.connectionMode)}
      : {}),
    ...(gh !== undefined ? {githubOwner: gh.owner, githubRepo: gh.repo} : {}),
    ...(body.githubBranch !== undefined
      ? {githubBranch: sanitizeGithubSlug(body.githubBranch) ?? existing.githubBranch}
      : {}),
    ...(body.githubToken !== undefined ? {newGithubToken: body.githubToken} : {}),
    ...(pinnedModuleIds !== undefined ? {pinnedModuleIds} : {}),
  });

  res.json({
    ok: true,
    site: updated,
    sites: listConnectedSitesPublicSync(),
  });
});

evolveRouter.delete('/sites/:id', requireStrictOwnerAuth, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const removed = await deleteConnectedSite(id);
  if (!removed) {
    res.status(404).json({error: 'Connected website not found.'});
    return;
  }
  res.json({
    ok: true,
    sites: listConnectedSitesPublicSync(),
  });
});

evolveRouter.post('/sites/:id/inspect', requireStrictOwnerAuth, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const site = getConnectedSitePublicByIdSync(id);
  if (!site) {
    res.status(404).json({error: 'Connected website not found.'});
    return;
  }
  try {
    const inspection = await inspectExternalSite({
      siteUrl: site.siteUrl,
      verificationToken: site.verificationToken,
    });
    const updated = await updateConnectedSite(id, {
      lastInspected: inspection,
      ...(inspection.hasVerifyMeta
        ? {verified: true, verifiedAt: new Date().toISOString()}
        : {}),
    });
    res.json({
      ok: true,
      inspection,
      site: updated,
      sites: listConnectedSitesPublicSync(),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to inspect external website.',
    });
  }
});

evolveRouter.post('/sites/:id/verify', requireStrictOwnerAuth, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const site = getConnectedSitePublicByIdSync(id);
  if (!site) {
    res.status(404).json({error: 'Connected website not found.'});
    return;
  }
  try {
    const inspection = await inspectExternalSite({
      siteUrl: site.siteUrl,
      verificationToken: site.verificationToken,
    });
    const updated = await updateConnectedSite(id, {
      lastInspected: inspection,
      verified: inspection.hasVerifyMeta,
      verifiedAt: inspection.hasVerifyMeta ? new Date().toISOString() : site.verifiedAt,
    });
    if (!inspection.hasVerifyMeta) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: `Verification tag not found yet on ${site.siteUrl}. Add <meta name="kestrel-owner-verify" content="${site.verificationToken}" /> and click Verify again.`,
        site: updated,
      });
      return;
    }
    res.json({
      ok: true,
      verified: true,
      site: updated,
      sites: listConnectedSitesPublicSync(),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Ownership check failed.',
    });
  }
});

evolveRouter.post('/sites/:id/evolve-ui', requireStrictOwnerAuth, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const site = getConnectedSitePublicByIdSync(id);
  if (!site) {
    res.status(404).json({error: 'Connected website not found.'});
    return;
  }
  const body = (req.body ?? {}) as {prompt?: string; target?: ModelTarget; dryRun?: boolean};
  const prompt = body.prompt?.trim() ?? '';
  if (prompt.length < 2 || prompt.length > 1500) {
    res.status(400).json({error: 'Enter an instruction (2-1500 chars) for the connected website.'});
    return;
  }

  const compiled = await compileUiPrompt({
    prompt,
    currentConfig: site.siteUiConfig,
    preferredTarget: body.target,
  });

  if (body.dryRun) {
    res.json({
      ok: true,
      dryRun: true,
      summary: compiled.summary,
      changes: compiled.changes,
      previewConfig: compiled.config,
    });
    return;
  }

  const updated = await updateConnectedSite(id, {
    siteUiConfig: compiled.config,
  });
  res.json({
    ok: true,
    dryRun: false,
    summary: compiled.summary,
    changes: compiled.changes,
    site: updated,
    sites: listConnectedSitesPublicSync(),
  });
});

// Public Read-Only Bridge Endpoints for Connected Owner Websites (strictly origin-scoped CORS)
evolveRouter.get('/bridge/:siteId/manifest.json', (req: Request, res: Response) => {
  const siteId = typeof req.params.siteId === 'string' ? req.params.siteId.trim() : '';
  const site = getConnectedSitePublicByIdSync(siteId);
  if (!site) {
    res.status(404).json({error: 'Connected site bridge not found.'});
    return;
  }

  const reqOrigin = req.get('origin');
  const hostHeader = req.get('x-forwarded-host') || req.get('host');
  const selfOrigin = hostHeader
    ? `${req.get('x-forwarded-proto') || req.protocol}://${hostHeader}`
    : null;

  if (reqOrigin && (reqOrigin === site.origin || (selfOrigin && reqOrigin === selfOrigin))) {
    res.setHeader('Access-Control-Allow-Origin', reqOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Cache-Control', 'no-store');

  res.json(buildSiteBridgeManifest(site, listSandboxModulesSync()));
});

evolveRouter.get('/bridge/:siteId/sdk.js', (req: Request, res: Response) => {
  const siteId = typeof req.params.siteId === 'string' ? req.params.siteId.trim() : '';
  const site = getConnectedSitePublicByIdSync(siteId);
  if (!site) {
    res.status(404).type('application/javascript').send('// Connected site not found');
    return;
  }

  const hostHeader = req.get('x-forwarded-host') || req.get('host');
  const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
  const kestrelBaseUrl =
    hostHeader && /^[a-zA-Z0-9.:_-]+$/.test(hostHeader)
      ? `${proto === 'http' ? 'http' : 'https'}://${hostHeader}`
      : 'http://127.0.0.1:3000';

  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(buildExternalBridgeScript({siteId: site.id, kestrelBaseUrl}));
});

