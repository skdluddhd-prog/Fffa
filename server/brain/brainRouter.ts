import express from 'express';
import type {Request, Response} from 'express';
import {requireAuthIfEnrolled} from '../auth/authSession.ts';
import {executeWithFailover, type ModelTarget} from '../aiExecutor.ts';
import {collectConfiguredSlots, formatProviderError} from '../aiProviders.ts';
import {
  deleteArtifactObject,
  downloadArtifactObject,
  listArtifactObjects,
  sanitizeObjectKey,
  uploadArtifactObject,
} from '../storage/objectStorage.ts';
import {
  chunkDocumentContent,
  embedTextsWithGemini,
  fetchAndExtractUrl,
  searchVaultHybrid,
  type VaultDocumentInput,
} from './ragEngine.ts';

function sanitizeDocuments(raw: unknown): VaultDocumentInput[] {
  if (!Array.isArray(raw)) return [];
  const validSourceTypes = new Set<VaultDocumentInput['sourceType']>([
    'note',
    'url',
    'file',
    'scratchpad',
    'forge',
    'research',
  ]);
  const docs: VaultDocumentInput[] = [];
  for (const item of raw.slice(0, 120)) {
    if (!item || typeof item !== 'object') continue;
    const d = item as Record<string, unknown>;
    const id = typeof d.id === 'string' && d.id.trim() ? d.id.trim().slice(0, 80) : '';
    const title = typeof d.title === 'string' && d.title.trim() ? d.title.trim().slice(0, 160) : 'Untitled';
    const content = typeof d.content === 'string' ? d.content.slice(0, 50_000) : '';
    if (!id || !content.trim()) continue;
    const tags = Array.isArray(d.tags)
      ? d.tags
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim().slice(0, 40))
          .slice(0, 12)
      : [];
    const sourceType = validSourceTypes.has(d.sourceType as VaultDocumentInput['sourceType'])
      ? (d.sourceType as VaultDocumentInput['sourceType'])
      : 'note';
    docs.push({
      id,
      title,
      sourceType,
      sourceRef: typeof d.sourceRef === 'string' ? d.sourceRef.slice(0, 500) : undefined,
      tags,
      content,
      updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : undefined,
    });
  }
  return docs;
}

export const brainRouter = express.Router();

brainRouter.post('/index', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const docs = sanitizeDocuments(req.body?.documents);
  const allChunks = docs.flatMap((d) => chunkDocumentContent(d));
  const texts = allChunks.map((c) => `${c.docTitle}\n${c.text}`);
  const embResult = await embedTextsWithGemini(texts);

  const embeddings: Record<string, number[]> = {};
  if (embResult.embeddings && embResult.embeddings.length === allChunks.length) {
    allChunks.forEach((c, idx) => {
      embeddings[c.id] = embResult.embeddings![idx];
    });
  }

  res.json({
    docCount: docs.length,
    chunkCount: allChunks.length,
    embeddingModel: embResult.modelUsed,
    embeddings,
  });
});

brainRouter.post('/search', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 1000) : '';
  const docs = sanitizeDocuments(req.body?.documents);
  const cachedEmbeddings =
    req.body?.cachedEmbeddings && typeof req.body.cachedEmbeddings === 'object'
      ? (req.body.cachedEmbeddings as Record<string, number[]>)
      : undefined;
  const topK = typeof req.body?.topK === 'number' ? req.body.topK : 8;

  if (!query) {
    res.status(400).json({error: 'Search query is required.'});
    return;
  }

  const result = await searchVaultHybrid({
    query,
    documents: docs,
    cachedEmbeddings,
    topK,
  });

  res.json(result);
});

brainRouter.post('/ingest-url', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({error: 'URL is required.'});
    return;
  }
  try {
    const extracted = await fetchAndExtractUrl(rawUrl);
    res.json({
      url: extracted.finalUrl,
      title: extracted.title,
      content: extracted.content,
      contentType: extracted.contentType,
      charCount: extracted.content.length,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to fetch target URL.',
    });
  }
});

brainRouter.post('/ask', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const query = typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 4000) : '';
  const docs = sanitizeDocuments(req.body?.documents);
  const cachedEmbeddings =
    req.body?.cachedEmbeddings && typeof req.body.cachedEmbeddings === 'object'
      ? (req.body.cachedEmbeddings as Record<string, number[]>)
      : undefined;
  const language =
    typeof req.body?.language === 'string' && req.body.language.trim()
      ? req.body.language.trim().slice(0, 60)
      : 'Same language as question';
  const primaryTarget = req.body?.primaryTarget as ModelTarget | undefined;
  const fallbackTargets = Array.isArray(req.body?.fallbackTargets)
    ? (req.body.fallbackTargets as ModelTarget[]).slice(0, 8)
    : [];

  if (!query) {
    res.status(400).json({error: 'Question is required.'});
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
        error: 'No active API keys configured. Open AI Key Vault to add any AI provider key.',
      });
      res.end();
      return;
    }

    const searchRes = await searchVaultHybrid({
      query,
      documents: docs,
      cachedEmbeddings,
      topK: 7,
    });

    sendEvent({
      type: 'vault_citations',
      matches: searchRes.matches,
      usedVectorSearch: searchRes.usedVectorSearch,
      embeddingModel: searchRes.embeddingModel,
      generatedEmbeddings: searchRes.generatedEmbeddings,
    });

    const defaultSlot = slots[0];
    const resolvedPrimary: ModelTarget = primaryTarget?.slotId
      ? primaryTarget
      : {
          slotId: defaultSlot.slotId,
          model: defaultSlot.defaultModels[0]?.id || 'gemini-4-hydrogen',
          label: defaultSlot.providerName,
        };

    const contextBlock =
      searchRes.matches.length > 0
        ? searchRes.matches
            .map(
              (m, idx) =>
                `[S${idx + 1}] Title: "${m.docTitle}" (${m.sourceType}, relevance=${m.score})\n${m.text}`,
            )
            .join('\n\n---\n\n')
        : 'No matching excerpts were found in the user vault.';

    const answer = await executeWithFailover({
      primaryTarget: resolvedPrimary,
      fallbackTargets,
      systemInstruction: `You are Kestrel Second Brain, a strictly evidence-grounded personal knowledge assistant.
Answer in ${language}.
Cite specific vault excerpts inline using [S1], [S2], etc. whenever drawing from the provided sources.
If the vault context lacks enough facts to answer completely, clearly state what is verified from the vault vs. what is missing or requires external research — NEVER fabricate citations or invent document facts.`,
      thinkingLevel: 'HIGH',
      stream: true,
      abortSignal: abortController.signal,
      messages: [
        {
          role: 'user',
          text: `Retrieved Private Vault Context:\n${contextBlock}\n\nUser Question:\n${query}`,
        },
      ],
      onDelta: (text) => sendEvent({type: 'delta', text}),
      onFailover: (ev) => sendEvent({type: 'failover', ...ev}),
    });

    sendEvent({
      type: 'vault_complete',
      usedTarget: answer.usedTarget,
      failovers: answer.failovers,
    });
    sendEvent({type: 'done'});
    res.end();
  } catch (err) {
    sendEvent({type: 'error', error: formatProviderError(err)});
    res.end();
  }
});

brainRouter.get('/snapshots', requireAuthIfEnrolled, async (_req: Request, res: Response) => {
  try {
    const listed = await listArtifactObjects('brain-vault/');
    res.json(listed);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Unable to list vault backups.'});
  }
});

brainRouter.post('/snapshots', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const docs = sanitizeDocuments(req.body?.documents);
  if (docs.length === 0) {
    res.status(400).json({error: 'At least one vault document is required to save a backup.'});
    return;
  }
  const label = typeof req.body?.label === 'string' && req.body.label.trim()
    ? req.body.label.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 48)
    : 'vault-backup';
  const rawKey = `brain-vault/${Date.now()}-${label}.json`;
  const key = sanitizeObjectKey(rawKey);
  if (!key) {
    res.status(400).json({error: 'Invalid backup key.'});
    return;
  }

  try {
    const payload = JSON.stringify({
      savedAt: new Date().toISOString(),
      documentCount: docs.length,
      documents: docs,
    });
    const uploaded = await uploadArtifactObject({
      key,
      data: Buffer.from(payload, 'utf8'),
      contentType: 'application/json',
    });
    res.status(201).json(uploaded);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Vault backup failed.'});
  }
});

brainRouter.get('/snapshots/load', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const key = typeof req.query.key === 'string' ? req.query.key.trim() : '';
  if (!key || !key.startsWith('brain-vault/')) {
    res.status(400).json({error: 'Valid vault backup key is required.'});
    return;
  }
  try {
    const downloaded = await downloadArtifactObject(key);
    if (!downloaded) {
      res.status(404).json({error: 'Vault backup not found.'});
      return;
    }
    const parsed = JSON.parse(downloaded.body.toString('utf8')) as {documents?: unknown[]};
    res.json({key: downloaded.key, mode: downloaded.mode, backup: parsed});
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Unable to load backup.'});
  }
});

brainRouter.delete('/snapshots', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const key = typeof req.query.key === 'string' ? req.query.key.trim() : '';
  if (!key || !key.startsWith('brain-vault/')) {
    res.status(400).json({error: 'Valid vault backup key is required.'});
    return;
  }
  try {
    const out = await deleteArtifactObject(key);
    res.json(out);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed to delete backup.'});
  }
});
