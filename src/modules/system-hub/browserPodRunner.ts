export interface BrowserPodExecutionResult {
  ok: boolean;
  runtime: 'browserpod-4.0' | 'web-worker-sandbox';
  logs: string[];
  output?: Record<string, unknown>;
  error?: string;
  durationMs: number;
}

async function runInWebWorkerSandbox(
  taskId: string,
  title: string,
  prompt: string,
  onLog: (line: string) => void,
): Promise<BrowserPodExecutionResult> {
  const started = performance.now();
  onLog('[sandbox] Starting isolated Web Worker compute fallback...');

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
        const words = prompt.trim().split(/\\s+/).filter(Boolean);
        const freq = {};
        for (const w of words.slice(0, 500)) {
          const clean = w.toLowerCase().replace(/[^a-z0-9_-]/g, '');
          if (clean) freq[clean] = (freq[clean] || 0) + 1;
        }
        const topTokens = Object.entries(freq)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([token, count]) => ({ token, count }));

        self.postMessage({
          ok: true,
          output: {
            taskId,
            title,
            executedOn: 'browser-web-worker-sandbox',
            wordCount: words.length,
            charCount: prompt.length,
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
    const worker = new Worker(blobUrl);
    const timeout = window.setTimeout(() => {
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
      resolve({
        ok: false,
        runtime: 'web-worker-sandbox',
        logs: ['[sandbox] Timed out after 10s'],
        error: 'Web Worker execution timed out',
        durationMs: Math.round(performance.now() - started),
      });
    }, 10_000);

    worker.onmessage = (event: MessageEvent<{ok: boolean; output?: Record<string, unknown>; error?: string}>) => {
      window.clearTimeout(timeout);
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
      if (event.data.ok) {
        onLog('[sandbox] Completed computation cleanly.');
        resolve({
          ok: true,
          runtime: 'web-worker-sandbox',
          logs: ['[sandbox] Isolated Web Worker finished'],
          output: event.data.output,
          durationMs: Math.round(performance.now() - started),
        });
      } else {
        resolve({
          ok: false,
          runtime: 'web-worker-sandbox',
          logs: [`[sandbox] Error: ${event.data.error ?? 'Unknown error'}`],
          error: event.data.error ?? 'Worker error',
          durationMs: Math.round(performance.now() - started),
        });
      }
    };

    worker.onerror = (err) => {
      window.clearTimeout(timeout);
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
      resolve({
        ok: false,
        runtime: 'web-worker-sandbox',
        logs: [`[sandbox] Worker error: ${err.message}`],
        error: err.message,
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

  const crossOriginIsolated =
    typeof window !== 'undefined' && Boolean(window.crossOriginIsolated);

  if (!crossOriginIsolated) {
    pushLog(
      '[browserpod] window.crossOriginIsolated is false (COOP/COEP headers inactive in embedded preview).',
    );
    if (params.allowWorkerFallback) {
      return runInWebWorkerSandbox(
        params.taskId,
        params.title,
        params.prompt,
        params.onLog,
      );
    }
    return {
      ok: false,
      runtime: 'browserpod-4.0',
      logs,
      error: 'BrowserPod 4.0 requires Cross-Origin Isolation (COOP/COEP).',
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

    const apiKey = import.meta.env.VITE_BROWSERPOD_API_KEY as string | undefined;
    const pod = await BrowserPod.boot({
      nodeVersion: '22',
      ...(apiKey && apiKey.trim() ? {apiKey: apiKey.trim()} : {}),
    });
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
const words = payload.prompt.trim().split(/\\s+/).filter(Boolean);
const result = {
  taskId: payload.taskId,
  title: payload.title,
  executedOn: 'browserpod-4.0-node22',
  wordCount: words.length,
  sha256: crypto.createHash('sha256').update(payload.prompt).digest('hex'),
  completedAt: new Date().toISOString(),
};
console.log('__BP_RESULT__' + JSON.stringify(result));
`,
    );
    await scriptFile.close();

    const exitCode = await pod.run('node', ['/home/user/job/task.mjs'], {
      terminal,
      cwd: '/home/user/job',
    });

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
