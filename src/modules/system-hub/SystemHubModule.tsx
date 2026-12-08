import {useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {
  Activity,
  Cpu,
  Database,
  Download,
  FolderUp,
  GitBranch,
  HardDrive,
  Play,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  Terminal,
  Trash2,
  CheckCircle2,
  AlertCircle,
  FlaskConical,
  Layers,
} from 'lucide-react';
import type {AppModuleProps} from '@/src/core/types';
import {useAuth} from '@/src/core/authContext';
import {executeInBrowserPod, inspectBrowserPodRuntime} from './browserPodRunner';

interface SystemStatusPayload {
  db: {
    neonConfigured: boolean;
    supabaseConfigured: boolean;
    supabasePostgresUrlConfigured: boolean;
    activeMode: string;
    missingVars: string[];
  };
  storage: {
    configured: boolean;
    mode: string;
    bucket: string | null;
    region: string | null;
    endpointHost: string | null;
    missingVars: string[];
  };
  edgeAndBackup?: {
    edgeConfigured: boolean;
    backupConfigured: boolean;
    edgeHost: string | null;
    backupHost: string | null;
  };
}

interface OrchestratorStatusPayload {
  github: {
    configured: boolean;
    owner: string | null;
    repo: string | null;
    workflowFile: string;
    ref: string;
    missingVars: string[];
  };
  retryQueue: Array<{
    taskId: string;
    title: string;
    attempts: number;
    lastError: string;
    nextRetryAt: string;
  }>;
  dbSource: string;
}

interface TaskItem {
  id: string;
  title: string;
  prompt: string;
  route_target: 'github-actions' | 'browserpod' | 'oracle-crud';
  status: 'queued' | 'running' | 'completed' | 'failed' | 'retried';
  storage_key: string | null;
  error_message: string | null;
  result_json: Record<string, unknown> | null;
  created_at: string;
}

interface TaskLogItem {
  id: string;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
  source_layer: string;
  created_at: string;
}

interface StorageObjectItem {
  key: string;
  sizeBytes: number;
  lastModified: string;
  mode: string;
}

interface PingSummary {
  neon: {configured: boolean; reachable: boolean; latencyMs: number | null; message: string};
  supabase: {configured: boolean; reachable: boolean; latencyMs: number | null; message: string};
  storage: {ok: boolean; mode: string; message: string};
  edge?: {configured: boolean; reachable: boolean; latencyMs: number | null; message: string};
  backup?: {configured: boolean; reachable: boolean; latencyMs: number | null; message: string};
}

interface DiagnosticStepResult {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  durationMs: number;
}

const ARCHITECTURE_BLUEPRINTS = [
  {
    layer: 'Neon PostgreSQL (Primary)',
    blueprint: 'deploy/db/schema.sql & server/db/dualDb.ts',
    envVars: ['NEON_DATABASE_URL'],
  },
  {
    layer: 'Supabase PostgreSQL (Backup)',
    blueprint: 'deploy/db/schema.sql & deploy/oracle/crontab.example',
    envVars: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_DATABASE_URL'],
  },
  {
    layer: 'Oracle Object Storage (20 GB S3)',
    blueprint: 'server/storage/objectStorage.ts',
    envVars: [
      'OCI_S3_ENDPOINT',
      'OCI_S3_REGION',
      'OCI_S3_BUCKET',
      'OCI_S3_ACCESS_KEY_ID',
      'OCI_S3_SECRET_ACCESS_KEY',
    ],
  },
  {
    layer: 'Oracle Cloud ARM VM & Orchestrator',
    blueprint: 'deploy/oracle/setup-vm.sh & deploy/oracle/orchestrator.py',
    envVars: ['ORCHESTRATOR_CALLBACK_TOKEN'],
  },
  {
    layer: 'GitHub Actions Self-Hosted Runner',
    blueprint: '.github/workflows/heavy-compute.yml',
    envVars: ['GITHUB_TOKEN', 'GITHUB_REPO_OWNER', 'GITHUB_REPO_NAME'],
  },
  {
    layer: 'BrowserPod 4.0 + Worker Sandbox',
    blueprint: 'src/modules/system-hub/browserPodRunner.ts & public/_headers',
    envVars: ['VITE_BROWSERPOD_API_KEY (optional)'],
  },
  {
    layer: 'Cloudflare Pages & <10ms Edge Worker',
    blueprint: 'deploy/cloudflare/worker.ts & deploy/cloudflare/wrangler.toml',
    envVars: ['EDGE_CHECK_URL'],
  },
  {
    layer: 'Render Backup API (Read-Only)',
    blueprint: 'deploy/render/server.mjs & deploy/render/render.yaml',
    envVars: ['BACKUP_API_URL'],
  },
  {
    layer: 'Biometric WebAuthn Passkeys',
    blueprint: 'server/auth/authRouter.ts & src/modules/security/SecurityModule.tsx',
    envVars: ['WEBAUTHN_RP_ID', 'WEBAUTHN_ORIGIN'],
  },
  {
    layer: 'Terraform OCI & GCP Auto-Clone',
    blueprint: 'deploy/terraform/clone_infra.tf & deploy/oracle/auto_clone.sh',
    envVars: ['PRIMARY_HEALTH_URL (on VM cron)'],
  },
] as const;

function StatusBadge({ok, label}: {ok: boolean; label: string}) {
  return (
    <span
      className={`inline-flex items-center gap-1 font-mono text-[11px] font-medium ${
        ok ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B45309] dark:text-[#FBBF24]'
      }`}
    >
      {ok ? (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>{label}</span>
    </span>
  );
}

export function SystemHubModule({onNavigate}: AppModuleProps) {
  const {authenticated, lockedByPasskey, getAuthHeaders} = useAuth();

  const [systemStatus, setSystemStatus] = useState<SystemStatusPayload | null>(null);
  const [orchStatus, setOrchStatus] = useState<OrchestratorStatusPayload | null>(null);
  const [pingResult, setPingResult] = useState<PingSummary | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [tasksSource, setTasksSource] = useState<string>('loading');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [taskLogs, setTaskLogs] = useState<TaskLogItem[]>([]);
  const [storageObjects, setStorageObjects] = useState<StorageObjectItem[]>([]);
  const [storageMode, setStorageMode] = useState<string>('ephemeral-preview');

  const [activeTab, setActiveTab] = useState<'tasks' | 'storage' | 'retry' | 'blueprints'>('tasks');
  const [busy, setBusy] = useState(false);
  const [diagRunning, setDiagRunning] = useState(false);
  const [diagResults, setDiagResults] = useState<DiagnosticStepResult[]>([]);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerInfo, setBannerInfo] = useState<string | null>(null);

  // Dispatch Form State
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [preferredRoute, setPreferredRoute] = useState<
    'auto' | 'github-actions' | 'browserpod' | 'oracle-crud'
  >('auto');
  const [durationMins, setDurationMins] = useState('15');
  const [storeArtifact, setStoreArtifact] = useState(false);
  const [allowWorkerFallback, setAllowWorkerFallback] = useState(true);
  const [simulatePodFailure, setSimulatePodFailure] = useState(false);

  // BrowserPod Console Logs
  const [podLogs, setPodLogs] = useState<string[]>([]);
  const [podRunning, setPodRunning] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const podRuntime = inspectBrowserPodRuntime();
  const isCrossOriginIsolated = podRuntime.readyForMicroVm;

  const refreshAll = useCallback(async () => {
    try {
      const authHeaders = getAuthHeaders();
      const [sysResp, orchResp, tasksResp, objResp] = await Promise.all([
        fetch('/api/system/status'),
        fetch('/api/orchestrator/status'),
        fetch('/api/system/tasks?limit=30', {headers: authHeaders}),
        fetch('/api/system/storage/objects', {headers: authHeaders}),
      ]);

      if (sysResp.ok) setSystemStatus((await sysResp.json()) as SystemStatusPayload);
      if (orchResp.ok) setOrchStatus((await orchResp.json()) as OrchestratorStatusPayload);
      if (tasksResp.ok) {
        const tData = (await tasksResp.json()) as {tasks: TaskItem[]; source: string};
        setTasks(tData.tasks ?? []);
        setTasksSource(tData.source ?? 'unknown');
      }
      if (objResp.ok) {
        const sData = (await objResp.json()) as {
          objects: StorageObjectItem[];
          mode: string;
        };
        setStorageObjects(sData.objects ?? []);
        setStorageMode(sData.mode ?? 'ephemeral-preview');
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : 'Unable to refresh system state.',
      );
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll, authenticated]);

  const loadTaskLogs = async (taskId: string) => {
    setSelectedTaskId(taskId);
    try {
      const resp = await fetch(`/api/system/tasks/${encodeURIComponent(taskId)}/logs`, {
        headers: getAuthHeaders(),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {logs: TaskLogItem[]};
        setTaskLogs(data.logs ?? []);
      }
    } catch {
      setTaskLogs([]);
    }
  };

  const handleLivePing = async () => {
    setBusy(true);
    setBannerError(null);
    setBannerInfo(null);
    try {
      const authHeaders = getAuthHeaders();
      const [dbResp, failoverResp] = await Promise.all([
        fetch('/api/system/db/ping', {method: 'POST', headers: authHeaders}),
        fetch('/api/system/failover/probe', {method: 'POST', headers: authHeaders}),
      ]);
      const dbData = (await dbResp.json()) as PingSummary & {error?: string};
      if (!dbResp.ok) throw new Error(dbData.error || 'Ping failed');
      const failoverData = failoverResp.ok
        ? ((await failoverResp.json()) as {
            edge?: PingSummary['edge'];
            backup?: PingSummary['backup'];
          })
        : {};
      setPingResult({
        ...dbData,
        edge: failoverData.edge,
        backup: failoverData.backup,
      });
      setBannerInfo('Completed live database, S3, Edge Worker, and Backup API probe.');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Ping failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleInitNeon = async () => {
    setBusy(true);
    setBannerError(null);
    setBannerInfo(null);
    try {
      const resp = await fetch('/api/system/db/init', {
        method: 'POST',
        headers: {...getAuthHeaders()},
      });
      const data = (await resp.json()) as {ok: boolean; message: string; error?: string};
      if (!resp.ok) throw new Error(data.error || data.message || 'Init failed');
      setBannerInfo(data.message);
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Schema initialization failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleFlushRetryQueue = async () => {
    setBusy(true);
    setBannerError(null);
    setBannerInfo(null);
    try {
      const resp = await fetch('/api/orchestrator/retry/flush', {
        method: 'POST',
        headers: {...getAuthHeaders()},
      });
      const data = (await resp.json()) as {
        processed: number;
        succeeded: number;
        remaining: number;
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || 'Flush failed');
      setBannerInfo(
        `Retry flush processed ${data.processed} job(s): ${data.succeeded} dispatched, ${data.remaining} remaining.`,
      );
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Flush failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDispatch = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !prompt.trim()) return;
    setBusy(true);
    setBannerError(null);
    setBannerInfo(null);

    try {
      const resp = await fetch('/api/orchestrator/dispatch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          title: title.trim(),
          prompt: prompt.trim(),
          preferredRoute,
          estimatedDurationMinutes: Number(durationMins) || 0,
          parallelizable: preferredRoute === 'browserpod',
          storeArtifact,
        }),
      });

      const data = (await resp.json()) as {
        task?: TaskItem;
        routeReason?: string;
        queuedForRetry?: boolean;
        browserpodInstruction?: {taskId: string; title: string; prompt: string};
        error?: string;
      };

      if (!resp.ok || !data.task) {
        throw new Error(data.error || 'Task dispatch failed.');
      }

      setBannerInfo(data.routeReason || `Dispatched to ${data.task.route_target}.`);
      setTitle('');
      setPrompt('');

      if (data.browserpodInstruction) {
        setPodRunning(true);
        setPodLogs([
          `[orchestrator] Task ${data.browserpodInstruction.taskId} routed to BrowserPod 4.0`,
        ]);

        const bpResult = await executeInBrowserPod({
          taskId: data.browserpodInstruction.taskId,
          title: data.browserpodInstruction.title,
          prompt: data.browserpodInstruction.prompt,
          allowWorkerFallback,
          simulateFailure: simulatePodFailure,
          onLog: (line) => setPodLogs((prev) => [...prev, line]),
        });

        if (bpResult.ok) {
          await fetch(
            `/api/orchestrator/tasks/${encodeURIComponent(data.browserpodInstruction.taskId)}/complete`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...getAuthHeaders(),
              },
              body: JSON.stringify({
                status: 'completed',
                result: bpResult.output,
                source: bpResult.runtime,
                storeArtifact,
              }),
            },
          );
          setPodLogs((prev) => [
            ...prev,
            `[orchestrator] Completed on ${bpResult.runtime} in ${bpResult.durationMs}ms.`,
          ]);
        } else {
          setPodLogs((prev) => [
            ...prev,
            `[orchestrator] Browser execution failed (${bpResult.error}). Triggering scoped Oracle VM fallback...`,
          ]);
          await fetch(
            `/api/orchestrator/tasks/${encodeURIComponent(data.browserpodInstruction.taskId)}/fallback`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...getAuthHeaders(),
              },
              body: JSON.stringify({reason: bpResult.error || 'BrowserPod failure'}),
            },
          );
          setPodLogs((prev) => [
            ...prev,
            '[orchestrator] Scoped backend fallback recovered task (status: retried).',
          ]);
        }
        setPodRunning(false);
      }

      await refreshAll();
      await loadTaskLogs(data.task.id);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Dispatch error.');
      setPodRunning(false);
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.split(',')[1] ?? '';
      if (!base64) return;
      setBusy(true);
      setBannerError(null);
      try {
        const resp = await fetch('/api/system/storage/upload', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaders(),
          },
          body: JSON.stringify({
            fileName: file.name,
            contentType: file.type || 'application/octet-stream',
            contentBase64: base64,
          }),
        });
        const resData = (await resp.json()) as {error?: string; object?: {key: string}};
        if (!resp.ok) throw new Error(resData.error || 'Upload failed.');
        setBannerInfo(`Uploaded ${resData.object?.key ?? file.name} to storage.`);
        await refreshAll();
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : 'Upload failed.');
      } finally {
        setBusy(false);
      }
    };
    reader.readAsDataURL(file);
    event.target.value = '';
  };

  const handleDownloadObject = async (key: string) => {
    setBannerError(null);
    try {
      const resp = await fetch(`/api/system/storage/download?key=${encodeURIComponent(key)}`, {
        headers: {...getAuthHeaders()},
      });
      if (!resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(data.error || 'Download failed.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = key.split('/').pop() || 'artifact.bin';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  const handleDeleteObject = async (key: string) => {
    setBusy(true);
    setBannerError(null);
    try {
      const resp = await fetch(
        `/api/system/storage/object?key=${encodeURIComponent(key)}`,
        {
          method: 'DELETE',
          headers: {...getAuthHeaders()},
        },
      );
      if (!resp.ok) {
        const data = (await resp.json()) as {error?: string};
        throw new Error(data.error || 'Delete failed.');
      }
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunDiagnostics = async () => {
    setDiagRunning(true);
    setActiveTab('blueprints');
    setBannerError(null);
    setBannerInfo(null);
    const results: DiagnosticStepResult[] = [];
    const authHeaders = getAuthHeaders();

    const record = (step: DiagnosticStepResult) => {
      results.push(step);
      setDiagResults([...results]);
    };

    try {
      // 1. System Status & Dual DB Ping
      const t1 = performance.now();
      const [sysResp, pingResp] = await Promise.all([
        fetch('/api/system/status'),
        fetch('/api/system/db/ping', {method: 'POST', headers: authHeaders}),
      ]);
      const pingJson = (await pingResp.json()) as PingSummary;
      setPingResult(pingJson);
      const bothDbsConfigured = pingJson.neon?.configured && pingJson.supabase?.configured;
      record({
        id: 'db-storage',
        label: 'Control Plane, Dual DB & Storage',
        status: sysResp.ok && pingResp.ok ? (bothDbsConfigured ? 'pass' : 'warn') : 'fail',
        detail: bothDbsConfigured
          ? `Neon (${pingJson.neon.latencyMs ?? 0}ms) & Supabase (${pingJson.supabase.latencyMs ?? 0}ms)`
          : 'Control plane reachable; using memory-preview / ephemeral buffer until cloud DB & S3 secrets are set.',
        durationMs: Math.round(performance.now() - t1),
      });

      // 2. Auth Session & Edge/Origin Check
      const t2 = performance.now();
      const [sessResp, checkResp] = await Promise.all([
        fetch('/api/auth/session', {headers: authHeaders}),
        fetch('/api/auth/check', {headers: authHeaders}),
      ]);
      const sessJson = (await sessResp.json()) as {
        authenticated: boolean;
        lockedByPasskey: boolean;
      };
      record({
        id: 'auth-check',
        label: 'Auth Session & /api/auth/check',
        status: sessResp.ok ? (checkResp.ok || !sessJson.lockedByPasskey ? 'pass' : 'fail') : 'fail',
        detail: sessJson.authenticated
          ? 'Bearer token verified by /api/auth/check.'
          : sessJson.lockedByPasskey
            ? 'Passkey lock active — unlock in Security & Passkeys first.'
            : 'Auth endpoints ready; register a Passkey on deployed HTTPS origin to lock mutations.',
        durationMs: Math.round(performance.now() - t2),
      });

      // 3. Failover Probe
      const t3 = performance.now();
      const failResp = await fetch('/api/system/failover/probe', {
        method: 'POST',
        headers: authHeaders,
      });
      const failJson = (await failResp.json()) as {
        edge?: PingSummary['edge'];
        backup?: PingSummary['backup'];
      };
      const edgeAndRenderLive = Boolean(failJson.edge?.reachable && failJson.backup?.reachable);
      record({
        id: 'edge-backup',
        label: 'Cloudflare Edge & Render Backup Probe',
        status: failResp.ok ? (edgeAndRenderLive ? 'pass' : 'warn') : 'fail',
        detail: edgeAndRenderLive
          ? 'Both Edge Worker and Render Backup API responded healthy.'
          : 'Probe route verified; EDGE_CHECK_URL / BACKUP_API_URL await external deployment.',
        durationMs: Math.round(performance.now() - t3),
      });

      // 4. Oracle CRUD + Storage Upload/Download/Delete Roundtrip
      const t4 = performance.now();
      const crudResp = await fetch('/api/orchestrator/dispatch', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...authHeaders},
        body: JSON.stringify({
          title: 'E2E Diagnostic CRUD Probe',
          prompt: 'Verify Dual-Write CRUD and storage roundtrip',
          preferredRoute: 'oracle-crud',
          estimatedDurationMinutes: 1,
          storeArtifact: false,
        }),
      });
      const uploadResp = await fetch('/api/system/storage/upload', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...authHeaders},
        body: JSON.stringify({
          fileName: 'e2e-diagnostic.txt',
          contentType: 'text/plain',
          textContent: `kestrel-e2e-${Date.now()}`,
        }),
      });
      let cleanupOk = false;
      let uploadedKey = '';
      if (uploadResp.ok) {
        const upJson = (await uploadResp.json()) as {object?: {key: string}};
        uploadedKey = upJson.object?.key ?? '';
        if (uploadedKey) {
          const dlResp = await fetch(
            `/api/system/storage/download?key=${encodeURIComponent(uploadedKey)}`,
            {headers: authHeaders},
          );
          const delResp = await fetch(
            `/api/system/storage/object?key=${encodeURIComponent(uploadedKey)}`,
            {method: 'DELETE', headers: authHeaders},
          );
          cleanupOk = dlResp.ok && delResp.ok;
        }
      }
      record({
        id: 'crud-storage',
        label: 'Orchestrator CRUD & Storage Roundtrip',
        status: crudResp.ok && uploadResp.ok && cleanupOk ? 'pass' : 'fail',
        detail:
          crudResp.ok && cleanupOk
            ? 'Task persisted and storage object uploaded, downloaded, and cleaned up.'
            : 'Verify Passkey sign-in or storage permissions.',
        durationMs: Math.round(performance.now() - t4),
      });

      // 5. BrowserPod / Worker Execution + Scoped Fallback
      const t5 = performance.now();
      const bpDispatchResp = await fetch('/api/orchestrator/dispatch', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...authHeaders},
        body: JSON.stringify({
          title: 'E2E BrowserPod Fallback Probe',
          prompt: 'Verify browser runtime and scoped backend recovery',
          preferredRoute: 'browserpod',
          parallelizable: true,
        }),
      });
      let bpOk = false;
      let bpDetail = 'BrowserPod dispatch failed.';
      if (bpDispatchResp.ok) {
        const bpJson = (await bpDispatchResp.json()) as {
          task: TaskItem;
          browserpodInstruction?: {taskId: string; title: string; prompt: string};
        };
        if (bpJson.browserpodInstruction) {
          const podOut = await executeInBrowserPod({
            taskId: bpJson.browserpodInstruction.taskId,
            title: bpJson.browserpodInstruction.title,
            prompt: bpJson.browserpodInstruction.prompt,
            allowWorkerFallback: true,
            simulateFailure: true,
            onLog: (line) => setPodLogs((prev) => [...prev, line]),
          });
          if (!podOut.ok) {
            const fbResp = await fetch(
              `/api/orchestrator/tasks/${encodeURIComponent(bpJson.task.id)}/fallback`,
              {
                method: 'POST',
                headers: {'Content-Type': 'application/json', ...authHeaders},
                body: JSON.stringify({reason: 'E2E fallback verification'}),
              },
            );
            const fbJson = (await fbResp.json()) as {task?: TaskItem};
            bpOk = fbResp.ok && fbJson.task?.status === 'retried';
            bpDetail = bpOk
              ? 'Simulated browser error automatically recovered on backend (status: retried).'
              : 'Fallback endpoint failed.';
          }
        }
      }
      record({
        id: 'browserpod-fallback',
        label: 'BrowserPod Failover -> Backend Recovery',
        status: bpOk ? 'pass' : 'fail',
        detail: bpDetail,
        durationMs: Math.round(performance.now() - t5),
      });

      setBannerInfo('End-to-end local & configured-layer diagnostics completed.');
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Diagnostics failed.');
    } finally {
      setDiagRunning(false);
    }
  };

  const applyPreset = (preset: 'heavy' | 'browserpod' | 'crud') => {
    if (preset === 'heavy') {
      setTitle('Heavy Batch Dataset Build');
      setPrompt('Run full dataset scraping, normalization, and batch index compile (>6h workflow).');
      setPreferredRoute('github-actions');
      setDurationMins('480');
      setStoreArtifact(true);
    } else if (preset === 'browserpod') {
      setTitle('Parallel Matrix & Hash Transform');
      setPrompt('Analyze and hash parallel JSON records inside isolated browser micro-VM.');
      setPreferredRoute('browserpod');
      setDurationMins('2');
      setStoreArtifact(false);
    } else {
      setTitle('Update Owner Workspace Config');
      setPrompt('Persist private operational metadata across Neon primary and Supabase backup.');
      setPreferredRoute('oracle-crud');
      setDurationMins('1');
      setStoreArtifact(true);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Top Infrastructure Health Matrix */}
      <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--k-accent)] dark:text-[#60A5FA]">
              <Cpu className="h-4 w-4" aria-hidden="true" />
              <span>Multi-Cloud Control Plane</span>
            </div>
            <h1 className="mt-1.5 font-display text-xl font-semibold tracking-tight text-[#111318] dark:text-white sm:text-2xl">
              System Hub &amp; Central Orchestrator
            </h1>
            <p className="mt-1 text-xs text-[#474D59] dark:text-[#B4BCC8] sm:text-sm">
              Route workloads across Self-Hosted GitHub Actions, BrowserPod 4.0, and Oracle
              backend with Neon + Supabase dual-write persistence and Object Storage.
            </p>
          </div>

          <div className="no-scrollbar -mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleLivePing()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-50 dark:text-white whitespace-nowrap shrink-0"
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Probe DB &amp; S3</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleInitNeon()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-50 dark:text-white whitespace-nowrap shrink-0"
            >
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Init Neon Schema</span>
            </button>
            <button
              type="button"
              disabled={busy || diagRunning}
              onClick={() => void handleRunDiagnostics()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] disabled:opacity-50 dark:text-white whitespace-nowrap shrink-0"
            >
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{diagRunning ? 'Running E2E...' : 'Run E2E Check'}</span>
            </button>
            <button
              type="button"
              disabled={busy || diagRunning}
              onClick={() => void refreshAll()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Layer Cards */}
        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-[#E4E7EC] pt-5 dark:border-[#1E2330] sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3.5 dark:border-[#232938] dark:bg-[#161A23]">
            <p className="text-xs font-semibold text-[#111318] dark:text-white">Neon Primary</p>
            <div className="mt-1">
              <StatusBadge
                ok={Boolean(systemStatus?.db.neonConfigured)}
                label={systemStatus?.db.neonConfigured ? 'Configured' : 'Pending Secret'}
              />
            </div>
            <p className="mt-1.5 font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
              {pingResult?.neon.latencyMs != null
                ? `${pingResult.neon.latencyMs} ms`
                : 'NEON_DATABASE_URL'}
            </p>
          </div>

          <div className="rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3.5 dark:border-[#232938] dark:bg-[#161A23]">
            <p className="text-xs font-semibold text-[#111318] dark:text-white">Supabase Backup</p>
            <div className="mt-1">
              <StatusBadge
                ok={Boolean(systemStatus?.db.supabaseConfigured)}
                label={systemStatus?.db.supabaseConfigured ? 'Configured' : 'Pending Secret'}
              />
            </div>
            <p className="mt-1.5 font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
              {pingResult?.supabase.latencyMs != null
                ? `${pingResult.supabase.latencyMs} ms`
                : 'SUPABASE_URL'}
            </p>
          </div>

          <div className="rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3.5 dark:border-[#232938] dark:bg-[#161A23]">
            <p className="text-xs font-semibold text-[#111318] dark:text-white">Oracle S3 Bucket</p>
            <div className="mt-1">
              <StatusBadge
                ok={Boolean(systemStatus?.storage.configured)}
                label={
                  systemStatus?.storage.configured ? 'Oracle S3 Ready' : 'Preview Buffer'
                }
              />
            </div>
            <p className="mt-1.5 truncate font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
              {systemStatus?.storage.bucket || 'OCI_S3_BUCKET'}
            </p>
          </div>

          <div className="rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3.5 dark:border-[#232938] dark:bg-[#161A23]">
            <p className="text-xs font-semibold text-[#111318] dark:text-white">GitHub Runner</p>
            <div className="mt-1">
              <StatusBadge
                ok={Boolean(orchStatus?.github.configured)}
                label={
                  orchStatus?.github.configured ? 'Dispatch Ready' : '5m Retry Queue'
                }
              />
            </div>
            <p className="mt-1.5 truncate font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
              {orchStatus?.github.workflowFile || 'heavy-compute.yml'}
            </p>
          </div>

          <div className="rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3.5 dark:border-[#232938] dark:bg-[#161A23]">
            <p className="text-xs font-semibold text-[#111318] dark:text-white">BrowserPod 4.0</p>
            <div className="mt-1">
              <StatusBadge
                ok={isCrossOriginIsolated}
                label={isCrossOriginIsolated ? 'MicroVM Isolated' : 'Worker / Fallback'}
              />
            </div>
            <p className="mt-1.5 font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
              {isCrossOriginIsolated
                ? `COOP/COEP · ${podRuntime.hasEdgeApiKey ? 'Edge' : 'Fetch'} net`
                : 'Embedded / Worker mode'}
            </p>
          </div>
        </div>

        {/* Edge & Backup API Strip */}
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] px-3.5 py-2.5 text-xs dark:border-[#232938] dark:bg-[#161A23]">
            <div>
              <span className="font-semibold text-[#111318] dark:text-white">
                Cloudflare Edge Worker
              </span>
              <p className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                {systemStatus?.edgeAndBackup?.edgeHost || 'deploy/cloudflare/worker.ts (<10ms CPU)'}
              </p>
            </div>
            <StatusBadge
              ok={Boolean(pingResult?.edge?.reachable || systemStatus?.edgeAndBackup?.edgeConfigured)}
              label={
                pingResult?.edge?.latencyMs != null
                  ? `${pingResult.edge.latencyMs} ms`
                  : systemStatus?.edgeAndBackup?.edgeConfigured
                    ? 'Configured'
                    : 'Ready to Deploy'
              }
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] px-3.5 py-2.5 text-xs dark:border-[#232938] dark:bg-[#161A23]">
            <div>
              <span className="font-semibold text-[#111318] dark:text-white">
                Render Backup API (Read-Only)
              </span>
              <p className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                {systemStatus?.edgeAndBackup?.backupHost || 'deploy/render/server.mjs (10m cron)'}
              </p>
            </div>
            <StatusBadge
              ok={Boolean(
                pingResult?.backup?.reachable || systemStatus?.edgeAndBackup?.backupConfigured,
              )}
              label={
                pingResult?.backup?.latencyMs != null
                  ? `${pingResult.backup.latencyMs} ms`
                  : systemStatus?.edgeAndBackup?.backupConfigured
                    ? 'Configured'
                    : 'Ready to Deploy'
              }
            />
          </div>
        </div>
      </section>

      {lockedByPasskey && !authenticated && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/30 dark:text-[#FCD34D]">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Passkey protection is active. Unlock with your Passkey before dispatching tasks or
              uploading artifacts.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('security')}
            className="rounded-lg bg-[#111318] px-3 py-1.5 font-medium text-white dark:bg-[#1E40AF]"
          >
            Go to Passkey Unlock
          </button>
        </div>
      )}

      {bannerInfo && (
        <div className="rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3.5 text-xs font-medium text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/40 dark:text-[#4ADE80]">
          {bannerInfo}
        </div>
      )}

      {bannerError && (
        <div className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]">
          {bannerError}
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-12">
        {/* Left Column: Task Dispatcher + BrowserPod Terminal */}
        <div className="space-y-5 sm:space-y-6 lg:col-span-5">
          <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-[#111318] dark:text-white">
                Dispatch Task
              </h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPreset('heavy')}
                  className="rounded border border-[#E4E7EC] px-2 py-1 text-[11px] font-medium text-[#474D59] hover:border-[#1E40AF] hover:text-[#1E40AF] dark:border-[#232938] dark:text-[#B4BCC8]"
                >
                  Heavy
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('browserpod')}
                  className="rounded border border-[#E4E7EC] px-2 py-1 text-[11px] font-medium text-[#474D59] hover:border-[#1E40AF] hover:text-[#1E40AF] dark:border-[#232938] dark:text-[#B4BCC8]"
                >
                  BrowserPod
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('crud')}
                  className="rounded border border-[#E4E7EC] px-2 py-1 text-[11px] font-medium text-[#474D59] hover:border-[#1E40AF] hover:text-[#1E40AF] dark:border-[#232938] dark:text-[#B4BCC8]"
                >
                  CRUD
                </button>
              </div>
            </div>

            <form onSubmit={handleDispatch} className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="orch-title"
                  className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
                >
                  Task Title
                </label>
                <input
                  id="orch-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Parallel Log Analysis or Dataset Build"
                  className="mt-1 w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-xs text-[#111318] focus:outline-2 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                />
              </div>

              <div>
                <label
                  htmlFor="orch-prompt"
                  className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
                >
                  Task Instructions / Payload
                </label>
                <textarea
                  id="orch-prompt"
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Describe the job for the orchestrator..."
                  className="mt-1 w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-xs text-[#111318] focus:outline-2 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="orch-route"
                    className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
                  >
                    Route Strategy
                  </label>
                  <select
                    id="orch-route"
                    value={preferredRoute}
                    onChange={(e) =>
                      setPreferredRoute(
                        e.target.value as
                          | 'auto'
                          | 'github-actions'
                          | 'browserpod'
                          | 'oracle-crud',
                      )
                    }
                    className="mt-1 w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-2.5 py-2 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                  >
                    <option value="auto">Auto (Orchestrator Brain)</option>
                    <option value="github-actions">GitHub Self-Hosted</option>
                    <option value="browserpod">BrowserPod 4.0</option>
                    <option value="oracle-crud">Oracle Backend CRUD</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="orch-duration"
                    className="block text-xs font-medium text-[#474D59] dark:text-[#B4BCC8]"
                  >
                    Est. Duration (mins)
                  </label>
                  <input
                    id="orch-duration"
                    type="number"
                    min={0}
                    max={7200}
                    value={durationMins}
                    onChange={(e) => setDurationMins(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 font-mono text-xs text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-1 text-xs text-[#474D59] dark:text-[#B4BCC8]">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={storeArtifact}
                    onChange={(e) => setStoreArtifact(e.target.checked)}
                    className="rounded border-[#D5DBE5]"
                  />
                  <span>Save result artifact to Oracle Object Storage</span>
                </label>

                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={allowWorkerFallback}
                    onChange={(e) => setAllowWorkerFallback(e.target.checked)}
                    className="rounded border-[#D5DBE5]"
                  />
                  <span>Allow Web Worker sandbox if COOP/COEP unavailable</span>
                </label>

                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={simulatePodFailure}
                    onChange={(e) => setSimulatePodFailure(e.target.checked)}
                    className="rounded border-[#D5DBE5]"
                  />
                  <span>Simulate BrowserPod error (test Oracle fallback)</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={busy || podRunning || !title.trim() || !prompt.trim()}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg bg-[#1E40AF] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E3A8A] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{podRunning ? 'Running in Browser...' : 'Dispatch via Orchestrator'}</span>
              </button>
            </form>
          </section>

          {/* BrowserPod Console Output */}
          <section className="rounded-xl border border-[#E4E7EC] bg-[#0E1117] p-4 text-xs text-[#E5E7EB] dark:border-[#1E2330]">
            <div className="flex items-center justify-between border-b border-[#1E2330] pb-2.5">
              <div className="flex items-center gap-2 font-mono font-medium text-white">
                <Terminal className="h-3.5 w-3.5 text-[#60A5FA]" aria-hidden="true" />
                <span>BrowserPod 4.0 Console</span>
              </div>
              <span className="font-mono text-[11px] text-[#9CA3AF]">
                {podRunning ? 'Running' : 'Idle'}
              </span>
            </div>
            <div className="mt-3 max-h-48 space-y-1 overflow-y-auto font-mono text-[11px] leading-relaxed text-[#B4BCC8]">
              {podLogs.length === 0 ? (
                <p className="text-[#6B7280]">
                  Dispatch a BrowserPod task to stream client micro-VM logs or observe automatic
                  Oracle backend failover.
                </p>
              ) : (
                podLogs.map((line, idx) => <p key={idx}>{line}</p>)
              )}
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-[#1E2330] pt-2 text-[11px] text-[#6B7280]">
              <span className="font-mono">
                SDK v{podRuntime.runtimeVersion} ·{' '}
                {podRuntime.hasEdgeApiKey ? 'Edge Network' : 'Fetch Network'}
              </span>
              <a
                href="https://browserpod.io"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[#9CA3AF] underline-offset-2 hover:text-white hover:underline"
              >
                Powered by BrowserPod
              </a>
            </div>
          </section>
        </div>

        {/* Right Column: Dual-DB Task Ledger, S3 Storage, Retry Queue */}
        <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--k-border)] pb-3.5">
            <div className="no-scrollbar flex w-full items-center gap-1 overflow-x-auto rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-1 sm:w-auto">
              {(
                [
                  {id: 'tasks', label: `Tasks (${tasks.length})`},
                  {id: 'storage', label: `Object Storage (${storageObjects.length})`},
                  {
                    id: 'retry',
                    label: `Retry Queue (${orchStatus?.retryQueue.length ?? 0})`,
                  },
                  {id: 'blueprints', label: 'Diagnostics & Blueprints'},
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === tab.id
                      ? 'bg-[var(--k-accent)] text-white shadow-xs'
                      : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <span className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
              Read source: {tasksSource}
            </span>
          </div>

          {activeTab === 'tasks' && (
            <div className="mt-4 space-y-4">
              {tasks.length === 0 ? (
                <p className="py-10 text-center text-xs text-[#6B7280]">
                  No orchestrated tasks recorded yet. Dispatch one on the left.
                </p>
              ) : (
                <ul className="divide-y divide-[#E4E7EC] dark:divide-[#1E2330]">
                  {tasks.map((task) => {
                    const isSelected = selectedTaskId === task.id;
                    return (
                      <li key={task.id} className="py-3">
                        <button
                          type="button"
                          onClick={() => void loadTaskLogs(task.id)}
                          className="flex w-full items-start justify-between gap-3 text-left"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-[#111318] dark:text-white">
                                {task.title}
                              </span>
                              <span className="rounded border border-[#D5DBE5] px-1.5 py-0.5 font-mono text-[10px] text-[#474D59] dark:border-[#232938] dark:text-[#B4BCC8]">
                                {task.route_target}
                              </span>
                            </div>
                            <p className="mt-1 line-clamp-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                              {task.prompt}
                            </p>
                            {task.storage_key && (
                              <p className="mt-1 font-mono text-[11px] text-[#1E40AF] dark:text-[#60A5FA]">
                                Artifact: {task.storage_key}
                              </p>
                            )}
                          </div>
                          <span
                            className={`shrink-0 font-mono text-xs font-medium ${
                              task.status === 'completed'
                                ? 'text-[#15803D] dark:text-[#4ADE80]'
                                : task.status === 'retried'
                                  ? 'text-[#1E40AF] dark:text-[#60A5FA]'
                                  : task.status === 'failed'
                                    ? 'text-[#B91C1C] dark:text-[#F87171]'
                                    : 'text-[#B45309] dark:text-[#FBBF24]'
                            }`}
                          >
                            {task.status}
                          </span>
                        </button>

                        {isSelected && taskLogs.length > 0 && (
                          <div className="mt-2.5 space-y-1 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3 font-mono text-[11px] dark:border-[#232938] dark:bg-[#0B0D11]">
                            {taskLogs.map((log) => (
                              <p key={log.id} className="text-[#474D59] dark:text-[#B4BCC8]">
                                <span className="text-[#1E40AF] dark:text-[#60A5FA]">
                                  [{log.source_layer}]
                                </span>{' '}
                                {log.message}
                              </p>
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'storage' && (
            <div className="mt-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3.5 dark:border-[#232938] dark:bg-[#161A23]">
                <div className="flex items-center gap-2 text-xs text-[#474D59] dark:text-[#B4BCC8]">
                  <HardDrive className="h-4 w-4 text-[#1E40AF] dark:text-[#60A5FA]" />
                  <span>
                    Mode: <strong className="font-mono">{storageMode}</strong> (20 GB Always Free
                    tier compatible)
                  </span>
                </div>
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#111318] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 dark:bg-[#1E40AF]"
                  >
                    <FolderUp className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Upload File</span>
                  </button>
                </div>
              </div>

              {storageObjects.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#6B7280]">
                  No objects stored yet. Upload a file or run a task with artifact storage enabled.
                </p>
              ) : (
                <ul className="divide-y divide-[#E4E7EC] dark:divide-[#1E2330]">
                  {storageObjects.map((obj) => (
                    <li
                      key={obj.key}
                      className="flex items-center justify-between gap-3 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono font-medium text-[#111318] dark:text-white">
                          {obj.key}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#6B7280] tabular-nums">
                          {obj.sizeBytes} bytes · {obj.mode}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleDownloadObject(obj.key)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E7EC] text-[#474D59] hover:text-[#1E40AF] dark:border-[#232938] dark:text-[#B4BCC8]"
                          aria-label="Download object"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteObject(obj.key)}
                          aria-label="Delete object"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E4E7EC] text-[#6B7280] hover:text-[#B91C1C] dark:border-[#232938]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'retry' && (
            <div className="mt-4 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-[#474D59] dark:text-[#B4BCC8]">
                  <GitBranch className="h-4 w-4 text-[#1E40AF] dark:text-[#60A5FA]" />
                  <span>Deferred GitHub Actions jobs retry automatically every 5 minutes.</span>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleFlushRetryQueue()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5DBE5] bg-white px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232938] dark:bg-[#161A23] dark:text-white"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Flush Now</span>
                </button>
              </div>

              {!orchStatus || orchStatus.retryQueue.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#6B7280]">
                  Retry queue is empty.
                </p>
              ) : (
                <ul className="divide-y divide-[#E4E7EC] dark:divide-[#1E2330]">
                  {orchStatus.retryQueue.map((item) => (
                    <li key={item.taskId} className="py-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#111318] dark:text-white">
                          {item.title}
                        </span>
                        <span className="font-mono text-[11px] text-[#B45309] dark:text-[#FBBF24]">
                          Attempt {item.attempts}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                        {item.lastError}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-[#6B7280]">
                        Next retry: {new Date(item.nextRetryAt).toLocaleTimeString()}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'blueprints' && (
            <div className="mt-4 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3.5 dark:border-[#232938] dark:bg-[#161A23]">
                <div className="flex items-center gap-2 text-xs text-[#474D59] dark:text-[#B4BCC8]">
                  <Layers className="h-4 w-4 text-[#1E40AF] dark:text-[#60A5FA]" />
                  <span>
                    Verify live endpoints locally and track external cloud blueprints in{' '}
                    <span className="font-mono">deploy/</span>.
                  </span>
                </div>
                <button
                  type="button"
                  disabled={busy || diagRunning}
                  onClick={() => void handleRunDiagnostics()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#111318] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 dark:bg-[#1E40AF]"
                >
                  <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{diagRunning ? 'Running...' : 'Run E2E Suite'}</span>
                </button>
              </div>

              {diagResults.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#525866] dark:text-[#9CA3AF]">
                    Latest E2E Diagnostic Results
                  </h3>
                  <ul className="divide-y divide-[#E4E7EC] rounded-lg border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                    {diagResults.map((step) => (
                      <li key={step.id} className="flex items-start justify-between gap-3 p-3 text-xs">
                        <div>
                          <p className="font-semibold text-[#111318] dark:text-white">
                            {step.label}
                          </p>
                          <p className="mt-0.5 text-[#525866] dark:text-[#9CA3AF]">{step.detail}</p>
                        </div>
                        <div className="shrink-0 text-right font-mono text-[11px]">
                          <span
                            className={
                              step.status === 'pass'
                                ? 'font-semibold text-[#15803D] dark:text-[#4ADE80]'
                                : step.status === 'warn'
                                  ? 'font-semibold text-[#B45309] dark:text-[#FBBF24]'
                                  : 'font-semibold text-[#B91C1C] dark:text-[#F87171]'
                            }
                          >
                            {step.status.toUpperCase()}
                          </span>
                          <p className="text-[#6B7280]">{step.durationMs}ms</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#525866] dark:text-[#9CA3AF]">
                  Multi-Cloud Blueprints &amp; Required Secrets
                </h3>
                <ul className="mt-2 divide-y divide-[#E4E7EC] rounded-lg border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                  {ARCHITECTURE_BLUEPRINTS.map((item) => (
                    <li key={item.layer} className="p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#111318] dark:text-white">
                          {item.layer}
                        </span>
                        <span className="font-mono text-[11px] text-[#1E40AF] dark:text-[#60A5FA]">
                          {item.blueprint}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                        Env: {item.envVars.join(', ')}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
