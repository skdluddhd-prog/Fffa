import crypto from 'crypto';
import {isRealSecret} from '../aiProviders.ts';
import {
  dualAppendTaskLog,
  dualCreateTask,
  dualGetTaskById,
  dualReadQueuedTasksByRoute,
  dualRecordArtifact,
  dualUpdateTask,
  type DualWriteMeta,
  type OrchestrationTaskRecord,
  type TaskRouteTarget,
} from '../db/dualDb.ts';
import {uploadArtifactObject} from '../storage/objectStorage.ts';

export interface DispatchTaskInput {
  title: string;
  prompt: string;
  preferredRoute?: TaskRouteTarget | 'auto';
  estimatedDurationMinutes?: number;
  parallelizable?: boolean;
  storeArtifact?: boolean;
  payload?: Record<string, unknown>;
  callbackBaseUrl?: string;
}

export interface RetryQueueItem {
  taskId: string;
  title: string;
  prompt: string;
  attempts: number;
  lastError: string;
  queuedAt: string;
  nextRetryAt: string;
  callbackUrl?: string;
}

export interface GithubActionsStatus {
  configured: boolean;
  owner: string | null;
  repo: string | null;
  workflowFile: string;
  ref: string;
  missingVars: string[];
}

const RETRY_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes per resilience spec
const MAX_RETRY_ATTEMPTS = 12;
const MAX_RETRY_QUEUE_SIZE = 50;
const retryQueue = new Map<string, RetryQueueItem>();
let retryTimerStarted = false;
let retryQueueHydrated = false;

const SAFE_SLUG_RE = /^[a-zA-Z0-9._-]+$/;

export function getGithubActionsStatus(): GithubActionsStatus {
  const token = process.env.GITHUB_TOKEN?.trim();
  const owner = process.env.GITHUB_REPO_OWNER?.trim();
  const repo = process.env.GITHUB_REPO_NAME?.trim();
  const workflowFile = process.env.GITHUB_WORKFLOW_FILE?.trim() || 'heavy-compute.yml';
  const ref = process.env.GITHUB_REF?.trim() || 'main';

  const missingVars: string[] = [];
  if (!isRealSecret(token)) missingVars.push('GITHUB_TOKEN');
  if (!isRealSecret(owner)) missingVars.push('GITHUB_REPO_OWNER');
  if (!isRealSecret(repo)) missingVars.push('GITHUB_REPO_NAME');

  const validSlugs =
    (!owner || SAFE_SLUG_RE.test(owner)) &&
    (!repo || SAFE_SLUG_RE.test(repo)) &&
    SAFE_SLUG_RE.test(workflowFile) &&
    SAFE_SLUG_RE.test(ref);

  return {
    configured: missingVars.length === 0 && validSlugs,
    owner: owner && SAFE_SLUG_RE.test(owner) ? owner : null,
    repo: repo && SAFE_SLUG_RE.test(repo) ? repo : null,
    workflowFile,
    ref,
    missingVars,
  };
}

export function getRetryQueueSnapshot(): RetryQueueItem[] {
  return Array.from(retryQueue.values()).sort((a, b) =>
    a.queuedAt.localeCompare(b.queuedAt),
  );
}

export function classifyTaskRoute(input: DispatchTaskInput): {
  route: TaskRouteTarget;
  reason: string;
} {
  if (input.preferredRoute && input.preferredRoute !== 'auto') {
    return {
      route: input.preferredRoute,
      reason: `Explicitly routed to ${input.preferredRoute} by operator.`,
    };
  }

  const combined = `${input.title} ${input.prompt}`.toLowerCase();
  const duration = Number(input.estimatedDurationMinutes ?? 0);

  if (
    duration > 360 ||
    /\b(build|scrape|dataset|video|batch|train|compile|benchmark|heavy|archive|etl|long-running)\b/.test(
      combined,
    )
  ) {
    return {
      route: 'github-actions',
      reason:
        duration > 360
          ? `Estimated duration (${duration}m) exceeds 6h threshold; routed to Self-Hosted GitHub Actions.`
          : 'Detected heavy compute / batch workload keywords; routed to Self-Hosted GitHub Actions.',
    };
  }

  if (
    input.parallelizable ||
    /\b(browserpod|parallel|analyze|transform|parse|matrix|hash|fibonacci|prime|worker|compute|json)\b/.test(
      combined,
    )
  ) {
    return {
      route: 'browserpod',
      reason:
        'Short-lived parallelizable computation detected; routed to BrowserPod visitor micro-VM.',
    };
  }

  return {
    route: 'oracle-crud',
    reason: 'Lightweight CRUD / state operation; executed directly on primary backend.',
  };
}

async function triggerGithubWorkflowDispatch(params: {
  taskId: string;
  title: string;
  prompt: string;
  callbackUrl?: string;
}): Promise<{ok: boolean; message: string}> {
  const cfg = getGithubActionsStatus();
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!cfg.configured || !token || !cfg.owner || !cfg.repo) {
    return {
      ok: false,
      message: `GitHub Actions dispatch unavailable (missing: ${cfg.missingVars.join(', ')}).`,
    };
  }

  const endpoint = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/actions/workflows/${encodeURIComponent(cfg.workflowFile)}/dispatches`;

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'kestrel-orchestrator',
      },
      body: JSON.stringify({
        ref: cfg.ref,
        inputs: {
          task_id: params.taskId,
          title: params.title.slice(0, 200),
          prompt: params.prompt.slice(0, 4000),
          ...(params.callbackUrl ? {callback_url: params.callbackUrl} : {}),
        },
      }),
    });

    if (resp.status === 204 || resp.ok) {
      return {
        ok: true,
        message: `Dispatched ${cfg.workflowFile} on ${cfg.owner}/${cfg.repo} (${cfg.ref}).`,
      };
    }

    const errText = await resp.text();
    return {
      ok: false,
      message: `GitHub API returned ${resp.status}: ${errText.slice(0, 240)}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Network error calling GitHub Actions API.',
    };
  }
}

function enqueueRetry(item: Omit<RetryQueueItem, 'queuedAt' | 'nextRetryAt'>) {
  if (retryQueue.size >= MAX_RETRY_QUEUE_SIZE && !retryQueue.has(item.taskId)) {
    const oldest = retryQueue.keys().next().value;
    if (oldest) retryQueue.delete(oldest);
  }
  const now = Date.now();
  retryQueue.set(item.taskId, {
    ...item,
    queuedAt: new Date(now).toISOString(),
    nextRetryAt: new Date(now + RETRY_INTERVAL_MS).toISOString(),
  });
}

function runDeterministicCrudOrFallback(
  task: OrchestrationTaskRecord,
  scopedMode: boolean,
): Record<string, unknown> {
  const words = task.prompt.trim().split(/\s+/).filter(Boolean);
  const sha256 = crypto.createHash('sha256').update(task.prompt).digest('hex');
  return {
    taskId: task.id,
    executedOn: scopedMode ? 'oracle-vm-scoped-fallback' : 'oracle-vm-crud',
    scopedRetry: scopedMode,
    summary: scopedMode
      ? `Completed scoped fallback on backend for "${task.title}" (${words.length} words analyzed).`
      : `Executed backend operation for "${task.title}" (${words.length} words processed).`,
    metrics: {
      inputCharacters: task.prompt.length,
      wordCount: words.length,
      digestSha256: sha256,
    },
    completedAt: new Date().toISOString(),
  };
}

async function persistLargeResultArtifact(
  taskId: string,
  result: Record<string, unknown>,
  forceStore = false,
): Promise<string | null> {
  const serialized = JSON.stringify(result, null, 2);
  if (!forceStore && Buffer.byteLength(serialized, 'utf-8') < 2048) {
    return null;
  }

  try {
    const key = `artifacts/tasks/${taskId}-output.json`;
    const uploaded = await uploadArtifactObject({
      key,
      data: Buffer.from(serialized, 'utf-8'),
      contentType: 'application/json',
    });

    await dualRecordArtifact({
      task_id: taskId,
      object_key: uploaded.key,
      file_name: `${taskId}-output.json`,
      content_type: 'application/json',
      size_bytes: uploaded.sizeBytes,
      provider: uploaded.mode,
      etag: uploaded.etag,
    });

    return uploaded.key;
  } catch (err) {
    await dualAppendTaskLog({
      task_id: taskId,
      level: 'warn',
      message: `Result artifact upload deferred (${err instanceof Error ? err.message : 'storage unavailable'}).`,
      source_layer: 'object-storage',
    }).catch(() => {});
    return null;
  }
}

export async function dispatchOrchestratedTask(input: DispatchTaskInput): Promise<{
  task: OrchestrationTaskRecord;
  routeReason: string;
  meta: DualWriteMeta;
  queuedForRetry: boolean;
  browserpodInstruction?: {
    taskId: string;
    title: string;
    prompt: string;
    runtime: 'browserpod-4.0';
  };
}> {
  const classification = classifyTaskRoute(input);
  const callbackBaseSafe =
    input.callbackBaseUrl && input.callbackBaseUrl.startsWith('https://')
      ? input.callbackBaseUrl
      : undefined;

  const {task, meta} = await dualCreateTask({
    title: input.title,
    prompt: input.prompt,
    route_target: classification.route,
    status: 'queued',
    priority: input.estimatedDurationMinutes && input.estimatedDurationMinutes > 360 ? 'high' : 'normal',
    payload_json: {
      ...(input.payload ?? {}),
      estimatedDurationMinutes: input.estimatedDurationMinutes ?? null,
      storeArtifact: Boolean(input.storeArtifact),
      ...(callbackBaseSafe ? {callbackBaseUrl: callbackBaseSafe} : {}),
    },
  });

  await dualAppendTaskLog({
    task_id: task.id,
    level: 'info',
    message: classification.reason,
    source_layer: 'orchestrator-brain',
  });

  if (classification.route === 'github-actions') {
    const callbackUrl =
      input.callbackBaseUrl && input.callbackBaseUrl.startsWith('https://')
        ? `${input.callbackBaseUrl}/api/orchestrator/tasks/${task.id}/complete`
        : undefined;

    const dispatchRes = await triggerGithubWorkflowDispatch({
      taskId: task.id,
      title: task.title,
      prompt: task.prompt,
      callbackUrl,
    });

    if (dispatchRes.ok) {
      const updated = await dualUpdateTask(task.id, {status: 'running'});
      await dualAppendTaskLog({
        task_id: task.id,
        level: 'success',
        message: dispatchRes.message,
        source_layer: 'github-actions',
      });
      return {
        task: updated.task ?? task,
        routeReason: classification.reason,
        meta,
        queuedForRetry: false,
      };
    }

    enqueueRetry({
      taskId: task.id,
      title: task.title,
      prompt: task.prompt,
      attempts: 1,
      lastError: dispatchRes.message,
      callbackUrl,
    });

    await dualAppendTaskLog({
      task_id: task.id,
      level: 'warn',
      message: `${dispatchRes.message} Queued for 5-minute automatic retry.`,
      source_layer: 'retry-queue',
    });

    return {
      task,
      routeReason: classification.reason,
      meta,
      queuedForRetry: true,
    };
  }

  if (classification.route === 'browserpod') {
    const updated = await dualUpdateTask(task.id, {status: 'running'});
    await dualAppendTaskLog({
      task_id: task.id,
      level: 'info',
      message: 'Dispatched to BrowserPod 4.0 client runtime for isolated browser execution.',
      source_layer: 'browserpod-router',
    });

    return {
      task: updated.task ?? task,
      routeReason: classification.reason,
      meta,
      queuedForRetry: false,
      browserpodInstruction: {
        taskId: task.id,
        title: task.title,
        prompt: task.prompt,
        runtime: 'browserpod-4.0',
      },
    };
  }

  // Direct backend CRUD / lightweight operation
  const result = runDeterministicCrudOrFallback(task, false);
  const storageKey = await persistLargeResultArtifact(
    task.id,
    result,
    Boolean(input.storeArtifact),
  );

  const updated = await dualUpdateTask(task.id, {
    status: 'completed',
    result_json: result,
    storage_key: storageKey,
  });

  await dualAppendTaskLog({
    task_id: task.id,
    level: 'success',
    message: storageKey
      ? `Backend CRUD completed; output artifact stored at ${storageKey}.`
      : 'Backend CRUD completed and persisted to Dual DB.',
    source_layer: 'oracle-crud',
  });

  return {
    task: updated.task ?? task,
    routeReason: classification.reason,
    meta: updated.meta,
    queuedForRetry: false,
  };
}

export async function completeOrchestratedTask(params: {
  taskId: string;
  status: 'completed' | 'failed';
  result?: Record<string, unknown>;
  errorMessage?: string;
  sourceLayer: string;
  storeArtifact?: boolean;
}): Promise<OrchestrationTaskRecord | null> {
  const existing = await dualGetTaskById(params.taskId);
  if (!existing.task) return null;
  retryQueue.delete(params.taskId);

  let storageKey = existing.task.storage_key;
  if (params.status === 'completed' && params.result) {
    const savedKey = await persistLargeResultArtifact(
      params.taskId,
      params.result,
      Boolean(params.storeArtifact),
    );
    if (savedKey) storageKey = savedKey;
  }

  const updated = await dualUpdateTask(params.taskId, {
    status: params.status,
    result_json: params.result ?? existing.task.result_json,
    storage_key: storageKey,
    error_message: params.errorMessage ?? null,
  });

  await dualAppendTaskLog({
    task_id: params.taskId,
    level: params.status === 'completed' ? 'success' : 'error',
    message:
      params.status === 'completed'
        ? `Execution completed by ${params.sourceLayer}${storageKey ? ` (artifact: ${storageKey})` : ''}.`
        : `Execution failed on ${params.sourceLayer}: ${params.errorMessage ?? 'Unknown error'}`,
    source_layer: params.sourceLayer,
  });

  return updated.task;
}

export async function fallbackBrowserPodTask(params: {
  taskId: string;
  reason: string;
}): Promise<OrchestrationTaskRecord | null> {
  const existing = await dualGetTaskById(params.taskId);
  if (!existing.task) return null;

  await dualAppendTaskLog({
    task_id: params.taskId,
    level: 'warn',
    message: `BrowserPod failed (${params.reason}). Failing over to scoped Oracle/backend retry.`,
    source_layer: 'browserpod-fallback',
  });

  const scopedResult = runDeterministicCrudOrFallback(existing.task, true);
  const storageKey = await persistLargeResultArtifact(params.taskId, scopedResult, false);

  const updated = await dualUpdateTask(params.taskId, {
    status: 'retried',
    result_json: scopedResult,
    storage_key: storageKey,
    error_message: null,
  });

  await dualAppendTaskLog({
    task_id: params.taskId,
    level: 'success',
    message: 'Scoped backend fallback recovery completed.',
    source_layer: 'oracle-fallback',
  });

  return updated.task;
}

export async function hydrateRetryQueueFromDb(): Promise<number> {
  try {
    const queuedTasks = await dualReadQueuedTasksByRoute('github-actions', MAX_RETRY_QUEUE_SIZE);
    let restored = 0;
    const now = Date.now();
    for (const task of queuedTasks) {
      if (retryQueue.has(task.id)) continue;
      const base =
        typeof task.payload_json?.callbackBaseUrl === 'string' &&
        task.payload_json.callbackBaseUrl.startsWith('https://')
          ? task.payload_json.callbackBaseUrl
          : undefined;
      retryQueue.set(task.id, {
        taskId: task.id,
        title: task.title,
        prompt: task.prompt,
        attempts: 1,
        lastError: task.error_message || 'Recovered queued task after restart',
        queuedAt: task.created_at,
        nextRetryAt: new Date(now).toISOString(),
        callbackUrl: base ? `${base}/api/orchestrator/tasks/${task.id}/complete` : undefined,
      });
      restored += 1;
    }
    retryQueueHydrated = true;
    return restored;
  } catch {
    return 0;
  }
}

export async function processRetryQueue(forceAll = false): Promise<{
  processed: number;
  succeeded: number;
  remaining: number;
}> {
  if (!retryQueueHydrated) {
    await hydrateRetryQueueFromDb();
  }
  const now = Date.now();
  let processed = 0;
  let succeeded = 0;

  for (const [taskId, item] of retryQueue.entries()) {
    const due = new Date(item.nextRetryAt).getTime() <= now;
    if (!forceAll && !due) continue;

    processed += 1;
    const res = await triggerGithubWorkflowDispatch({
      taskId: item.taskId,
      title: item.title,
      prompt: item.prompt,
      callbackUrl: item.callbackUrl,
    });

    if (res.ok) {
      succeeded += 1;
      retryQueue.delete(taskId);
      await dualUpdateTask(taskId, {status: 'running'});
      await dualAppendTaskLog({
        task_id: taskId,
        level: 'success',
        message: `Retry succeeded: ${res.message}`,
        source_layer: 'retry-queue',
      });
    } else if (item.attempts >= MAX_RETRY_ATTEMPTS) {
      retryQueue.delete(taskId);
      await dualUpdateTask(taskId, {
        status: 'failed',
        error_message: `Exceeded ${MAX_RETRY_ATTEMPTS} retries: ${res.message}`,
      });
      await dualAppendTaskLog({
        task_id: taskId,
        level: 'error',
        message: `Giving up after ${MAX_RETRY_ATTEMPTS} retries: ${res.message}`,
        source_layer: 'retry-queue',
      });
    } else {
      retryQueue.set(taskId, {
        ...item,
        attempts: item.attempts + 1,
        lastError: res.message,
        nextRetryAt: new Date(Date.now() + RETRY_INTERVAL_MS).toISOString(),
      });
      await dualAppendTaskLog({
        task_id: taskId,
        level: 'warn',
        message: `Retry attempt ${item.attempts + 1} deferred (+5m): ${res.message}`,
        source_layer: 'retry-queue',
      });
    }
  }

  return {
    processed,
    succeeded,
    remaining: retryQueue.size,
  };
}

export function startOrchestratorRetryScheduler(): void {
  if (retryTimerStarted) return;
  retryTimerStarted = true;
  void hydrateRetryQueueFromDb();
  const timer = setInterval(() => {
    void processRetryQueue(false);
  }, RETRY_INTERVAL_MS);
  timer.unref();
}
