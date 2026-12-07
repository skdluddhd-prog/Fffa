import express from 'express';
import type {Request, Response} from 'express';
import {
  collectConfiguredSlots,
  formatProviderError,
  verifySlot,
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
import {requireAuthIfEnrolled} from './auth/authSession.ts';

let cachedVerification: {timestamp: number; results: ProviderSlotPublic[]} | null = null;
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

aiRouter.post('/chat', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    slotId?: string;
    model?: string;
    systemInstruction?: string;
    thinkingLevel?: string;
    enableSearch?: boolean;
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
        error:
          'No API key is configured for this provider. Set GEMINI_API_KEY (or provider key) in Settings > Secrets.',
      });
      res.end();
      return;
    }

    const result = await runModelStream({
      slotId: targetSlot.slotId,
      model: body.model || targetSlot.defaultModels[0]?.id || 'gemini-4-hydrogen',
      messages,
      systemInstruction: body.systemInstruction,
      thinkingLevel: body.thinkingLevel,
      enableSearch: body.enableSearch,
      abortSignal,
      onDelta: (text) => sendEvent({type: 'delta', text}),
    });

    if (result.sources.length > 0) {
      sendEvent({type: 'sources', sources: result.sources});
    }
    sendEvent({type: 'done'});
    res.end();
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
        error: 'No active API keys configured in Settings > Secrets.',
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

    await executeKingOrchestration({
      kingTarget,
      fallbackTargets: Array.isArray(body.fallbackTargets) ? body.fallbackTargets.slice(0, 12) : [],
      specialists: Array.isArray(body.specialists) ? body.specialists.slice(0, 12) : [],
      messages,
      systemInstruction: body.systemInstruction,
      thinkingLevel: body.thinkingLevel,
      enableSearch: body.enableSearch,
      abortSignal,
      emit: sendEvent,
    });

    sendEvent({type: 'done'});
    res.end();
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
            systemInstruction: body.systemInstruction,
            thinkingLevel: body.thinkingLevel,
            enableSearch: body.enableSearch,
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
        systemInstruction: body.systemInstruction,
        thinkingLevel: body.thinkingLevel,
        enableSearch: body.enableSearch,
        stream: true,
        abortSignal,
        onDelta: (text) => sendEvent({type: 'delta', text}),
        onFailover: (ev) => sendEvent({type: 'failover', ...ev}),
      });

      if (kingSynth.sources.length > 0) {
        sendEvent({type: 'sources', sources: kingSynth.sources});
      }
      sendEvent({
        type: 'king_complete',
        usedKing: kingSynth.usedTarget,
        failovers: kingSynth.failovers,
      });
    }

    sendEvent({type: 'done'});
    res.end();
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
    await executeDebateOrchestration({
      debateConfig,
      kingTarget: body.kingTarget,
      fallbackTargets: Array.isArray(body.fallbackTargets) ? body.fallbackTargets.slice(0, 12) : [],
      messages,
      systemInstruction: body.systemInstruction,
      thinkingLevel: body.thinkingLevel,
      enableSearch: body.enableSearch,
      abortSignal,
      emit: sendEvent,
    });

    sendEvent({type: 'done'});
    res.end();
  } catch (error) {
    sendEvent({type: 'error', error: formatProviderError(error)});
    res.end();
  }
});
