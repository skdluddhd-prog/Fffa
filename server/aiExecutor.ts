import {ThinkingLevel} from '@google/genai';
import {
  collectConfiguredSlots,
  createGeminiClient,
  formatProviderError,
  type ProviderSlotInternal,
} from './aiProviders.ts';
import {
  markSlotError,
  markSlotSuccess,
  rankCandidateTargetsWithPool,
} from './swarm/keyPool.ts';

export interface IncomingAttachment {
  mimeType: string;
  data: string;
  name?: string;
}

export interface IncomingMessage {
  role: 'user' | 'assistant';
  text: string;
  attachment?: IncomingAttachment;
}

export interface ModelTarget {
  slotId: string;
  model: string;
  label?: string;
}

export interface SpecialistTarget extends ModelTarget {
  role: string;
  providerName?: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface FailoverEvent {
  fromLabel: string;
  toLabel: string;
  reason: string;
}

export interface ExecutionMetrics {
  ttftMs: number;
  totalMs: number;
  thinkingUsed: string;
  modelUsed: string;
}

export interface ExecutionResult {
  text: string;
  thinkingText?: string;
  sources: GroundingSource[];
  usedTarget: ModelTarget;
  failovers: FailoverEvent[];
  metrics?: ExecutionMetrics;
}

export type DebateParticipationType = 'active' | 'targeted' | 'watchdog' | 'judge';

export interface DebateSeatInput extends ModelTarget {
  seatId: string;
  roleName: string;
  participation: DebateParticipationType;
  voicePersona: string;
  enabled: boolean;
}

export interface DebateConfigInput {
  seats: DebateSeatInput[];
  hardGlobalRules?: string;
  autoPerfectionEnabled?: boolean;
  liveWatchdogEnabled?: boolean;
  voiceReadoutEnabled?: boolean;
}

export interface DebateTurnOutput {
  seatId: string;
  roleName: string;
  participation: DebateParticipationType;
  voicePersona: string;
  slotId: string;
  model: string;
  round: number;
  phase: 'opening' | 'critique' | 'watchdog' | 'refinement';
  output: string;
  sources: GroundingSource[];
  ok: boolean;
}

function normalizeModelId(model: string): string {
  const clean = model.trim();
  if (clean === 'gemini-3.1-flash-lite') return 'gemini-3.5-flash-lite';
  return clean;
}

function classifyPromptComplexity(
  promptText: string,
  historyLen: number,
): 'simple' | 'moderate' | 'complex' {
  const clean = promptText.trim();
  if (!clean) return 'simple';
  const words = clean.split(/\s+/).length;
  const hasCodeOrStructure =
    clean.includes('```') ||
    /[{}();=>]{3,}/.test(clean) ||
    clean.split('\n').length >= 4;
  const complexKeywords =
    /\b(architect|architecture|debug|refactor|optimize|security|vulnerability|audit|prove|theorem|compare|trade-?offs?|algorithm|database|schema|migration|concurrent|distributed|typescript|react|express|sql|bug|error|stacktrace|fix)\b|বিস্তারিত|বিশ্লেষণ|তুলনা|আর্কিটেকচার|ডাটাবেস|সিকিউরিটি|সমাধান|ডিজাইন/i;

  if (hasCodeOrStructure || words >= 38 || complexKeywords.test(clean)) {
    return 'complex';
  }
  if (words >= 15 || historyLen >= 6) {
    return 'moderate';
  }
  return 'simple';
}

export function resolveEffectiveThinkingPreset(
  requested: string | undefined,
  model: string,
  messages: IncomingMessage[],
): 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH' | undefined {
  if (!requested) return 'LOW';
  const normalized = requested.toUpperCase();
  if (normalized === 'AUTO') {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    const complexity = classifyPromptComplexity(lastUser?.text ?? '', messages.length);
    const hasImage = Boolean(lastUser?.attachment);
    if (complexity === 'complex' || hasImage) {
      return model === 'gemini-4-neon' ? 'XHIGH' : 'HIGH';
    }
    if (complexity === 'moderate') {
      return 'MEDIUM';
    }
    return model === 'gemini-3.5-flash-lite' ? 'MINIMAL' : 'LOW';
  }
  if (
    normalized === 'MINIMAL' ||
    normalized === 'LOW' ||
    normalized === 'MEDIUM' ||
    normalized === 'HIGH' ||
    normalized === 'XHIGH'
  ) {
    return normalized;
  }
  return 'MEDIUM';
}

function resolveThinkingLevel(
  model: string,
  requested?: string,
): ThinkingLevel | undefined {
  if (!requested) return undefined;
  if (model === 'gemini-4-hydrogen' || model === 'gemini-4-neon') {
    if (requested === 'LOW' || requested === 'MINIMAL') return ThinkingLevel.LOW;
    if (requested === 'MEDIUM') return ThinkingLevel.MEDIUM;
    if (requested === 'HIGH') return ThinkingLevel.HIGH;
    if (requested === 'XHIGH') return ThinkingLevel.XHIGH;
    return ThinkingLevel.HIGH;
  }
  if (model === 'gemini-4-argon' || model === 'gemini-4-carbon') {
    if (requested === 'LOW' || requested === 'MINIMAL') return ThinkingLevel.LOW;
    if (requested === 'MEDIUM') return ThinkingLevel.MEDIUM;
    if (requested === 'HIGH' || requested === 'XHIGH') return ThinkingLevel.HIGH;
    return ThinkingLevel.MEDIUM;
  }
  if (model === 'gemini-3.5-flash-lite' || model === 'gemini-3.1-flash-lite') {
    if (requested === 'MINIMAL') return ThinkingLevel.MINIMAL;
    return ThinkingLevel.LOW;
  }
  return undefined;
}

function buildEffectiveSystemInstruction(
  base?: string,
  verifyAccuracy?: boolean,
): string | undefined {
  const parts: string[] = [];
  if (base?.trim()) parts.push(base.trim());
  if (verifyAccuracy) {
    parts.push(
      '[VERIFIED ACCURACY PROTOCOL]: Think rigorously step-by-step internally, double-check all logic, calculations, code syntax, and edge cases before replying, never fabricate citations/APIs/numbers, and present a clear, accurate, direct answer.',
    );
  }
  return parts.length > 0 ? parts.join('\n\n') : undefined;
}

function findSlot(slotId: string): ProviderSlotInternal | undefined {
  const slots = collectConfiguredSlots();
  return slots.find((s) => s.slotId === slotId && s.apiKey.length > 0);
}

function extractGroundingSources(rawChunks: unknown): GroundingSource[] {
  if (!Array.isArray(rawChunks)) return [];
  const seen = new Set<string>();
  const sources: GroundingSource[] = [];
  for (const chunk of rawChunks) {
    const web = (chunk as {web?: {uri?: string; title?: string}})?.web;
    if (web?.uri && !seen.has(web.uri)) {
      seen.add(web.uri);
      sources.push({
        uri: web.uri,
        title: web.title || web.uri,
      });
    }
  }
  return sources;
}

export async function runModelStream(params: {
  slotId: string;
  model: string;
  messages: IncomingMessage[];
  systemInstruction?: string;
  thinkingLevel?: string;
  enableSearch?: boolean;
  verifyAccuracy?: boolean;
  abortSignal?: AbortSignal;
  onDelta: (chunk: string) => void;
  onThinkingDelta?: (chunk: string) => void;
}): Promise<{
  text: string;
  thinkingText: string;
  sources: GroundingSource[];
  metrics: ExecutionMetrics;
}> {
  const startedAt = Date.now();
  try {
    const res = await runModelStreamInner(params);
    markSlotSuccess(params.slotId, res.metrics.totalMs || Date.now() - startedAt);
    return res;
  } catch (err) {
    if (!params.abortSignal?.aborted) {
      markSlotError(params.slotId, err);
    }
    throw err;
  }
}

async function runModelStreamInner(params: {
  slotId: string;
  model: string;
  messages: IncomingMessage[];
  systemInstruction?: string;
  thinkingLevel?: string;
  enableSearch?: boolean;
  verifyAccuracy?: boolean;
  abortSignal?: AbortSignal;
  onDelta: (chunk: string) => void;
  onThinkingDelta?: (chunk: string) => void;
}): Promise<{
  text: string;
  thinkingText: string;
  sources: GroundingSource[];
  metrics: ExecutionMetrics;
}> {
  if (params.abortSignal?.aborted) {
    throw new Error('Request aborted by client.');
  }
  const slot = findSlot(params.slotId);
  if (!slot) {
    throw new Error(`Provider slot "${params.slotId}" is not configured. Add it in AI Key Vault.`);
  }

  const startedAt = Date.now();
  let firstTokenAt: number | null = null;
  const markFirstToken = () => {
    if (firstTokenAt === null) {
      firstTokenAt = Date.now();
    }
  };

  let fullText = '';
  let fullThinking = '';
  let sources: GroundingSource[] = [];

  const rawModel = params.model || slot.defaultModels[0]?.id || 'gemini-4-hydrogen';
  const resolvedModel = slot.provider === 'gemini' ? normalizeModelId(rawModel) : rawModel;
  const effectivePreset = resolveEffectiveThinkingPreset(
    params.thinkingLevel,
    resolvedModel,
    params.messages,
  );
  const systemInstruction = buildEffectiveSystemInstruction(
    params.systemInstruction,
    params.verifyAccuracy,
  );

  if (slot.provider === 'gemini') {
    const ai = createGeminiClient(slot.apiKey, slot.baseUrl);

    const contents = params.messages.map((msg) => {
      const parts: Array<{text: string} | {inlineData: {mimeType: string; data: string}}> = [];
      if (msg.attachment?.data && msg.attachment?.mimeType) {
        parts.push({
          inlineData: {
            mimeType: msg.attachment.mimeType,
            data: msg.attachment.data,
          },
        });
      }
      parts.push({text: msg.text || ' '});
      return {
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts,
      };
    });

    const thinkingLevel = resolveThinkingLevel(resolvedModel, effectivePreset);
    const useSearch = Boolean(
      params.enableSearch &&
        (resolvedModel.includes('gemini-3') || resolvedModel.includes('gemini-4')),
    );

    const stream = await ai.models.generateContentStream({
      model: resolvedModel,
      contents,
      config: {
        ...(systemInstruction ? {systemInstruction} : {}),
        ...(thinkingLevel ? {thinkingConfig: {thinkingLevel}} : {}),
        ...(useSearch ? {tools: [{googleSearch: {}}]} : {}),
      },
    });

    for await (const chunk of stream) {
      if (params.abortSignal?.aborted) break;
      const parts = chunk.candidates?.[0]?.content?.parts;
      let emittedFromParts = false;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          const p = part as {text?: string; thought?: boolean};
          if (!p.text) continue;
          if (p.thought) {
            emittedFromParts = true;
            fullThinking += p.text;
            params.onThinkingDelta?.(p.text);
          } else {
            emittedFromParts = true;
            markFirstToken();
            fullText += p.text;
            params.onDelta(p.text);
          }
        }
      }
      if (!emittedFromParts && chunk.text) {
        markFirstToken();
        fullText += chunk.text;
        params.onDelta(chunk.text);
      }
      const chunks = chunk.candidates?.[0]?.groundingMetadata?.groundingChunks;
      if (chunks) {
        const extracted = extractGroundingSources(chunks);
        if (extracted.length > 0) {
          sources = extracted;
        }
      }
    }

    const totalMs = Math.max(1, Date.now() - startedAt);
    return {
      text: fullText,
      thinkingText: fullThinking,
      sources,
      metrics: {
        ttftMs: firstTokenAt ? Math.max(1, firstTokenAt - startedAt) : totalMs,
        totalMs,
        thinkingUsed: effectivePreset ?? 'DEFAULT',
        modelUsed: resolvedModel,
      },
    };
  }

  if (slot.provider === 'anthropic') {
    const model = resolvedModel || 'claude-sonnet-4-20250514';
    const anthropicBase = slot.baseUrl ?? 'https://api.anthropic.com/v1';
    const supportsClaudeThinking =
      model.includes('3-7') || model.includes('-4-') || model.includes('claude-4');
    const enableClaudeThinking =
      supportsClaudeThinking &&
      (effectivePreset === 'HIGH' || effectivePreset === 'XHIGH');
    const budgetTokens = effectivePreset === 'XHIGH' ? 8192 : 4096;

    const resp = await fetch(`${anthropicBase}/messages`, {
      method: 'POST',
      signal: params.abortSignal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': slot.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: enableClaudeThinking ? Math.max(10240, budgetTokens + 4096) : 4096,
        stream: true,
        ...(enableClaudeThinking
          ? {thinking: {type: 'enabled', budget_tokens: budgetTokens}}
          : {}),
        ...(systemInstruction ? {system: systemInstruction} : {}),
        messages: params.messages.map((m) => ({
          role: m.role,
          content: m.attachment
            ? [
                {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: m.attachment.mimeType,
                    data: m.attachment.data,
                  },
                },
                {type: 'text', text: m.text},
              ]
            : m.text,
        })),
      }),
    });

    if (!resp.ok || !resp.body) {
      const errText = await resp.text();
      throw new Error(`Anthropic error (${resp.status}): ${errText}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        if (params.abortSignal?.aborted) {
          await reader.cancel().catch(() => {});
          break;
        }
        const {done, value} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream: true});
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data: ')) continue;
          try {
            const parsed = JSON.parse(trimmed.slice(6));
            if (parsed.type === 'content_block_delta') {
              if (parsed.delta?.type === 'thinking_delta' && parsed.delta?.thinking) {
                fullThinking += parsed.delta.thinking;
                params.onThinkingDelta?.(parsed.delta.thinking);
              } else if (parsed.delta?.text) {
                markFirstToken();
                fullText += parsed.delta.text;
                params.onDelta(parsed.delta.text);
              }
            }
          } catch {
            // Ignore malformed SSE line
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    const totalMs = Math.max(1, Date.now() - startedAt);
    return {
      text: fullText,
      thinkingText: fullThinking,
      sources: [],
      metrics: {
        ttftMs: firstTokenAt ? Math.max(1, firstTokenAt - startedAt) : totalMs,
        totalMs,
        thinkingUsed: enableClaudeThinking ? effectivePreset ?? 'HIGH' : 'FAST',
        modelUsed: model,
      },
    };
  }

  // OpenAI-compatible streaming (OpenAI, Groq, DeepSeek, OpenRouter, Mistral, xAI, Together, Perplexity, Custom)
  const baseUrl = slot.baseUrl ?? 'https://api.openai.com/v1';
  const model = resolvedModel || slot.defaultModels[0]?.id || 'gpt-4.1-mini';

  const openAiMessages = [
    ...(systemInstruction ? [{role: 'system', content: systemInstruction}] : []),
    ...params.messages.map((m) => ({
      role: m.role,
      content: m.attachment
        ? [
            {type: 'text', text: m.text},
            {
              type: 'image_url',
              image_url: {
                url: `data:${m.attachment.mimeType};base64,${m.attachment.data}`,
              },
            },
          ]
        : m.text,
    })),
  ];

  const supportsReasoningEffort = /(?:^|\/|-)(?:o1|o3|o4|gpt-5)(?:-|$)|grok-3-mini/i.test(model);
  const mappedReasoningEffort =
    effectivePreset === 'XHIGH' || effectivePreset === 'HIGH'
      ? 'high'
      : effectivePreset === 'MEDIUM'
        ? 'medium'
        : 'low';

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    signal: params.abortSignal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${slot.apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: openAiMessages,
      stream: true,
      ...(supportsReasoningEffort ? {reasoning_effort: mappedReasoningEffort} : {}),
    }),
  });

  if (!resp.ok || !resp.body) {
    const errText = await resp.text();
    throw new Error(`${slot.providerName} error (${resp.status}): ${errText}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let insideThinkTag = false;
  let tagCarry = '';

  const emitCleanedContent = (chunkText: string) => {
    let combined = tagCarry + chunkText;
    tagCarry = '';

    while (combined.length > 0) {
      if (!insideThinkTag) {
        const openIdx = combined.indexOf('<think>');
        if (openIdx === -1) {
          const partialMatch = combined.match(/<t(?:h(?:i(?:n(?:k)?)?)?)?$/);
          if (partialMatch && partialMatch.index !== undefined) {
            const safe = combined.slice(0, partialMatch.index);
            if (safe) {
              markFirstToken();
              fullText += safe;
              params.onDelta(safe);
            }
            tagCarry = combined.slice(partialMatch.index);
          } else {
            markFirstToken();
            fullText += combined;
            params.onDelta(combined);
          }
          break;
        }
        const before = combined.slice(0, openIdx);
        if (before) {
          markFirstToken();
          fullText += before;
          params.onDelta(before);
        }
        insideThinkTag = true;
        combined = combined.slice(openIdx + 7);
      } else {
        const closeIdx = combined.indexOf('</think>');
        if (closeIdx === -1) {
          const partialMatch = combined.match(/<\/(?:t(?:h(?:i(?:n(?:k)?)?)?)?)?$/);
          if (partialMatch && partialMatch.index !== undefined) {
            const safeThink = combined.slice(0, partialMatch.index);
            if (safeThink) {
              fullThinking += safeThink;
              params.onThinkingDelta?.(safeThink);
            }
            tagCarry = combined.slice(partialMatch.index);
          } else {
            fullThinking += combined;
            params.onThinkingDelta?.(combined);
          }
          break;
        }
        const thoughtSlice = combined.slice(0, closeIdx);
        if (thoughtSlice) {
          fullThinking += thoughtSlice;
          params.onThinkingDelta?.(thoughtSlice);
        }
        insideThinkTag = false;
        combined = combined.slice(closeIdx + 8);
      }
    }
  };

  try {
    while (true) {
      if (params.abortSignal?.aborted) {
        await reader.cancel().catch(() => {});
        break;
      }
      const {done, value} = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, {stream: true});
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data: ')) continue;
        const payload = trimmed.slice(6);
        if (payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload);
          const choiceDelta = parsed.choices?.[0]?.delta as
            | {content?: string; reasoning_content?: string; reasoning?: string}
            | undefined;
          const reasoningDelta = choiceDelta?.reasoning_content ?? choiceDelta?.reasoning;
          if (reasoningDelta) {
            fullThinking += reasoningDelta;
            params.onThinkingDelta?.(reasoningDelta);
          }
          if (choiceDelta?.content) {
            emitCleanedContent(choiceDelta.content);
          }
        } catch {
          // Ignore malformed SSE line
        }
      }
    }
    if (tagCarry) {
      if (insideThinkTag) {
        fullThinking += tagCarry;
        params.onThinkingDelta?.(tagCarry);
      } else {
        markFirstToken();
        fullText += tagCarry;
        params.onDelta(tagCarry);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const totalMs = Math.max(1, Date.now() - startedAt);
  return {
    text: fullText,
    thinkingText: fullThinking,
    sources: [],
    metrics: {
      ttftMs: firstTokenAt ? Math.max(1, firstTokenAt - startedAt) : totalMs,
      totalMs,
      thinkingUsed: effectivePreset ?? 'DEFAULT',
      modelUsed: model,
    },
  };
}

export async function runModelOnce(params: {
  slotId: string;
  model: string;
  messages: IncomingMessage[];
  systemInstruction?: string;
  thinkingLevel?: string;
  enableSearch?: boolean;
  verifyAccuracy?: boolean;
  abortSignal?: AbortSignal;
}): Promise<{
  text: string;
  thinkingText: string;
  sources: GroundingSource[];
  metrics: ExecutionMetrics;
}> {
  return runModelStream({
    ...params,
    onDelta: () => {},
  });
}

export async function executeWithFailover(params: {
  primaryTarget: ModelTarget;
  fallbackTargets: ModelTarget[];
  messages: IncomingMessage[];
  systemInstruction?: string;
  thinkingLevel?: string;
  enableSearch?: boolean;
  verifyAccuracy?: boolean;
  stream?: boolean;
  abortSignal?: AbortSignal;
  onDelta?: (chunk: string) => void;
  onThinkingDelta?: (chunk: string) => void;
  onFailover?: (event: FailoverEvent) => void;
}): Promise<ExecutionResult> {
  const configuredSlots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);

  // Deduplicate ordered candidate targets: Primary -> Explicit Backups -> Any remaining configured slots
  const candidates: ModelTarget[] = [];
  const seen = new Set<string>();

  const pushUnique = (t: ModelTarget) => {
    const key = `${t.slotId}::${t.model}`;
    if (!seen.has(key) && findSlot(t.slotId)) {
      seen.add(key);
      candidates.push(t);
    }
  };

  pushUnique(params.primaryTarget);
  for (const fb of params.fallbackTargets) {
    pushUnique(fb);
  }
  for (const slot of configuredSlots) {
    for (const fallbackModel of slot.defaultModels) {
      pushUnique({
        slotId: slot.slotId,
        model: fallbackModel.id,
        label: `${slot.providerName} · ${fallbackModel.label}`,
      });
    }
  }

  if (candidates.length === 0) {
    throw new Error('No active API keys are configured. Add a key in AI Key Vault.');
  }

  const rankedCandidates = rankCandidateTargetsWithPool(candidates, configuredSlots);

  const failovers: FailoverEvent[] = [];
  if (
    rankedCandidates[0].slotId !== params.primaryTarget.slotId ||
    rankedCandidates[0].model !== params.primaryTarget.model
  ) {
    const ev: FailoverEvent = {
      fromLabel:
        params.primaryTarget.label ||
        `${params.primaryTarget.slotId} (${params.primaryTarget.model})`,
      toLabel:
        rankedCandidates[0].label || `${rankedCandidates[0].slotId} (${rankedCandidates[0].model})`,
      reason: findSlot(params.primaryTarget.slotId)
        ? 'Primary key rotated via Infinite Pool cooldown'
        : 'Primary King secret not configured',
    };
    failovers.push(ev);
    params.onFailover?.(ev);
  }
  let lastError: unknown = null;

  for (let i = 0; i < rankedCandidates.length; i++) {
    if (params.abortSignal?.aborted) {
      throw new Error('Execution aborted by client.');
    }
    const target = rankedCandidates[i];
    const targetLabel = target.label || `${target.slotId} (${target.model})`;
    try {
      let buffered = '';
      const result = await runModelStream({
        slotId: target.slotId,
        model: target.model,
        messages: params.messages,
        systemInstruction: params.systemInstruction,
        thinkingLevel: params.thinkingLevel,
        enableSearch: params.enableSearch,
        verifyAccuracy: params.verifyAccuracy,
        abortSignal: params.abortSignal,
        onDelta: (chunk) => {
          buffered += chunk;
          if (params.stream && params.onDelta) {
            params.onDelta(chunk);
          }
        },
        onThinkingDelta: (chunk) => {
          if (params.stream && params.onThinkingDelta) {
            params.onThinkingDelta(chunk);
          }
        },
      });
      return {
        text: result.text || buffered,
        thinkingText: result.thinkingText,
        sources: result.sources,
        usedTarget: target,
        failovers,
        metrics: result.metrics,
      };
    } catch (err) {
      lastError = err;
      const nextTarget = rankedCandidates[i + 1];
      if (nextTarget) {
        const nextLabel = nextTarget.label || `${nextTarget.slotId} (${nextTarget.model})`;
        const event: FailoverEvent = {
          fromLabel: targetLabel,
          toLabel: nextLabel,
          reason: formatProviderError(err),
        };
        failovers.push(event);
        params.onFailover?.(event);
      }
    }
  }

  throw new Error(
    `All King candidates failed. Last error: ${formatProviderError(lastError)}`,
  );
}

interface OrchestrationPlan {
  strategy: 'direct' | 'delegate';
  rationale: string;
  delegations: Array<{
    slotId: string;
    model: string;
    role: string;
    subPrompt: string;
  }>;
}

function safeParseKingPlan(raw: string): OrchestrationPlan | null {
  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]) as Partial<OrchestrationPlan>;
    if (
      (parsed.strategy === 'direct' || parsed.strategy === 'delegate') &&
      Array.isArray(parsed.delegations)
    ) {
      return {
        strategy: parsed.strategy,
        rationale: String(parsed.rationale || 'Orchestrated by Master King AI'),
        delegations: parsed.delegations.filter(
          (d) => d && typeof d.slotId === 'string' && typeof d.model === 'string' && typeof d.subPrompt === 'string',
        ),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function shouldBypassPlannerForSpeed(
  userGoal: string,
  hasAttachment: boolean,
): boolean {
  if (hasAttachment) return false;
  const clean = userGoal.trim();
  const words = clean.split(/\s+/).length;
  const multiStepSignals =
    /\b(compare|architect|architecture|design|audit|review|security|debate|plan|strategy|build|refactor|benchmark|debug|analyze)\b|তুলনা|বিশ্লেষণ|আর্কিটেকচার|পরিকল্পনা/i;
  if (words <= 14 && !multiStepSignals.test(clean)) {
    return true;
  }
  return false;
}

export async function executeKingOrchestration(params: {
  kingTarget: ModelTarget;
  fallbackTargets: ModelTarget[];
  specialists: SpecialistTarget[];
  messages: IncomingMessage[];
  systemInstruction?: string;
  thinkingLevel?: string;
  enableSearch?: boolean;
  verifyAccuracy?: boolean;
  abortSignal?: AbortSignal;
  emit: (event: Record<string, unknown>) => void;
}): Promise<{finalText: string}> {
  const lastUserMessage = [...params.messages].reverse().find((m) => m.role === 'user');
  const userGoal = lastUserMessage?.text ?? '';

  const activeSpecialists = params.specialists.filter((s) => Boolean(findSlot(s.slotId)));

  // Fast-path directly to streaming when no specialists OR short conversational turn (eliminates 2-4s planner RTT)
  if (
    activeSpecialists.length === 0 ||
    shouldBypassPlannerForSpeed(userGoal, Boolean(lastUserMessage?.attachment))
  ) {
    if (params.abortSignal?.aborted) return {finalText: ''};
    params.emit({
      type: 'king_status',
      phase: 'direct',
      message:
        activeSpecialists.length === 0
          ? 'King AI streaming directly with automatic failover'
          : 'Fast-path direct King response (sub-second start)',
    });

    const directResult = await executeWithFailover({
      primaryTarget: params.kingTarget,
      fallbackTargets: params.fallbackTargets,
      messages: params.messages,
      systemInstruction: params.systemInstruction,
      thinkingLevel: params.thinkingLevel,
      enableSearch: params.enableSearch,
      verifyAccuracy: params.verifyAccuracy,
      stream: true,
      abortSignal: params.abortSignal,
      onDelta: (text) => params.emit({type: 'delta', text}),
      onThinkingDelta: (text) => params.emit({type: 'thinking_delta', text}),
      onFailover: (ev) => params.emit({type: 'failover', ...ev}),
    });

    if (params.abortSignal?.aborted) return {finalText: directResult.text};
    if (directResult.sources.length > 0) {
      params.emit({type: 'sources', sources: directResult.sources});
    }
    params.emit({
      type: 'king_complete',
      usedKing: directResult.usedTarget,
      failovers: directResult.failovers,
      metrics: directResult.metrics,
    });
    return {finalText: directResult.text};
  }

  if (params.abortSignal?.aborted) return {finalText: ''};

  // Step 1: King inspects prompt and specialist roster to decide delegation strategy
  params.emit({
    type: 'king_status',
    phase: 'planning',
    message: 'King AI analyzing task and selecting specialist AIs',
  });

  const rosterDescription = activeSpecialists
    .map(
      (s, idx) =>
        `${idx + 1}. slotId="${s.slotId}", model="${s.model}", role="${s.role}"${s.providerName ? `, provider="${s.providerName}"` : ''}`,
    )
    .join('\n');

  const plannerPrompt = `You are the Master Orchestrator ("King AI") managing a team of specialist AI models.
Available Specialists:
${rosterDescription}

User Request:
"""
${userGoal}
"""

Decide whether to answer directly ("direct") or delegate targeted sub-tasks to 1 to ${Math.min(4, activeSpecialists.length)} specialists ("delegate").
Use "delegate" whenever specialist expertise (e.g., Coding, Reasoning, Research, Writing) or cross-checking multiple AIs improves quality.
Respond ONLY with valid JSON matching this exact structure:
{
  "strategy": "direct" | "delegate",
  "rationale": "short 1-sentence reason",
  "delegations": [
    { "slotId": "...", "model": "...", "role": "...", "subPrompt": "exact prompt for this specialist" }
  ]
}`;

  const planResult = await executeWithFailover({
    primaryTarget: params.kingTarget,
    fallbackTargets: params.fallbackTargets,
    messages: [{role: 'user', text: plannerPrompt}],
    thinkingLevel: 'LOW',
    stream: false,
    abortSignal: params.abortSignal,
    onFailover: (ev) => params.emit({type: 'failover', ...ev}),
  });

  if (params.abortSignal?.aborted) return {finalText: ''};

  const parsedPlan = safeParseKingPlan(planResult.text);
  const validDelegations = (parsedPlan?.delegations ?? []).filter((d) =>
    activeSpecialists.some((s) => s.slotId === d.slotId),
  );

  if (!parsedPlan || parsedPlan.strategy === 'direct' || validDelegations.length === 0) {
    params.emit({
      type: 'king_status',
      phase: 'direct',
      message: parsedPlan?.rationale || 'King AI handling request directly',
    });

    const directResult = await executeWithFailover({
      primaryTarget: planResult.usedTarget,
      fallbackTargets: params.fallbackTargets,
      messages: params.messages,
      systemInstruction: params.systemInstruction,
      thinkingLevel: params.thinkingLevel,
      enableSearch: params.enableSearch,
      verifyAccuracy: params.verifyAccuracy,
      stream: true,
      abortSignal: params.abortSignal,
      onDelta: (text) => params.emit({type: 'delta', text}),
      onThinkingDelta: (text) => params.emit({type: 'thinking_delta', text}),
      onFailover: (ev) => params.emit({type: 'failover', ...ev}),
    });

    if (params.abortSignal?.aborted) return {finalText: directResult.text};
    if (directResult.sources.length > 0) {
      params.emit({type: 'sources', sources: directResult.sources});
    }
    params.emit({
      type: 'king_complete',
      usedKing: directResult.usedTarget,
      failovers: [...planResult.failovers, ...directResult.failovers],
      metrics: directResult.metrics,
    });
    return {finalText: directResult.text};
  }

  // Step 2: Dispatch delegated specialists in parallel
  params.emit({
    type: 'king_status',
    phase: 'delegating',
    message: parsedPlan.rationale,
    delegationCount: validDelegations.length,
  });

  const specialistOutputs = await Promise.all(
    validDelegations.map(async (task) => {
      const specialistMeta = activeSpecialists.find((s) => s.slotId === task.slotId);
      const targetModel = task.model || specialistMeta?.model || 'gemini-4-hydrogen';
      params.emit({
        type: 'specialist_start',
        slotId: task.slotId,
        model: targetModel,
        role: task.role,
        providerName: specialistMeta?.providerName ?? task.slotId,
      });

      try {
        const res = await runModelOnce({
          slotId: task.slotId,
          model: targetModel,
          messages: [
            {
              role: 'user',
              text: task.subPrompt,
              attachment: lastUserMessage?.attachment,
            },
          ],
          systemInstruction: `You are acting as the ${task.role} specialist inside a multi-AI ensemble. Deliver a thorough, precise response for your assigned sub-task.`,
          verifyAccuracy: params.verifyAccuracy,
          abortSignal: params.abortSignal,
        });
        params.emit({
          type: 'specialist_done',
          slotId: task.slotId,
          model: task.model,
          role: task.role,
          providerName: specialistMeta?.providerName ?? task.slotId,
          output: res.text,
          ok: true,
        });
        return {
          role: task.role,
          model: task.model,
          providerName: specialistMeta?.providerName ?? task.slotId,
          output: res.text,
          ok: true,
        };
      } catch (err) {
        const errorText = formatProviderError(err);
        params.emit({
          type: 'specialist_done',
          slotId: task.slotId,
          model: task.model,
          role: task.role,
          providerName: specialistMeta?.providerName ?? task.slotId,
          output: errorText,
          ok: false,
        });
        return {
          role: task.role,
          model: task.model,
          providerName: specialistMeta?.providerName ?? task.slotId,
          output: `Error: ${errorText}`,
          ok: false,
        };
      }
    }),
  );

  if (params.abortSignal?.aborted) return {finalText: ''};

  // Step 3: King reviews all specialist outputs and synthesizes final master response
  params.emit({
    type: 'king_status',
    phase: 'synthesizing',
    message: 'King AI reviewing specialist outputs and synthesizing final answer',
  });

  const synthesisContext = specialistOutputs
    .map(
      (s, i) =>
        `### Specialist ${i + 1}: ${s.role} (${s.providerName} · ${s.model})\n${s.output}`,
    )
    .join('\n\n');

  const finalMessages: IncomingMessage[] = [
    ...params.messages.slice(0, -1),
    {
      role: 'user',
      text: `Original User Request:
${userGoal}

Specialist Reports Collected by You:
${synthesisContext}

As the Master King AI, synthesize the specialist outputs above, resolve any contradictions, verify accuracy, and deliver one unified, complete, authoritative final answer to the user.`,
      attachment: lastUserMessage?.attachment,
    },
  ];

  const finalResult = await executeWithFailover({
    primaryTarget: planResult.usedTarget,
    fallbackTargets: params.fallbackTargets,
    messages: finalMessages,
    systemInstruction: params.systemInstruction,
    thinkingLevel: params.thinkingLevel,
    enableSearch: params.enableSearch,
    verifyAccuracy: params.verifyAccuracy,
    stream: true,
    abortSignal: params.abortSignal,
    onDelta: (text) => params.emit({type: 'delta', text}),
    onThinkingDelta: (text) => params.emit({type: 'thinking_delta', text}),
    onFailover: (ev) => params.emit({type: 'failover', ...ev}),
  });

  if (params.abortSignal?.aborted) return {finalText: finalResult.text};
  if (finalResult.sources.length > 0) {
    params.emit({type: 'sources', sources: finalResult.sources});
  }
  params.emit({
    type: 'king_complete',
    usedKing: finalResult.usedTarget,
    failovers: [...planResult.failovers, ...finalResult.failovers],
    metrics: finalResult.metrics,
  });
  return {finalText: finalResult.text};
}

function mergeSources(groups: GroundingSource[][]): GroundingSource[] {
  const seen = new Set<string>();
  const merged: GroundingSource[] = [];
  for (const list of groups) {
    for (const s of list) {
      if (s.uri && !seen.has(s.uri)) {
        seen.add(s.uri);
        merged.push(s);
      }
    }
  }
  return merged;
}

function buildSeatSystemPrompt(
  seat: DebateSeatInput,
  hardGlobalRules: string,
  baseSystemInstruction?: string,
): string {
  const sections: string[] = [
    `You are "${seat.roleName}" (participation mode: ${seat.participation}) in a structured multi-AI technical & strategic debate.`,
    `Adopt the communication persona: ${seat.voicePersona || 'Clear, analytical, and precise'}.`,
  ];
  if (hardGlobalRules.trim()) {
    sections.push(`MANDATORY HARD GLOBAL RULES (never violate):\n${hardGlobalRules.trim()}`);
  }
  if (baseSystemInstruction?.trim()) {
    sections.push(`Workspace System Instruction:\n${baseSystemInstruction.trim()}`);
  }
  return sections.join('\n\n');
}

export async function executeDebateOrchestration(params: {
  debateConfig: DebateConfigInput;
  kingTarget?: ModelTarget;
  fallbackTargets: ModelTarget[];
  messages: IncomingMessage[];
  systemInstruction?: string;
  thinkingLevel?: string;
  enableSearch?: boolean;
  verifyAccuracy?: boolean;
  abortSignal?: AbortSignal;
  emit: (event: Record<string, unknown>) => void;
}): Promise<{finalText: string}> {
  const configuredSlots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
  if (configuredSlots.length === 0) {
    throw new Error('No active API keys configured. Add a key in AI Key Vault.');
  }

  const lastUserMessage = [...params.messages].reverse().find((m) => m.role === 'user');
  const userGoal = lastUserMessage?.text ?? '';
  const hardRules = params.debateConfig.hardGlobalRules?.trim() ?? '';
  const autoPerfection = params.debateConfig.autoPerfectionEnabled !== false;
  const liveWatchdog = params.debateConfig.liveWatchdogEnabled !== false;

  const enabledSeats = params.debateConfig.seats.filter((s) => s.enabled);
  const judgeSeat = enabledSeats.find((s) => s.participation === 'judge');
  let activeSeats = enabledSeats.filter((s) => s.participation === 'active');
  const targetedSeats = enabledSeats.filter((s) => s.participation === 'targeted');
  const watchdogSeats = liveWatchdog
    ? enabledSeats.filter((s) => s.participation === 'watchdog')
    : [];

  // Ensure at least one proposer drafts an opening position
  if (activeSeats.length === 0) {
    const fallbackSlot = configuredSlots[0];
    const seedSeat =
      enabledSeats.find((s) => s.participation !== 'judge') ??
      judgeSeat ?? {
        seatId: 'seat-default-proposer',
        roleName: 'Lead Architect',
        participation: 'active' as const,
        voicePersona: 'Clear & Authoritative',
        slotId: fallbackSlot.slotId,
        model: fallbackSlot.defaultModels[0]?.id || 'gemini-4-hydrogen',
        enabled: true,
      };
    activeSeats = [{...seedSeat, participation: 'active'}];
  }

  const judgeTarget: ModelTarget = judgeSeat
    ? {
        slotId: judgeSeat.slotId,
        model: judgeSeat.model,
        label: `${judgeSeat.roleName} · ${judgeSeat.model}`,
      }
    : params.kingTarget?.slotId
      ? params.kingTarget
      : {
          slotId: configuredSlots[0].slotId,
          model: configuredSlots[0].defaultModels[0]?.id || 'gemini-4-hydrogen',
          label: `${configuredSlots[0].providerName} · Consensus Judge`,
        };

  const allTurns: DebateTurnOutput[] = [];
  const runSeatTurn = async (
    seat: DebateSeatInput,
    round: number,
    phase: DebateTurnOutput['phase'],
    promptText: string,
  ): Promise<DebateTurnOutput> => {
    params.emit({
      type: 'debate_seat_start',
      seatId: seat.seatId,
      roleName: seat.roleName,
      participation: seat.participation,
      voicePersona: seat.voicePersona,
      slotId: seat.slotId,
      model: seat.model,
      round,
      phase,
    });

    try {
      const seatResult = await runModelOnce({
        slotId: seat.slotId,
        model: seat.model,
        messages: [
          ...(phase === 'opening' ? params.messages.slice(0, -1) : []),
          {
            role: 'user',
            text: promptText,
            attachment: lastUserMessage?.attachment,
          },
        ],
        systemInstruction: buildSeatSystemPrompt(seat, hardRules, params.systemInstruction),
        thinkingLevel: params.thinkingLevel,
        enableSearch: params.enableSearch,
        verifyAccuracy: params.verifyAccuracy,
        abortSignal: params.abortSignal,
      });

      const turn: DebateTurnOutput = {
        seatId: seat.seatId,
        roleName: seat.roleName,
        participation: seat.participation,
        voicePersona: seat.voicePersona,
        slotId: seat.slotId,
        model: seat.model,
        round,
        phase,
        output: seatResult.text,
        sources: seatResult.sources,
        ok: true,
      };
      allTurns.push(turn);
      params.emit({type: 'debate_seat_turn', turn});
      return turn;
    } catch (err) {
      const turn: DebateTurnOutput = {
        seatId: seat.seatId,
        roleName: seat.roleName,
        participation: seat.participation,
        voicePersona: seat.voicePersona,
        slotId: seat.slotId,
        model: seat.model,
        round,
        phase,
        output: formatProviderError(err),
        sources: [],
        ok: false,
      };
      allTurns.push(turn);
      params.emit({type: 'debate_seat_turn', turn});
      return turn;
    }
  };

  if (params.abortSignal?.aborted) return {finalText: ''};

  // Phase 1: Opening Proposals
  params.emit({
    type: 'debate_status',
    phase: 'opening',
    round: 1,
    message: `Round 1: ${activeSeats.length} active seat(s) formulating opening proposals`,
  });

  const openingTurns = await Promise.all(
    activeSeats.map((seat) =>
      runSeatTurn(
        seat,
        1,
        'opening',
        `Task / Prompt:\n${userGoal}\n\nPresent your strongest, concrete, well-reasoned architectural or analytical proposal. Address edge cases and justify key trade-offs.`,
      ),
    ),
  );

  if (params.abortSignal?.aborted) return {finalText: ''};

  const openingSummary = openingTurns
    .map((t) => `### [${t.roleName}] (${t.model})\n${t.output}`)
    .join('\n\n');

  // Phase 2: Targeted Adversarial Critique & Live Watchdog Audit (run concurrently!)
  let critiqueTurns: DebateTurnOutput[] = [];
  let watchdogTurns: DebateTurnOutput[] = [];

  if (targetedSeats.length > 0 || watchdogSeats.length > 0) {
    params.emit({
      type: 'debate_status',
      phase: targetedSeats.length > 0 ? 'critique' : 'watchdog',
      round: 1,
      message: `Adversarial challenge & Watchdog compliance audit running across ${targetedSeats.length + watchdogSeats.length} seat(s)`,
    });

    const [critiques, audits] = await Promise.all([
      Promise.all(
        targetedSeats.map((seat) =>
          runSeatTurn(
            seat,
            1,
            'critique',
            `Original Request:\n${userGoal}\n\nOpening Proposals:\n${openingSummary}\n\nAct as a strict challenger. Identify concrete flaws, hidden assumptions, scalability bottlenecks, missing failure modes, and better alternatives.`,
          ),
        ),
      ),
      Promise.all(
        watchdogSeats.map((seat) =>
          runSeatTurn(
            seat,
            1,
            'watchdog',
            `Original Request:\n${userGoal}\n\nOpening Proposals:\n${openingSummary}\n\nPerform a concise security, reliability, and rule-compliance audit. Explicitly verify adherence to all Hard Global Rules and highlight any violations or risks.`,
          ),
        ),
      ),
    ]);

    critiqueTurns = critiques;
    watchdogTurns = audits;
  }

  if (params.abortSignal?.aborted) return {finalText: ''};

  const critiqueContext = [...critiqueTurns, ...watchdogTurns]
    .map((t) => `### [${t.roleName} · ${t.phase.toUpperCase()}] (${t.model})\n${t.output}`)
    .join('\n\n');

  // Phase 3: Auto-Perfection Refinement Round (Round 2)
  let roundsCompleted = 1;
  let refinementTurns: DebateTurnOutput[] = [];
  if (autoPerfection && critiqueContext.trim().length > 0) {
    roundsCompleted = 2;
    params.emit({
      type: 'debate_status',
      phase: 'refinement',
      round: 2,
      message: 'Round 2 (Auto-Perfection): Active seats refining proposals against critiques & watchdog findings',
    });

    refinementTurns = await Promise.all(
      activeSeats.map((seat, idx) => {
        const priorTurn = openingTurns[idx];
        return runSeatTurn(
          seat,
          2,
          'refinement',
          `Original Request:\n${userGoal}\n\nYour Round 1 Proposal:\n${priorTurn?.output ?? ''}\n\nCritiques & Watchdog Audit Findings:\n${critiqueContext}\n\nProduce an upgraded, hardened revision that resolves every valid criticism and satisfies every Hard Global Rule.`,
        );
      }),
    );
  }

  if (params.abortSignal?.aborted) return {finalText: ''};

  // Phase 4: Consensus Judge Final Verdict (streaming with failover protection)
  params.emit({
    type: 'debate_status',
    phase: 'verdict',
    round: roundsCompleted,
    message: `Consensus Judge (${judgeTarget.label || judgeTarget.model}) synthesizing final decision`,
  });

  const fullTranscript = [
    `## Round 1 — Opening Proposals\n${openingSummary}`,
    critiqueTurns.length > 0
      ? `## Round 1 — Challenger Critiques\n${critiqueTurns
          .map((t) => `### ${t.roleName}\n${t.output}`)
          .join('\n\n')}`
      : '',
    watchdogTurns.length > 0
      ? `## Watchdog Compliance & Security Audit\n${watchdogTurns
          .map((t) => `### ${t.roleName}\n${t.output}`)
          .join('\n\n')}`
      : '',
    refinementTurns.length > 0
      ? `## Round 2 — Auto-Perfected Proposals\n${refinementTurns
          .map((t) => `### ${t.roleName}\n${t.output}`)
          .join('\n\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const judgeResult = await executeWithFailover({
    primaryTarget: judgeTarget,
    fallbackTargets: params.fallbackTargets,
    messages: [
      ...params.messages.slice(0, -1),
      {
        role: 'user',
        text: `Original User Request:\n${userGoal}\n\n${hardRules ? `Hard Global Rules:\n${hardRules}\n\n` : ''}Complete Multi-Seat Debate Transcript:\n${fullTranscript}\n\nAs the Consensus Judge (${judgeSeat?.roleName ?? 'Consensus Judge'}), evaluate all arguments, state which objections were decisive, verify 100% compliance with Hard Global Rules, and deliver the final, complete, authoritative solution.`,
        attachment: lastUserMessage?.attachment,
      },
    ],
    systemInstruction: judgeSeat
      ? buildSeatSystemPrompt(judgeSeat, hardRules, params.systemInstruction)
      : params.systemInstruction,
    thinkingLevel: params.thinkingLevel,
    enableSearch: params.enableSearch,
    verifyAccuracy: params.verifyAccuracy,
    stream: true,
    abortSignal: params.abortSignal,
    onDelta: (text) => params.emit({type: 'delta', text}),
    onThinkingDelta: (text) => params.emit({type: 'thinking_delta', text}),
    onFailover: (ev) => params.emit({type: 'failover', ...ev}),
  });

  if (params.abortSignal?.aborted) return {finalText: judgeResult.text};

  const combinedSources = mergeSources([
    judgeResult.sources,
    ...allTurns.map((t) => t.sources),
  ]);
  if (combinedSources.length > 0) {
    params.emit({type: 'sources', sources: combinedSources});
  }

  params.emit({
    type: 'debate_complete',
    roundsCompleted,
    totalTurns: allTurns.length,
    usedJudge: judgeResult.usedTarget,
    failovers: judgeResult.failovers,
    metrics: judgeResult.metrics,
  });
  return {finalText: judgeResult.text};
}
