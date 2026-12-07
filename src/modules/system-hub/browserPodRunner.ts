export interface BrowserPodExecutionResult {
  ok: boolean;
  runtime: 'browserpod-4.0' | 'web-worker-sandbox';
  logs: string[];
  output?: Record<string, unknown>;
  error?: string;
  durationMs: number;
}

export interface BrowserPodRuntimeInfo {
  runtimeVersion: '4.3.1';
  crossOriginIsolated: boolean;
  sharedArrayBufferSupported: boolean;
  webWorkerSupported: boolean;
  hasEdgeApiKey: boolean;
  readyForMicroVm: boolean;
}

const POD_NETWORK_TIMEOUT_MS = 15_000;
const POD_EXECUTION_TIMEOUT_MS = 45_000;
const WORKER_EXECUTION_TIMEOUT_MS = 10_000;

export function inspectBrowserPodRuntime(): BrowserPodRuntimeInfo {
  const crossOriginIsolated =
    typeof window !== 'undefined' && Boolean(window.crossOriginIsolated);
  const sharedArrayBufferSupported = typeof SharedArrayBuffer !== 'undefined';
  const webWorkerSupported = typeof Worker !== 'undefined' && typeof Blob !== 'undefined';
  const apiKey =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_BROWSERPOD_API_KEY as string | undefined)
      : undefined;
  const hasEdgeApiKey = Boolean(apiKey && apiKey.trim().length > 0);

  return {
    runtimeVersion: '4.3.1',
    crossOriginIsolated,
    sharedArrayBufferSupported,
    webWorkerSupported,
    hasEdgeApiKey,
    readyForMicroVm: crossOriginIsolated && sharedArrayBufferSupported,
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    promise.then(
      (value) => {
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        globalThis.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function runInWebWorkerSandbox(
  taskId: string,
  title: string,
  prompt: string,
  onLog: (line: string) => void,
  priorLogs: string[] = [],
): Promise<BrowserPodExecutionResult> {
  const started = performance.now();
  const logs = [...priorLogs];
  const pushLog = (line: string) => {
    logs.push(line);
    onLog(line);
  };

  pushLog('[sandbox] Starting isolated Web Worker compute fallback...');

  if (
    typeof Worker === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    const reason = 'Web Worker sandbox APIs are unavailable in this runtime.';
    pushLog(`[sandbox] Failed: ${reason}`);
    return {
      ok: false,
      runtime: 'web-worker-sandbox',
      logs,
      error: reason,
      durationMs: Math.round(performance.now() - started),
    };
  }

  const workerCode = `
    self.onmessage = async (event) => {
      try {
        const { taskId, title, prompt } = event.data;
        const encoder = new TextEncoder();
        const bytes = encoder.encode(prompt);
        const digestBuf = await crypto.subtle.digest('SHA-256', bytes);
        const digestHex = Array.from(new Uint8Array(digestBuf))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
        const lines = prompt.length === 0 ? 0 : prompt.split(/\\r?\\n/).length;
        const words = prompt.trim().split(/\\s+/).filter(Boolean);
        const freq = {};
        for (const w of words.slice(0, 1000)) {
          const clean = w.toLowerCase().replace(/[^a-z0-9_-]/g, '');
          if (clean) freq[clean] = (freq[clean] || 0) + 1;
        }
        const topTokens = Object.entries(freq)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([token, count]) => ({ token, count }));

        let isJson = false;
        let jsonTopKeys = [];
        try {
          const parsed = JSON.parse(prompt);
          if (parsed && typeof parsed === 'object') {
            isJson = true;
            jsonTopKeys = Array.isArray(parsed)
              ? ['[array length: ' + parsed.length + ']']
              : Object.keys(parsed).slice(0, 10);
          }
        } catch {}

        self.postMessage({
          ok: true,
          output: {
            taskId,
            title,
            executedOn: 'browser-web-worker-sandbox',
            charCount: prompt.length,
            byteCount: bytes.byteLength,
            lineCount: lines,
            wordCount: words.length,
            isJson,
            jsonTopKeys,
            sha256: digestHex,
            topTokens,
            completedAt: new Date().toISOString(),
          },
        });
      } catch (err) {
        self.postMessage({ ok: false, error: err && err.message ? err.message : 'Worker failed' });
      }
    };
  `;

  const blob = new Blob([workerCode], {type: 'application/javascript'});
  const blobUrl = URL.createObjectURL(blob);

  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(blobUrl);
    } catch (err) {
      URL.revokeObjectURL(blobUrl);
      const reason = err instanceof Error ? err.message : 'Unable to spawn Web Worker';
      pushLog(`[sandbox] Spawn failed: ${reason}`);
      resolve({
        ok: false,
        runtime: 'web-worker-sandbox',
        logs,
        error: reason,
        durationMs: Math.round(performance.now() - started),
      });
      return;
    }

    let settled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const finish = (result: BrowserPodExecutionResult) => {
      if (settled) return;
      settled = true;
      if (timeoutId !== null) {
        globalThis.clearTimeout(timeoutId);
        timeoutId = null;
      }
      try {
        worker.terminate();
      } catch {
        // Ignore termination failure
      }
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // Ignore URL cleanup failure
      }
      resolve(result);
    };

    timeoutId = globalThis.setTimeout(() => {
      pushLog('[sandbox] Timed out after 10s');
      finish({
        ok: false,
        runtime: 'web-worker-sandbox',
        logs,
        error: 'Web Worker execution timed out',
        durationMs: Math.round(performance.now() - started),
      });
    }, WORKER_EXECUTION_TIMEOUT_MS);

    worker.onmessage = (
      event: MessageEvent<{ok: boolean; output?: Record<string, unknown>; error?: string}>,
    ) => {
      if (event.data?.ok) {
        pushLog('[sandbox] Completed computation cleanly.');
        finish({
          ok: true,
          runtime: 'web-worker-sandbox',
          logs,
          output: event.data.output,
          durationMs: Math.round(performance.now() - started),
        });
      } else {
        const reason = event.data?.error ?? 'Worker error';
        pushLog(`[sandbox] Error: ${reason}`);
        finish({
          ok: false,
          runtime: 'web-worker-sandbox',
          logs,
          error: reason,
          durationMs: Math.round(performance.now() - started),
        });
      }
    };

    worker.onerror = (err) => {
      const reason = err.message || 'Worker runtime error';
      pushLog(`[sandbox] Worker error: ${reason}`);
      finish({
        ok: false,
        runtime: 'web-worker-sandbox',
        logs,
        error: reason,
        durationMs: Math.round(performance.now() - started),
      });
    };

    worker.postMessage({taskId, title, prompt});
  });
}

export async function executeInBrowserPod(params: {
  taskId: string;
  title: string;
  prompt: string;
  allowWorkerFallback?: boolean;
  simulateFailure?: boolean;
  onLog: (line: string) => void;
}): Promise<BrowserPodExecutionResult> {
  const started = performance.now();
  const logs: string[] = [];
  const pushLog = (line: string) => {
    logs.push(line);
    params.onLog(line);
  };

  if (params.simulateFailure) {
    pushLog('[browserpod] Simulated micro-VM runtime failure triggered for recovery verification.');
    return {
      ok: false,
      runtime: 'browserpod-4.0',
      logs,
      error: 'Simulated BrowserPod micro-VM failure',
      durationMs: Math.round(performance.now() - started),
    };
  }

  const runtimeInfo = inspectBrowserPodRuntime();

  if (!runtimeInfo.readyForMicroVm) {
    const reason = !runtimeInfo.crossOriginIsolated
      ? 'window.crossOriginIsolated is false (COOP/COEP headers inactive in embedded preview).'
      : 'SharedArrayBuffer is unavailable in this browser context.';
    pushLog(`[browserpod] ${reason}`);
    if (params.allowWorkerFallback) {
      return runInWebWorkerSandbox(
        params.taskId,
        params.title,
        params.prompt,
        params.onLog,
        logs,
      );
    }
    return {
      ok: false,
      runtime: 'browserpod-4.0',
      logs,
      error: 'BrowserPod 4.0 requires Cross-Origin Isolation (COOP/COEP) and SharedArrayBuffer.',
      durationMs: Math.round(performance.now() - started),
    };
  }

  try {
    pushLog('[browserpod] Loading BrowserPod 4.3.1 MicroVM SDK...');
    const mod = await import('browserpod');
    const BrowserPod = mod.BrowserPod;
    if (!BrowserPod) {
      throw new Error('BrowserPod runtime script could not be loaded.');
    }

    const apiKey =
      typeof import.meta !== 'undefined' && import.meta.env
        ? (import.meta.env.VITE_BROWSERPOD_API_KEY as string | undefined)?.trim()
        : undefined;

    let network: Awaited<ReturnType<typeof BrowserPod.createFetchNetwork>> | undefined;
    if (apiKey) {
      if (typeof BrowserPod.createEdgeNetwork === 'function') {
        pushLog('[browserpod] Initializing BrowserPod Edge Network...');
        network = await withTimeout(
          BrowserPod.createEdgeNetwork({apiKey}),
          POD_NETWORK_TIMEOUT_MS,
          'BrowserPod Edge network initialization',
        );
      }
    } else if (typeof BrowserPod.createFetchNetwork === 'function') {
      pushLog('[browserpod] Initializing BrowserPod Fetch Network (no API key required)...');
      network = await withTimeout(
        BrowserPod.createFetchNetwork(
          typeof BrowserPod.opinionatedFetch === 'function'
            ? {fetch: BrowserPod.opinionatedFetch}
            : undefined,
        ),
        POD_NETWORK_TIMEOUT_MS,
        'BrowserPod Fetch network initialization',
      );
    }

    const pod = await withTimeout(
      BrowserPod.boot({
        nodeVersion: '22',
        ...(network ? {network} : apiKey ? {apiKey} : {}),
      }),
      POD_EXECUTION_TIMEOUT_MS,
      'BrowserPod Node 22 micro-VM boot',
    );
    pushLog('[browserpod] Node.js 22 micro-VM booted in browser.');

    const decoder = new TextDecoder();
    let stdoutText = '';
    const terminal = await pod.createCustomTerminal({
      onOutput: (buf: Uint8Array) => {
        const text = decoder.decode(buf);
        stdoutText += text;
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) pushLog(`[pod] ${line}`);
        }
      },
    });

    await pod.createDirectory('/home/user/job', {recursive: true});
    const scriptFile = await pod.createFile('/home/user/job/task.mjs', 'utf-8');
    const safePayload = JSON.stringify({
      taskId: params.taskId,
      title: params.title,
      prompt: params.prompt,
    });
    await scriptFile.write(
      `import crypto from 'node:crypto';
const payload = ${safePayload};
const prompt = String(payload.prompt || '');
const lines = prompt.length === 0 ? 0 : prompt.split(/\\r?\\n/).length;
const words = prompt.trim().split(/\\s+/).filter(Boolean);
const freq = {};
for (const w of words.slice(0, 1000)) {
  const clean = w.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (clean) freq[clean] = (freq[clean] || 0) + 1;
}
const topTokens = Object.entries(freq)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 5)
  .map(([token, count]) => ({ token, count }));
let isJson = false;
let jsonTopKeys = [];
try {
  const parsed = JSON.parse(prompt);
  if (parsed && typeof parsed === 'object') {
    isJson = true;
    jsonTopKeys = Array.isArray(parsed)
      ? ['[array length: ' + parsed.length + ']']
      : Object.keys(parsed).slice(0, 10);
  }
} catch {}
const result = {
  taskId: payload.taskId,
  title: payload.title,
  executedOn: 'browserpod-4.0-node22',
  charCount: prompt.length,
  byteCount: Buffer.byteLength(prompt, 'utf8'),
  lineCount: lines,
  wordCount: words.length,
  isJson,
  jsonTopKeys,
  sha256: crypto.createHash('sha256').update(prompt).digest('hex'),
  topTokens,
  completedAt: new Date().toISOString(),
};
console.log('__BP_RESULT__' + JSON.stringify(result));
`,
    );
    await scriptFile.close();

    const exitCode = await withTimeout(
      Promise.resolve(
        pod.run('node', ['/home/user/job/task.mjs'], {
          terminal,
          cwd: '/home/user/job',
        }),
      ),
      POD_EXECUTION_TIMEOUT_MS,
      'BrowserPod Node 22 execution',
    );

    if (exitCode !== 0) {
      throw new Error(`BrowserPod process exited with code ${exitCode}`);
    }

    const marker = '__BP_RESULT__';
    const markerIdx = stdoutText.lastIndexOf(marker);
    let parsedOutput: Record<string, unknown> = {
      taskId: params.taskId,
      executedOn: 'browserpod-4.0-node22',
      rawOutput: stdoutText.slice(0, 2000),
    };
    if (markerIdx >= 0) {
      const jsonLine = stdoutText.slice(markerIdx + marker.length).split(/\r?\n/)[0];
      try {
        parsedOutput = JSON.parse(jsonLine) as Record<string, unknown>;
      } catch {
        // Keep raw fallback
      }
    }

    return {
      ok: true,
      runtime: 'browserpod-4.0',
      logs,
      output: parsedOutput,
      durationMs: Math.round(performance.now() - started),
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'BrowserPod execution failed';
    pushLog(`[browserpod] Failed: ${reason}`);
    if (params.allowWorkerFallback) {
      return runInWebWorkerSandbox(
        params.taskId,
        params.title,
        params.prompt,
        params.onLog,
        logs,
      );
    }
    return {
      ok: false,
      runtime: 'browserpod-4.0',
      logs,
      error: reason,
      durationMs: Math.round(performance.now() - started),
    };
  }
}
