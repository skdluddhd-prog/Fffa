import express from 'express';
import type {Request, Response} from 'express';
import {
  dualAppendTaskLog,
  dualCreateTask,
  dualDeleteArtifactByKey,
  dualReadArtifacts,
  dualReadTaskLogs,
  dualReadTasks,
  dualRecordArtifact,
  getDbConfigStatus,
  initNeonSchema,
  pingDatabases,
  type TaskRouteTarget,
} from './db/dualDb.ts';
import {
  checkStorageHealth,
  deleteArtifactObject,
  downloadArtifactObject,
  getStorageStatus,
  listArtifactObjects,
  sanitizeContentType,
  sanitizeObjectKey,
  uploadArtifactObject,
} from './storage/objectStorage.ts';
import {requireAuthIfEnrolled} from './auth/authSession.ts';
import {validateSafeBaseUrl} from './aiProviders.ts';

const VALID_ROUTE_TARGETS = new Set<TaskRouteTarget>([
  'github-actions',
  'browserpod',
  'oracle-crud',
]);

async function probeExternalEndpoint(
  name: string,
  rawUrl: string | undefined,
  defaultPath: string,
): Promise<{
  name: string;
  configured: boolean;
  reachable: boolean;
  latencyMs: number | null;
  statusCode: number | null;
  message: string;
}> {
  const safeBase = rawUrl ? validateSafeBaseUrl(rawUrl) : null;
  if (!safeBase) {
    return {
      name,
      configured: false,
      reachable: false,
      latencyMs: null,
      statusCode: null,
      message: rawUrl?.trim()
        ? 'URL must be a valid public HTTPS origin.'
        : 'Pending deployment URL secret.',
    };
  }
  const targetUrl = safeBase.endsWith(defaultPath) ? safeBase : `${safeBase}${defaultPath}`;
  const start = Date.now();
  try {
    const resp = await fetch(targetUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    });
    return {
      name,
      configured: true,
      reachable: resp.ok,
      latencyMs: Date.now() - start,
      statusCode: resp.status,
      message: resp.ok ? `Healthy (${resp.status})` : `Responded with status ${resp.status}`,
    };
  } catch (err) {
    return {
      name,
      configured: true,
      reachable: false,
      latencyMs: Date.now() - start,
      statusCode: null,
      message: err instanceof Error ? err.message : 'Probe failed.',
    };
  }
}

export const systemRouter = express.Router();

systemRouter.get('/status', (_req: Request, res: Response) => {
  const edgeBase = process.env.EDGE_CHECK_URL ? validateSafeBaseUrl(process.env.EDGE_CHECK_URL) : null;
  const backupBase = process.env.BACKUP_API_URL ? validateSafeBaseUrl(process.env.BACKUP_API_URL) : null;

  res.json({
    db: getDbConfigStatus(),
    storage: getStorageStatus(),
    edgeAndBackup: {
      edgeConfigured: Boolean(edgeBase),
      backupConfigured: Boolean(backupBase),
      edgeHost: edgeBase ? new URL(edgeBase).hostname : null,
      backupHost: backupBase ? new URL(backupBase).hostname : null,
    },
    timestamp: new Date().toISOString(),
  });
});

systemRouter.post('/failover/probe', requireAuthIfEnrolled, async (_req: Request, res: Response) => {
  try {
    const [edge, backup] = await Promise.all([
      probeExternalEndpoint('cloudflare-edge', process.env.EDGE_CHECK_URL, '/api/edge/health'),
      probeExternalEndpoint('render-backup-api', process.env.BACKUP_API_URL, '/health'),
    ]);
    res.json({
      edge,
      backup,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failover probe failed.',
    });
  }
});

systemRouter.post('/db/ping', requireAuthIfEnrolled, async (_req: Request, res: Response) => {
  try {
    const [dbHealth, storageHealth] = await Promise.all([
      pingDatabases(),
      checkStorageHealth(),
    ]);
    res.json({
      neon: dbHealth.neon,
      supabase: dbHealth.supabase,
      storage: storageHealth,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Health probe failed.',
    });
  }
});

systemRouter.post('/db/init', requireAuthIfEnrolled, async (_req: Request, res: Response) => {
  try {
    const result = await initNeonSchema();
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err instanceof Error ? err.message : 'Schema initialization failed.',
    });
  }
});

systemRouter.get('/tasks', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  try {
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
    const result = await dualReadTasks(limit);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load tasks.',
    });
  }
});

systemRouter.post('/tasks', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    title?: unknown;
    prompt?: unknown;
    route_target?: unknown;
    priority?: unknown;
    payload_json?: unknown;
  };

  if (typeof body?.title !== 'string' || !body.title.trim()) {
    res.status(400).json({error: 'Task title is required.'});
    return;
  }
  if (typeof body?.prompt !== 'string' || !body.prompt.trim()) {
    res.status(400).json({error: 'Task prompt is required.'});
    return;
  }

  const rawRoute =
    typeof body.route_target === 'string' ? body.route_target : 'oracle-crud';
  if (!VALID_ROUTE_TARGETS.has(rawRoute as TaskRouteTarget)) {
    res.status(400).json({error: 'Invalid route_target.'});
    return;
  }

  try {
    const {task, meta} = await dualCreateTask({
      title: body.title.trim().slice(0, 160),
      prompt: body.prompt.trim().slice(0, 20_000),
      route_target: rawRoute as TaskRouteTarget,
      status: 'queued',
      priority:
        typeof body.priority === 'string' && body.priority.trim()
          ? body.priority.trim().slice(0, 24)
          : 'normal',
      payload_json:
        body.payload_json && typeof body.payload_json === 'object' && !Array.isArray(body.payload_json)
          ? (body.payload_json as Record<string, unknown>)
          : {},
    });

    await dualAppendTaskLog({
      task_id: task.id,
      level: 'info',
      message: `Task queued via ${meta.persistenceMode} (route: ${task.route_target}).`,
      source_layer: 'control-plane',
    });

    res.status(201).json({task, meta});
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to create task.',
    });
  }
});

systemRouter.get('/tasks/:id/logs', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const taskId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  if (!taskId || taskId.length > 128) {
    res.status(400).json({error: 'Invalid task id.'});
    return;
  }
  try {
    const result = await dualReadTaskLogs(taskId);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load task logs.',
    });
  }
});

systemRouter.get('/storage/objects', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  try {
    const prefix = typeof req.query.prefix === 'string' ? req.query.prefix : '';
    const [listing, artifacts] = await Promise.all([
      listArtifactObjects(prefix),
      dualReadArtifacts(50),
    ]);
    res.json({
      mode: listing.mode,
      objects: listing.objects,
      artifacts: artifacts.artifacts,
      artifactsSource: artifacts.source,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to list storage objects.',
    });
  }
});

systemRouter.post('/storage/upload', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const body = req.body as {
    fileName?: unknown;
    contentType?: unknown;
    contentBase64?: unknown;
    textContent?: unknown;
    taskId?: unknown;
  };

  if (typeof body?.fileName !== 'string' || !body.fileName.trim()) {
    res.status(400).json({error: 'fileName is required.'});
    return;
  }

  const baseName = body.fileName.trim().split('/').pop()?.split('\\').pop() ?? '';
  const safeFileName = sanitizeObjectKey(baseName);
  if (!safeFileName) {
    res.status(400).json({error: 'Invalid fileName.'});
    return;
  }

  let buffer: Buffer;
  if (typeof body.contentBase64 === 'string' && body.contentBase64.trim().length > 0) {
    const rawB64 = body.contentBase64.trim();
    const cleanedB64 = rawB64.includes(';base64,')
      ? rawB64.slice(rawB64.indexOf(';base64,') + ';base64,'.length)
      : rawB64;
    buffer = Buffer.from(cleanedB64, 'base64');
  } else if (typeof body.textContent === 'string' && body.textContent.length > 0) {
    buffer = Buffer.from(body.textContent, 'utf-8');
  } else {
    res.status(400).json({error: 'Either contentBase64 or textContent is required.'});
    return;
  }

  if (buffer.byteLength === 0) {
    res.status(400).json({error: 'Encoded payload cannot be empty.'});
    return;
  }

  const contentType = sanitizeContentType(
    typeof body.contentType === 'string' ? body.contentType : undefined,
  );
  const taskId =
    typeof body.taskId === 'string' && body.taskId.trim()
      ? body.taskId.trim().slice(0, 128)
      : null;

  const objectKey = `artifacts/${Date.now()}-${safeFileName}`;

  try {
    const uploaded = await uploadArtifactObject({
      key: objectKey,
      data: buffer,
      contentType,
    });

    const recorded = await dualRecordArtifact({
      task_id: taskId,
      object_key: uploaded.key,
      file_name: safeFileName,
      content_type: contentType,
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
      error: err instanceof Error ? err.message : 'Upload failed.',
    });
  }
});

systemRouter.get('/storage/download', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const rawKey = typeof req.query.key === 'string' ? req.query.key : '';
  const safeKey = sanitizeObjectKey(rawKey);
  if (!safeKey) {
    res.status(400).json({error: 'Valid key query parameter is required.'});
    return;
  }

  try {
    const item = await downloadArtifactObject(safeKey);
    if (!item) {
      res.status(404).json({error: 'Object not found.'});
      return;
    }

    const downloadName = item.key.split('/').pop()?.replace(/[^a-zA-Z0-9._-]/g, '_') || 'artifact.bin';
    res.setHeader('Content-Type', sanitizeContentType(item.contentType));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.send(item.body);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Download failed.',
    });
  }
});

systemRouter.delete('/storage/object', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const rawKey = typeof req.query.key === 'string' ? req.query.key : '';
  const safeKey = sanitizeObjectKey(rawKey);
  if (!safeKey) {
    res.status(400).json({error: 'Valid key query parameter is required.'});
    return;
  }

  try {
    const result = await deleteArtifactObject(safeKey);
    const dbSync = await dualDeleteArtifactByKey(safeKey);
    res.json({
      ...result,
      metadataDeleted: dbSync.deleted,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Delete failed.',
    });
  }
});
