import express from 'express';
import type {Request, Response} from 'express';
import {requireAuthIfEnrolled} from '../auth/authSession.ts';
import {formatProviderError} from '../aiProviders.ts';
import type {IncomingAttachment, ModelTarget} from '../aiExecutor.ts';
import {
  dualDeleteArtifactByKey,
  dualReadArtifacts,
  dualRecordArtifact,
} from '../db/dualDb.ts';
import {
  deleteArtifactObject,
  downloadArtifactObject,
  listArtifactObjects,
  sanitizeObjectKey,
  uploadArtifactObject,
} from '../storage/objectStorage.ts';
import {auditWebsiteHtml, splitHtmlIntoProjectFiles} from './htmlAnalyzer.ts';
import {runForgePipeline, type ForgeBuildMode} from './forgeService.ts';
import {buildZipArchive} from './zipBuilder.ts';

const VALID_MODES = new Set<ForgeBuildMode>(['multi-ai', 'fast', 'vision', 'refine']);
const MAX_HTML_BYTES = 512 * 1024;
const MAX_IMAGE_BASE64_LENGTH = 8 * 1024 * 1024;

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

function sanitizeAttachment(raw: unknown): IncomingAttachment | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const att = raw as Record<string, unknown>;
  if (typeof att.mimeType !== 'string' || typeof att.data !== 'string') return undefined;
  if (!att.mimeType.startsWith('image/')) return undefined;
  if (att.data.length === 0 || att.data.length > MAX_IMAGE_BASE64_LENGTH) return undefined;
  return {
    mimeType: att.mimeType.slice(0, 80),
    data: att.data,
    name: typeof att.name === 'string' ? att.name.slice(0, 120) : undefined,
  };
}

function sanitizeTarget(raw: unknown): ModelTarget | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const t = raw as Record<string, unknown>;
  if (typeof t.slotId !== 'string' || !t.slotId.trim()) return undefined;
  if (typeof t.model !== 'string' || !t.model.trim()) return undefined;
  return {
    slotId: t.slotId.trim().slice(0, 80),
    model: t.model.trim().slice(0, 120),
    label: typeof t.label === 'string' ? t.label.slice(0, 120) : undefined,
  };
}

export const forgeRouter = express.Router();

forgeRouter.post('/generate', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    mode?: unknown;
    prompt?: unknown;
    projectTitle?: unknown;
    language?: unknown;
    palettePreference?: unknown;
    currentHtml?: unknown;
    attachment?: unknown;
    primaryTarget?: unknown;
    fallbackTargets?: unknown;
    enableWatchdog?: unknown;
    enableSearch?: unknown;
    thinkingLevel?: unknown;
  };

  if (typeof body?.prompt !== 'string' || !body.prompt.trim()) {
    res.status(400).json({error: 'A prompt describing the website or edit is required.'});
    return;
  }

  const mode: ForgeBuildMode =
    typeof body.mode === 'string' && VALID_MODES.has(body.mode as ForgeBuildMode)
      ? (body.mode as ForgeBuildMode)
      : 'multi-ai';

  const currentHtml =
    typeof body.currentHtml === 'string' && body.currentHtml.length <= MAX_HTML_BYTES
      ? body.currentHtml
      : undefined;

  const attachment = sanitizeAttachment(body.attachment);
  if (mode === 'vision' && !attachment) {
    res.status(400).json({error: 'Attach a UI screenshot or wireframe image for Vision-to-Site mode.'});
    return;
  }

  const primaryTarget = sanitizeTarget(body.primaryTarget);
  const fallbackTargets = Array.isArray(body.fallbackTargets)
    ? body.fallbackTargets.map(sanitizeTarget).filter((t): t is ModelTarget => Boolean(t)).slice(0, 8)
    : [];

  const {sendEvent, abortSignal} = initSse(res);

  try {
    await runForgePipeline({
      mode,
      prompt: body.prompt.trim().slice(0, 20_000),
      projectTitle:
        typeof body.projectTitle === 'string' ? body.projectTitle.trim().slice(0, 120) : undefined,
      language: typeof body.language === 'string' ? body.language.trim().slice(0, 60) : undefined,
      palettePreference:
        typeof body.palettePreference === 'string'
          ? body.palettePreference.trim().slice(0, 160)
          : undefined,
      currentHtml,
      attachment,
      primaryTarget,
      fallbackTargets,
      enableWatchdog: typeof body.enableWatchdog === 'boolean' ? body.enableWatchdog : true,
      enableSearch: Boolean(body.enableSearch),
      thinkingLevel:
        typeof body.thinkingLevel === 'string' ? body.thinkingLevel.trim().slice(0, 20) : undefined,
      abortSignal,
      emit: sendEvent,
    });
    sendEvent({type: 'done'});
    res.end();
  } catch (err) {
    sendEvent({type: 'error', error: formatProviderError(err)});
    res.end();
  }
});

forgeRouter.post('/audit', requireAuthIfEnrolled, (req: Request, res: Response) => {
  const body = req.body as {html?: unknown; title?: unknown};
  if (typeof body?.html !== 'string' || !body.html.trim()) {
    res.status(400).json({error: 'html string is required.'});
    return;
  }
  if (Buffer.byteLength(body.html, 'utf-8') > MAX_HTML_BYTES) {
    res.status(400).json({error: 'HTML payload exceeds 512 KB limit.'});
    return;
  }

  const title =
    typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 120)
      : 'Kestrel Web Forge Site';

  const audit = auditWebsiteHtml(body.html);
  const files = splitHtmlIntoProjectFiles(body.html, title);
  res.json({audit, files});
});

forgeRouter.post('/export-zip', requireAuthIfEnrolled, (req: Request, res: Response) => {
  const body = req.body as {title?: unknown; html?: unknown};
  if (typeof body?.html !== 'string' || !body.html.trim()) {
    res.status(400).json({error: 'html string is required to export ZIP.'});
    return;
  }
  if (Buffer.byteLength(body.html, 'utf-8') > MAX_HTML_BYTES) {
    res.status(400).json({error: 'HTML payload exceeds 512 KB limit.'});
    return;
  }

  const title =
    typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 100)
      : 'kestrel-web-forge-site';
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'kestrel-site';

  const split = splitHtmlIntoProjectFiles(body.html, title);
  const zipBuffer = buildZipArchive([
    {name: `${slug}/index.html`, content: split.indexHtml},
    {name: `${slug}/styles.css`, content: split.stylesCss},
    {name: `${slug}/app.js`, content: split.appJs},
    {name: `${slug}/README.md`, content: split.readmeMd},
  ]);

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}.zip"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(zipBuffer);
});

forgeRouter.get('/snapshots', requireAuthIfEnrolled, async (_req: Request, res: Response) => {
  try {
    const [listing, artifacts] = await Promise.all([
      listArtifactObjects('forge-snapshots/'),
      dualReadArtifacts(100),
    ]);
    const forgeArtifacts = artifacts.artifacts.filter((a) =>
      a.object_key.startsWith('forge-snapshots/'),
    );
    res.json({
      mode: listing.mode,
      objects: listing.objects,
      artifacts: forgeArtifacts,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list Web Forge snapshots.',
    });
  }
});

forgeRouter.post('/snapshots', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    projectId?: unknown;
    title?: unknown;
    prompt?: unknown;
    mode?: unknown;
    html?: unknown;
    blueprint?: unknown;
    audit?: unknown;
  };

  if (typeof body?.title !== 'string' || !body.title.trim()) {
    res.status(400).json({error: 'Snapshot title is required.'});
    return;
  }
  if (typeof body?.html !== 'string' || !body.html.trim()) {
    res.status(400).json({error: 'Snapshot HTML is required.'});
    return;
  }
  if (Buffer.byteLength(body.html, 'utf-8') > MAX_HTML_BYTES) {
    res.status(400).json({error: 'HTML exceeds 512 KB snapshot limit.'});
    return;
  }

  const cleanTitle = body.title.trim().slice(0, 120);
  const slug =
    cleanTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'site';

  const objectKey = sanitizeObjectKey(`forge-snapshots/${slug}-${Date.now()}.json`);
  if (!objectKey) {
    res.status(400).json({error: 'Invalid snapshot key.'});
    return;
  }

  const snapshotPayload = {
    projectId: typeof body.projectId === 'string' ? body.projectId.slice(0, 80) : slug,
    title: cleanTitle,
    prompt: typeof body.prompt === 'string' ? body.prompt.slice(0, 10_000) : '',
    mode: typeof body.mode === 'string' ? body.mode.slice(0, 40) : 'multi-ai',
    html: body.html,
    blueprint: body.blueprint ?? null,
    audit: body.audit ?? auditWebsiteHtml(body.html),
    savedAt: new Date().toISOString(),
  };

  try {
    const dataBuf = Buffer.from(JSON.stringify(snapshotPayload, null, 2), 'utf-8');
    const uploaded = await uploadArtifactObject({
      key: objectKey,
      data: dataBuf,
      contentType: 'application/json',
    });

    const recorded = await dualRecordArtifact({
      task_id: null,
      object_key: uploaded.key,
      file_name: `${slug}.json`,
      content_type: 'application/json',
      size_bytes: uploaded.sizeBytes,
      provider: uploaded.mode,
      etag: uploaded.etag,
    });

    res.status(201).json({
      object: uploaded,
      artifact: recorded.artifact,
      meta: recorded.meta,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to save Web Forge snapshot.',
    });
  }
});

forgeRouter.get('/snapshots/load', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const rawKey = typeof req.query.key === 'string' ? req.query.key : '';
  const safeKey = sanitizeObjectKey(rawKey);
  if (!safeKey || !safeKey.startsWith('forge-snapshots/')) {
    res.status(400).json({error: 'Valid forge-snapshots key is required.'});
    return;
  }

  try {
    const obj = await downloadArtifactObject(safeKey);
    if (!obj) {
      res.status(404).json({error: 'Snapshot not found.'});
      return;
    }
    const parsed = JSON.parse(obj.body.toString('utf-8')) as Record<string, unknown>;
    res.json({snapshot: parsed, mode: obj.mode});
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load snapshot.',
    });
  }
});

forgeRouter.delete('/snapshots', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const rawKey = typeof req.query.key === 'string' ? req.query.key : '';
  const safeKey = sanitizeObjectKey(rawKey);
  if (!safeKey || !safeKey.startsWith('forge-snapshots/')) {
    res.status(400).json({error: 'Valid forge-snapshots key is required.'});
    return;
  }

  try {
    const deleted = await deleteArtifactObject(safeKey);
    const dbSync = await dualDeleteArtifactByKey(safeKey);
    res.json({
      ...deleted,
      metadataDeleted: dbSync.deleted,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to delete snapshot.',
    });
  }
});
