import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Cloud,
  Code2,
  Copy,
  Cpu,
  Download,
  Eye,
  FolderPlus,
  Globe,
  History,
  ImagePlus,
  Laptop,
  Maximize2,
  Minimize2,
  NotebookPen,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Tablet,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type {AppModuleProps} from '@/src/core/types';
import {useAuth} from '@/src/core/authContext';
import type {AiProviderSlot, GroundingSource} from '@/src/modules/ai-studio/types';
import {loadNotes, saveNotes} from '@/src/modules/scratchpad/notesStorage';
import {
  executeInBrowserPod,
  inspectBrowserPodRuntime,
} from '@/src/modules/system-hub/browserPodRunner';
import {
  createBlankProject,
  createStarterProject,
  loadForgeProjects,
  saveForgeProjects,
} from './forgeStorage';
import {STARTER_BLUEPRINT_PROMPTS, STARTER_TEMPLATES} from './starterSites';
import type {
  CloudSnapshotSummary,
  CodeFileTab,
  ForgeBlueprint,
  ForgeBuildMode,
  ForgeProject,
  ForgeVersionEntry,
  SplitProjectFiles,
  ViewportMode,
  WebsiteAuditReport,
  WorkspaceTab,
} from './types';

interface AttachedVisionImage {
  name: string;
  mimeType: string;
  data: string;
  previewUrl: string;
}

const QUICK_ACCENT_SWATCHES = [
  {label: 'Cobalt', hex: '#1E40AF'},
  {label: 'Emerald', hex: '#047857'},
  {label: 'Crimson', hex: '#B91C1C'},
  {label: 'Amber', hex: '#B45309'},
  {label: 'Obsidian', hex: '#111318'},
];

export function WebForgeModule({onNavigate}: AppModuleProps) {
  const {authenticated, lockedByPasskey, token, getAuthHeaders} = useAuth();

  const [projects, setProjects] = useState<ForgeProject[]>(() => loadForgeProjects());
  const [activeProjectId, setActiveProjectId] = useState<string>(
    () => projects[0]?.id ?? '',
  );

  const [providers, setProviders] = useState<AiProviderSlot[]>([]);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [selectedSlotId, setSelectedSlotId] = useState('gemini-default');
  const [selectedModel, setSelectedModel] = useState('gemini-4-hydrogen');

  const [enableWatchdog, setEnableWatchdog] = useState(true);
  const [enableSearch, setEnableSearch] = useState(false);

  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('preview');
  const [mobileView, setMobileView] = useState<'builder' | 'preview'>('builder');
  const [viewportMode, setViewportMode] = useState<ViewportMode>('desktop');
  const [codeFileTab, setCodeFileTab] = useState<CodeFileTab>('unified');
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);

  const [visionImage, setVisionImage] = useState<AttachedVisionImage | null>(null);
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [refineInput, setRefineInput] = useState('');
  const [codeDraft, setCodeDraft] = useState('');

  const [isGenerating, setIsGenerating] = useState(false);
  const [buildStage, setBuildStage] = useState<string | null>(null);
  const [buildStatusMessage, setBuildStatusMessage] = useState<string | null>(null);
  const [streamedChars, setStreamedChars] = useState(0);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [sources, setSources] = useState<GroundingSource[]>([]);

  const [isAuditing, setIsAuditing] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [scratchpadFeedback, setScratchpadFeedback] = useState<string | null>(null);

  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [cloudSnapshots, setCloudSnapshots] = useState<CloudSnapshotSummary[]>([]);
  const [storageMode, setStorageMode] = useState<string>('ephemeral-preview');
  const [snapshotStatus, setSnapshotStatus] = useState<string | null>(null);

  const [sandboxRunning, setSandboxRunning] = useState(false);
  const [sandboxLogs, setSandboxLogs] = useState<string[]>([]);
  const [sandboxResult, setSandboxResult] = useState<Record<string, unknown> | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? createStarterProject(),
    [projects, activeProjectId],
  );

  const activeAccentHex = useMemo(() => {
    const match = activeProject.html.match(/--accent:\s*(#[0-9a-fA-F]{3,8})/i);
    return match?.[1]?.toUpperCase() ?? null;
  }, [activeProject.html]);

  useEffect(() => {
    setCodeDraft(activeProject.html);
  }, [activeProject.id, activeProject.html]);

  const updateProjects = useCallback((updater: (prev: ForgeProject[]) => ForgeProject[]) => {
    setProjects((prev) => {
      const next = updater(prev);
      saveForgeProjects(next);
      return next;
    });
  }, []);

  const updateActiveProject = useCallback(
    (patch: Partial<ForgeProject>) => {
      updateProjects((prev) =>
        prev.map((proj) =>
          proj.id === activeProject.id
            ? {...proj, ...patch, updatedAt: new Date().toISOString()}
            : proj,
        ),
      );
    },
    [activeProject.id, updateProjects],
  );

  const loadProviders = useCallback(async () => {
    setProvidersLoading(true);
    try {
      const resp = await fetch('/api/ai/providers', {
        headers: getAuthHeaders(),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {providers?: AiProviderSlot[]};
      const list = data.providers ?? [];
      setProviders(list);
      const preferred = list.find((p) => p.verified) ?? list.find((p) => p.configured) ?? list[0];
      if (preferred && preferred.models.length > 0) {
        setSelectedSlotId((curr) =>
          list.some((p) => p.slotId === curr && p.configured) ? curr : preferred.slotId,
        );
        setSelectedModel((curr) =>
          preferred.models.some((m) => m.id === curr) ? curr : preferred.models[0].id,
        );
      }
    } catch {
      // Provider fetch failure surfaced during generation if triggered
    } finally {
      setProvidersLoading(false);
    }
  }, [getAuthHeaders]);

  const runServerAudit = useCallback(
    async (htmlToAudit: string, titleToAudit: string) => {
      if (!htmlToAudit.trim()) return null;
      setIsAuditing(true);
      try {
        const resp = await fetch('/api/forge/audit', {
          method: 'POST',
          headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
          body: JSON.stringify({html: htmlToAudit, title: titleToAudit}),
        });
        if (!resp.ok) return null;
        const data = (await resp.json()) as {
          audit: WebsiteAuditReport;
          files: SplitProjectFiles;
        };
        updateActiveProject({audit: data.audit, files: data.files});
        return data;
      } catch {
        return null;
      } finally {
        setIsAuditing(false);
      }
    },
    [getAuthHeaders, updateActiveProject],
  );

  useEffect(() => {
    void loadProviders();
  }, [authenticated, token, loadProviders]);

  useEffect(() => {
    if (activeProject.html && !activeProject.audit && !lockedByPasskey) {
      void runServerAudit(activeProject.html, activeProject.title);
    }
  }, [activeProject.id, activeProject.html, activeProject.audit, activeProject.title, lockedByPasskey, runServerAudit]);

  const activeProviderSlot =
    providers.find((p) => p.slotId === selectedSlotId) ?? providers[0];
  const verifiedProviders = providers.filter((p) => p.verified);

  const handleImageFile = (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.split(',')[1] ?? '';
      if (!base64) return;
      setVisionImage({
        name: file.name,
        mimeType: file.type,
        data: base64,
        previewUrl: dataUrl,
      });
      if (activeProject.mode !== 'vision') {
        updateActiveProject({mode: 'vision'});
      }
    };
    reader.readAsDataURL(file);
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    handleImageFile(e.target.files?.[0]);
    e.target.value = '';
  };

  const handleImageDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingImage(false);
    handleImageFile(e.dataTransfer.files?.[0]);
  };

  const handleCreateNewProject = () => {
    const fresh = createBlankProject();
    updateProjects((prev) => [fresh, ...prev]);
    setActiveProjectId(fresh.id);
    setBuildError(null);
    setSources([]);
    setRefineInput('');
    setWorkspaceTab('preview');
  };

  const handleLoadStarterTemplate = (tplId: string) => {
    const tpl = STARTER_TEMPLATES.find((t) => t.id === tplId) ?? STARTER_TEMPLATES[0];
    const now = new Date().toISOString();
    const versionEntry: ForgeVersionEntry = {
      id: `ver-${Date.now()}`,
      label: `Template · ${tpl.title}`,
      prompt: tpl.prompt,
      mode: 'template',
      html: tpl.html,
      createdAt: now,
    };
    updateActiveProject({
      title: tpl.title,
      prompt: tpl.prompt,
      palettePreference: tpl.palettePreference,
      html: tpl.html,
      audit: null,
      files: null,
      versions: [versionEntry, ...activeProject.versions].slice(0, 15),
    });
    setCodeDraft(tpl.html);
    setPreviewKey((k) => k + 1);
    setBuildError(null);
    void runServerAudit(tpl.html, tpl.title);
  };

  const handleDeleteProject = () => {
    updateProjects((prev) => {
      const remaining = prev.filter((p) => p.id !== activeProject.id);
      if (remaining.length === 0) {
        const fresh = createStarterProject();
        setActiveProjectId(fresh.id);
        return [fresh];
      }
      setActiveProjectId(remaining[0].id);
      return remaining;
    });
  };

  const runForgeGeneration = async (overrideMode?: ForgeBuildMode, overridePrompt?: string) => {
    const effectiveMode = overrideMode ?? activeProject.mode;
    const effectivePrompt = (overridePrompt ?? activeProject.prompt).trim();

    if (!effectivePrompt) {
      setBuildError('Describe the website or application you want to build first.');
      return;
    }

    if (effectiveMode === 'vision' && !visionImage) {
      setBuildError('Attach a UI screenshot, mockup, or wireframe image for Vision-to-Site mode.');
      return;
    }

    if (lockedByPasskey && !authenticated) {
      setBuildError('Workspace is protected by a passkey. Unlock it in Passkey Security first.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsGenerating(true);
    setBuildError(null);
    setBuildStage('architect');
    setBuildStatusMessage('Connecting to Kestrel Web Forge pipeline...');
    setStreamedChars(0);
    setSources([]);

    let latestHtml = activeProject.html;
    let latestBlueprint: ForgeBlueprint | null = activeProject.blueprint;
    let latestAudit: WebsiteAuditReport | null = activeProject.audit;
    let latestFiles: SplitProjectFiles | null = activeProject.files;

    try {
      const fallbackTargets = verifiedProviders
        .filter((p) => p.slotId !== selectedSlotId && p.models.length > 0)
        .map((p) => ({
          slotId: p.slotId,
          model: p.models[0].id,
          label: `${p.providerName} · ${p.models[0].label}`,
        }));

      const resp = await fetch('/api/forge/generate', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        signal: controller.signal,
        body: JSON.stringify({
          mode: effectiveMode,
          prompt: effectivePrompt,
          projectTitle: activeProject.title,
          language: activeProject.language,
          palettePreference: activeProject.palettePreference,
          currentHtml: effectiveMode === 'refine' ? activeProject.html : undefined,
          attachment: visionImage
            ? {
                mimeType: visionImage.mimeType,
                data: visionImage.data,
                name: visionImage.name,
              }
            : undefined,
          primaryTarget: {
            slotId: selectedSlotId,
            model: selectedModel,
            label: activeProviderSlot
              ? `${activeProviderSlot.providerName} · ${selectedModel}`
              : selectedModel,
          },
          fallbackTargets,
          enableWatchdog,
          enableSearch,
          thinkingLevel: 'HIGH',
        }),
      });

      if (!resp.ok || !resp.body) {
        const errData = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(errData.error || `Generation failed (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream: true});
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const rawEvent of events) {
          const line = rawEvent.trim();
          if (!line.startsWith('data: ')) continue;
          try {
            const evt = JSON.parse(line.slice(6)) as {
              type: string;
              stage?: string;
              message?: string;
              text?: string;
              html?: string;
              error?: string;
              blueprint?: ForgeBlueprint;
              audit?: WebsiteAuditReport;
              files?: SplitProjectFiles;
              sources?: GroundingSource[];
            };

            if (evt.type === 'forge_stage') {
              setBuildStage(evt.stage ?? null);
              setBuildStatusMessage(evt.message ?? null);
            } else if (evt.type === 'forge_blueprint' && evt.blueprint) {
              latestBlueprint = evt.blueprint;
              updateActiveProject({
                blueprint: evt.blueprint,
                title:
                  activeProject.title === 'Untitled Web Project'
                    ? evt.blueprint.siteTitle
                    : activeProject.title,
              });
            } else if (evt.type === 'forge_delta' && evt.text) {
              setStreamedChars((prev) => prev + evt.text!.length);
            } else if (evt.type === 'forge_html' && evt.html) {
              latestHtml = evt.html;
              setCodeDraft(evt.html);
              setPreviewKey((k) => k + 1);
              updateActiveProject({html: evt.html});
            } else if (evt.type === 'forge_audit' && evt.audit) {
              latestAudit = evt.audit;
              latestFiles = evt.files ?? null;
              updateActiveProject({audit: evt.audit, files: evt.files ?? null});
            } else if (evt.type === 'sources' && Array.isArray(evt.sources)) {
              setSources(evt.sources);
            } else if (evt.type === 'error' && evt.error) {
              setBuildError(evt.error);
            }
          } catch {
            // Ignore malformed SSE chunk
          }
        }
      }

      if (latestHtml && latestHtml !== activeProject.html) {
        const versionEntry: ForgeVersionEntry = {
          id: `ver-${Date.now()}`,
          label:
            effectiveMode === 'refine'
              ? `Refinement · ${effectivePrompt.slice(0, 42)}`
              : effectiveMode === 'vision'
                ? 'Vision-to-Site Build'
                : effectiveMode === 'fast'
                  ? 'Fast Direct Build'
                  : 'Multi-AI Architect + Watchdog',
          prompt: effectivePrompt,
          mode: effectiveMode,
          html: latestHtml,
          blueprint: latestBlueprint,
          audit: latestAudit,
          createdAt: new Date().toISOString(),
        };
        updateActiveProject({
          html: latestHtml,
          blueprint: latestBlueprint,
          audit: latestAudit,
          files: latestFiles,
          versions: [versionEntry, ...activeProject.versions].slice(0, 15),
        });
        setMobileView('preview');
        setWorkspaceTab('preview');
        if (effectiveMode === 'refine') {
          setRefineInput('');
        }
      }
    } catch (err) {
      if ((err as {name?: string})?.name !== 'AbortError') {
        setBuildError(err instanceof Error ? err.message : 'Web Forge build failed.');
      }
    } finally {
      setIsGenerating(false);
      setBuildStage(null);
      abortRef.current = null;
    }
  };

  const handleApplyManualCode = async () => {
    if (!codeDraft.trim()) return;
    const versionEntry: ForgeVersionEntry = {
      id: `ver-${Date.now()}`,
      label: 'Manual Code Edit',
      prompt: 'Direct HTML/CSS/JS edit in Code Editor',
      mode: 'manual',
      html: codeDraft,
      createdAt: new Date().toISOString(),
    };
    updateActiveProject({
      html: codeDraft,
      versions: [versionEntry, ...activeProject.versions].slice(0, 15),
    });
    setPreviewKey((k) => k + 1);
    await runServerAudit(codeDraft, activeProject.title);
  };

  const handleQuickAccentSwap = async (hex: string, label: string) => {
    if (!activeProject.html.trim()) return;
    let nextHtml = activeProject.html;
    if (/--accent:\s*#[0-9a-fA-F]{3,8}/i.test(nextHtml)) {
      nextHtml = nextHtml.replace(/--accent:\s*#[0-9a-fA-F]{3,8}/gi, `--accent: ${hex}`);
    } else if (/<\/head>/i.test(nextHtml)) {
      nextHtml = nextHtml.replace(
        /<\/head>/i,
        `<style>:root { --accent: ${hex}; }</style>\n</head>`,
      );
    }
    const versionEntry: ForgeVersionEntry = {
      id: `ver-${Date.now()}`,
      label: `Accent Tuning · ${label}`,
      prompt: `Switched accent token to ${label} (${hex})`,
      mode: 'manual',
      html: nextHtml,
      createdAt: new Date().toISOString(),
    };
    updateActiveProject({
      html: nextHtml,
      versions: [versionEntry, ...activeProject.versions].slice(0, 15),
    });
    setCodeDraft(nextHtml);
    setPreviewKey((k) => k + 1);
    await runServerAudit(nextHtml, activeProject.title);
  };

  const handleRestoreVersion = async (ver: ForgeVersionEntry) => {
    updateActiveProject({
      html: ver.html,
      blueprint: ver.blueprint ?? activeProject.blueprint,
      audit: ver.audit ?? null,
    });
    setCodeDraft(ver.html);
    setPreviewKey((k) => k + 1);
    setWorkspaceTab('preview');
    await runServerAudit(ver.html, activeProject.title);
  };

  const handleDownloadHtml = () => {
    if (!activeProject.html.trim()) return;
    const slug =
      activeProject.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'kestrel-site';
    const blob = new Blob([activeProject.html], {type: 'text/html;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slug}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportZip = async () => {
    if (!activeProject.html.trim()) return;
    setIsExportingZip(true);
    try {
      const resp = await fetch('/api/forge/export-zip', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({
          title: activeProject.title,
          html: activeProject.html,
        }),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(err.error || 'ZIP export failed.');
      }
      const blob = await resp.blob();
      const slug =
        activeProject.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'kestrel-site';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${slug}.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setBuildError(err instanceof Error ? err.message : 'ZIP export failed.');
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleCopyCode = async () => {
    const activeCode =
      codeFileTab === 'index.html'
        ? activeProject.files?.indexHtml ?? activeProject.html
        : codeFileTab === 'styles.css'
          ? activeProject.files?.stylesCss ?? ''
          : codeFileTab === 'app.js'
            ? activeProject.files?.appJs ?? ''
            : codeDraft;
    try {
      await navigator.clipboard.writeText(activeCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleSaveToScratchpad = () => {
    if (!activeProject.html.trim()) return;
    const notes = loadNotes();
    const auditLine = activeProject.audit
      ? `Audit: ${activeProject.audit.summary.passed}/${activeProject.audit.summary.totalChecks} checks passed (${activeProject.audit.summary.byteSize} bytes)`
      : 'Audit pending';
    const bpText = activeProject.blueprint
      ? `\nDesign Direction: ${activeProject.blueprint.designDirection}\nSections: ${activeProject.blueprint.sections.join(', ')}\nInteractive Features: ${activeProject.blueprint.interactiveFeatures.join(', ')}`
      : '';
    const newNote = {
      id: `note-${Date.now()}`,
      title: `Web Forge · ${activeProject.title}`,
      content: `Prompt: ${activeProject.prompt}\n${auditLine}${bpText}\n\nHTML Length: ${activeProject.html.length} chars`,
      pinned: true,
      updatedAt: new Date().toISOString(),
    };
    saveNotes([newNote, ...notes]);
    setScratchpadFeedback('Saved spec to Scratchpad');
    window.setTimeout(() => setScratchpadFeedback(null), 2200);
  };

  const fetchCloudSnapshots = useCallback(async () => {
    setSnapshotsLoading(true);
    setSnapshotStatus(null);
    try {
      const resp = await fetch('/api/forge/snapshots', {
        headers: getAuthHeaders(),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(err.error || 'Failed to load snapshots');
      }
      const data = (await resp.json()) as {
        mode: string;
        objects: CloudSnapshotSummary[];
      };
      setStorageMode(data.mode || 'ephemeral-preview');
      setCloudSnapshots(data.objects ?? []);
    } catch (err) {
      setSnapshotStatus(err instanceof Error ? err.message : 'Unable to fetch snapshots.');
    } finally {
      setSnapshotsLoading(false);
    }
  }, [getAuthHeaders]);

  const handleSaveCloudSnapshot = async () => {
    if (!activeProject.html.trim()) return;
    setSnapshotStatus('Saving snapshot...');
    try {
      const resp = await fetch('/api/forge/snapshots', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({
          projectId: activeProject.id,
          title: activeProject.title,
          prompt: activeProject.prompt,
          mode: activeProject.mode,
          html: activeProject.html,
          blueprint: activeProject.blueprint,
          audit: activeProject.audit,
        }),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(err.error || 'Snapshot upload failed.');
      }
      setSnapshotStatus('Snapshot saved to Object Storage');
      if (snapshotsOpen) {
        await fetchCloudSnapshots();
      }
      window.setTimeout(() => setSnapshotStatus(null), 2600);
    } catch (err) {
      setSnapshotStatus(err instanceof Error ? err.message : 'Failed to save snapshot.');
    }
  };

  const handleLoadCloudSnapshot = async (key: string) => {
    setSnapshotStatus('Loading snapshot...');
    try {
      const resp = await fetch(`/api/forge/snapshots/load?key=${encodeURIComponent(key)}`, {
        headers: getAuthHeaders(),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(err.error || 'Failed to load snapshot.');
      }
      const data = (await resp.json()) as {
        snapshot: {
          title?: string;
          prompt?: string;
          mode?: ForgeBuildMode;
          html?: string;
          blueprint?: ForgeBlueprint | null;
          audit?: WebsiteAuditReport | null;
        };
      };
      if (!data.snapshot?.html) throw new Error('Snapshot contained no HTML.');
      const now = new Date().toISOString();
      const loadedVersion: ForgeVersionEntry = {
        id: `ver-${Date.now()}`,
        label: `Cloud Snapshot · ${data.snapshot.title || 'Loaded'}`,
        prompt: data.snapshot.prompt || '',
        mode: data.snapshot.mode || 'multi-ai',
        html: data.snapshot.html,
        blueprint: data.snapshot.blueprint ?? null,
        audit: data.snapshot.audit ?? null,
        createdAt: now,
      };
      updateActiveProject({
        title: data.snapshot.title || activeProject.title,
        prompt: data.snapshot.prompt ?? activeProject.prompt,
        html: data.snapshot.html,
        blueprint: data.snapshot.blueprint ?? null,
        audit: data.snapshot.audit ?? null,
        versions: [loadedVersion, ...activeProject.versions].slice(0, 15),
      });
      setCodeDraft(data.snapshot.html);
      setPreviewKey((k) => k + 1);
      setSnapshotsOpen(false);
      setWorkspaceTab('preview');
      setSnapshotStatus('Cloud snapshot restored');
      window.setTimeout(() => setSnapshotStatus(null), 2200);
    } catch (err) {
      setSnapshotStatus(err instanceof Error ? err.message : 'Snapshot restore failed.');
    }
  };

  const handleDeleteCloudSnapshot = async (key: string) => {
    try {
      const resp = await fetch(`/api/forge/snapshots?key=${encodeURIComponent(key)}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (resp.ok) {
        await fetchCloudSnapshots();
      }
    } catch {
      // Ignore delete error
    }
  };

  const handleRunBrowserPodVerification = async () => {
    if (!activeProject.html.trim()) return;
    setSandboxRunning(true);
    setSandboxLogs([]);
    setSandboxResult(null);

    const verificationPayload = JSON.stringify({
      title: activeProject.title,
      hasDoctype: /<!doctype\s+html/i.test(activeProject.html),
      hasViewport: /<meta[^>]+name=["']viewport["']/i.test(activeProject.html),
      scriptBlocks: (activeProject.html.match(/<script\b/gi) ?? []).length,
      styleBlocks: (activeProject.html.match(/<style\b/gi) ?? []).length,
      interactiveControls: (
        activeProject.html.match(/<(?:button|input|select|textarea|form)\b/gi) ?? []
      ).length,
      htmlSample: activeProject.html.slice(0, 4000),
    });

    const result = await executeInBrowserPod({
      taskId: `forge-verify-${Date.now()}`,
      title: `Verify ${activeProject.title}`,
      prompt: verificationPayload,
      allowWorkerFallback: true,
      onLog: (line) => {
        setSandboxLogs((prev) => [...prev, line]);
      },
    });

    setSandboxResult(
      result.output ?? {
        runtime: result.runtime,
        ok: result.ok,
        durationMs: result.durationMs,
        error: result.error,
      },
    );
    setSandboxRunning(false);
  };

  const podRuntimeInfo = useMemo(() => inspectBrowserPodRuntime(), []);

  const displayedCode =
    codeFileTab === 'index.html'
      ? activeProject.files?.indexHtml ?? activeProject.html
      : codeFileTab === 'styles.css'
        ? activeProject.files?.stylesCss ?? '/* Run Audit or Export to inspect extracted CSS */'
        : codeFileTab === 'app.js'
          ? activeProject.files?.appJs ?? '// Run Audit or Export to inspect extracted JS'
          : codeDraft;

  const viewportWidthClass =
    viewportMode === 'mobile'
      ? 'w-[375px] max-w-full'
      : viewportMode === 'tablet'
        ? 'w-[768px] max-w-full'
        : 'w-full';

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Top Workspace Header & Project Controls */}
      <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#525866] dark:text-[#9CA3AF]">
              <span>Kestrel Web Forge</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {activeProject.versions.length} version{activeProject.versions.length === 1 ? '' : 's'}
              </span>
              {activeProject.audit && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {activeProject.audit.summary.passed}/{activeProject.audit.summary.totalChecks} checks passed
                  </span>
                </>
              )}
              {snapshotStatus && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[var(--k-accent)] dark:text-[#60A5FA]">
                    {snapshotStatus}
                  </span>
                </>
              )}
              {scratchpadFeedback && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[#15803D] dark:text-[#4ADE80]">
                    {scratchpadFeedback}
                  </span>
                </>
              )}
            </div>

            <div className="mt-2 grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
              <select
                aria-label="Select Web Forge project"
                value={activeProject.id}
                onChange={(e) => {
                  setActiveProjectId(e.target.value);
                  setBuildError(null);
                }}
                className="min-h-[42px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-sm font-medium text-[#111318] focus-visible:outline-2 focus-visible:outline-[var(--k-accent)] dark:text-white sm:max-w-[220px]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-2 sm:contents">
                <input
                  type="text"
                  aria-label="Project title"
                  value={activeProject.title}
                  onChange={(e) => updateActiveProject({title: e.target.value})}
                  placeholder="Project name..."
                  className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-sm font-semibold text-[#111318] focus-visible:outline-2 focus-visible:outline-[var(--k-accent)] dark:text-white sm:max-w-[240px]"
                />

                <button
                  type="button"
                  onClick={handleCreateNewProject}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs font-medium text-[#111318] transition-colors hover:opacity-90 dark:text-white whitespace-nowrap shrink-0"
                >
                  <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>New</span>
                </button>

                <button
                  type="button"
                  onClick={handleDeleteProject}
                  aria-label="Delete active project"
                  className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-[var(--k-border)] text-[#525866] transition-colors hover:border-[#FCA5A5] hover:bg-[#FEF2F2] hover:text-[#B91C1C] dark:text-[#9CA3AF] dark:hover:bg-[#2A1416] dark:hover:text-[#F87171] shrink-0"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5 lg:flex-wrap lg:overflow-visible lg:pb-0 shrink-0">
            <button
              type="button"
              onClick={() => {
                const nextOpen = !snapshotsOpen;
                setSnapshotsOpen(nextOpen);
                if (nextOpen) void fetchCloudSnapshots();
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs font-medium text-[#111318] transition-colors dark:text-white whitespace-nowrap shrink-0"
            >
              <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Snapshots</span>
            </button>

            <button
              type="button"
              onClick={handleSaveCloudSnapshot}
              disabled={!activeProject.html.trim()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs font-medium text-[#111318] transition-colors disabled:cursor-not-allowed disabled:opacity-40 dark:text-white whitespace-nowrap shrink-0"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save</span>
            </button>

            <button
              type="button"
              onClick={handleSaveToScratchpad}
              disabled={!activeProject.html.trim()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs font-medium text-[#111318] transition-colors disabled:cursor-not-allowed disabled:opacity-40 dark:text-white whitespace-nowrap shrink-0"
            >
              <NotebookPen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Spec</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadHtml}
              disabled={!activeProject.html.trim()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-2 text-xs font-medium text-[#111318] transition-colors disabled:cursor-not-allowed disabled:opacity-40 dark:text-white whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>HTML</span>
            </button>

            <button
              type="button"
              onClick={handleExportZip}
              disabled={!activeProject.html.trim() || isExportingZip}
              style={{backgroundColor: 'var(--k-accent)'}}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isExportingZip ? 'Packing...' : 'Export ZIP'}</span>
            </button>
          </div>
        </div>

        {/* Cloud Snapshots Drawer */}
        {snapshotsOpen && (
          <div className="mt-4 border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
                  Cloud &amp; Object Storage Snapshots
                </h2>
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                  Storage tier: <span className="font-mono">{storageMode}</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void fetchCloudSnapshots()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#D5DBE5] px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232938] dark:text-white dark:hover:bg-[#1A1F2B] whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${snapshotsLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSnapshotsOpen(false)}
                  aria-label="Close snapshots panel"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#525866] hover:bg-[#F3F4F6] dark:text-[#9CA3AF] dark:hover:bg-[#1A1F2B]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {cloudSnapshots.length > 0 ? (
              <ul className="mt-3 divide-y divide-[#E4E7EC] rounded-lg border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                {cloudSnapshots.map((snap) => (
                  <li
                    key={snap.key}
                    className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono font-medium text-[#111318] dark:text-white">
                        {snap.key.replace(/^forge-snapshots\//, '')}
                      </p>
                      <p className="text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                        {Math.round(snap.sizeBytes / 1024)} KB · {new Date(snap.lastModified).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleLoadCloudSnapshot(snap.key)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-md bg-[#111318] px-3 py-1 text-xs font-medium text-white hover:bg-[#1E40AF] dark:bg-[#1E40AF] whitespace-nowrap shrink-0"
                      >
                        Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteCloudSnapshot(snap.key)}
                        aria-label={`Delete ${snap.key}`}
                        className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-md border border-[#E4E7EC] text-[#525866] hover:text-[#B91C1C] dark:border-[#232938] dark:text-[#9CA3AF]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-[#525866] dark:text-[#9CA3AF]">
                {snapshotsLoading
                  ? 'Loading snapshots...'
                  : 'No cloud snapshots saved yet. Click Save Snapshot to store this site version.'}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Mobile Phone Focus Switcher: Build Setup vs Live Site Preview */}
      <div
        role="tablist"
        aria-label="Web Forge mobile focus"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-1.5 shadow-xs xl:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === 'builder'}
          onClick={() => setMobileView('builder')}
          style={mobileView === 'builder' ? {backgroundColor: 'var(--k-accent)'} : undefined}
          className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
            mobileView === 'builder'
              ? 'text-white shadow-xs'
              : 'text-[#525866] dark:text-[#9CA3AF]'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Build Setup</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === 'preview'}
          onClick={() => setMobileView('preview')}
          style={mobileView === 'preview' ? {backgroundColor: 'var(--k-accent)'} : undefined}
          className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
            mobileView === 'preview'
              ? 'text-white shadow-xs'
              : 'text-[#525866] dark:text-[#9CA3AF]'
          }`}
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Preview &amp; Colors</span>
        </button>
      </div>

      {/* Main Split Builder + Live Canvas */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left Builder Control Column */}
        <section
          className={`space-y-5 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5 xl:col-span-4 ${
            mobileView === 'builder' ? 'block' : 'hidden xl:block'
          }`}
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                Build Pipeline
              </h2>
              <button
                type="button"
                onClick={() => {
                  handleLoadStarterTemplate('meridian-cloud');
                  setMobileView('preview');
                  setWorkspaceTab('preview');
                }}
                className="min-h-[34px] text-xs font-semibold text-[var(--k-accent)] hover:underline dark:text-[#60A5FA] whitespace-nowrap shrink-0"
              >
                Load Starter Site
              </button>
            </div>

            <div
              role="group"
              aria-label="Forge pipeline mode"
              className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-[#F3F4F6] p-1 dark:bg-[#0B0D11]"
            >
              {(
                [
                  {id: 'multi-ai', label: 'Multi-AI'},
                  {id: 'fast', label: 'Fast Build'},
                  {id: 'vision', label: 'Vision Site'},
                ] as const
              ).map((m) => {
                const active = activeProject.mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => updateActiveProject({mode: m.id})}
                    className={`min-h-[38px] rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1E40AF] dark:text-white'
                        : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-[#525866] dark:text-[#9CA3AF]">
              {activeProject.mode === 'multi-ai'
                ? 'Architect plans blueprint, Builder streams code, Watchdog audits & refines.'
                : activeProject.mode === 'vision'
                  ? 'Upload a UI screenshot or wireframe sketch to convert it into live responsive HTML/CSS/JS.'
                  : 'Single-pass streaming build with deterministic static audit.'}
            </p>
          </div>

          {/* Prompt Brief & Blueprint Presets */}
          <div>
            <label
              htmlFor="forge-prompt-input"
              className="block text-xs font-semibold text-[#111318] dark:text-white"
            >
              Website Prompt &amp; Specification
            </label>
            <textarea
              id="forge-prompt-input"
              rows={4}
              value={activeProject.prompt}
              onChange={(e) => updateActiveProject({prompt: e.target.value})}
              placeholder="Describe the website, sections, interactive tools, brand tone, and language (English or Bengali)..."
              className="mt-2 w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3.5 py-2.5 text-sm text-[#111318] placeholder:text-[#8A94A6] focus-visible:outline-2 focus-visible:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
            />

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {STARTER_BLUEPRINT_PROMPTS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    updateActiveProject({
                      prompt: preset.prompt,
                      palettePreference: preset.palette,
                    })
                  }
                  className="min-h-[32px] rounded-md border border-[#E4E7EC] bg-[#F6F7F9] px-2.5 py-1 text-xs font-medium text-[#474D59] transition-colors hover:border-[#1E40AF] hover:text-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#B4BCC8] dark:hover:text-white whitespace-nowrap shrink-0"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Screenshot / Sketch-to-Site Vision Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingImage(true);
            }}
            onDragLeave={() => setIsDraggingImage(false)}
            onDrop={handleImageDrop}
            className={`rounded-lg border border-dashed p-3.5 transition-colors ${
              isDraggingImage
                ? 'border-[#1E40AF] bg-[#EFF6FF] dark:bg-[#172554]/30'
                : 'border-[#D5DBE5] bg-[#F6F7F9] dark:border-[#232938] dark:bg-[#0B0D11]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileInputChange}
              className="sr-only"
            />
            {visionImage ? (
              <div className="flex items-center gap-3">
                <img
                  src={visionImage.previewUrl}
                  alt="Attached UI reference screenshot"
                  className="h-14 w-20 rounded-md border border-[#E4E7EC] object-cover dark:border-[#232938]"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-[#111318] dark:text-white">
                    {visionImage.name}
                  </p>
                  <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                    Vision reference attached
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setVisionImage(null)}
                  aria-label="Remove attached image"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#525866] hover:bg-white hover:text-[#B91C1C] dark:text-[#9CA3AF] dark:hover:bg-[#1A1F2B]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <div className="flex items-center gap-2.5">
                  <ImagePlus
                    className="h-4 w-4 shrink-0 text-[#1E40AF] dark:text-[#60A5FA]"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="text-xs font-semibold text-[#111318] dark:text-white">
                      Attach UI Screenshot or Sketch
                    </p>
                    <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                      Drop PNG/JPG/WebP mockup for Vision-to-Site
                    </p>
                  </div>
                </div>
                <span className="text-xs font-medium text-[#1E40AF] dark:text-[#60A5FA] whitespace-nowrap shrink-0">
                  Browse
                </span>
              </button>
            )}
          </div>

          {/* Model, Language & Visual Direction */}
          <div className="space-y-3 border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-1">
              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="forge-provider-select"
                    className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
                  >
                    Builder AI Provider
                  </label>
                  <button
                    type="button"
                    onClick={() => onNavigate('ai-studio')}
                    className="text-xs font-medium text-[#1E40AF] hover:underline dark:text-[#60A5FA]"
                  >
                    AI Studio
                  </button>
                </div>
                <select
                  id="forge-provider-select"
                  value={`${selectedSlotId}::${selectedModel}`}
                  onChange={(e) => {
                    const [slot, model] = e.target.value.split('::');
                    if (slot && model) {
                      setSelectedSlotId(slot);
                      setSelectedModel(model);
                    }
                  }}
                  disabled={providersLoading || providers.length === 0}
                  className="mt-1.5 min-h-[40px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-xs font-medium text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                >
                  {providers.map((slot) =>
                    slot.models.map((m) => (
                      <option key={`${slot.slotId}::${m.id}`} value={`${slot.slotId}::${m.id}`}>
                        {slot.providerName} · {m.label}
                        {slot.verified ? '' : slot.configured ? ' (Unverified)' : ' (Key Needed)'}
                      </option>
                    )),
                  )}
                </select>
              </div>

              <div>
                <label
                  htmlFor="forge-language-select"
                  className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
                >
                  Content Language
                </label>
                <select
                  id="forge-language-select"
                  value={activeProject.language}
                  onChange={(e) => updateActiveProject({language: e.target.value})}
                  className="mt-1.5 min-h-[40px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-xs font-medium text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                >
                  <option value="English">English</option>
                  <option value="Bengali (বাংলা)">Bengali (বাংলা)</option>
                  <option value="Bilingual (English + Bengali)">Bilingual (English + Bengali)</option>
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="forge-palette-input"
                className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
              >
                Visual Palette Direction
              </label>
              <input
                id="forge-palette-input"
                type="text"
                value={activeProject.palettePreference}
                onChange={(e) => updateActiveProject({palettePreference: e.target.value})}
                className="mt-1.5 min-h-[40px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
              />
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[#474D59] dark:text-[#B4BCC8]">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={enableWatchdog}
                  onChange={(e) => setEnableWatchdog(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#1E40AF]"
                />
                <span>Watchdog Auto-Refine</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={enableSearch}
                  onChange={(e) => setEnableSearch(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#1E40AF]"
                />
                <span>Web Grounding</span>
              </label>
            </div>
          </div>

          {/* Primary Build Trigger */}
          <div className="flex items-center gap-2">
            {isGenerating ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#B91C1C] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#991B1B]"
              >
                <Square className="h-4 w-4" aria-hidden="true" />
                <span>Stop Build ({streamedChars} chars)</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void runForgeGeneration()}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#111318] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] dark:bg-[#1E40AF] dark:hover:bg-[#2563EB]"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>Forge Website</span>
              </button>
            )}
          </div>

          {/* Build Status or Real Error Banner */}
          {isGenerating && buildStatusMessage && (
            <div className="rounded-lg border border-[#DBEAFE] bg-[#EFF6FF] p-3 text-xs text-[#1E3A8A] dark:border-[#1E3A8A] dark:bg-[#172554]/40 dark:text-[#BFDBFE]">
              <p className="font-semibold capitalize">{buildStage || 'building'} stage active</p>
              <p className="mt-1">{buildStatusMessage}</p>
            </div>
          )}

          {buildError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#2A1416] dark:text-[#FCA5A5]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Build stopped</p>
                <p className="mt-0.5 leading-relaxed">{buildError}</p>
              </div>
            </div>
          )}

          {/* Surgical Refinement & Instant Accent Tuning */}
          {activeProject.html.trim() && (
            <div className="space-y-3 border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
              <div>
                <label
                  htmlFor="forge-refine-input"
                  className="block text-xs font-semibold text-[#111318] dark:text-white"
                >
                  Iterative AI Edit
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="forge-refine-input"
                    type="text"
                    value={refineInput}
                    onChange={(e) => setRefineInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && refineInput.trim() && !isGenerating) {
                        e.preventDefault();
                        void runForgeGeneration('refine', refineInput);
                      }
                    }}
                    placeholder="e.g. Add a dark footer and FAQ accordion..."
                    className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-xs text-[#111318] placeholder:text-[#8A94A6] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={!refineInput.trim() || isGenerating}
                    onClick={() => void runForgeGeneration('refine', refineInput)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#111318] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-[#1E40AF] whitespace-nowrap shrink-0"
                  >
                    <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Refine</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Architect Blueprint Summary */}
          {activeProject.blueprint && (
            <div className="space-y-2 border-t border-[var(--k-border)] pt-4 text-xs">
              <p className="font-semibold text-[#111318] dark:text-white">
                Architect Blueprint
              </p>
              <p className="leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                {activeProject.blueprint.designDirection}
              </p>
              <p className="text-[#474D59] dark:text-[#B4BCC8]">
                <span className="font-medium">Sections:</span>{' '}
                {activeProject.blueprint.sections.join(' · ')}
              </p>
            </div>
          )}
        </section>

        {/* Right Preview / Code / Audit / History Canvas */}
        <section
          className={`min-w-0 flex-col rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] shadow-xs xl:col-span-8 ${
            mobileView === 'preview' ? 'flex' : 'hidden xl:flex'
          }`}
        >
          {/* Canvas Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--k-border)] px-3.5 py-3 sm:px-4">
            <div
              role="tablist"
              aria-label="Web Forge workspace views"
              className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-xl bg-[var(--k-surface-muted)] p-1"
            >
              {(
                [
                  {id: 'preview', label: 'Live Preview', icon: Eye},
                  {id: 'code', label: 'Code Editor', icon: Code2},
                  {id: 'audit', label: 'Audit & Sandbox', icon: ShieldCheck},
                  {id: 'history', label: 'Versions', icon: History},
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = workspaceTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setWorkspaceTab(tab.id)}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1E40AF] dark:text-white'
                        : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {workspaceTab === 'preview' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  role="group"
                  aria-label="Preview viewport size"
                  className="flex items-center gap-1 rounded-lg border border-[#E4E7EC] p-0.5 dark:border-[#232938]"
                >
                  <button
                    type="button"
                    aria-label="Desktop viewport"
                    onClick={() => setViewportMode('desktop')}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-md ${
                      viewportMode === 'desktop'
                        ? 'bg-[#111318] text-white dark:bg-[#1E40AF]'
                        : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF]'
                    }`}
                  >
                    <Laptop className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Tablet viewport"
                    onClick={() => setViewportMode('tablet')}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-md ${
                      viewportMode === 'tablet'
                        ? 'bg-[#111318] text-white dark:bg-[#1E40AF]'
                        : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF]'
                    }`}
                  >
                    <Tablet className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Mobile viewport"
                    onClick={() => setViewportMode('mobile')}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-md ${
                      viewportMode === 'mobile'
                        ? 'bg-[#111318] text-white dark:bg-[#1E40AF]'
                        : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF]'
                    }`}
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setPreviewKey((k) => k + 1)}
                  aria-label="Reload preview frame"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E7EC] text-[#525866] hover:bg-[#F3F4F6] hover:text-[#111318] dark:border-[#232938] dark:text-[#9CA3AF] dark:hover:bg-[#1A1F2B]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setFullscreenOpen(true)}
                  disabled={!activeProject.html.trim()}
                  aria-label="Open fullscreen preview"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4E7EC] text-[#525866] hover:bg-[#F3F4F6] hover:text-[#111318] disabled:opacity-40 dark:border-[#232938] dark:text-[#9CA3AF] dark:hover:bg-[#1A1F2B]"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Instant Site Color Accent Swatches (Directly Above Preview Frame) */}
          {workspaceTab === 'preview' && activeProject.html.trim() && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2.5 sm:px-4">
              <span className="text-xs font-semibold text-[#474D59] dark:text-[#B4BCC8]">
                Site Accent Color
              </span>
              <div className="no-scrollbar flex items-center gap-2 overflow-x-auto py-0.5">
                {QUICK_ACCENT_SWATCHES.map((sw) => {
                  const selected = activeAccentHex === sw.hex.toUpperCase();
                  return (
                    <button
                      key={sw.hex}
                      type="button"
                      onClick={() => void handleQuickAccentSwap(sw.hex, sw.label)}
                      aria-pressed={selected}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                        selected
                          ? 'border-[#111318] bg-white text-[#111318] shadow-xs dark:border-white dark:bg-[#1A2234] dark:text-white'
                          : 'border-[var(--k-border)] bg-[var(--k-surface)] text-[#474D59] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="h-3.5 w-3.5 rounded-full ring-1 ring-black/15 dark:ring-white/30"
                        style={{backgroundColor: sw.hex}}
                      />
                      <span>{sw.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tab 1: Live Sandboxed Preview */}
          {workspaceTab === 'preview' && (
            <div className="flex flex-1 flex-col items-center justify-start bg-[var(--k-surface-muted)] p-3 sm:p-4">
              {activeProject.html.trim() ? (
                <div
                  className={`${viewportWidthClass} flex flex-1 flex-col overflow-hidden rounded-xl border border-[var(--k-border)] bg-white shadow-sm transition-all duration-150`}
                >
                  <iframe
                    key={`${activeProject.id}-${previewKey}`}
                    title={`Live preview for ${activeProject.title}`}
                    sandbox="allow-scripts allow-forms allow-modals"
                    srcDoc={activeProject.html}
                    className="min-h-[480px] w-full flex-1 bg-white lg:min-h-[680px]"
                  />
                </div>
              ) : (
                <div className="flex min-h-[540px] w-full flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-[#CBD2DF] bg-white p-8 text-center dark:border-[#232938] dark:bg-[#11141B]">
                  <Globe className="h-8 w-8 text-[#6B7280]" aria-hidden="true" />
                  <h3 className="mt-3 font-display text-lg font-semibold text-[#111318] dark:text-white">
                    Ready to Forge Your Website
                  </h3>
                  <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                    Write a prompt on the left, attach a screenshot in Vision mode, or load the
                    interactive Meridian Edge starter site to inspect and customize immediately.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleLoadStarterTemplate('meridian-cloud')}
                    className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#111318] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] dark:bg-[#1E40AF]"
                  >
                    <span>Load Interactive Starter Site</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Code Editor & Multi-File Breakdown */}
          {workspaceTab === 'code' && (
            <div className="flex flex-1 flex-col p-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F3F4F6] p-1 dark:bg-[#0B0D11]">
                  {(['unified', 'index.html', 'styles.css', 'app.js'] as const).map((fileTab) => (
                    <button
                      key={fileTab}
                      type="button"
                      onClick={() => setCodeFileTab(fileTab)}
                      className={`min-h-[34px] rounded-md px-2.5 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 ${
                        codeFileTab === fileTab
                          ? 'bg-white font-semibold text-[#111318] shadow-xs dark:bg-[#1E40AF] dark:text-white'
                          : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF]'
                      }`}
                    >
                      {fileTab === 'unified' ? 'Full HTML' : fileTab}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyCode()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#D5DBE5] px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232938] dark:text-white dark:hover:bg-[#1A1F2B] whitespace-nowrap shrink-0"
                  >
                    {copiedCode ? (
                      <Check className="h-3.5 w-3.5 text-[#15803D]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                  </button>

                  {codeFileTab === 'unified' && (
                    <button
                      type="button"
                      onClick={() => void handleApplyManualCode()}
                      disabled={!codeDraft.trim()}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#111318] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-40 dark:bg-[#1E40AF] whitespace-nowrap shrink-0"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Apply &amp; Audit</span>
                    </button>
                  )}
                </div>
              </div>

              <textarea
                aria-label="Website HTML source editor"
                value={displayedCode}
                readOnly={codeFileTab !== 'unified'}
                onChange={(e) => {
                  if (codeFileTab === 'unified') setCodeDraft(e.target.value);
                }}
                spellCheck={false}
                className="min-h-[560px] w-full flex-1 rounded-lg border border-[#D5DBE5] bg-[#0B0D11] p-4 font-mono text-xs leading-relaxed text-[#E5E7EB] focus-visible:outline-2 focus-visible:outline-[#1E40AF] dark:border-[#232938]"
              />
            </div>
          )}

          {/* Tab 3: Deterministic Audit & BrowserPod Sandbox Verification */}
          {workspaceTab === 'audit' && (
            <div className="space-y-6 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                    Engineering &amp; Accessibility Audit
                  </h3>
                  <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                    Deterministic static verification across structure, responsiveness, WCAG, SEO, and script safety.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void runServerAudit(activeProject.html, activeProject.title)}
                  disabled={!activeProject.html.trim() || isAuditing}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#D5DBE5] px-3.5 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] disabled:opacity-40 dark:border-[#232938] dark:text-white dark:hover:bg-[#1A1F2B] whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isAuditing ? 'animate-spin' : ''}`} />
                  <span>{isAuditing ? 'Auditing...' : 'Run Audit'}</span>
                </button>
              </div>

              {activeProject.audit ? (
                <>
                  <div className="grid grid-cols-2 gap-4 border-y border-[#E4E7EC] py-4 sm:grid-cols-4 dark:border-[#1E2330]">
                    <div>
                      <p className="font-mono text-xl font-bold text-[#15803D] dark:text-[#4ADE80] tabular-nums">
                        {activeProject.audit.summary.passed}/{activeProject.audit.summary.totalChecks}
                      </p>
                      <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">Checks Passed</p>
                    </div>
                    <div>
                      <p className="font-mono text-xl font-bold text-[#111318] dark:text-white tabular-nums">
                        {(activeProject.audit.summary.byteSize / 1024).toFixed(1)} KB
                      </p>
                      <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">Bundle Size</p>
                    </div>
                    <div>
                      <p className="font-mono text-xl font-bold text-[#111318] dark:text-white tabular-nums">
                        {activeProject.audit.summary.interactiveControls}
                      </p>
                      <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">Interactive Elements</p>
                    </div>
                    <div>
                      <p className="font-mono text-xl font-bold text-[#111318] dark:text-white tabular-nums">
                        {activeProject.audit.summary.inlineSvgCount}
                      </p>
                      <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">Inline SVGs</p>
                    </div>
                  </div>

                  {activeProject.audit.watchdogNotes && (
                    <div className="rounded-lg border border-[#E4E7EC] bg-[#F6F7F9] p-3.5 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-[#E5E7EB]">
                      <span className="font-semibold">Watchdog Review:</span>{' '}
                      {activeProject.audit.watchdogNotes}
                    </div>
                  )}

                  <ul className="divide-y divide-[#E4E7EC] rounded-lg border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                    {activeProject.audit.checks.map((chk) => (
                      <li key={chk.id} className="flex items-start justify-between gap-4 px-4 py-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            {chk.status === 'pass' ? (
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D] dark:text-[#4ADE80]" />
                            ) : chk.status === 'warn' ? (
                              <AlertTriangle className="h-4 w-4 shrink-0 text-[#B45309] dark:text-[#FBBF24]" />
                            ) : (
                              <AlertCircle className="h-4 w-4 shrink-0 text-[#B91C1C] dark:text-[#F87171]" />
                            )}
                            <p className="text-sm font-medium text-[#111318] dark:text-white">
                              {chk.label}
                            </p>
                          </div>
                          <p className="mt-1 pl-6 text-xs text-[#525866] dark:text-[#9CA3AF]">
                            {chk.detail}
                          </p>
                        </div>
                        <span className="font-mono text-xs uppercase text-[#525866] dark:text-[#9CA3AF] whitespace-nowrap shrink-0">
                          {chk.status} · {chk.category}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                  Generate or load HTML to inspect static audit checks.
                </p>
              )}

              {sources.length > 0 && (
                <div className="border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
                  <h4 className="text-xs font-semibold text-[#111318] dark:text-white">
                    Search Grounding Sources
                  </h4>
                  <ul className="mt-2 space-y-1 text-xs">
                    {sources.map((src) => (
                      <li key={src.uri}>
                        <a
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#1E40AF] hover:underline dark:text-[#60A5FA]"
                        >
                          {src.title}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* BrowserPod / Sandbox Execution Check */}
              <div className="border-t border-[#E4E7EC] pt-5 dark:border-[#1E2330]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="flex items-center gap-2 font-display text-sm font-semibold text-[#111318] dark:text-white">
                      <Cpu className="h-4 w-4 text-[#1E40AF] dark:text-[#60A5FA]" />
                      <span>BrowserPod &amp; Sandbox Bundle Verification</span>
                    </h4>
                    <p className="mt-0.5 text-xs text-[#525866] dark:text-[#9CA3AF]">
                      Runtime: {podRuntimeInfo.readyForMicroVm ? 'BrowserPod 4.3.1 Node 22 MicroVM' : 'Web Worker Sandbox Fallback'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRunBrowserPodVerification()}
                    disabled={!activeProject.html.trim() || sandboxRunning}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#111318] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-40 dark:bg-[#1E40AF] whitespace-nowrap shrink-0"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>{sandboxRunning ? 'Verifying...' : 'Run Sandbox Check'}</span>
                  </button>
                </div>

                {(sandboxLogs.length > 0 || sandboxResult) && (
                  <div className="mt-3 rounded-lg border border-[#E4E7EC] bg-[#0B0D11] p-3.5 font-mono text-xs text-[#D1D5DB] dark:border-[#232938]">
                    {sandboxLogs.map((line, i) => (
                      <p key={i} className="leading-relaxed">
                        {line}
                      </p>
                    ))}
                    {sandboxResult && (
                      <pre className="mt-2 overflow-x-auto border-t border-[#1F2937] pt-2 text-[#93C5FD]">
                        {JSON.stringify(sandboxResult, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 4: Version History */}
          {workspaceTab === 'history' && (
            <div className="p-5">
              <h3 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                Project Version Timeline
              </h3>
              <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                Every AI generation, surgical refinement, and manual code edit is saved locally so you can roll back cleanly.
              </p>

              {activeProject.versions.length > 0 ? (
                <ul className="mt-4 divide-y divide-[#E4E7EC] rounded-lg border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                  {activeProject.versions.map((ver) => (
                    <li
                      key={ver.id}
                      className="flex flex-wrap items-center justify-between gap-4 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#111318] dark:text-white">
                          {ver.label}
                        </p>
                        <p className="mt-0.5 line-clamp-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                          {ver.prompt || 'No prompt recorded'}
                        </p>
                        <p className="mt-1 font-mono text-xs text-[#6B7280] dark:text-[#7D8596] tabular-nums">
                          {ver.mode} · {Math.round(ver.html.length / 1024)} KB ·{' '}
                          {new Date(ver.createdAt).toLocaleString()}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRestoreVersion(ver)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#D5DBE5] px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232938] dark:text-white dark:hover:bg-[#1A1F2B] whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Restore</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-xs text-[#525866] dark:text-[#9CA3AF]">
                  No versions saved yet for this project.
                </p>
              )}
            </div>
          )}
        </section>
      </div>

      {/* In-App Fullscreen Preview Modal */}
      {fullscreenOpen && activeProject.html.trim() && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen website preview"
          className="fixed inset-0 z-50 flex flex-col bg-[#0B0D11]/95 p-3 md:p-5"
        >
          <div className="flex items-center justify-between gap-4 rounded-t-xl border border-b-0 border-[#232938] bg-[#11141B] px-4 py-3 text-white">
            <span className="truncate font-display text-sm font-semibold">
              {activeProject.title} — Fullscreen Preview
            </span>
            <button
              type="button"
              onClick={() => setFullscreenOpen(false)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#2D3548] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E2432] whitespace-nowrap shrink-0"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              <span>Exit Fullscreen</span>
            </button>
          </div>
          <iframe
            title={`Fullscreen preview for ${activeProject.title}`}
            sandbox="allow-scripts allow-forms allow-modals"
            srcDoc={activeProject.html}
            className="h-full w-full flex-1 rounded-b-xl border border-[#232938] bg-white"
          />
        </div>
      )}
    </div>
  );
}
