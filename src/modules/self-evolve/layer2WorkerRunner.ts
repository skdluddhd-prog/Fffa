import {
  normalizeSandboxOutputPayload,
  type SandboxExecutionOutput,
} from '@/shared/layer2Schema';

const WORKER_TIMEOUT_MS = 2500;

const CLIENT_FORBIDDEN_PATTERNS: Array<{pattern: RegExp; reason: string}> = [
  {pattern: /\bfetch\s*\(/, reason: 'Direct fetch() is blocked in isolated worker.'},
  {pattern: /\bXMLHttpRequest\b|\bWebSocket\b/, reason: 'Direct XHR/WebSocket is blocked.'},
  {pattern: /\bimportScripts\b/, reason: 'importScripts() is blocked in sandbox.'},
  {pattern: /\b(window|document|localStorage|sessionStorage|indexedDB)\b/, reason: 'Host browser DOM/storage access is blocked.'},
  {pattern: /\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(/, reason: 'Dynamic eval/Function is blocked.'},
  {pattern: /__proto__|\.constructor\b|\[['"`]constructor['"`]\]/, reason: 'Prototype chain traversal is blocked.'},
  {pattern: /\bnavigator\b|\bBroadcastChannel\b/, reason: 'Navigator and channel APIs are blocked.'},
];

export function auditClientWorkerCode(code: string): {ok: true} | {ok: false; reason: string} {
  if (!code || !code.trim()) {
    return {ok: false, reason: 'Sandbox code cannot be empty.'};
  }
  if (code.length > 32_000) {
    return {ok: false, reason: 'Sandbox code exceeds 32,000 character limit.'};
  }
  for (const rule of CLIENT_FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(code)) {
      return {ok: false, reason: rule.reason};
    }
  }
  return {ok: true};
}

function normalizeUserCode(raw: string): string {
  return raw
    .replace(/^\s*export\s+default\s+/gm, 'const __default_export = ')
    .replace(/^\s*export\s+(async\s+)?function\s+/gm, '$1function ')
    .trim();
}

export async function runInBrowserWorkerSandbox(
  code: string,
  input: Record<string, unknown>,
): Promise<SandboxExecutionOutput> {
  const started = performance.now();
  const audit = auditClientWorkerCode(code);
  if (!audit.ok) {
    return {
      ok: false,
      runtime: 'browser-worker',
      durationMs: Math.round(performance.now() - started),
      logs: [`[security] Blocked: ${audit.reason}`],
      error: audit.reason,
      executedAt: new Date().toISOString(),
    };
  }

  if (
    typeof Worker === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return {
      ok: false,
      runtime: 'browser-worker',
      durationMs: Math.round(performance.now() - started),
      logs: [],
      error: 'Web Worker API is unavailable in this browser.',
      executedAt: new Date().toISOString(),
    };
  }

  const normalizedCode = normalizeUserCode(code);
  const safeInputJson = JSON.stringify(input ?? {});

  const workerScript = `
    'use strict';
    self.onmessage = async function(ev) {
      const logs = [];
      const pushLog = (lvl, args) => {
        if (logs.length >= 50) return;
        const msg = args.map((a) => {
          if (typeof a === 'string') return a;
          try { return JSON.stringify(a); } catch { return String(a); }
        }).join(' ').slice(0, 280);
        logs.push('[' + lvl + '] ' + msg);
      };

      const ctx = Object.freeze({
        log: (...args) => pushLog('ctx', args),
        nowIso: () => new Date().toISOString(),
      });

      const console = Object.freeze({
        log: (...args) => pushLog('log', args),
        info: (...args) => pushLog('info', args),
        warn: (...args) => pushLog('warn', args),
        error: (...args) => pushLog('error', args),
      });

      try {
        // Shadow worker ambient APIs inside execution scope
        const fetch = undefined;
        const XMLHttpRequest = undefined;
        const WebSocket = undefined;
        const importScripts = undefined;
        const indexedDB = undefined;
        const caches = undefined;
        const navigator = undefined;
        const location = undefined;
        const BroadcastChannel = undefined;
        const eval = undefined;
        const Function = undefined;

        ${normalizedCode}

        const __input = JSON.parse(${JSON.stringify(safeInputJson)});
        let __result;
        if (typeof run === 'function') {
          __result = await run(__input, ctx);
        } else if (typeof __default_export === 'function') {
          __result = await __default_export(__input, ctx);
        } else if (typeof main === 'function') {
          __result = await main(__input, ctx);
        } else if (typeof __default_export !== 'undefined') {
          __result = __default_export;
        } else {
          throw new Error('Define function run(input, ctx) { ... } returning a result object.');
        }

        const cloned = __result === undefined ? null : JSON.parse(JSON.stringify(__result));
        self.postMessage({ ok: true, result: cloned, logs });
      } catch (err) {
        self.postMessage({
          ok: false,
          error: err && err.message ? err.message : 'Worker execution failed',
          logs,
        });
      }
    };
  `;

  const blob = new Blob([workerScript], {type: 'application/javascript'});
  const blobUrl = URL.createObjectURL(blob);

  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(blobUrl);
    } catch (err) {
      URL.revokeObjectURL(blobUrl);
      resolve({
        ok: false,
        runtime: 'browser-worker',
        durationMs: Math.round(performance.now() - started),
        logs: [],
        error: err instanceof Error ? err.message : 'Failed to start Web Worker.',
        executedAt: new Date().toISOString(),
      });
      return;
    }

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = (out: SandboxExecutionOutput) => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        globalThis.clearTimeout(timer);
        timer = null;
      }
      try {
        worker.terminate();
      } catch {
        // Ignore
      }
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // Ignore
      }
      resolve(out);
    };

    timer = globalThis.setTimeout(() => {
      cleanup({
        ok: false,
        runtime: 'browser-worker',
        durationMs: Math.round(performance.now() - started),
        logs: ['[timeout] Terminated infinite/slow script after 2.5s.'],
        error: 'Web Worker execution timed out after 2.5s.',
        executedAt: new Date().toISOString(),
      });
    }, WORKER_TIMEOUT_MS);

    worker.onmessage = (
      event: MessageEvent<{
        ok: boolean;
        result?: unknown;
        logs?: string[];
        error?: string;
      }>,
    ) => {
      const durationMs = Math.max(1, Math.round(performance.now() - started));
      if (event.data?.ok) {
        cleanup(
          normalizeSandboxOutputPayload(
            event.data.result,
            'browser-worker',
            durationMs,
            event.data.logs ?? [],
          ),
        );
      } else {
        cleanup({
          ok: false,
          runtime: 'browser-worker',
          durationMs,
          logs: event.data?.logs ?? [],
          error: event.data?.error ?? 'Worker execution failed',
          executedAt: new Date().toISOString(),
        });
      }
    };

    worker.onerror = (err) => {
      cleanup({
        ok: false,
        runtime: 'browser-worker',
        durationMs: Math.round(performance.now() - started),
        logs: [],
        error: err.message || 'Worker runtime error',
        executedAt: new Date().toISOString(),
      });
    };

    worker.postMessage({start: true});
  });
}
