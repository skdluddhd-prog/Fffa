import {ThinkingLevel} from '@google/genai';
import {
  collectConfiguredSlots,
  createGeminiClient,
  formatProviderError,
  type ProviderSlotInternal,
} from './aiProviders.ts';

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

export interface ExecutionResult {
  text: string;
  sources: GroundingSource[];
  usedTarget: ModelTarget;
  failovers: FailoverEvent[];
}

function resolveThinkingLevel(
  model: string,
  requested?: string,
): ThinkingLevel | undefined {
  if (!requested) return undefined;
  if (model === 'gemini-4-hydrogen' || model === 'gemini-4-neon') {
    if (requested === 'LOW') return ThinkingLevel.LOW;
    if (requested === 'MEDIUM') return ThinkingLevel.MEDIUM;
    if (requested === 'HIGH') return ThinkingLevel.HIGH;
    if (requested === 'XHIGH') return ThinkingLevel.XHIGH;
    return ThinkingLevel.HIGH;
  }
  if (model === 'gemini-4-argon' || model === 'gemini-4-carbon') {
    if (requested === 'LOW') return ThinkingLevel.LOW;
    if (requested === 'MEDIUM') return ThinkingLevel.MEDIUM;
    if (requested === 'HIGH') return ThinkingLevel.HIGH;
    return ThinkingLevel.MEDIUM;
  }
  if (model === 'gemini-3.1-flash-lite') {
    if (requested === 'MINIMAL') return ThinkingLevel.MINIMAL;
    if (requested === 'LOW') return ThinkingLevel.LOW;
    return ThinkingLevel.MINIMAL;
  }
  return undefined;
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
  onDelta: (chunk: string) => void;
}): Promise<{text: string; sources: GroundingSource[]}> {
  const slot = findSlot(params.slotId);
  if (!slot) {
    throw new Error(`Provider slot "${params.slotId}" is not configured in Settings > Secrets.`);
  }

  let fullText = '';
  let sources: GroundingSource[] = [];

  if (slot.provider === 'gemini') {
    const model = params.model || slot.defaultModels[0]?.id || 'gemini-4-hydrogen';
    const ai = createGeminiClient(slot.apiKey);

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

    const thinkingLevel = resolveThinkingLevel(model, params.thinkingLevel);
    const useSearch = Boolean(
      params.enableSearch && (model.includes('gemini-3') || model.includes('gemini-4')),
    );

    const stream = await ai.models.generateContentStream({
      model,
      contents,
      config: {
        ...(params.systemInstruction?.trim()
          ? {systemInstruction: params.systemInstruction.trim()}
          : {}),
        ...(thinkingLevel ? {thinkingConfig: {thinkingLevel}} : {}),
        ...(useSearch ? {tools: [{googleSearch: {}}]} : {}),
      },
    });

    for await (const chunk of stream) {
      if (chunk.text) {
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

    return {text: fullText, sources};
  }

  if (slot.provider === 'anthropic') {
    const model = params.model || 'claude-3-7-sonnet-latest';
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': slot.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        stream: true,
        ...(params.systemInstruction?.trim()
          ? {system: params.systemInstruction.trim()}
          : {}),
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

    while (true) {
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
          if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
            fullText += parsed.delta.text;
            params.onDelta(parsed.delta.text);
          }
        } catch {
          // Ignore malformed SSE line
        }
      }
    }

    return {text: fullText, sources: []};
  }

  // OpenAI-compatible streaming (OpenAI, Groq, DeepSeek, OpenRouter, Mistral, xAI, Together, Perplexity, Custom)
  const baseUrl = slot.baseUrl ?? 'https://api.openai.com/v1';
  const model = params.model || slot.defaultModels[0]?.id || 'gpt-4o-mini';

  const openAiMessages = [
    ...(params.systemInstruction?.trim()
      ? [{role: 'system', content: params.systemInstruction.trim()}]
      : []),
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

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${slot.apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: openAiMessages,
      stream: true,
    }),
  });

  if (!resp.ok || !resp.body) {
    const errText = await resp.text();
    throw new Error(`${slot.providerName} error (${resp.status}): ${errText}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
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
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) {
          fullText += delta;
          params.onDelta(delta);
        }
      } catch {
        // Ignore malformed SSE line
      }
    }
  }

  return {text: fullText, sources: []};
}

export async function runModelOnce(params: {
  slotId: string;
  model: string;
  messages: IncomingMessage[];
  systemInstruction?: string;
  thinkingLevel?: string;
  enableSearch?: boolean;
}): Promise<{text: string; sources: GroundingSource[]}> {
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
  stream?: boolean;
  onDelta?: (chunk: string) => void;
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
    throw new Error('No active API keys are configured in Settings > Secrets.');
  }

  const failovers: FailoverEvent[] = [];
  if (
    candidates[0].slotId !== params.primaryTarget.slotId ||
    candidates[0].model !== params.primaryTarget.model
  ) {
    const ev: FailoverEvent = {
      fromLabel:
        params.primaryTarget.label ||
        `${params.primaryTarget.slotId} (${params.primaryTarget.model})`,
      toLabel:
        candidates[0].label || `${candidates[0].slotId} (${candidates[0].model})`,
      reason: 'Primary King secret not configured',
    };
    failovers.push(ev);
    params.onFailover?.(ev);
  }
  let lastError: unknown = null;

  for (let i = 0; i < candidates.length; i++) {
    const target = candidates[i];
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
        onDelta: (chunk) => {
          buffered += chunk;
          if (params.stream && params.onDelta) {
            params.onDelta(chunk);
          }
        },
      });
      return {
        text: result.text || buffered,
        sources: result.sources,
        usedTarget: target,
        failovers,
      };
    } catch (err) {
      lastError = err;
      const nextTarget = candidates[i + 1];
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

export async function executeKingOrchestration(params: {
  kingTarget: ModelTarget;
  fallbackTargets: ModelTarget[];
  specialists: SpecialistTarget[];
  messages: IncomingMessage[];
  systemInstruction?: string;
  thinkingLevel?: string;
  enableSearch?: boolean;
  emit: (event: Record<string, unknown>) => void;
}): Promise<void> {
  const lastUserMessage = [...params.messages].reverse().find((m) => m.role === 'user');
  const userGoal = lastUserMessage?.text ?? '';

  const activeSpecialists = params.specialists.filter((s) => Boolean(findSlot(s.slotId)));

  // If no specialists are assigned, King executes directly with full failover protection
  if (activeSpecialists.length === 0) {
    params.emit({
      type: 'king_status',
      phase: 'direct',
      message: 'King AI responding directly with automatic failover protection',
    });

    const directResult = await executeWithFailover({
      primaryTarget: params.kingTarget,
      fallbackTargets: params.fallbackTargets,
      messages: params.messages,
      systemInstruction: params.systemInstruction,
      thinkingLevel: params.thinkingLevel,
      enableSearch: params.enableSearch,
      stream: true,
      onDelta: (text) => params.emit({type: 'delta', text}),
      onFailover: (ev) => params.emit({type: 'failover', ...ev}),
    });

    if (directResult.sources.length > 0) {
      params.emit({type: 'sources', sources: directResult.sources});
    }
    params.emit({
      type: 'king_complete',
      usedKing: directResult.usedTarget,
      failovers: directResult.failovers,
    });
    return;
  }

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
    onFailover: (ev) => params.emit({type: 'failover', ...ev}),
  });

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
      stream: true,
      onDelta: (text) => params.emit({type: 'delta', text}),
      onFailover: (ev) => params.emit({type: 'failover', ...ev}),
    });

    if (directResult.sources.length > 0) {
      params.emit({type: 'sources', sources: directResult.sources});
    }
    params.emit({
      type: 'king_complete',
      usedKing: directResult.usedTarget,
      failovers: [...planResult.failovers, ...directResult.failovers],
    });
    return;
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
    stream: true,
    onDelta: (text) => params.emit({type: 'delta', text}),
    onFailover: (ev) => params.emit({type: 'failover', ...ev}),
  });

  if (finalResult.sources.length > 0) {
    params.emit({type: 'sources', sources: finalResult.sources});
  }
  params.emit({
    type: 'king_complete',
    usedKing: finalResult.usedTarget,
    failovers: [...planResult.failovers, ...finalResult.failovers],
  });
}
