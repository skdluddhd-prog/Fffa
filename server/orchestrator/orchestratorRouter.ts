import crypto from 'crypto';
import express from 'express';
import type {NextFunction, Request, Response} from 'express';
import {isRealSecret, validateSafeBaseUrl} from '../aiProviders.ts';
import {requireAuthIfEnrolled} from '../auth/authSession.ts';
import {dualReadTasks, type TaskRouteTarget} from '../db/dualDb.ts';
import {
  completeOrchestratedTask,
  dispatchOrchestratedTask,
  fallbackBrowserPodTask,
  getGithubActionsStatus,
  getRetryQueueSnapshot,
  processRetryQueue,
} from './orchestratorService.ts';

const VALID_PREFERRED_ROUTES = new Set<TaskRouteTarget | 'auto'>([
  'auto',
  'github-actions',
  'browserpod',
  'oracle-crud',
]);

function requireAuthOrCallbackToken(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const callbackHeader = req.headers['x-orchestrator-token'];
  const configuredToken = process.env.ORCHESTRATOR_CALLBACK_TOKEN?.trim();
  if (
    typeof callbackHeader === 'string' &&
    isRealSecret(configuredToken) &&
    callbackHeader.length === configuredToken.length &&
    crypto.timingSafeEqual(
      Buffer.from(callbackHeader, 'utf-8'),
      Buffer.from(configuredToken, 'utf-8'),
    )
  ) {
    next();
    return;
  }
  void requireAuthIfEnrolled(req, res, next);
}

export const orchestratorRouter = express.Router();

orchestratorRouter.get('/status', async (_req: Request, res: Response) => {
  try {
    const [recentTasks, github] = await Promise.all([
      dualReadTasks(20),
      Promise.resolve(getGithubActionsStatus()),
    ]);
    res.json({
      github,
      retryQueue: getRetryQueueSnapshot(),
      recentTasksCount: recentTasks.tasks.length,
      dbSource: recentTasks.source,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to inspect orchestrator status.',
    });
  }
});

orchestratorRouter.post(
  '/dispatch',
  requireAuthIfEnrolled,
  async (req: Request, res: Response) => {
    const body = req.body as {
      title?: unknown;
      prompt?: unknown;
      preferredRoute?: unknown;
      estimatedDurationMinutes?: unknown;
      parallelizable?: unknown;
      storeArtifact?: unknown;
      payload?: unknown;
    };

    if (typeof body?.title !== 'string' || !body.title.trim()) {
      res.status(400).json({error: 'title is required.'});
      return;
    }
    if (typeof body?.prompt !== 'string' || !body.prompt.trim()) {
      res.status(400).json({error: 'prompt is required.'});
      return;
    }

    const preferredRoute =
      typeof body.preferredRoute === 'string' ? body.preferredRoute : 'auto';
    if (!VALID_PREFERRED_ROUTES.has(preferredRoute as TaskRouteTarget | 'auto')) {
      res.status(400).json({error: 'Invalid preferredRoute.'});
      return;
    }

    const forwardedHost = (req.headers['x-forwarded-host'] as string | undefined)
      ?.split(',')[0]
      ?.trim();
    const host = forwardedHost || req.headers.host;
    const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)
      ?.split(',')[0]
      ?.trim();
    const rawCandidateBase =
      host && (forwardedProto === 'https' || req.protocol === 'https')
        ? `https://${host}`
        : undefined;
    const callbackBaseUrl = rawCandidateBase ? validateSafeBaseUrl(rawCandidateBase) ?? undefined : undefined;

    try {
      const outcome = await dispatchOrchestratedTask({
        title: body.title.trim().slice(0, 160),
        prompt: body.prompt.trim().slice(0, 20_000),
        preferredRoute: preferredRoute as TaskRouteTarget | 'auto',
        estimatedDurationMinutes:
          typeof body.estimatedDurationMinutes === 'number'
            ? body.estimatedDurationMinutes
            : undefined,
        parallelizable: Boolean(body.parallelizable),
        storeArtifact: Boolean(body.storeArtifact),
        payload:
          body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
            ? (body.payload as Record<string, unknown>)
            : undefined,
        callbackBaseUrl,
      });

      res.status(201).json(outcome);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Orchestrator dispatch failed.',
      });
    }
  },
);

orchestratorRouter.post(
  '/tasks/:id/complete',
  requireAuthOrCallbackToken,
  async (req: Request, res: Response) => {
    const taskId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!taskId || taskId.length > 128) {
      res.status(400).json({error: 'Invalid task id.'});
      return;
    }

    const body = req.body as {
      status?: unknown;
      result?: unknown;
      errorMessage?: unknown;
      source?: unknown;
      storeArtifact?: unknown;
    };

    const status = body?.status === 'failed' ? 'failed' : 'completed';
    const result =
      body?.result && typeof body.result === 'object' && !Array.isArray(body.result)
        ? (body.result as Record<string, unknown>)
        : undefined;
    const sourceLayer =
      typeof body?.source === 'string' && body.source.trim()
        ? body.source.trim().slice(0, 60)
        : 'client-worker';

    try {
      const task = await completeOrchestratedTask({
        taskId,
        status,
        result,
        errorMessage:
          typeof body?.errorMessage === 'string'
            ? body.errorMessage.slice(0, 1000)
            : undefined,
        sourceLayer,
        storeArtifact: Boolean(body?.storeArtifact),
      });

      if (!task) {
        res.status(404).json({error: 'Task not found.'});
        return;
      }
      res.json({task});
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to complete task.',
      });
    }
  },
);

orchestratorRouter.post(
  '/tasks/:id/fallback',
  requireAuthIfEnrolled,
  async (req: Request, res: Response) => {
    const taskId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!taskId || taskId.length > 128) {
      res.status(400).json({error: 'Invalid task id.'});
      return;
    }

    const body = req.body as {reason?: unknown};
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 500)
        : 'BrowserPod execution failed';

    try {
      const task = await fallbackBrowserPodTask({taskId, reason});
      if (!task) {
        res.status(404).json({error: 'Task not found.'});
        return;
      }
      res.json({task});
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Fallback execution failed.',
      });
    }
  },
);

orchestratorRouter.post(
  '/retry/flush',
  requireAuthIfEnrolled,
  async (_req: Request, res: Response) => {
    try {
      const summary = await processRetryQueue(true);
      res.json({
        ...summary,
        retryQueue: getRetryQueueSnapshot(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Retry queue flush failed.',
      });
    }
  },
);
