import type {ModelInfo, ProviderKind} from '../aiProviders.ts';

export type SlotCapability = 'speed' | 'reasoning' | 'search' | 'general';

export interface PoolSlotInput {
  slotId: string;
  label: string;
  provider: ProviderKind;
  providerName: string;
  apiKey: string;
  baseUrl?: string;
  defaultModels: ModelInfo[];
}

export interface KeyHealthRecord {
  slotId: string;
  label: string;
  providerName: string;
  primaryRole: SlotCapability;
  capabilities: SlotCapability[];
  status: 'healthy' | 'cooldown' | 'degraded';
  cooldownUntil: number | null;
  cooldownRemainingSec: number;
  cooldownReason: string | null;
  successCount: number;
  errorCount: number;
  consecutiveErrors: number;
  avgLatencyMs: number | null;
  lastUsedAt: string | null;
  lastErrorAt: string | null;
}

export interface PoolCandidateTarget {
  slotId: string;
  model: string;
  label?: string;
}

interface InternalHealthState {
  cooldownUntil: number | null;
  cooldownReason: string | null;
  successCount: number;
  errorCount: number;
  consecutiveErrors: number;
  avgLatencyMs: number | null;
  lastUsedAt: string | null;
  lastErrorAt: string | null;
}

const slotHealthMap = new Map<string, InternalHealthState>();

function getOrCreateState(slotId: string): InternalHealthState {
  let state = slotHealthMap.get(slotId);
  if (!state) {
    state = {
      cooldownUntil: null,
      cooldownReason: null,
      successCount: 0,
      errorCount: 0,
      consecutiveErrors: 0,
      avgLatencyMs: null,
      lastUsedAt: null,
      lastErrorAt: null,
    };
    slotHealthMap.set(slotId, state);
  }
  return state;
}

export function classifySlotCapabilities(slot: {
  provider: ProviderKind;
  providerName: string;
  defaultModels: Array<{id: string; supportsThinking?: boolean; supportsSearch?: boolean}>;
}): {primaryRole: SlotCapability; capabilities: SlotCapability[]} {
  const nameLower = slot.providerName.toLowerCase();
  const modelIds = slot.defaultModels.map((m) => m.id.toLowerCase());
  const caps = new Set<SlotCapability>(['general']);

  const hasSearchModel =
    slot.provider === 'gemini' ||
    nameLower.includes('perplexity') ||
    slot.defaultModels.some((m) => m.supportsSearch);
  if (hasSearchModel) {
    caps.add('search');
  }

  const hasSpeedModel =
    nameLower.includes('groq') ||
    nameLower.includes('cerebras') ||
    nameLower.includes('sambanova') ||
    nameLower.includes('fireworks') ||
    modelIds.some(
      (id) =>
        id.includes('flash-lite') ||
        id.includes('haiku') ||
        id.includes('mini') ||
        id.includes('versatile'),
    );
  if (hasSpeedModel) {
    caps.add('speed');
  }

  const hasReasoningModel =
    slot.provider === 'anthropic' ||
    nameLower.includes('deepseek') ||
    nameLower.includes('openai') ||
    nameLower.includes('xai') ||
    nameLower.includes('grok') ||
    slot.defaultModels.some((m) => m.supportsThinking) ||
    modelIds.some(
      (id) =>
        id.includes('hydrogen') ||
        id.includes('neon') ||
        id.includes('reasoner') ||
        id.includes('r1') ||
        id.includes('sonnet') ||
        id.includes('gpt-4.1') ||
        id.includes('o3') ||
        id.includes('o4'),
    );
  if (hasReasoningModel) {
    caps.add('reasoning');
  }

  let primaryRole: SlotCapability = 'general';
  if (nameLower.includes('perplexity')) {
    primaryRole = 'search';
  } else if (
    nameLower.includes('groq') ||
    nameLower.includes('cerebras') ||
    nameLower.includes('sambanova')
  ) {
    primaryRole = 'speed';
  } else if (caps.has('reasoning')) {
    primaryRole = 'reasoning';
  } else if (caps.has('search')) {
    primaryRole = 'search';
  } else if (caps.has('speed')) {
    primaryRole = 'speed';
  }

  return {
    primaryRole,
    capabilities: Array.from(caps),
  };
}

export function classifyErrorCooldownMs(err: unknown): {
  isCooldownWorthy: boolean;
  cooldownMs: number;
  reason: string;
} {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();

  if (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return {
      isCooldownWorthy: true,
      cooldownMs: 45_000,
      reason: 'Rate limit / quota hit (429)',
    };
  }

  if (
    lower.includes('503') ||
    lower.includes('502') ||
    lower.includes('504') ||
    lower.includes('overloaded') ||
    lower.includes('timeout') ||
    lower.includes('timed out')
  ) {
    return {
      isCooldownWorthy: true,
      cooldownMs: 20_000,
      reason: 'Provider overloaded or timed out',
    };
  }

  if (lower.includes('401') || lower.includes('403') || lower.includes('api_key_invalid')) {
    return {
      isCooldownWorthy: true,
      cooldownMs: 120_000,
      reason: 'Key rejected or unauthorized',
    };
  }

  return {
    isCooldownWorthy: false,
    cooldownMs: 0,
    reason: raw.slice(0, 120) || 'Transient error',
  };
}

export function markSlotSuccess(slotId: string, latencyMs: number, now = Date.now()): void {
  const state = getOrCreateState(slotId);
  const clampedLatency = Math.max(1, Math.round(latencyMs));
  state.successCount += 1;
  state.consecutiveErrors = 0;
  state.cooldownUntil = null;
  state.cooldownReason = null;
  state.lastUsedAt = new Date(now).toISOString();
  state.avgLatencyMs =
    state.avgLatencyMs === null
      ? clampedLatency
      : Math.round(state.avgLatencyMs * 0.65 + clampedLatency * 0.35);
}

export function markSlotError(slotId: string, err: unknown, now = Date.now()): void {
  const state = getOrCreateState(slotId);
  state.errorCount += 1;
  state.consecutiveErrors += 1;
  state.lastErrorAt = new Date(now).toISOString();

  const classified = classifyErrorCooldownMs(err);
  if (classified.isCooldownWorthy) {
    state.cooldownUntil = now + classified.cooldownMs;
    state.cooldownReason = classified.reason;
  } else if (state.consecutiveErrors >= 3) {
    state.cooldownUntil = now + 20_000;
    state.cooldownReason = `${state.consecutiveErrors} consecutive errors`;
  }
}

export function resetPoolCooldowns(slotId?: string): void {
  if (slotId) {
    const state = slotHealthMap.get(slotId);
    if (state) {
      state.cooldownUntil = null;
      state.cooldownReason = null;
      state.consecutiveErrors = 0;
    }
    return;
  }
  for (const state of slotHealthMap.values()) {
    state.cooldownUntil = null;
    state.cooldownReason = null;
    state.consecutiveErrors = 0;
  }
}

export function clearPoolHealthForTests(): void {
  slotHealthMap.clear();
}

export function isSlotInCooldown(slotId: string, now = Date.now()): boolean {
  const state = slotHealthMap.get(slotId);
  if (!state || !state.cooldownUntil) return false;
  if (now >= state.cooldownUntil) {
    state.cooldownUntil = null;
    state.cooldownReason = null;
    return false;
  }
  return true;
}

export function getSlotHealthRecord(slot: PoolSlotInput, now = Date.now()): KeyHealthRecord {
  const state = slotHealthMap.get(slot.slotId);
  const {primaryRole, capabilities} = classifySlotCapabilities(slot);
  const activeCooldown =
    state?.cooldownUntil && now < state.cooldownUntil ? state.cooldownUntil : null;
  const remainingSec = activeCooldown ? Math.ceil((activeCooldown - now) / 1000) : 0;

  let status: KeyHealthRecord['status'] = 'healthy';
  if (activeCooldown) {
    status = 'cooldown';
  } else if (state && state.consecutiveErrors >= 2) {
    status = 'degraded';
  }

  return {
    slotId: slot.slotId,
    label: slot.label,
    providerName: slot.providerName,
    primaryRole,
    capabilities,
    status,
    cooldownUntil: activeCooldown,
    cooldownRemainingSec: remainingSec,
    cooldownReason: activeCooldown ? state?.cooldownReason ?? null : null,
    successCount: state?.successCount ?? 0,
    errorCount: state?.errorCount ?? 0,
    consecutiveErrors: state?.consecutiveErrors ?? 0,
    avgLatencyMs: state?.avgLatencyMs ?? null,
    lastUsedAt: state?.lastUsedAt ?? null,
    lastErrorAt: state?.lastErrorAt ?? null,
  };
}

export function getPoolSnapshot(slots: PoolSlotInput[], now = Date.now()): {
  totalKeys: number;
  healthyKeys: number;
  cooldownKeys: number;
  degradedKeys: number;
  totalCalls: number;
  avgLatencyMs: number | null;
  slots: KeyHealthRecord[];
} {
  const activeSlots = slots.filter((s) => s.apiKey.trim().length > 0);
  const records = activeSlots.map((s) => getSlotHealthRecord(s, now));
  const healthyKeys = records.filter((r) => r.status === 'healthy').length;
  const cooldownKeys = records.filter((r) => r.status === 'cooldown').length;
  const degradedKeys = records.filter((r) => r.status === 'degraded').length;
  const totalCalls = records.reduce((sum, r) => sum + r.successCount + r.errorCount, 0);
  const latencies = records
    .map((r) => r.avgLatencyMs)
    .filter((v): v is number => typeof v === 'number' && v > 0);
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : null;

  return {
    totalKeys: records.length,
    healthyKeys,
    cooldownKeys,
    degradedKeys,
    totalCalls,
    avgLatencyMs,
    slots: records,
  };
}

export function scoreSlotForRanking(slot: PoolSlotInput, now = Date.now()): number {
  const health = getSlotHealthRecord(slot, now);
  if (health.status === 'cooldown') {
    return 1_000_000 + health.cooldownRemainingSec * 1000;
  }
  const errorPenalty = health.consecutiveErrors * 50_000;
  const latencyScore = health.avgLatencyMs ?? 1500;
  return errorPenalty + latencyScore;
}

export function rankCandidateTargetsWithPool(
  candidates: PoolCandidateTarget[],
  configuredSlots: PoolSlotInput[],
  now = Date.now(),
): PoolCandidateTarget[] {
  const slotById = new Map(configuredSlots.map((s) => [s.slotId, s]));

  // Keep user-specified primary order when healthy, but push any slot currently in cooldown behind healthy ones
  const indexed = candidates.map((c, idx) => {
    const slot = slotById.get(c.slotId);
    const inCooldown = slot ? isSlotInCooldown(slot.slotId, now) : true;
    const state = slot ? slotHealthMap.get(slot.slotId) : undefined;
    const degradedPenalty = state && state.consecutiveErrors >= 2 ? 1 : 0;
    return {
      candidate: c,
      idx,
      tier: inCooldown ? 2 : degradedPenalty,
      latency: state?.avgLatencyMs ?? 9999,
    };
  });

  indexed.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.tier === 0 && a.idx === 0) return -1;
    if (b.tier === 0 && b.idx === 0) return 1;
    return a.idx - b.idx;
  });

  return indexed.map((item) => item.candidate);
}

export function pickFastestModelForSlot(slot: PoolSlotInput): ModelInfo | undefined {
  if (slot.defaultModels.length === 0) return undefined;
  return (
    slot.defaultModels.find((m) => {
      const id = m.id.toLowerCase();
      return (
        id.includes('flash-lite') ||
        id.includes('mini') ||
        id.includes('haiku') ||
        id.includes('versatile') ||
        id.includes('flash')
      );
    }) ?? slot.defaultModels[0]
  );
}

export function pickBestReasoningModelForSlot(slot: PoolSlotInput): ModelInfo | undefined {
  if (slot.defaultModels.length === 0) return undefined;
  return (
    slot.defaultModels.find((m) => {
      const id = m.id.toLowerCase();
      return (
        id.includes('neon') ||
        id.includes('hydrogen') ||
        id.includes('sonnet') ||
        id.includes('o3') ||
        id.includes('gpt-4.1') ||
        id.includes('reasoner') ||
        id.includes('r1') ||
        id.includes('grok-3') ||
        m.supportsThinking
      );
    }) ?? slot.defaultModels[0]
  );
}

export interface SwarmRosterSelection {
  planner: PoolCandidateTarget;
  workers: Array<{
    slotId: string;
    model: string;
    providerName: string;
    label: string;
    role: SlotCapability;
  }>;
  speedRacers: PoolCandidateTarget[];
  synthesizer: PoolCandidateTarget;
  fallbacks: PoolCandidateTarget[];
}

export function buildSwarmRosterFromPool(
  slots: PoolSlotInput[],
  explicitTargets: PoolCandidateTarget[] = [],
  now = Date.now(),
): SwarmRosterSelection {
  const activeSlots = slots
    .filter((s) => s.apiKey.trim().length > 0)
    .sort((a, b) => scoreSlotForRanking(a, now) - scoreSlotForRanking(b, now));

  if (activeSlots.length === 0) {
    throw new Error('No active API keys configured. Add at least one key in AI Key Vault.');
  }

  // Build deduplicated worker pool combining explicit targets and all active pool slots
  const workers: SwarmRosterSelection['workers'] = [];
  const seenKeys = new Set<string>();

  for (const t of explicitTargets) {
    const slot = activeSlots.find((s) => s.slotId === t.slotId);
    if (!slot) continue;
    const model = t.model || slot.defaultModels[0]?.id || 'gemini-4-hydrogen';
    const key = `${slot.slotId}::${model}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const {primaryRole} = classifySlotCapabilities(slot);
    workers.push({
      slotId: slot.slotId,
      model,
      providerName: slot.providerName,
      label: t.label || `${slot.label} · ${model}`,
      role: primaryRole,
    });
  }

  // Ensure every active slot in Vault contributes to the Swarm (up to 6 distinct workers)
  for (const slot of activeSlots) {
    if (workers.length >= 6) break;
    const alreadyHasSlot = workers.some((w) => w.slotId === slot.slotId);
    if (alreadyHasSlot && activeSlots.length > 1) continue;

    const bestModel = pickBestReasoningModelForSlot(slot) ?? slot.defaultModels[0];
    const modelId = bestModel?.id || 'gemini-4-hydrogen';
    const key = `${slot.slotId}::${modelId}`;
    if (seenKeys.has(key)) {
      // If only 1 slot exists, add a second complementary model (e.g., fast model alongside deep model)
      if (activeSlots.length === 1 && slot.defaultModels.length > 1) {
        const altModel =
          slot.defaultModels.find((m) => m.id !== modelId) ?? slot.defaultModels[1];
        if (altModel) {
          const altKey = `${slot.slotId}::${altModel.id}`;
          if (!seenKeys.has(altKey)) {
            seenKeys.add(altKey);
            workers.push({
              slotId: slot.slotId,
              model: altModel.id,
              providerName: slot.providerName,
              label: `${slot.label} · ${altModel.label}`,
              role: 'speed',
            });
          }
        }
      }
      continue;
    }

    seenKeys.add(key);
    const {primaryRole} = classifySlotCapabilities(slot);
    workers.push({
      slotId: slot.slotId,
      model: modelId,
      providerName: slot.providerName,
      label: `${slot.label} · ${bestModel?.label || modelId}`,
      role: primaryRole,
    });
  }

  // Prefer strongest healthy reasoning slot for Planner & Synthesizer
  const reasoningSlot =
    activeSlots.find((s) => classifySlotCapabilities(s).capabilities.includes('reasoning')) ??
    activeSlots[0];
  const synthModel = pickBestReasoningModelForSlot(reasoningSlot)?.id || 'gemini-4-hydrogen';
  const plannerModel = pickFastestModelForSlot(reasoningSlot)?.id || synthModel;

  const synthesizer: PoolCandidateTarget = {
    slotId: reasoningSlot.slotId,
    model: synthModel,
    label: `${reasoningSlot.providerName} · ${synthModel}`,
  };
  const planner: PoolCandidateTarget = {
    slotId: reasoningSlot.slotId,
    model: plannerModel,
    label: `${reasoningSlot.providerName} · ${plannerModel}`,
  };

  // Speed racers: fastest models across distinct healthy slots (max 3)
  const speedRacers: PoolCandidateTarget[] = activeSlots.slice(0, 3).map((slot) => {
    const fast = pickFastestModelForSlot(slot);
    const modelId = fast?.id || slot.defaultModels[0]?.id || 'gemini-3.5-flash-lite';
    return {
      slotId: slot.slotId,
      model: modelId,
      label: `${slot.providerName} · ${fast?.label || modelId}`,
    };
  });

  // Failovers: all healthy targets excluding synthesizer
  const fallbacks: PoolCandidateTarget[] = activeSlots
    .flatMap((slot) =>
      slot.defaultModels.slice(0, 2).map((m) => ({
        slotId: slot.slotId,
        model: m.id,
        label: `${slot.providerName} · ${m.label}`,
      })),
    )
    .filter(
      (t) => !(t.slotId === synthesizer.slotId && t.model === synthesizer.model),
    );

  return {
    planner,
    workers,
    speedRacers,
    synthesizer,
    fallbacks,
  };
}
