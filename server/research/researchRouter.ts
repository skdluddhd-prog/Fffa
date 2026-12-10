import express from 'express';
import type {Request, Response} from 'express';
import {requireAuthIfEnrolled} from '../auth/authSession.ts';
import {collectConfiguredSlots, formatProviderError} from '../aiProviders.ts';
import type {ModelTarget} from '../aiExecutor.ts';
import type {VaultDocumentInput} from '../brain/ragEngine.ts';
import {
  deleteArtifactObject,
  downloadArtifactObject,
  listArtifactObjects,
  sanitizeObjectKey,
  uploadArtifactObject,
} from '../storage/objectStorage.ts';
import {
  renderDossierAsHtml,
  runDeepResearchPipeline,
  verifySingleClaim,
  type ClaimLedgerEntry,
} from './researchService.ts';

export const researchRouter = express.Router();

researchRouter.post('/run', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const topic = typeof req.body?.topic === 'string' ? req.body.topic.trim().slice(0, 4000) : '';
  const depth = req.body?.depth === 'deep' ? 'deep' : 'standard';
  const language =
    typeof req.body?.language === 'string' && req.body.language.trim()
      ? req.body.language.trim().slice(0, 60)
      : 'English';
  const includeVaultContext = Boolean(req.body?.includeVaultContext);
  const vaultDocuments = Array.isArray(req.body?.vaultDocuments)
    ? (req.body.vaultDocuments as VaultDocumentInput[]).slice(0, 100)
    : [];
  const primaryTarget = req.body?.primaryTarget as ModelTarget | undefined;
  const fallbackTargets = Array.isArray(req.body?.fallbackTargets)
    ? (req.body.fallbackTargets as ModelTarget[]).slice(0, 8)
    : [];

  if (!topic) {
    res.status(400).json({error: 'Research topic or question is required.'});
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
    const slots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
    if (slots.length === 0) {
      sendEvent({
        type: 'error',
        error: 'No active API keys configured. Add one in AI Key Vault.',
      });
      res.end();
      return;
    }

    const defaultSlot = slots[0];
    const resolvedPrimary: ModelTarget = primaryTarget?.slotId
      ? primaryTarget
      : {
          slotId: defaultSlot.slotId,
          model: defaultSlot.defaultModels[0]?.id || 'gemini-4-hydrogen',
          label: defaultSlot.providerName,
        };

    await runDeepResearchPipeline({
      topic,
      depth,
      language,
      primaryTarget: resolvedPrimary,
      fallbackTargets,
      vaultDocuments,
      includeVaultContext,
      abortSignal: abortController.signal,
      emit: sendEvent,
    });

    sendEvent({type: 'done'});
    res.end();
  } catch (err) {
    sendEvent({type: 'error', error: formatProviderError(err)});
    res.end();
  }
});

researchRouter.post('/verify-claim', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const claim = typeof req.body?.claim === 'string' ? req.body.claim.trim().slice(0, 1200) : '';
  const language =
    typeof req.body?.language === 'string' && req.body.language.trim()
      ? req.body.language.trim().slice(0, 60)
      : 'English';
  const primaryTarget = req.body?.primaryTarget as ModelTarget | undefined;
  const fallbackTargets = Array.isArray(req.body?.fallbackTargets)
    ? (req.body.fallbackTargets as ModelTarget[]).slice(0, 8)
    : [];

  if (!claim) {
    res.status(400).json({error: 'Claim statement is required.'});
    return;
  }

  const slots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
  if (slots.length === 0) {
    res.status(400).json({error: 'No active API keys configured. Add one in AI Key Vault.'});
    return;
  }

  const defaultSlot = slots[0];
  const resolvedPrimary: ModelTarget = primaryTarget?.slotId
    ? primaryTarget
    : {
        slotId: defaultSlot.slotId,
        model: defaultSlot.defaultModels[0]?.id || 'gemini-4-hydrogen',
        label: defaultSlot.providerName,
      };

  try {
    const out = await verifySingleClaim({
      claim,
      language,
      primaryTarget: resolvedPrimary,
      fallbackTargets,
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({error: formatProviderError(err)});
  }
});

researchRouter.post('/export-html', requireAuthIfEnrolled, (req: Request, res: Response) => {
  const title = typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim() : 'Research Dossier';
  const topic = typeof req.body?.topic === 'string' ? req.body.topic : '';
  const dossierMarkdown = typeof req.body?.dossierMarkdown === 'string' ? req.body.dossierMarkdown : '';
  const claims = Array.isArray(req.body?.claims) ? (req.body.claims as ClaimLedgerEntry[]) : [];
  const sources = Array.isArray(req.body?.sources) ? req.body.sources : [];

  if (!dossierMarkdown.trim()) {
    res.status(400).json({error: 'Research dossier content is required for HTML export.'});
    return;
  }

  const html = renderDossierAsHtml({
    title,
    topic,
    dossierMarkdown,
    claims,
    sources,
  });

  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'dossier';
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}.html"`);
  res.send(html);
});

researchRouter.get('/snapshots', requireAuthIfEnrolled, async (_req: Request, res: Response) => {
  try {
    const listed = await listArtifactObjects('research-dossiers/');
    res.json(listed);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Unable to list dossiers.'});
  }
});

researchRouter.post('/snapshots', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const mission = req.body?.mission as Record<string, unknown> | undefined;
  if (!mission || typeof mission !== 'object') {
    res.status(400).json({error: 'Valid mission object is required.'});
    return;
  }
  const title = typeof mission.title === 'string' && mission.title.trim() ? mission.title.trim() : 'dossier';
  const slug = title.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 48) || 'dossier';
  const key = sanitizeObjectKey(`research-dossiers/${Date.now()}-${slug}.json`);
  if (!key) {
    res.status(400).json({error: 'Invalid dossier storage key.'});
    return;
  }

  try {
    const payload = JSON.stringify({
      savedAt: new Date().toISOString(),
      mission,
    });
    const uploaded = await uploadArtifactObject({
      key,
      data: Buffer.from(payload, 'utf8'),
      contentType: 'application/json',
    });
    res.status(201).json(uploaded);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed to save dossier snapshot.'});
  }
});

researchRouter.get('/snapshots/load', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const key = typeof req.query.key === 'string' ? req.query.key.trim() : '';
  if (!key || !key.startsWith('research-dossiers/')) {
    res.status(400).json({error: 'Valid dossier key is required.'});
    return;
  }
  try {
    const downloaded = await downloadArtifactObject(key);
    if (!downloaded) {
      res.status(404).json({error: 'Dossier snapshot not found.'});
      return;
    }
    const parsed = JSON.parse(downloaded.body.toString('utf8')) as {mission?: unknown};
    res.json({key: downloaded.key, mode: downloaded.mode, mission: parsed.mission});
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Unable to load dossier.'});
  }
});

researchRouter.delete('/snapshots', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const key = typeof req.query.key === 'string' ? req.query.key.trim() : '';
  if (!key || !key.startsWith('research-dossiers/')) {
    res.status(400).json({error: 'Valid dossier key is required.'});
    return;
  }
  try {
    const out = await deleteArtifactObject(key);
    res.json(out);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed to delete dossier.'});
  }
});
