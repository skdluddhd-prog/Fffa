import express from 'express';
import type {Request, Response} from 'express';
import {requireAuthIfEnrolled} from '../auth/authSession.ts';
import type {ModelTarget} from '../aiExecutor.ts';
import type {VaultDocumentInput} from '../brain/ragEngine.ts';
import {safePublicFetch} from '../security/urlGuard.ts';
import {
  deleteArtifactObject,
  downloadArtifactObject,
  listArtifactObjects,
  sanitizeObjectKey,
  uploadArtifactObject,
} from '../storage/objectStorage.ts';
import {
  executeFlowPipeline,
  type FlowEdgeInput,
  type FlowNodeInput,
} from './flowsService.ts';

export const flowsRouter = express.Router();

flowsRouter.post('/run', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const flowName =
    typeof req.body?.flowName === 'string' && req.body.flowName.trim()
      ? req.body.flowName.trim().slice(0, 120)
      : 'Kestrel Workflow';
  const nodes = Array.isArray(req.body?.nodes)
    ? (req.body.nodes as FlowNodeInput[]).slice(0, 40)
    : [];
  const edges = Array.isArray(req.body?.edges)
    ? (req.body.edges as FlowEdgeInput[]).slice(0, 80)
    : [];
  const triggerInput =
    typeof req.body?.triggerInput === 'string' ? req.body.triggerInput.slice(0, 12_000) : '';
  const vaultDocuments = Array.isArray(req.body?.vaultDocuments)
    ? (req.body.vaultDocuments as VaultDocumentInput[]).slice(0, 100)
    : [];
  const language =
    typeof req.body?.language === 'string' && req.body.language.trim()
      ? req.body.language.trim().slice(0, 60)
      : 'English';
  const fallbackTargets = Array.isArray(req.body?.fallbackTargets)
    ? (req.body.fallbackTargets as ModelTarget[]).slice(0, 8)
    : [];

  if (nodes.length === 0) {
    res.status(400).json({error: 'Workflow must contain at least one node.'});
    return;
  }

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

  const sendEvent = (payload: Record<string, unknown>) => {
    if (!closed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  try {
    await executeFlowPipeline({
      flowName,
      nodes,
      edges,
      triggerInput,
      vaultDocuments,
      language,
      fallbackTargets,
      abortSignal: abortController.signal,
      emit: (evt) => sendEvent(evt as unknown as Record<string, unknown>),
    });
    sendEvent({type: 'done'});
    res.end();
  } catch (err) {
    sendEvent({
      type: 'error',
      error: err instanceof Error ? err.message : 'Workflow execution error.',
    });
    res.end();
  }
});

flowsRouter.post('/webhook', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  const method = req.body?.method === 'PUT' ? 'PUT' : 'POST';
  const payload =
    typeof req.body?.payload === 'string'
      ? req.body.payload.slice(0, 64_000)
      : JSON.stringify(req.body?.payload ?? {});

  if (!rawUrl) {
    res.status(400).json({error: 'Webhook URL is required.'});
    return;
  }

  try {
    const out = await safePublicFetch(rawUrl, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Kestrel-Flows-Webhook/1.0',
      },
      body: payload,
      timeoutMs: 10_000,
      maxBytes: 250_000,
    });
    res.status(out.ok ? 200 : 502).json({
      ok: out.ok,
      status: out.status,
      finalUrl: out.finalUrl,
      responsePreview: out.bodyText.slice(0, 2000),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Webhook request blocked or failed.',
    });
  }
});

flowsRouter.get('/snapshots', requireAuthIfEnrolled, async (_req: Request, res: Response) => {
  try {
    const listed = await listArtifactObjects('flows/');
    res.json(listed);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Unable to list saved flows.'});
  }
});

flowsRouter.post('/snapshots', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const flow = req.body?.flow as Record<string, unknown> | undefined;
  if (!flow || typeof flow !== 'object') {
    res.status(400).json({error: 'Valid flow object is required.'});
    return;
  }
  const name = typeof flow.name === 'string' && flow.name.trim() ? flow.name.trim() : 'workflow';
  const slug = name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 48) || 'workflow';
  const key = sanitizeObjectKey(`flows/${Date.now()}-${slug}.json`);
  if (!key) {
    res.status(400).json({error: 'Invalid workflow storage key.'});
    return;
  }

  try {
    const payload = JSON.stringify({
      savedAt: new Date().toISOString(),
      flow,
    });
    const uploaded = await uploadArtifactObject({
      key,
      data: Buffer.from(payload, 'utf8'),
      contentType: 'application/json',
    });
    res.status(201).json(uploaded);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed to save workflow.'});
  }
});

flowsRouter.get('/snapshots/load', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const key = typeof req.query.key === 'string' ? req.query.key.trim() : '';
  if (!key || !key.startsWith('flows/')) {
    res.status(400).json({error: 'Valid workflow snapshot key is required.'});
    return;
  }
  try {
    const downloaded = await downloadArtifactObject(key);
    if (!downloaded) {
      res.status(404).json({error: 'Workflow snapshot not found.'});
      return;
    }
    const parsed = JSON.parse(downloaded.body.toString('utf8')) as {flow?: unknown};
    res.json({key: downloaded.key, mode: downloaded.mode, flow: parsed.flow});
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Unable to load workflow.'});
  }
});

flowsRouter.delete('/snapshots', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const key = typeof req.query.key === 'string' ? req.query.key.trim() : '';
  if (!key || !key.startsWith('flows/')) {
    res.status(400).json({error: 'Valid workflow snapshot key is required.'});
    return;
  }
  try {
    const out = await deleteArtifactObject(key);
    res.json(out);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed to delete workflow.'});
  }
});
