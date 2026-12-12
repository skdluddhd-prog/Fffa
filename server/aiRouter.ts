import express from 'express';
import type {Request, Response} from 'express';
import {
  PROVIDER_PRESETS,
  collectConfiguredSlots,
  detectProviderFromKeyPattern,
  formatProviderError,
  isRealSecret,
  resolveAndProbeApiKey,
  validateSafeBaseUrl,
  verifySlot,
  type ProviderKind,
  type ProviderSlotPublic,
} from './aiProviders.ts';
import {
  executeDebateOrchestration,
  executeKingOrchestration,
  executeWithFailover,
  runModelOnce,
  runModelStream,
  type DebateConfigInput,
  type DebateParticipationType,
  type DebateSeatInput,
  type IncomingMessage,
  type ModelTarget,
  type SpecialistTarget,
} from './aiExecutor.ts';
import {getPoolSnapshot, resetPoolCooldowns} from './swarm/keyPool.ts';
import {clearBlackboards, createOrGetBlackboard, getBlackboardSnapshot, listBlackboards} from './swarm/blackboard.ts';
import {OS_TOOL_CATALOG, executeOsTool, sanitizeOsToolName, type WorkspaceToolContext} from './swarm/osTools.ts';
import {executeTogetherSwarm} from './swarm/swarmExecutor.ts';
import {
  createAutonomousMission,
  deleteAutonomousMission,
  getAutonomousMissionsSnapshot,
  markMissionReportsRead,
  runAutonomousMissionNow,
  sanitizeMissionCadence,
  sanitizeMissionCreate,
  updateAutonomousMission,
} from './swarm/autonomousMissions.ts';
import {requireAuthIfEnrolled} from './auth/authSession.ts';
import {
  addVaultProvider,
  buildMemoryPromptBlock,
  clearAiMemories,
  deleteAiMemory,
  deleteVaultProvider,
  extractDeterministicTurnMemories,
  getVaultRecordById,
  listAiMemoriesSync,
  listVaultProvidersPublic,
  updateAiMemory,
  updateVaultProvider,
  upsertAiMemory,
  type AiMemoryCategory,
  type AiMemoryEntry,
  type VaultModelSeed,
  type VaultProviderRecord,
} from './db/evolveStore.ts';
import {decryptSecret} from './security/vaultCrypto.ts';

let cachedVerification: {timestamp: number; results: ProviderSlotPublic[]} | null = null;

export function invalidateProviderVerificationCache(): void {
  cachedVerification = null;
}

function parseCustomModelSeeds(raw: unknown): VaultModelSeed[] {
  let ids: string[] = [];
  if (typeof raw === 'string') {
    ids = raw
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (Array.isArray(raw)) {
    ids = raw
      .filter((x): x is string => typeof x === 'string')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const unique = Array.from(new Set(ids)).slice(0, 12);
  return unique.map((id) => ({
    id: id.slice(0, 120),
    label: id.slice(0, 120),
    description: 'Custom model ID configured in AI Key Vault',
    supportsThinking: false,
    supportsSearch: false,
    supportsImages: true,
  }));
}

function mergeSeedModels(customSeeds: VaultModelSeed[], presetModels: VaultModelSeed[]): VaultModelSeed[] {
  const map = new Map<string, VaultModelSeed>();
  for (const m of customSeeds) {
    map.set(m.id, m);
  }
  for (const m of presetModels) {
    if (!map.has(m.id)) {
      map.set(m.id, m);
    }
  }
  return Array.from(map.values());
}

async function verifyVaultRecordLive(
  rec: VaultProviderRecord,
  plainKey: string,
): Promise<{ok: boolean; statusMessage: string; verification: ProviderSlotPublic}> {
  const preset = PROVIDER_PRESETS.find((p) => p.presetId === rec.presetId);
  const slotResult = await verifySlot({
    slotId: rec.id,
    label: rec.label,
    provider: rec.provider,
    providerName: rec.providerName,
    envVar: `Vault · ${rec.maskedKey}`,
    apiKey: plainKey,
    baseUrl: rec.baseUrl ?? preset?.baseUrl ?? undefined,
    isDefault: false,
    defaultModels:
      rec.defaultModels.length > 0 ? rec.defaultModels : preset?.defaultModels ?? [],
  });
  return {
    ok: slotResult.verified,
    statusMessage: slotResult.statusMessage,
    verification: slotResult,
  };
}
const VALID_PARTICIPATION = new Set<DebateParticipationType>([
  'active',
  'targeted',
  'watchdog',
  'judge',
]);

function sanitizeMessages(raw: unknown): IncomingMessage[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const cleaned: IncomingMessage[] = [];
  for (const item of raw.slice(-40)) {
    if (!item || typeof item !== 'object') return null;
    const msg = item as Record<string, unknown>;
    const role = msg.role === 'assistant' ? 'assistant' : msg.role === 'user' ? 'user' : null;
    if (!role || typeof msg.text !== 'string') return null;
    const attRaw = msg.attachment;
    const attachment =
      attRaw &&
      typeof attRaw === 'object' &&
      typeof (attRaw as Record<string, unknown>).mimeType === 'string' &&
      typeof (attRaw as Record<string, unknown>).data === 'string'
        ? {
            mimeType: String((attRaw as Record<string, unknown>).mimeType).slice(0, 80),
            data: String((attRaw as Record<string, unknown>).data),
            name:
              typeof (attRaw as Record<string, unknown>).name === 'string'
                ? String((attRaw as Record<string, unknown>).name).slice(0, 120)
                : undefined,
          }
        : undefined;
    cleaned.push({role, text: msg.text, attachment});
  }
  return cleaned;
}

function sanitizeDebateConfig(raw: unknown): DebateConfigInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const cfg = raw as Record<string, unknown>;
  if (!Array.isArray(cfg.seats)) return null;
  const seats: DebateSeatInput[] = [];
  for (const item of cfg.seats.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    const participation = VALID_PARTICIPATION.has(s.participation as DebateParticipationType)
      ? (s.participation as DebateParticipationType)
      : 'active';
    const slotId = typeof s.slotId === 'string' && s.slotId.trim() ? s.slotId.trim().slice(0, 80) : '';
    const model = typeof s.model === 'string' && s.model.trim() ? s.model.trim().slice(0, 120) : '';
    if (!slotId || !model) continue;
    seats.push({
      seatId:
        typeof s.seatId === 'string' && s.seatId.trim()
          ? s.seatId.trim().slice(0, 64)
          : `seat-${seats.length + 1}`,
      roleName:
        typeof s.roleName === 'string' && s.roleName.trim()
          ? s.roleName.trim().slice(0, 80)
          : `Seat ${seats.length + 1}`,
      slotId,
      model,
      label: typeof s.label === 'string' ? s.label.slice(0, 120) : undefined,
      participation,
      voicePersona:
        typeof s.voicePersona === 'string'
          ? s.voicePersona.trim().slice(0, 120)
          : 'Clear & Analytical',
      enabled: Boolean(s.enabled),
    });
  }
  return {
    seats,
    hardGlobalRules:
      typeof cfg.hardGlobalRules === 'string' ? cfg.hardGlobalRules.slice(0, 4000) : '',
    autoPerfectionEnabled:
      typeof cfg.autoPerfectionEnabled === 'boolean' ? cfg.autoPerfectionEnabled : true,
    liveWatchdogEnabled:
      typeof cfg.liveWatchdogEnabled === 'boolean' ? cfg.liveWatchdogEnabled : true,
    voiceReadoutEnabled: Boolean(cfg.voiceReadoutEnabled),
  };
}

function initSse(res: Response) {
  let closed = false;
  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      closed = true;
      abortController.abort();
    }
  });
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  return {
    abortSignal: abortController.signal,
    sendEvent: (payload: Record<string, unknown>) => {
      if (!closed && !res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    },
  };
}

export const aiRouter = express.Router();

aiRouter.get('/providers', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const forceRefresh = req.query.refresh === '1';
  const now = Date.now();

  if (!forceRefresh && cachedVerification && now - cachedVerification.timestamp < 30_000) {
    res.json({providers: cachedVerification.results});
    return;
  }

  const slots = collectConfiguredSlots();
  const results = await Promise.all(slots.map(verifySlot));
  cachedVerification = {timestamp: now, results};
  res.json({providers: results});
});

aiRouter.post('/verify', requireAuthIfEnrolled, async (_req: Request, res: Response) => {
  const slots = collectConfiguredSlots();
  const results = await Promise.all(slots.map(verifySlot));
  cachedVerification = {timestamp: Date.now(), results};
  res.json({providers: results});
});

aiRouter.get('/pool', requireAuthIfEnrolled, (_req: Request, res: Response) => {
  const slots = collectConfiguredSlots();
  res.json({pool: getPoolSnapshot(slots)});
});

aiRouter.post('/pool/reset', requireAuthIfEnrolled, (req: Request, res: Response) => {
  const body = req.body as {slotId?: unknown};
  const slotId = typeof body?.slotId === 'string' && body.slotId.trim() ? body.slotId.trim() : undefined;
  resetPoolCooldowns(slotId);
  const slots = collectConfiguredSlots();
  res.json({pool: getPoolSnapshot(slots)});
});

function sanitizeWorkspaceContext(
  raw: unknown,
  sessionId?: string,
  sessionTitle?: string,
): WorkspaceToolContext {
  const ctx: WorkspaceToolContext = {sessionId, sessionTitle};
  if (!raw || typeof raw !== 'object') return ctx;
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.notes)) {
    ctx.notes = obj.notes
      .slice(0, 50)
      .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object'))
      .map((n, idx) => ({
        id: typeof n.id === 'string' ? n.id.slice(0, 80) : `note-${idx}`,
        title: typeof n.title === 'string' ? n.title.slice(0, 120) : 'Note',
        content: typeof n.content === 'string' ? n.content.slice(0, 10_000) : '',
      }))
      .filter((n) => n.content.trim().length > 0);
  }
  if (Array.isArray(obj.brainDocs)) {
    ctx.brainDocs = obj.brainDocs
      .slice(0, 60)
      .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
      .map((d, idx) => ({
        id: typeof d.id === 'string' ? d.id.slice(0, 80) : `doc-${idx}`,
        title: typeof d.title === 'string' ? d.title.slice(0, 120) : 'Document',
        content: typeof d.content === 'string' ? d.content.slice(0, 14_000) : '',
      }))
      .filter((d) => d.content.trim().length > 0);
  }
  return ctx;
}

aiRouter.get('/blackboard', requireAuthIfEnrolled, (req: Request, res: Response) => {
  const sessionId =
    typeof req.query.sessionId === 'string' && req.query.sessionId.trim()
      ? req.query.sessionId.trim()
      : undefined;
  res.json({
    boards: listBlackboards(sessionId),
    tools: OS_TOOL_CATALOG,
  });
});

aiRouter.post('/blackboard/clear', requireAuthIfEnrolled, (req: Request, res: Response) => {
  const body = req.body as {missionId?: unknown};
  const missionId =
    typeof body?.missionId === 'string' && body.missionId.trim()
      ? body.missionId.trim()
      : undefined;
  const result = clearBlackboards(missionId);
  res.json({
    cleared: result.cleared,
    boards: listBlackboards(),
  });
});

aiRouter.post('/tools/execute', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    tool?: unknown;
    input?: unknown;
    missionId?: unknown;
    sessionId?: unknown;
    sessionTitle?: unknown;
    workspaceContext?: unknown;
  };
  const tool = sanitizeOsToolName(body?.tool);
  if (!tool) {
    res.status(400).json({error: 'Unsupported OS tool specified.'});
    return;
  }
  const input = typeof body?.input === 'string' ? body.input.trim().slice(0, 4000) : '';
  if (!input) {
    res.status(400).json({error: 'Tool input is required.'});
    return;
  }

  const sessionId =
    typeof body?.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : undefined;
  const sessionTitle =
    typeof body?.sessionTitle === 'string' && body.sessionTitle.trim()
      ? body.sessionTitle.trim()
      : undefined;
  const missionId =
    typeof body?.missionId === 'string' && body.missionId.trim()
      ? body.missionId.trim().slice(0, 64)
      : 'workspace-workbench';

  createOrGetBlackboard({
    missionId,
    goal: `Interactive OS Tool Workbench (${tool})`,
    sessionId,
  });

  const result = await executeOsTool({
    tool,
    input,
    missionId,
    workspaceContext: sanitizeWorkspaceContext(body?.workspaceContext, sessionId, sessionTitle),
  });

  res.json({
    ...result,
    tool,
    blackboard: getBlackboardSnapshot(missionId),
  });
});

aiRouter.get('/missions', requireAuthIfEnrolled, (_req: Request, res: Response) => {
  res.json(getAutonomousMissionsSnapshot());
});

aiRouter.post('/missions', requireAuthIfEnrolled, (req: Request, res: Response) => {
  const parsed = sanitizeMissionCreate(req.body);
  if (!parsed.ok) {
    res.status(400).json({error: parsed.error});
    return;
  }
  const mission = createAutonomousMission(parsed.value);
  res.status(201).json({
    mission,
    ...getAutonomousMissionsSnapshot(),
  });
});

aiRouter.patch('/missions/:id', requireAuthIfEnrolled, (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const body = req.body as {
    title?: unknown;
    goal?: unknown;
    cadence?: unknown;
    enabled?: unknown;
    enableTools?: unknown;
    fastRace?: unknown;
    saveToScratchpad?: unknown;
  };
  const updated = updateAutonomousMission(id, {
    title: typeof body?.title === 'string' ? body.title : undefined,
    goal: typeof body?.goal === 'string' ? body.goal : undefined,
    cadence: body?.cadence !== undefined ? sanitizeMissionCadence(body.cadence) : undefined,
    enabled: typeof body?.enabled === 'boolean' ? body.enabled : undefined,
    enableTools: typeof body?.enableTools === 'boolean' ? body.enableTools : undefined,
    fastRace: typeof body?.fastRace === 'boolean' ? body.fastRace : undefined,
    saveToScratchpad:
      typeof body?.saveToScratchpad === 'boolean' ? body.saveToScratchpad : undefined,
  });
  if (!updated) {
    res.status(404).json({error: 'Autonomous mission not found.'});
    return;
  }
  res.json({
    mission: updated,
    ...getAutonomousMissionsSnapshot(),
  });
});

aiRouter.delete('/missions/:id', requireAuthIfEnrolled, (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const removed = deleteAutonomousMission(id);
  if (!removed) {
    res.status(404).json({error: 'Autonomous mission not found.'});
    return;
  }
  res.json({
    deleted: true,
    ...getAutonomousMissionsSnapshot(),
  });
});

aiRouter.post('/missions/reports/read', requireAuthIfEnrolled, (req: Request, res: Response) => {
  const body = req.body as {reportId?: unknown};
  const reportId =
    typeof body?.reportId === 'string' && body.reportId.trim()
      ? body.reportId.trim()
      : undefined;
  const readRes = markMissionReportsRead(reportId);
  res.json({
    ...readRes,
    ...getAutonomousMissionsSnapshot(),
  });
});

aiRouter.post('/missions/:id/run', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const body = req.body as {
    sessionId?: unknown;
    sessionTitle?: unknown;
    workspaceContext?: unknown;
  };
  const sessionId =
    typeof body?.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : undefined;
  const sessionTitle =
    typeof body?.sessionTitle === 'string' && body.sessionTitle.trim()
      ? body.sessionTitle.trim()
      : undefined;

  try {
    const out = await runAutonomousMissionNow({
      missionId: id,
      workspaceContext: sanitizeWorkspaceContext(body?.workspaceContext, sessionId, sessionTitle),
    });
    res.json({
      ...out,
      ...getAutonomousMissionsSnapshot(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Mission run failed.';
    res.status(msg.includes('not found') ? 404 : 400).json({error: msg});
  }
});

aiRouter.get('/vault/presets', (_req: Request, res: Response) => {
  res.json({presets: PROVIDER_PRESETS});
});

aiRouter.get('/vault', requireAuthIfEnrolled, (_req: Request, res: Response) => {
  res.json({keys: listVaultProvidersPublic()});
});

aiRouter.post('/vault/detect', requireAuthIfEnrolled, (req: Request, res: Response) => {
  const body = req.body as {apiKey?: unknown; baseUrl?: unknown};
  const rawKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
  const rawUrl = typeof body?.baseUrl === 'string' ? body.baseUrl.trim() : '';
  if (rawKey.length < 4 && !rawUrl) {
    res.status(400).json({error: 'Provide at least 4 key characters or a baseUrl.'});
    return;
  }
  const detected = detectProviderFromKeyPattern(rawKey, rawUrl || null);
  res.json({detected});
});

aiRouter.post('/vault', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    presetId?: unknown;
    providerKind?: unknown;
    label?: unknown;
    providerName?: unknown;
    apiKey?: unknown;
    baseUrl?: unknown;
    customModels?: unknown;
  };

  const rawKeyText = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
  if (!rawKeyText) {
    res.status(400).json({error: 'Valid API key is required.'});
    return;
  }

  const candidateKeys = rawKeyText
    .split(/[\r\n,;]+/)
    .map((k) => k.trim())
    .filter((k) => isRealSecret(k) && k.length >= 6 && k.length <= 500);

  if (candidateKeys.length === 0) {
    res.status(400).json({error: 'Valid API key (6-500 characters) is required.'});
    return;
  }

  const requestedPresetId =
    typeof body?.presetId === 'string' && body.presetId.trim()
      ? body.presetId.trim().toLowerCase()
      : 'auto';
  if (
    requestedPresetId !== 'auto' &&
    !PROVIDER_PRESETS.some((p) => p.presetId === requestedPresetId)
  ) {
    res.status(400).json({error: `Unsupported provider preset "${requestedPresetId}".`});
    return;
  }

  const rawKind = typeof body?.providerKind === 'string' ? body.providerKind.trim() : '';
  const explicitKind: ProviderKind | undefined =
    rawKind === 'openai-compatible' || rawKind === 'anthropic' || rawKind === 'gemini'
      ? rawKind
      : undefined;

  const customUrl = typeof body?.baseUrl === 'string' ? body.baseUrl.trim() : '';
  if (customUrl) {
    const safeCheck = validateSafeBaseUrl(customUrl);
    if (!safeCheck) {
      res.status(400).json({
        error:
          'Invalid Base URL. Must be a public HTTPS endpoint (private/loopback/metadata IPs and plain HTTP are blocked).',
      });
      return;
    }
  }

  const addedEntries: ReturnType<typeof listVaultProvidersPublic> = [];
  let lastVerification: ProviderSlotPublic | null = null;
  let lastDetectedBy = '';

  for (const rawKey of candidateKeys) {
    try {
      const resolved = await resolveAndProbeApiKey({
        apiKey: rawKey,
        presetId: requestedPresetId,
        providerKind: explicitKind,
        providerName: typeof body?.providerName === 'string' ? body.providerName.trim() : undefined,
        baseUrl: customUrl || undefined,
      });

      if (resolved.provider === 'openai-compatible' && !resolved.baseUrl) {
        if (candidateKeys.length === 1) {
          res.status(400).json({
            error: 'An HTTPS Base URL is required for Custom OpenAI-Compatible providers.',
          });
          return;
        }
        continue;
      }

      const existingCount = listVaultProvidersPublic().filter(
        (k) => k.presetId === resolved.presetId && k.providerName === resolved.providerName,
      ).length;
      const label =
        typeof body?.label === 'string' && body.label.trim() && candidateKeys.length === 1
          ? body.label.trim().slice(0, 80)
          : existingCount === 0
            ? `${resolved.providerName} (Vault)`
            : `${resolved.providerName} #${existingCount + 1}`;

      const customSeeds = parseCustomModelSeeds(body?.customModels);
      const initialModels = mergeSeedModels(customSeeds, resolved.defaultModels);

      const created = await addVaultProvider({
        presetId: resolved.presetId,
        provider: resolved.provider,
        providerName: resolved.providerName,
        label,
        baseUrl: resolved.baseUrl,
        defaultModels: initialModels,
        apiKey: rawKey,
      });

      const verified = resolved.verification
        ? {
            ok: resolved.verification.verified,
            statusMessage: resolved.verification.statusMessage,
            verification: resolved.verification,
          }
        : await verifyVaultRecordLive(created, rawKey);

      const discoveredModels =
        verified.verification.models.length > 0
          ? mergeSeedModels(customSeeds, verified.verification.models)
          : initialModels;

      await updateVaultProvider(created.id, {
        defaultModels: discoveredModels,
        lastVerifiedOk: verified.ok,
        lastStatusMessage: verified.ok
          ? `Ready (${resolved.detectedBy}) · ${discoveredModels.length} model${discoveredModels.length === 1 ? '' : 's'}`
          : `${verified.statusMessage} (${resolved.detectedBy})`,
      });

      lastVerification = verified.verification;
      lastDetectedBy = resolved.detectedBy;
      const updatedPublic = listVaultProvidersPublic().find((k) => k.id === created.id);
      if (updatedPublic) addedEntries.push(updatedPublic);
    } catch (err) {
      if (candidateKeys.length === 1) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to store AI key in vault.',
        });
        return;
      }
    }
  }

  invalidateProviderVerificationCache();

  if (addedEntries.length === 0) {
    res.status(400).json({error: 'No valid AI keys could be saved.'});
    return;
  }

  res.status(201).json({
    entry: addedEntries[addedEntries.length - 1],
    entries: addedEntries,
    addedCount: addedEntries.length,
    verification: lastVerification,
    detectedBy: lastDetectedBy,
  });
});

aiRouter.patch('/vault/:id', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const existing = getVaultRecordById(id);
  if (!existing) {
    res.status(404).json({error: 'Vault key entry not found.'});
    return;
  }

  const body = req.body as {
    label?: unknown;
    enabled?: unknown;
    newApiKey?: unknown;
    baseUrl?: unknown;
    customModels?: unknown;
  };

  let nextBaseUrl = existing.baseUrl;
  if (typeof body?.baseUrl === 'string') {
    const trimmedUrl = body.baseUrl.trim();
    if (trimmedUrl) {
      const safe = validateSafeBaseUrl(trimmedUrl);
      if (!safe) {
        res.status(400).json({
          error:
            'Invalid Base URL. Must be a public HTTPS endpoint (private/loopback IPs and plain HTTP are blocked).',
        });
        return;
      }
      nextBaseUrl = safe;
    } else if (existing.provider !== 'openai-compatible') {
      nextBaseUrl = null;
    }
  }

  let nextNewKey: string | undefined;
  if (typeof body?.newApiKey === 'string' && body.newApiKey.trim()) {
    const candidate = body.newApiKey.trim();
    if (!isRealSecret(candidate) || candidate.length < 6 || candidate.length > 500) {
      res.status(400).json({error: 'Replacement API key must be 6-500 characters.'});
      return;
    }
    nextNewKey = candidate;
  }

  const preset = PROVIDER_PRESETS.find((p) => p.presetId === existing.presetId);
  const nextModels =
    body?.customModels !== undefined
      ? mergeSeedModels(parseCustomModelSeeds(body.customModels), preset?.defaultModels ?? [])
      : undefined;

  const updated = await updateVaultProvider(id, {
    label: typeof body?.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 80) : undefined,
    enabled: typeof body?.enabled === 'boolean' ? body.enabled : undefined,
    baseUrl: nextBaseUrl,
    defaultModels: nextModels,
    newApiKey: nextNewKey,
  });
  if (!updated) {
    res.status(404).json({error: 'Vault key entry not found.'});
    return;
  }

  const plain = nextNewKey ?? decryptSecret(updated.encryptedKey, updated.iv, updated.authTag);
  let verification: ProviderSlotPublic | null = null;
  if (plain && updated.enabled && (nextNewKey || body?.baseUrl !== undefined || body?.enabled === true)) {
    const verified = await verifyVaultRecordLive(updated, plain);
    verification = verified.verification;
    await updateVaultProvider(id, {
      lastVerifiedOk: verified.ok,
      lastStatusMessage: verified.statusMessage,
    });
  }

  invalidateProviderVerificationCache();
  const entry = listVaultProvidersPublic().find((k) => k.id === id);
  res.json({entry, verification});
});

aiRouter.post('/vault/:id/verify', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const existing = getVaultRecordById(id);
  if (!existing) {
    res.status(404).json({error: 'Vault key entry not found.'});
    return;
  }
  const plain = decryptSecret(existing.encryptedKey, existing.iv, existing.authTag);
  if (!plain) {
    res.status(400).json({
      error: 'Unable to decrypt key with the current signing secret. Re-enter this API key.',
    });
    return;
  }

  const verified = await verifyVaultRecordLive(existing, plain);
  await updateVaultProvider(id, {
    lastVerifiedOk: verified.ok,
    lastStatusMessage: verified.statusMessage,
  });
  invalidateProviderVerificationCache();
  const entry = listVaultProvidersPublic().find((k) => k.id === id);
  res.json({entry, verification: verified.verification});
});

aiRouter.delete('/vault/:id', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const deleted = await deleteVaultProvider(id);
  if (!deleted) {
    res.status(404).json({error: 'Vault key entry not found.'});
    return;
  }
  invalidateProviderVerificationCache();
  res.json({deleted: true});
});

// --- Cross-Chat Persistent AI Memory API ---

aiRouter.get('/memory', requireAuthIfEnrolled, (_req: Request, res: Response) => {
  const memories = listAiMemoriesSync();
  res.json({memories, total: memories.length});
});

aiRouter.post('/memory', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    fact?: unknown;
    category?: unknown;
    importance?: unknown;
    pinned?: unknown;
    sourceChatId?: unknown;
    sourceChatTitle?: unknown;
  };
  const rawFact = typeof body?.fact === 'string' ? body.fact.trim() : '';
  if (rawFact.length < 4) {
    res.status(400).json({error: 'Memory fact must be at least 4 characters.'});
    return;
  }
  const entry = await upsertAiMemory({
    fact: rawFact,
    category: typeof body?.category === 'string' ? (body.category as AiMemoryCategory) : 'preference',
    importance: typeof body?.importance === 'number' ? body.importance : 4,
    pinned: body?.pinned !== undefined ? Boolean(body.pinned) : true,
    sourceChatId: typeof body?.sourceChatId === 'string' ? body.sourceChatId : null,
    sourceChatTitle: typeof body?.sourceChatTitle === 'string' ? body.sourceChatTitle : 'Pinned Note',
  });
  res.status(201).json({memory: entry});
});

aiRouter.patch('/memory/:id', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const body = req.body as {
    fact?: unknown;
    category?: unknown;
    importance?: unknown;
    pinned?: unknown;
  };
  const updated = await updateAiMemory(id, {
    fact: typeof body?.fact === 'string' ? body.fact : undefined,
    category: typeof body?.category === 'string' ? (body.category as AiMemoryCategory) : undefined,
    importance: typeof body?.importance === 'number' ? body.importance : undefined,
    pinned: typeof body?.pinned === 'boolean' ? body.pinned : undefined,
  });
  if (!updated) {
    res.status(404).json({error: 'Memory entry not found.'});
    return;
  }
  res.json({memory: updated});
});

aiRouter.delete('/memory/:id', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  const removed = await deleteAiMemory(id);
  if (!removed) {
    res.status(404).json({error: 'Memory entry not found.'});
    return;
  }
  res.json({deleted: true});
});

aiRouter.delete('/memory', requireAuthIfEnrolled, async (_req: Request, res: Response) => {
  await clearAiMemories();
  res.json({cleared: true});
});

function composeSystemWithMemory(params: {
  baseSystem?: string;
  messages: IncomingMessage[];
  useMemory?: boolean;
  sessionId?: string;
}): {systemInstruction?: string; memoriesUsed: AiMemoryEntry[]} {
  if (params.useMemory === false) {
    return {systemInstruction: params.baseSystem, memoriesUsed: []};
  }
  const lastUserText = [...params.messages].reverse().find((m) => m.role === 'user')?.text ?? '';
  const {block, memoriesUsed} = buildMemoryPromptBlock(lastUserText, params.sessionId);
  if (!block) {
    return {systemInstruction: params.baseSystem, memoriesUsed: []};
  }
  const merged = params.baseSystem?.trim()
    ? `${block}\n\n${params.baseSystem.trim()}`
    : block;
  return {systemInstruction: merged, memoriesUsed};
}

function scheduleBackgroundMemoryExtraction(params: {
  enabled: boolean;
  messages: IncomingMessage[];
  assistantText: string;
  sessionId?: string;
  sessionTitle?: string;
  slotId?: string;
  model?: string;
}) {
  if (!params.enabled || !params.assistantText.trim()) return;
  const lastUserText = [...params.messages].reverse().find((m) => m.role === 'user')?.text ?? '';
  if (!lastUserText.trim()) return;

  setImmediate(() => {
    void (async () => {
      try {
        const deterministic = extractDeterministicTurnMemories({
          userText: lastUserText,
          assistantText: params.assistantText,
          sessionId: params.sessionId,
          sessionTitle: params.sessionTitle,
        });
        for (const item of deterministic) {
          await upsertAiMemory({
            ...item,
            sourceChatId: params.sessionId ?? null,
            sourceChatTitle: params.sessionTitle ?? null,
          });
        }

        // Also run subtle LLM memory extraction if conversation turn was substantive and a fast slot exists
        if (lastUserText.length >= 24) {
          const slots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
          const slot = slots.find((s) => s.slotId === params.slotId) ?? slots[0];
          if (slot) {
            const fastModel =
              slot.provider === 'gemini'
                ? 'gemini-3.5-flash-lite'
                : slot.defaultModels[0]?.id || params.model || 'gpt-4.1-mini';
            const extractPrompt = `Extract at most 2 durable long-term facts useful in FUTURE chats from this turn (user identity/name, stable preferences, active project/tech stack, key decision). Ignore transient questions. Return ONLY JSON array of objects: [{"fact":"concise 1-sentence fact","category":"preference|project|person|decision","importance":1..5}]. Return [] if none.

User: ${lastUserText.slice(0, 800)}
Assistant: ${params.assistantText.slice(0, 800)}`;

            const res = await runModelOnce({
              slotId: slot.slotId,
              model: fastModel,
              messages: [{role: 'user', text: extractPrompt}],
              thinkingLevel: 'MINIMAL',
            });
            const match = res.text.match(/\[[\s\S]*\]/);
            if (match) {
              const parsed = JSON.parse(match[0]) as Array<{
                fact?: string;
                category?: string;
                importance?: number;
              }>;
              if (Array.isArray(parsed)) {
                for (const item of parsed.slice(0, 2)) {
                  if (item?.fact && typeof item.fact === 'string' && item.fact.trim().length >= 6) {
                    await upsertAiMemory({
                      fact: item.fact,
                      category: (item.category as AiMemoryCategory) || 'project',
                      importance: Number(item.importance ?? 4),
                      sourceChatId: params.sessionId ?? null,
                      sourceChatTitle: params.sessionTitle ?? null,
                    });
                  }
                }
              }
            }
          }
        }
      } catch {
        // Non-fatal background memory extraction
      }
    })();
  });
}

aiRouter.post('/chat', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    slotId?: string;
    model?: string;
    systemInstruction?: string;
    thinkingLevel?: string;
    enableSearch?: boolean;
    verifyAccuracy?: boolean;
    useMemory?: boolean;
    sessionId?: string;
    sessionTitle?: string;
    messages?: unknown;
  };

  const messages = sanitizeMessages(body?.messages);
  if (!messages) {
    res.status(400).json({error: 'Valid non-empty messages array is required.'});
    return;
  }

  const {sendEvent, abortSignal} = initSse(res);
  try {
    const slots = collectConfiguredSlots();
    const targetSlot = slots.find((s) => s.slotId === body.slotId) ?? slots[0];
    if (!targetSlot || !targetSlot.apiKey) {
      sendEvent({
        type: 'error',
        error: 'No API key is configured for this provider. Open AI Key Vault to add a key.',
      });
      res.end();
      return;
    }

    const {systemInstruction, memoriesUsed} = composeSystemWithMemory({
      baseSystem: body.systemInstruction,
      messages,
      useMemory: body.useMemory,
      sessionId: body.sessionId,
    });
    if (memoriesUsed.length > 0) {
      sendEvent({
        type: 'memory_context',
        count: memoriesUsed.length,
        memories: memoriesUsed.map((m) => ({id: m.id, fact: m.fact, category: m.category})),
      });
    }

    const result = await runModelStream({
      slotId: targetSlot.slotId,
      model: body.model || targetSlot.defaultModels[0]?.id || 'gemini-4-hydrogen',
      messages,
      systemInstruction,
      thinkingLevel: body.thinkingLevel,
      enableSearch: body.enableSearch,
      verifyAccuracy: body.verifyAccuracy,
      abortSignal,
      onDelta: (text) => sendEvent({type: 'delta', text}),
      onThinkingDelta: (text) => sendEvent({type: 'thinking_delta', text}),
    });

    if (result.sources.length > 0) {
      sendEvent({type: 'sources', sources: result.sources});
    }
    sendEvent({type: 'metrics', ...result.metrics, memoryCount: memoriesUsed.length});
    sendEvent({type: 'done'});
    res.end();

    if (!abortSignal.aborted) {
      scheduleBackgroundMemoryExtraction({
        enabled: body.useMemory !== false,
        messages,
        assistantText: result.text,
        sessionId: body.sessionId,
        sessionTitle: body.sessionTitle,
        slotId: targetSlot.slotId,
        model: body.model,
      });
    }
  } catch (error) {
    sendEvent({type: 'error', error: formatProviderError(error)});
    res.end();
  }
});

aiRouter.post('/orchestrate', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    kingTarget?: ModelTarget;
    fallbackTargets?: ModelTarget[];
    specialists?: SpecialistTarget[];
    systemInstruction?: string;
    thinkingLevel?: string;
    enableSearch?: boolean;
    verifyAccuracy?: boolean;
    useMemory?: boolean;
    sessionId?: string;
    sessionTitle?: string;
    messages?: unknown;
  };

  const messages = sanitizeMessages(body?.messages);
  if (!messages) {
    res.status(400).json({error: 'Valid non-empty messages array is required.'});
    return;
  }

  const {sendEvent, abortSignal} = initSse(res);

  try {
    const slots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
    if (slots.length === 0) {
      sendEvent({
        type: 'error',
        error: 'No active API keys configured. Open AI Key Vault to add any AI key.',
      });
      res.end();
      return;
    }

    const defaultSlot = slots[0];
    const kingTarget: ModelTarget = body.kingTarget?.slotId
      ? body.kingTarget
      : {
          slotId: defaultSlot.slotId,
          model: defaultSlot.defaultModels[0]?.id || 'gemini-4-hydrogen',
          label: `${defaultSlot.providerName}`,
        };

    const {systemInstruction, memoriesUsed} = composeSystemWithMemory({
      baseSystem: body.systemInstruction,
      messages,
      useMemory: body.useMemory,
      sessionId: body.sessionId,
    });
    if (memoriesUsed.length > 0) {
      sendEvent({
        type: 'memory_context',
        count: memoriesUsed.length,
        memories: memoriesUsed.map((m) => ({id: m.id, fact: m.fact, category: m.category})),
      });
    }

    const out = await executeKingOrchestration({
      kingTarget,
      fallbackTargets: Array.isArray(body.fallbackTargets) ? body.fallbackTargets.slice(0, 12) : [],
      specialists: Array.isArray(body.specialists) ? body.specialists.slice(0, 12) : [],
      messages,
      systemInstruction,
      thinkingLevel: body.thinkingLevel,
      enableSearch: body.enableSearch,
      verifyAccuracy: body.verifyAccuracy,
      abortSignal,
      emit: sendEvent,
    });

    sendEvent({type: 'done'});
    res.end();

    if (!abortSignal.aborted) {
      scheduleBackgroundMemoryExtraction({
        enabled: body.useMemory !== false,
        messages,
        assistantText: out.finalText,
        sessionId: body.sessionId,
        sessionTitle: body.sessionTitle,
        slotId: kingTarget.slotId,
        model: kingTarget.model,
      });
    }
  } catch (error) {
    sendEvent({type: 'error', error: formatProviderError(error)});
    res.end();
  }
});

aiRouter.post('/council', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    targets?: ModelTarget[];
    synthesizeWithKing?: boolean;
    kingTarget?: ModelTarget;
    fallbackTargets?: ModelTarget[];
    systemInstruction?: string;
    thinkingLevel?: string;
    enableSearch?: boolean;
    verifyAccuracy?: boolean;
    useMemory?: boolean;
    sessionId?: string;
    sessionTitle?: string;
    messages?: unknown;
  };

  const messages = sanitizeMessages(body?.messages);
  if (!messages) {
    res.status(400).json({error: 'Valid non-empty messages array is required.'});
    return;
  }

  if (!Array.isArray(body.targets) || body.targets.length === 0) {
    res.status(400).json({error: 'Select at least one AI model for Multi-AI Parallel execution.'});
    return;
  }

  const boundedTargets = body.targets.slice(0, 12);
  const {sendEvent, abortSignal} = initSse(res);

  try {
    const {systemInstruction, memoriesUsed} = composeSystemWithMemory({
      baseSystem: body.systemInstruction,
      messages,
      useMemory: body.useMemory,
      sessionId: body.sessionId,
    });
    if (memoriesUsed.length > 0) {
      sendEvent({
        type: 'memory_context',
        count: memoriesUsed.length,
        memories: memoriesUsed.map((m) => ({id: m.id, fact: m.fact, category: m.category})),
      });
    }

    const slots = collectConfiguredSlots();
    const results = await Promise.all(
      boundedTargets.map(async (target) => {
        const slot = slots.find((s) => s.slotId === target.slotId);
        const label = target.label || `${slot?.providerName ?? target.slotId} · ${target.model}`;
        try {
          const out = await runModelOnce({
            slotId: target.slotId,
            model: target.model,
            messages,
            systemInstruction,
            thinkingLevel: body.thinkingLevel,
            enableSearch: body.enableSearch,
            verifyAccuracy: body.verifyAccuracy,
            abortSignal,
          });
          const item = {
            slotId: target.slotId,
            model: target.model,
            label,
            text: out.text,
            sources: out.sources,
            ok: true,
          };
          sendEvent({type: 'council_result', result: item});
          return item;
        } catch (err) {
          const item = {
            slotId: target.slotId,
            model: target.model,
            label,
            text: formatProviderError(err),
            sources: [],
            ok: false,
          };
          sendEvent({type: 'council_result', result: item});
          return item;
        }
      }),
    );

    let finalSummaryText = results.find((r) => r.ok)?.text ?? '';
    if (!abortSignal.aborted && body.synthesizeWithKing && body.kingTarget) {
      sendEvent({
        type: 'king_status',
        phase: 'synthesizing',
        message: 'King AI combining all parallel responses into a unified answer',
      });

      const lastUserText =
        [...messages].reverse().find((m) => m.role === 'user')?.text ?? '';
      const councilReport = results
        .map((r, i) => `### AI ${i + 1}: ${r.label}\n${r.text}`)
        .join('\n\n');

      const kingSynth = await executeWithFailover({
        primaryTarget: body.kingTarget,
        fallbackTargets: Array.isArray(body.fallbackTargets) ? body.fallbackTargets.slice(0, 12) : [],
        messages: [
          {
            role: 'user',
            text: `Original Prompt: ${lastUserText}\n\nParallel AI Outputs:\n${councilReport}\n\nSynthesize the strongest, most accurate combined answer.`,
          },
        ],
        systemInstruction,
        thinkingLevel: body.thinkingLevel,
        enableSearch: body.enableSearch,
        verifyAccuracy: body.verifyAccuracy,
        stream: true,
        abortSignal,
        onDelta: (text) => sendEvent({type: 'delta', text}),
        onThinkingDelta: (text) => sendEvent({type: 'thinking_delta', text}),
        onFailover: (ev) => sendEvent({type: 'failover', ...ev}),
      });

      finalSummaryText = kingSynth.text || finalSummaryText;
      if (kingSynth.sources.length > 0) {
        sendEvent({type: 'sources', sources: kingSynth.sources});
      }
      sendEvent({
        type: 'king_complete',
        usedKing: kingSynth.usedTarget,
        failovers: kingSynth.failovers,
        metrics: kingSynth.metrics,
      });
    }

    sendEvent({type: 'done'});
    res.end();

    if (!abortSignal.aborted) {
      scheduleBackgroundMemoryExtraction({
        enabled: body.useMemory !== false,
        messages,
        assistantText: finalSummaryText,
        sessionId: body.sessionId,
        sessionTitle: body.sessionTitle,
        slotId: body.kingTarget?.slotId,
      });
    }
  } catch (error) {
    sendEvent({type: 'error', error: formatProviderError(error)});
    res.end();
  }
});

aiRouter.post('/debate', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    debateConfig?: unknown;
    kingTarget?: ModelTarget;
    fallbackTargets?: ModelTarget[];
    systemInstruction?: string;
    thinkingLevel?: string;
    enableSearch?: boolean;
    verifyAccuracy?: boolean;
    useMemory?: boolean;
    sessionId?: string;
    sessionTitle?: string;
    messages?: unknown;
  };

  const messages = sanitizeMessages(body?.messages);
  if (!messages) {
    res.status(400).json({error: 'Valid non-empty messages array is required.'});
    return;
  }

  const debateConfig = sanitizeDebateConfig(body?.debateConfig);
  if (!debateConfig) {
    res.status(400).json({error: 'debateConfig with seats array is required.'});
    return;
  }

  const {sendEvent, abortSignal} = initSse(res);

  try {
    const {systemInstruction, memoriesUsed} = composeSystemWithMemory({
      baseSystem: body.systemInstruction,
      messages,
      useMemory: body.useMemory,
      sessionId: body.sessionId,
    });
    if (memoriesUsed.length > 0) {
      sendEvent({
        type: 'memory_context',
        count: memoriesUsed.length,
        memories: memoriesUsed.map((m) => ({id: m.id, fact: m.fact, category: m.category})),
      });
    }

    const out = await executeDebateOrchestration({
      debateConfig,
      kingTarget: body.kingTarget,
      fallbackTargets: Array.isArray(body.fallbackTargets) ? body.fallbackTargets.slice(0, 12) : [],
      messages,
      systemInstruction,
      thinkingLevel: body.thinkingLevel,
      enableSearch: body.enableSearch,
      verifyAccuracy: body.verifyAccuracy,
      abortSignal,
      emit: sendEvent,
    });

    sendEvent({type: 'done'});
    res.end();

    if (!abortSignal.aborted) {
      scheduleBackgroundMemoryExtraction({
        enabled: body.useMemory !== false,
        messages,
        assistantText: out.finalText,
        sessionId: body.sessionId,
        sessionTitle: body.sessionTitle,
        slotId: body.kingTarget?.slotId,
      });
    }
  } catch (error) {
    sendEvent({type: 'error', error: formatProviderError(error)});
    res.end();
  }
});

aiRouter.post('/swarm', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    targets?: ModelTarget[];
    kingTarget?: ModelTarget;
    fallbackTargets?: ModelTarget[];
    systemInstruction?: string;
    thinkingLevel?: string;
    enableSearch?: boolean;
    verifyAccuracy?: boolean;
    useMemory?: boolean;
    fastRace?: boolean;
    enableTools?: boolean;
    workspaceContext?: unknown;
    sessionId?: string;
    sessionTitle?: string;
    messages?: unknown;
  };

  const messages = sanitizeMessages(body?.messages);
  if (!messages) {
    res.status(400).json({error: 'Valid non-empty messages array is required.'});
    return;
  }

  const {sendEvent, abortSignal} = initSse(res);

  try {
    const {systemInstruction, memoriesUsed} = composeSystemWithMemory({
      baseSystem: body.systemInstruction,
      messages,
      useMemory: body.useMemory,
      sessionId: body.sessionId,
    });
    if (memoriesUsed.length > 0) {
      sendEvent({
        type: 'memory_context',
        count: memoriesUsed.length,
        memories: memoriesUsed.map((m) => ({id: m.id, fact: m.fact, category: m.category})),
      });
    }

    const out = await executeTogetherSwarm({
      explicitTargets: Array.isArray(body.targets) ? body.targets.slice(0, 12) : undefined,
      kingTarget: body.kingTarget,
      fallbackTargets: Array.isArray(body.fallbackTargets) ? body.fallbackTargets.slice(0, 12) : [],
      messages,
      systemInstruction,
      thinkingLevel: body.thinkingLevel,
      enableSearch: body.enableSearch,
      verifyAccuracy: body.verifyAccuracy,
      fastRace: Boolean(body.fastRace),
      enableTools: body.enableTools !== false,
      workspaceContext: sanitizeWorkspaceContext(
        body.workspaceContext,
        body.sessionId,
        body.sessionTitle,
      ),
      abortSignal,
      emit: sendEvent,
    });

    sendEvent({type: 'done'});
    res.end();

    if (!abortSignal.aborted) {
      scheduleBackgroundMemoryExtraction({
        enabled: body.useMemory !== false,
        messages,
        assistantText: out.finalText,
        sessionId: body.sessionId,
        sessionTitle: body.sessionTitle,
        slotId: body.kingTarget?.slotId,
      });
    }
  } catch (error) {
    sendEvent({type: 'error', error: formatProviderError(error)});
    res.end();
  }
});
