import express from 'express';
import type {Request, Response} from 'express';
import {
  collectConfiguredSlots,
  formatProviderError,
  verifySlot,
  type ProviderSlotPublic,
} from './aiProviders.ts';
import {
  executeKingOrchestration,
  executeWithFailover,
  runModelOnce,
  runModelStream,
  type IncomingMessage,
  type ModelTarget,
  type SpecialistTarget,
} from './aiExecutor.ts';

let cachedVerification: {timestamp: number; results: ProviderSlotPublic[]} | null = null;

function initSse(res: Response) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  return (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };
}

export const aiRouter = express.Router();

aiRouter.get('/providers', async (req: Request, res: Response) => {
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

aiRouter.post('/verify', async (_req: Request, res: Response) => {
  const slots = collectConfiguredSlots();
  const results = await Promise.all(slots.map(verifySlot));
  cachedVerification = {timestamp: Date.now(), results};
  res.json({providers: results});
});

aiRouter.post('/chat', async (req: Request, res: Response) => {
  const body = req.body as {
    slotId?: string;
    model?: string;
    systemInstruction?: string;
    thinkingLevel?: string;
    enableSearch?: boolean;
    messages?: IncomingMessage[];
  };

  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    res.status(400).json({error: 'Messages array is required.'});
    return;
  }

  const sendEvent = initSse(res);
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
      messages: body.messages,
      systemInstruction: body.systemInstruction,
      thinkingLevel: body.thinkingLevel,
      enableSearch: body.enableSearch,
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

aiRouter.post('/orchestrate', async (req: Request, res: Response) => {
  const body = req.body as {
    kingTarget?: ModelTarget;
    fallbackTargets?: ModelTarget[];
    specialists?: SpecialistTarget[];
    systemInstruction?: string;
    thinkingLevel?: string;
    enableSearch?: boolean;
    messages?: IncomingMessage[];
  };

  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    res.status(400).json({error: 'Messages array is required.'});
    return;
  }

  const sendEvent = initSse(res);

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
      fallbackTargets: Array.isArray(body.fallbackTargets) ? body.fallbackTargets : [],
      specialists: Array.isArray(body.specialists) ? body.specialists : [],
      messages: body.messages,
      systemInstruction: body.systemInstruction,
      thinkingLevel: body.thinkingLevel,
      enableSearch: body.enableSearch,
      emit: sendEvent,
    });

    sendEvent({type: 'done'});
    res.end();
  } catch (error) {
    sendEvent({type: 'error', error: formatProviderError(error)});
    res.end();
  }
});

aiRouter.post('/council', async (req: Request, res: Response) => {
  const body = req.body as {
    targets?: ModelTarget[];
    synthesizeWithKing?: boolean;
    kingTarget?: ModelTarget;
    fallbackTargets?: ModelTarget[];
    systemInstruction?: string;
    thinkingLevel?: string;
    enableSearch?: boolean;
    messages?: IncomingMessage[];
  };

  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    res.status(400).json({error: 'Messages array is required.'});
    return;
  }

  if (!Array.isArray(body.targets) || body.targets.length === 0) {
    res.status(400).json({error: 'Select at least one AI model for Multi-AI Parallel execution.'});
    return;
  }

  const sendEvent = initSse(res);

  try {
    const slots = collectConfiguredSlots();
    const results = await Promise.all(
      body.targets.map(async (target) => {
        const slot = slots.find((s) => s.slotId === target.slotId);
        const label = target.label || `${slot?.providerName ?? target.slotId} · ${target.model}`;
        try {
          const out = await runModelOnce({
            slotId: target.slotId,
            model: target.model,
            messages: body.messages!,
            systemInstruction: body.systemInstruction,
            thinkingLevel: body.thinkingLevel,
            enableSearch: body.enableSearch,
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

    if (body.synthesizeWithKing && body.kingTarget) {
      sendEvent({
        type: 'king_status',
        phase: 'synthesizing',
        message: 'King AI combining all parallel responses into a unified answer',
      });

      const lastUserText =
        [...body.messages].reverse().find((m) => m.role === 'user')?.text ?? '';
      const councilReport = results
        .map((r, i) => `### AI ${i + 1}: ${r.label}\n${r.text}`)
        .join('\n\n');

      const kingSynth = await executeWithFailover({
        primaryTarget: body.kingTarget,
        fallbackTargets: body.fallbackTargets ?? [],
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
