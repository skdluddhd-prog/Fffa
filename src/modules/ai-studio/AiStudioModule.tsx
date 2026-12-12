import {useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent} from 'react';
import {
  Send,
  Square,
  Plus,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  SlidersHorizontal,
  History,
  Paperclip,
  X,
  Trash2,
  Copy,
  Check,
  RotateCcw,
  Crown,
  Users,
  Sparkles,
  Globe,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Search,
  Scale,
  Volume2,
  VolumeX,
  KeyRound,
  Brain,
  Pin,
  ShieldCheck,
  Cpu,
  Zap,
  ClipboardList,
  Terminal,
  Clock,
} from 'lucide-react';
import type {AppModuleProps} from '@/src/core/types';
import {useAuth} from '@/src/core/authContext';
import type {
  AiMemoryItem,
  AiProviderSlot,
  AutonomousMissionRecord,
  BlackboardSnapshot,
  ChatAttachment,
  ChatMessage,
  ChatSession,
  CouncilResultItem,
  DebateTurnItem,
  EnsembleConfig,
  ExecutionMetrics,
  ExecutionMode,
  FailoverEvent,
  GroundingSource,
  KeyPoolSnapshot,
  MissionCadence,
  MissionRunReport,
  OsToolDefinition,
  OsToolName,
  RecalledMemoryRef,
  SpecialistTraceItem,
  SwarmConsensusSummary,
  SwarmCritiqueTrace,
  SwarmTaskTrace,
  SwarmToolTrace,
  ThinkingPreset,
} from './types';
import {
  createEmptySession,
  loadChatSessions,
  loadEnsembleConfig,
  saveChatSessions,
  saveEnsembleConfig,
} from './chatStorage';
import {loadNotes, saveNotes} from '@/src/modules/scratchpad/notesStorage';
import {loadVaultDocuments} from '@/src/modules/second-brain/vaultStorage';
import {MessageRenderer} from './MessageRenderer';
import {EnsembleManagerModal} from './EnsembleManagerModal';
import {SwarmTraceCard} from '@/src/components/ai/SwarmTraceCard';
import {BlackboardDrawer} from '@/src/components/ai/BlackboardDrawer';
import {AutonomousMissionsDrawer} from '@/src/components/ai/AutonomousMissionsDrawer';

const STARTER_PROMPTS: Array<{title: string; prompt: string; mode: ExecutionMode}> = [
  {
    title: 'Together Deep-Think Swarm',
    prompt:
      'Split across all AIs: architect a resilient multi-region payment ledger, audit security edge cases, and fuse one unified blueprint.',
    mode: 'swarm',
  },
  {
    title: 'King Orchestrated Architecture',
    prompt:
      'Design a resilient multi-region job queue with retry backoff, dead-letter handling, and TypeScript worker interfaces.',
    mode: 'king',
  },
  {
    title: '4-Seat Adversarial Debate',
    prompt:
      'Debate edge-first serverless compute vs persistent ARM VMs for a single-owner zero-budget control plane.',
    mode: 'debate',
  },
  {
    title: 'Compare All AIs in Parallel',
    prompt:
      'Compare SQLite vs PostgreSQL vs Firestore for a single-owner personal productivity workspace.',
    mode: 'council',
  },
];

interface LiveDebateSeatProgress {
  seatId: string;
  roleName: string;
  participation: string;
  model: string;
  round: number;
  phase: string;
}

function safeExternalUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '#';
  } catch {
    return '#';
  }
}

function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
}

function voiceSettingsForPersona(persona?: string): {pitch: number; rate: number} {
  const lower = (persona ?? '').toLowerCase();
  if (lower.includes('deep')) return {pitch: 0.85, rate: 0.96};
  if (lower.includes('sharp') || lower.includes('skeptical')) return {pitch: 1.12, rate: 1.05};
  if (lower.includes('vigilant')) return {pitch: 1.0, rate: 1.08};
  return {pitch: 1.0, rate: 1.0};
}

export function AiStudioModule({onNavigate}: AppModuleProps) {
  const {authenticated, loading: authLoading, lockedByPasskey, token, getAuthHeaders} = useAuth();
  const [providers, setProviders] = useState<AiProviderSlot[]>([]);
  const [poolSnapshot, setPoolSnapshot] = useState<KeyPoolSnapshot | null>(null);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [providersError, setProvidersError] = useState<string | null>(null);

  const [memories, setMemories] = useState<AiMemoryItem[]>([]);
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);
  const [newMemoryFact, setNewMemoryFact] = useState('');
  const [newMemoryCategory, setNewMemoryCategory] = useState<'preference' | 'project' | 'decision' | 'person'>('preference');
  const [memoryBusy, setMemoryBusy] = useState(false);

  const [ensembleConfig, setEnsembleConfig] = useState<EnsembleConfig>(() =>
    loadEnsembleConfig(),
  );
  const [blackboardDrawerOpen, setBlackboardDrawerOpen] = useState(false);
  const [blackboards, setBlackboards] = useState<BlackboardSnapshot[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [osTools, setOsTools] = useState<OsToolDefinition[]>([]);
  const [missionsDrawerOpen, setMissionsDrawerOpen] = useState(false);
  const [missions, setMissions] = useState<AutonomousMissionRecord[]>([]);
  const [missionReports, setMissionReports] = useState<MissionRunReport[]>([]);
  const [missionUnreadCount, setMissionUnreadCount] = useState(0);
  const [activePoolKeys, setActivePoolKeys] = useState(0);
  const [runningMissionId, setRunningMissionId] = useState<string | null>(null);
  const [quickKeyModalOpen, setQuickKeyModalOpen] = useState(false);
  const [quickKeyInput, setQuickKeyInput] = useState('');
  const [quickKeyBusy, setQuickKeyBusy] = useState(false);
  const [quickKeyError, setQuickKeyError] = useState<string | null>(null);
  const [quickKeyNotice, setQuickKeyNotice] = useState<string | null>(null);
  const [ensembleModalOpen, setEnsembleModalOpen] = useState(false);
  const [modalTabOverride, setModalTabOverride] = useState<
    'king' | 'specialists' | 'council' | 'debate' | 'providers' | null
  >(null);

  const [sessions, setSessions] = useState<ChatSession[]>(() => loadChatSessions());
  const [activeSessionId, setActiveSessionId] = useState<string>(
    () => sessions[0]?.id ?? '',
  );

  const [showHistory, setShowHistory] = useState(false);
  const [showSettings, setShowSettings] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [modelSearch, setModelSearch] = useState('');
  const [customModelInput, setCustomModelInput] = useState('');

  const [promptInput, setPromptInput] = useState('');
  const [attachment, setAttachment] = useState<ChatAttachment | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});
  const [expandedMemories, setExpandedMemories] = useState<Record<string, boolean>>({});
  const [expandedDebates, setExpandedDebates] = useState<Record<string, boolean>>({});
  const [liveDebateSeats, setLiveDebateSeats] = useState<Record<string, LiveDebateSeatProgress[]>>(
    {},
  );

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const speechSupported =
    typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined';

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? createEmptySession();

  const stopSpeech = () => {
    if (speechSupported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speech cleanup failure
      }
    }
    setSpeakingMessageId(null);
  };

  const enqueueSpeech = (text: string, persona?: string, messageId?: string) => {
    if (!speechSupported) return;
    const clean = stripMarkdownForSpeech(text);
    if (!clean) return;
    try {
      const utterance = new SpeechSynthesisUtterance(clean);
      const tuning = voiceSettingsForPersona(persona);
      utterance.pitch = tuning.pitch;
      utterance.rate = tuning.rate;
      if (messageId) {
        utterance.onstart = () => setSpeakingMessageId(messageId);
        utterance.onend = () =>
          setSpeakingMessageId((curr) => (curr === messageId ? null : curr));
        utterance.onerror = () =>
          setSpeakingMessageId((curr) => (curr === messageId ? null : curr));
      }
      window.speechSynthesis.speak(utterance);
    } catch {
      // Ignore browser speech synthesis failures
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const syncPanels = () => {
      if (!mq.matches) {
        setShowSettings(false);
        setShowHistory(false);
      }
    };
    mq.addEventListener('change', syncPanels);
    return () => {
      mq.removeEventListener('change', syncPanels);
      stopSpeech();
    };
  }, []);

  const updateEnsemble = (next: EnsembleConfig) => {
    setEnsembleConfig(next);
    saveEnsembleConfig(next);
  };

  const updateSessions = (updater: (prev: ChatSession[]) => ChatSession[]) => {
    setSessions((prev) => {
      const next = updater(prev);
      saveChatSessions(next);
      return next;
    });
  };

  const updateActiveSession = (patch: Partial<ChatSession>) => {
    updateSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? {...s, ...patch, updatedAt: new Date().toISOString()}
          : s,
      ),
    );
  };

  const fetchMemories = async () => {
    if (authLoading || (lockedByPasskey && !authenticated)) {
      setMemories([]);
      return;
    }
    try {
      const resp = await fetch('/api/ai/memory', {headers: getAuthHeaders()});
      if (!resp.ok) return;
      const data = (await resp.json()) as {memories?: AiMemoryItem[]};
      setMemories(Array.isArray(data.memories) ? data.memories : []);
    } catch {
      // Non-fatal memory list error
    }
  };

  const handleAddMemory = async () => {
    const trimmed = newMemoryFact.trim();
    if (trimmed.length < 4 || memoryBusy) return;
    setMemoryBusy(true);
    try {
      const resp = await fetch('/api/ai/memory', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({
          fact: trimmed,
          category: newMemoryCategory,
          pinned: true,
          sourceChatId: activeSession.id,
          sourceChatTitle: activeSession.title,
        }),
      });
      if (resp.ok) {
        setNewMemoryFact('');
        await fetchMemories();
      }
    } finally {
      setMemoryBusy(false);
    }
  };

  const handleTogglePinMemory = async (item: AiMemoryItem) => {
    setMemoryBusy(true);
    try {
      await fetch(`/api/ai/memory/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({pinned: !item.pinned}),
      });
      await fetchMemories();
    } finally {
      setMemoryBusy(false);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    setMemoryBusy(true);
    try {
      await fetch(`/api/ai/memory/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      await fetchMemories();
    } finally {
      setMemoryBusy(false);
    }
  };

  const handleClearMemories = async () => {
    setMemoryBusy(true);
    try {
      await fetch('/api/ai/memory', {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      setMemories([]);
    } finally {
      setMemoryBusy(false);
    }
  };

  const handleQuickConnectKey = async () => {
    const clean = quickKeyInput.trim();
    if (clean.length < 6) {
      setQuickKeyError('Paste a valid API key (minimum 6 characters).');
      return;
    }
    setQuickKeyBusy(true);
    setQuickKeyError(null);
    setQuickKeyNotice(null);
    try {
      const resp = await fetch('/api/ai/vault', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({apiKey: clean}),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        entry?: {
          id: string;
          label: string;
          providerName: string;
          lastStatusMessage: string;
          defaultModels: Array<{id: string; label: string}>;
        };
        error?: string;
      };
      if (!resp.ok || !data.entry) {
        throw new Error(data.error || 'Failed to save API key.');
      }
      setQuickKeyNotice(
        `✓ ${data.entry.label} connected! ${data.entry.defaultModels.length} models ready.`,
      );
      setQuickKeyInput('');
      await fetchProviders(true);
      if (data.entry.defaultModels?.[0]?.id) {
        updateActiveSession({
          slotId: data.entry.id,
          model: data.entry.defaultModels[0].id,
        });
      }
      setTimeout(() => {
        setQuickKeyModalOpen(false);
        setQuickKeyNotice(null);
      }, 1000);
    } catch (err) {
      setQuickKeyError(err instanceof Error ? err.message : 'Error connecting API key.');
    } finally {
      setQuickKeyBusy(false);
    }
  };

  const fetchPoolSnapshot = async () => {
    if (authLoading || (lockedByPasskey && !authenticated)) {
      setPoolSnapshot(null);
      return;
    }
    try {
      const resp = await fetch('/api/ai/pool', {headers: getAuthHeaders()});
      if (resp.ok) {
        const pData = (await resp.json()) as {pool?: KeyPoolSnapshot};
        setPoolSnapshot(pData.pool ?? null);
      }
    } catch {
      // Non-fatal pool telemetry fetch
    }
  };

  const upsertBlackboard = (board: BlackboardSnapshot) => {
    setBlackboards((prev) => {
      const filtered = prev.filter((b) => b.missionId !== board.missionId);
      return [board, ...filtered].slice(0, 15);
    });
    setActiveBoardId(board.missionId);
  };

  const saveOsSideEffectNote = (note: {id: string; title: string; content: string}) => {
    const existing = loadNotes();
    if (
      existing.some(
        (n) => n.id === note.id || (n.title === note.title && n.content === note.content),
      )
    ) {
      return;
    }
    const created = {
      id: note.id || `note-swarm-${Date.now()}`,
      title: note.title || 'Swarm Note',
      content: note.content,
      pinned: true,
      updatedAt: new Date().toISOString(),
    };
    saveNotes([created, ...existing]);
  };

  const fetchBlackboards = async () => {
    if (authLoading || (lockedByPasskey && !authenticated)) {
      setBlackboards([]);
      return;
    }
    try {
      const resp = await fetch('/api/ai/blackboard', {headers: getAuthHeaders()});
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        boards?: BlackboardSnapshot[];
        tools?: OsToolDefinition[];
      };
      if (Array.isArray(data.tools)) {
        setOsTools(data.tools);
      }
      if (Array.isArray(data.boards)) {
        setBlackboards(data.boards);
        setActiveBoardId((curr) => {
          if (curr && data.boards?.some((b) => b.missionId === curr)) return curr;
          return data.boards?.[0]?.missionId ?? null;
        });
      }
    } catch {
      // Non-fatal blackboard fetch
    }
  };

  const handleClearBlackboard = async (missionId?: string) => {
    try {
      const resp = await fetch('/api/ai/blackboard/clear', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify(missionId ? {missionId} : {}),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {boards?: BlackboardSnapshot[]};
      const nextBoards = Array.isArray(data.boards) ? data.boards : [];
      setBlackboards(nextBoards);
      setActiveBoardId(nextBoards[0]?.missionId ?? null);
    } catch {
      // Ignore clear error cleanly
    }
  };

  const handleRunOsTool = async (
    tool: OsToolName,
    input: string,
  ): Promise<{ok: boolean; summary: string; output: string; durationMs: number}> => {
    const resp = await fetch('/api/ai/tools/execute', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
      body: JSON.stringify({
        tool,
        input,
        missionId: activeBoardId ?? undefined,
        sessionId: activeSession.id,
        sessionTitle: activeSession.title,
        workspaceContext: {
          notes: loadNotes(),
          brainDocs: loadVaultDocuments(),
        },
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      summary?: string;
      output?: string;
      durationMs?: number;
      error?: string;
      blackboard?: BlackboardSnapshot | null;
      sideEffectNote?: {id: string; title: string; content: string};
    };

    if (!resp.ok) {
      return {
        ok: false,
        summary: 'Execution failed',
        output: data.error || `Tool request failed (${resp.status})`,
        durationMs: 0,
      };
    }

    if (data.blackboard) {
      upsertBlackboard(data.blackboard);
    }
    if (data.sideEffectNote) {
      saveOsSideEffectNote(data.sideEffectNote);
    }
    if (tool === 'save_memory') {
      void fetchMemories();
    }

    return {
      ok: Boolean(data.ok),
      summary: data.summary ?? 'Executed',
      output: data.output ?? '',
      durationMs: typeof data.durationMs === 'number' ? data.durationMs : 0,
    };
  };

  const applyMissionsPayload = (data: {
    missions?: AutonomousMissionRecord[];
    reports?: MissionRunReport[];
    unreadCount?: number;
    activePoolKeys?: number;
  }) => {
    if (Array.isArray(data.missions)) {
      setMissions(data.missions);
    }
    if (Array.isArray(data.reports)) {
      setMissionReports(data.reports);
    }
    if (typeof data.unreadCount === 'number') {
      setMissionUnreadCount(data.unreadCount);
    }
    if (typeof data.activePoolKeys === 'number') {
      setActivePoolKeys(data.activePoolKeys);
    }
  };

  const fetchMissions = async () => {
    if (authLoading || (lockedByPasskey && !authenticated)) {
      setMissions([]);
      setMissionReports([]);
      setMissionUnreadCount(0);
      return;
    }
    try {
      const resp = await fetch('/api/ai/missions', {headers: getAuthHeaders()});
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        missions?: AutonomousMissionRecord[];
        reports?: MissionRunReport[];
        unreadCount?: number;
        activePoolKeys?: number;
      };
      applyMissionsPayload(data);
    } catch {
      // Non-fatal missions fetch
    }
  };

  const handleCreateMission = async (input: {
    title: string;
    goal: string;
    cadence: MissionCadence;
    enabled: boolean;
    enableTools: boolean;
    fastRace: boolean;
    saveToScratchpad: boolean;
  }): Promise<{ok: boolean; error?: string}> => {
    try {
      const resp = await fetch('/api/ai/missions', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify(input),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        missions?: AutonomousMissionRecord[];
        reports?: MissionRunReport[];
        unreadCount?: number;
        activePoolKeys?: number;
      };
      if (!resp.ok) {
        return {ok: false, error: data.error || `Failed to create mission (${resp.status})`};
      }
      applyMissionsPayload(data);
      return {ok: true};
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach mission service.',
      };
    }
  };

  const handleToggleMissionEnabled = async (mission: AutonomousMissionRecord) => {
    try {
      const resp = await fetch(`/api/ai/missions/${encodeURIComponent(mission.id)}`, {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({enabled: !mission.enabled}),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        missions?: AutonomousMissionRecord[];
        reports?: MissionRunReport[];
        unreadCount?: number;
        activePoolKeys?: number;
      };
      applyMissionsPayload(data);
    } catch {
      // Ignore toggle network failure cleanly
    }
  };

  const handleChangeMissionCadence = async (
    mission: AutonomousMissionRecord,
    cadence: MissionCadence,
  ) => {
    try {
      const resp = await fetch(`/api/ai/missions/${encodeURIComponent(mission.id)}`, {
        method: 'PATCH',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({
          cadence,
          enabled: cadence === 'manual' ? false : mission.enabled,
        }),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        missions?: AutonomousMissionRecord[];
        reports?: MissionRunReport[];
        unreadCount?: number;
        activePoolKeys?: number;
      };
      applyMissionsPayload(data);
    } catch {
      // Ignore cadence update failure cleanly
    }
  };

  const handleDeleteMission = async (id: string) => {
    try {
      const resp = await fetch(`/api/ai/missions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        missions?: AutonomousMissionRecord[];
        reports?: MissionRunReport[];
        unreadCount?: number;
        activePoolKeys?: number;
      };
      applyMissionsPayload(data);
    } catch {
      // Ignore delete error cleanly
    }
  };

  const handleRunMissionNow = async (id: string) => {
    if (runningMissionId) return;
    setRunningMissionId(id);
    try {
      const resp = await fetch(`/api/ai/missions/${encodeURIComponent(id)}/run`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({
          sessionId: activeSession.id,
          sessionTitle: activeSession.title,
          workspaceContext: {
            notes: loadNotes(),
            brainDocs: loadVaultDocuments(),
          },
        }),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        missions?: AutonomousMissionRecord[];
        reports?: MissionRunReport[];
        unreadCount?: number;
        activePoolKeys?: number;
        blackboard?: BlackboardSnapshot | null;
        report?: MissionRunReport;
      };
      applyMissionsPayload(data);
      if (data.blackboard) {
        upsertBlackboard(data.blackboard);
      }
      if (data.report?.sideEffectNote) {
        saveOsSideEffectNote(data.report.sideEffectNote);
      }
      void fetchBlackboards();
    } finally {
      setRunningMissionId(null);
    }
  };

  const handleMarkMissionRead = async (reportId?: string) => {
    try {
      const resp = await fetch('/api/ai/missions/reports/read', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify(reportId ? {reportId} : {}),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        missions?: AutonomousMissionRecord[];
        reports?: MissionRunReport[];
        unreadCount?: number;
        activePoolKeys?: number;
      };
      applyMissionsPayload(data);
    } catch {
      // Ignore read ack error cleanly
    }
  };

  const handleInspectMissionBlackboard = (missionId: string) => {
    setMissionsDrawerOpen(false);
    void fetchBlackboards();
    setActiveBoardId(missionId);
    setBlackboardDrawerOpen(true);
  };

  const fetchProviders = async (forceRefresh = false) => {
    if (authLoading) {
      setProvidersLoading(false);
      return;
    }
    setProvidersLoading(true);
    setProvidersError(null);
    try {
      const endpoint = forceRefresh ? '/api/ai/verify' : '/api/ai/providers';
      const resp = await fetch(endpoint, {
        method: forceRefresh ? 'POST' : 'GET',
        headers: getAuthHeaders(),
      });
      if (!resp.ok) {
        const errJson = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(errJson.error || `Failed to load providers (${resp.status})`);
      }
      const data = (await resp.json()) as {providers: AiProviderSlot[]};
      const loaded = data.providers ?? [];
      setProviders(loaded);
      void fetchPoolSnapshot();

      const firstVerified = loaded.find((p) => p.verified) ?? loaded[0];
      if (firstVerified && firstVerified.models.length > 0) {
        const currentSlotExists = loaded.some(
          (p) => p.slotId === activeSession.slotId && p.configured,
        );
        if (!currentSlotExists) {
          updateActiveSession({
            slotId: firstVerified.slotId,
            model: firstVerified.models[0].id,
          });
        }
      }
    } catch (err) {
      setProvidersError(
        err instanceof Error ? err.message : 'Unable to reach AI server proxy.',
      );
    } finally {
      setProvidersLoading(false);
    }
  };

  useEffect(() => {
    void fetchProviders(false);
    void fetchMemories();
    void fetchBlackboards();
    void fetchMissions();

    if (authLoading || (lockedByPasskey && !authenticated)) {
      return;
    }
    const timer = window.setInterval(() => {
      void fetchMissions();
      void fetchBlackboards();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [authLoading, authenticated, lockedByPasskey, token]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({behavior: 'smooth'});
  }, [activeSession.messages.length, isStreaming]);

  const activeBlackboard =
    blackboards.find((b) => b.missionId === activeBoardId) ?? blackboards[0] ?? null;

  const activeSlot =
    providers.find((p) => p.slotId === activeSession.slotId) ?? providers[0];
  const activeModelInfo = activeSlot?.models.find(
    (m) => m.id === activeSession.model,
  );

  const kingSlot = providers.find((p) => p.slotId === ensembleConfig.kingTarget.slotId);
  const enabledDebateSeats = ensembleConfig.debateConfig.seats.filter((s) => s.enabled);
  const debateReady = enabledDebateSeats.some((s) =>
    providers.some((p) => p.slotId === s.slotId && p.verified),
  );
  const verifiedCount = providers.filter((p) => p.verified).length;

  const handleNewChat = () => {
    stopSpeech();
    const fresh = createEmptySession(
      activeSlot?.slotId ?? 'gemini-default',
      activeSession.model || activeModelInfo?.id || 'gemini-4-hydrogen',
      activeSession.mode,
    );
    updateSessions((prev) => [fresh, ...prev]);
    setActiveSessionId(fresh.id);
    setPromptInput('');
    setAttachment(null);
  };

  const handleDeleteSession = (id: string) => {
    updateSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== id);
      if (remaining.length === 0) {
        const fresh = createEmptySession(
          activeSlot?.slotId ?? 'gemini-default',
          activeSession.model || 'gemini-4-hydrogen',
          activeSession.mode,
        );
        setActiveSessionId(fresh.id);
        return [fresh];
      }
      if (activeSessionId === id) {
        setActiveSessionId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const base64 = result.split(',')[1] ?? '';
        if (base64) {
          setAttachment({
            name: file.name,
            kind: 'image',
            mimeType: file.type,
            data: base64,
          });
        }
      };
      reader.readAsDataURL(file);
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        const textContent = typeof reader.result === 'string' ? reader.result : '';
        setAttachment({
          name: file.name,
          kind: 'text',
          mimeType: file.type || 'text/plain',
          data: textContent.slice(0, 60_000),
        });
      };
      reader.readAsText(file);
    }
    event.target.value = '';
  };

  const updateAssistantMessage = (
    targetSessionId: string,
    assistantMessageId: string,
    updater: (msg: ChatMessage) => ChatMessage,
  ) => {
    updateSessions((prev) =>
      prev.map((s) =>
        s.id === targetSessionId
          ? {
              ...s,
              messages: s.messages.map((m) =>
                m.id === assistantMessageId ? updater(m) : m,
              ),
            }
          : s,
      ),
    );
  };

  const streamExecution = async (
    targetSession: ChatSession,
    mode: ExecutionMode,
    historyForRequest: ChatMessage[],
    assistantMessageId: string,
  ) => {
    const targetSessionId = targetSession.id;
    const controller = new AbortController();
    abortRef.current = controller;
    setIsStreaming(true);

    if (mode === 'debate') {
      setExpandedDebates((prev) => ({...prev, [assistantMessageId]: true}));
    }

    const serializedMessages = historyForRequest.map((m) => {
      const textBody =
        m.attachment?.kind === 'text'
          ? `${m.text}\n\n[Attached File: ${m.attachment.name}]\n\`\`\`\n${m.attachment.data}\n\`\`\``
          : m.text;
      return {
        role: m.role,
        text: textBody,
        attachment:
          m.attachment?.kind === 'image'
            ? {
                mimeType: m.attachment.mimeType,
                data: m.attachment.data,
                name: m.attachment.name,
              }
            : undefined,
      };
    });

    const endpoint =
      mode === 'swarm'
        ? '/api/ai/swarm'
        : mode === 'king'
          ? '/api/ai/orchestrate'
          : mode === 'council'
            ? '/api/ai/council'
            : mode === 'debate'
              ? '/api/ai/debate'
              : '/api/ai/chat';

    const requestBody =
      mode === 'swarm'
        ? {
            targets: ensembleConfig.councilTargets,
            kingTarget: ensembleConfig.kingTarget,
            fallbackTargets: ensembleConfig.fallbackTargets,
            systemInstruction: targetSession.systemInstruction,
            thinkingLevel: targetSession.thinkingLevel,
            enableSearch: targetSession.enableSearch,
            useMemory: targetSession.useMemory,
            verifyAccuracy: targetSession.verifyAccuracy,
            fastRace: Boolean(targetSession.speedRace),
            enableTools: targetSession.enableTools !== false,
            workspaceContext: {
              notes: loadNotes(),
              brainDocs: loadVaultDocuments(),
            },
            sessionId: targetSession.id,
            sessionTitle: targetSession.title,
            messages: serializedMessages,
          }
        : mode === 'king'
          ? {
              kingTarget: ensembleConfig.kingTarget,
              fallbackTargets: ensembleConfig.fallbackTargets,
              specialists: ensembleConfig.specialists.filter((s) => s.enabled),
              systemInstruction: targetSession.systemInstruction,
              thinkingLevel: targetSession.thinkingLevel,
              enableSearch: targetSession.enableSearch,
              useMemory: targetSession.useMemory,
              verifyAccuracy: targetSession.verifyAccuracy,
              sessionId: targetSession.id,
              sessionTitle: targetSession.title,
              messages: serializedMessages,
            }
          : mode === 'council'
            ? {
                targets:
                  ensembleConfig.councilTargets.length > 0
                    ? ensembleConfig.councilTargets
                    : [ensembleConfig.kingTarget],
                synthesizeWithKing: ensembleConfig.synthesizeCouncilWithKing,
                kingTarget: ensembleConfig.kingTarget,
                fallbackTargets: ensembleConfig.fallbackTargets,
                systemInstruction: targetSession.systemInstruction,
                thinkingLevel: targetSession.thinkingLevel,
                enableSearch: targetSession.enableSearch,
                useMemory: targetSession.useMemory,
                verifyAccuracy: targetSession.verifyAccuracy,
                sessionId: targetSession.id,
                sessionTitle: targetSession.title,
                messages: serializedMessages,
              }
            : mode === 'debate'
              ? {
                  debateConfig: ensembleConfig.debateConfig,
                  kingTarget: ensembleConfig.kingTarget,
                  fallbackTargets: ensembleConfig.fallbackTargets,
                  systemInstruction: targetSession.systemInstruction,
                  thinkingLevel: targetSession.thinkingLevel,
                  enableSearch: targetSession.enableSearch,
                  useMemory: targetSession.useMemory,
                  verifyAccuracy: targetSession.verifyAccuracy,
                  sessionId: targetSession.id,
                  sessionTitle: targetSession.title,
                  messages: serializedMessages,
                }
              : {
                  slotId: targetSession.slotId,
                  model: targetSession.model,
                  systemInstruction: targetSession.systemInstruction,
                  thinkingLevel: targetSession.thinkingLevel,
                  enableSearch: targetSession.enableSearch,
                  useMemory: targetSession.useMemory,
                  verifyAccuracy: targetSession.verifyAccuracy,
                  sessionId: targetSession.id,
                  sessionTitle: targetSession.title,
                  messages: serializedMessages,
                };

    let bufferedVerdictText = '';

    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        signal: controller.signal,
        body: JSON.stringify(requestBody),
      });

      if (!resp.ok || !resp.body) {
        let errMessage = `Request failed (${resp.status})`;
        try {
          const errJson = (await resp.json()) as {error?: string};
          if (errJson.error) errMessage = errJson.error;
        } catch {
          // Keep status message
        }
        updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
          ...m,
          text: errMessage,
          isError: true,
        }));
        return;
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
            const payload = JSON.parse(line.slice(6)) as {
              type: string;
              text?: string;
              error?: string;
              sources?: GroundingSource[];
              phase?: string;
              round?: number;
              message?: string;
              fromLabel?: string;
              toLabel?: string;
              reason?: string;
              slotId?: string;
              model?: string;
              role?: string;
              roleName?: string;
              seatId?: string;
              participation?: string;
              providerName?: string;
              output?: string;
              ok?: boolean;
              usedKing?: {label?: string; model?: string; slotId?: string};
              usedJudge?: {label?: string; model?: string; slotId?: string};
              usedSynthesizer?: {label?: string; model?: string; slotId?: string};
              failovers?: FailoverEvent[];
              result?: CouncilResultItem;
              turn?: DebateTurnItem;
              memories?: RecalledMemoryRef[];
              ttftMs?: number;
              totalMs?: number;
              thinkingUsed?: string;
              modelUsed?: string;
              metrics?: ExecutionMetrics;
              pool?: KeyPoolSnapshot;
              taskId?: string;
              title?: string;
              focus?: SwarmTaskTrace['focus'];
              durationMs?: number;
              criticSlotId?: string;
              criticModel?: string;
              criticLabel?: string;
              critique?: string;
              agreementScore?: number;
              agreedPoints?: string[];
              contestedPoints?: string[];
              callId?: string;
              tool?: OsToolName;
              label?: string;
              input?: string;
              status?: 'running' | 'done' | 'error';
              summary?: string;
              blackboard?: BlackboardSnapshot;
              note?: {id: string; title: string; content: string};
            };

            if (payload.type === 'delta' && payload.text) {
              bufferedVerdictText += payload.text;
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                text: m.text + payload.text,
              }));
            } else if (payload.type === 'thinking_delta' && payload.text) {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                thinkingText: (m.thinkingText ?? '') + payload.text,
              }));
            } else if (payload.type === 'memory_context' && Array.isArray(payload.memories)) {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                recalledMemories: payload.memories,
              }));
            } else if (payload.type === 'metrics' && typeof payload.totalMs === 'number') {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                metrics: {
                  ttftMs: payload.ttftMs ?? 0,
                  totalMs: payload.totalMs ?? 0,
                  thinkingUsed: payload.thinkingUsed ?? 'AUTO',
                  modelUsed: payload.modelUsed ?? '',
                },
              }));
            } else if (payload.type === 'sources' && Array.isArray(payload.sources)) {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                sources: payload.sources,
              }));
            } else if (payload.type === 'king_status') {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                kingPhase: payload.phase,
                kingStatusMessage: payload.message,
              }));
            } else if (payload.type === 'failover' && payload.fromLabel && payload.toLabel) {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                failovers: [
                  ...(m.failovers ?? []),
                  {
                    fromLabel: payload.fromLabel!,
                    toLabel: payload.toLabel!,
                    reason: payload.reason ?? 'Failover activated',
                  },
                ],
              }));
            } else if (payload.type === 'specialist_start' && payload.slotId) {
              const item: SpecialistTraceItem = {
                slotId: payload.slotId,
                model: payload.model ?? '',
                role: payload.role ?? 'Specialist',
                providerName: payload.providerName ?? payload.slotId,
                status: 'running',
              };
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                specialistTraces: [...(m.specialistTraces ?? []), item],
              }));
            } else if (payload.type === 'specialist_done' && payload.slotId) {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                specialistTraces: (m.specialistTraces ?? []).map((tr) =>
                  tr.slotId === payload.slotId && tr.role === payload.role
                    ? {
                        ...tr,
                        status: payload.ok ? 'done' : 'error',
                        output: payload.output,
                      }
                    : tr,
                ),
              }));
            } else if (payload.type === 'king_complete' && payload.usedKing) {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                kingPhase: 'complete',
                modelLabel:
                  payload.usedKing?.label ||
                  payload.usedKing?.model ||
                  m.modelLabel,
                metrics: payload.metrics ?? m.metrics,
              }));
            } else if (payload.type === 'council_result' && payload.result) {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                councilResults: [...(m.councilResults ?? []), payload.result!],
              }));
            } else if (payload.type === 'debate_status') {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                debatePhase: payload.phase,
                debateStatusMessage: payload.message,
              }));
            } else if (payload.type === 'debate_seat_start' && payload.seatId) {
              const progressItem: LiveDebateSeatProgress = {
                seatId: payload.seatId,
                roleName: payload.roleName ?? 'Seat',
                participation: payload.participation ?? 'active',
                model: payload.model ?? '',
                round: payload.round ?? 1,
                phase: payload.phase ?? 'opening',
              };
              setLiveDebateSeats((prev) => ({
                ...prev,
                [assistantMessageId]: [
                  ...(prev[assistantMessageId] ?? []).filter(
                    (s) =>
                      !(
                        s.seatId === progressItem.seatId &&
                        s.round === progressItem.round &&
                        s.phase === progressItem.phase
                      ),
                  ),
                  progressItem,
                ],
              }));
            } else if (payload.type === 'debate_seat_turn' && payload.turn) {
              const turn = payload.turn;
              setLiveDebateSeats((prev) => ({
                ...prev,
                [assistantMessageId]: (prev[assistantMessageId] ?? []).filter(
                  (s) =>
                    !(
                      s.seatId === turn.seatId &&
                      s.round === turn.round &&
                      s.phase === turn.phase
                    ),
                ),
              }));
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                debateTurns: [...(m.debateTurns ?? []), turn],
              }));
              if (
                mode === 'debate' &&
                ensembleConfig.debateConfig.voiceReadoutEnabled &&
                turn.ok
              ) {
                enqueueSpeech(
                  `${turn.roleName} says: ${turn.output}`,
                  turn.voicePersona,
                  assistantMessageId,
                );
              }
            } else if (payload.type === 'debate_complete') {
              setLiveDebateSeats((prev) => {
                const next = {...prev};
                delete next[assistantMessageId];
                return next;
              });
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                debatePhase: 'complete',
                debateStatusMessage: 'Consensus Verdict Delivered',
                modelLabel:
                  payload.usedJudge?.label ||
                  payload.usedJudge?.model ||
                  m.modelLabel,
                metrics: payload.metrics ?? m.metrics,
              }));
              if (
                mode === 'debate' &&
                ensembleConfig.debateConfig.voiceReadoutEnabled &&
                bufferedVerdictText.trim()
              ) {
                enqueueSpeech(
                  `Consensus Judge verdict: ${bufferedVerdictText}`,
                  'Calm & Decisive',
                  assistantMessageId,
                );
              }
            } else if (payload.type === 'swarm_pool' && payload.pool) {
              setPoolSnapshot(payload.pool);
            } else if (payload.type === 'swarm_status') {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                swarmPhase: payload.phase,
                swarmStatusMessage: payload.message,
              }));
            } else if (payload.type === 'swarm_task_start' && payload.taskId) {
              const taskItem: SwarmTaskTrace = {
                taskId: payload.taskId,
                title: payload.title ?? 'Swarm Task',
                focus: payload.focus ?? 'reasoning',
                slotId: payload.slotId ?? '',
                model: payload.model ?? '',
                providerName: payload.providerName ?? payload.slotId ?? 'AI',
                status: 'running',
              };
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                swarmTasks: [
                  ...(m.swarmTasks ?? []).filter((t) => t.taskId !== taskItem.taskId),
                  taskItem,
                ],
              }));
            } else if (payload.type === 'swarm_task_done' && payload.taskId) {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                swarmTasks: (m.swarmTasks ?? []).map((t) =>
                  t.taskId === payload.taskId
                    ? {
                        ...t,
                        title: payload.title ?? t.title,
                        model: payload.model ?? t.model,
                        status: payload.ok ? 'done' : 'error',
                        output: payload.output,
                        durationMs: payload.durationMs,
                      }
                    : t,
                ),
              }));
            } else if (payload.type === 'swarm_critique_start' && payload.criticLabel) {
              const cItem: SwarmCritiqueTrace = {
                criticSlotId: payload.criticSlotId ?? '',
                criticModel: payload.criticModel ?? '',
                criticLabel: payload.criticLabel,
                status: 'running',
              };
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                swarmCritiques: [...(m.swarmCritiques ?? []), cItem],
              }));
            } else if (payload.type === 'swarm_critique_done' && payload.criticLabel) {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                swarmCritiques: (m.swarmCritiques ?? []).map((c) =>
                  c.criticLabel === payload.criticLabel
                    ? {
                        ...c,
                        criticModel: payload.criticModel ?? c.criticModel,
                        status: payload.ok ? 'done' : 'error',
                        critique: payload.critique,
                        durationMs: payload.durationMs,
                      }
                    : c,
                ),
              }));
            } else if (payload.type === 'swarm_tool_start' && payload.callId) {
              const toolTrace: SwarmToolTrace = {
                callId: payload.callId,
                tool: payload.tool ?? 'search_knowledge',
                label: payload.label ?? 'OS Tool',
                input: payload.input ?? '',
                status: 'running',
              };
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                swarmTools: [
                  ...(m.swarmTools ?? []).filter((t) => t.callId !== toolTrace.callId),
                  toolTrace,
                ],
              }));
            } else if (payload.type === 'swarm_tool_done' && payload.callId) {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                swarmTools: (m.swarmTools ?? []).map((t) =>
                  t.callId === payload.callId
                    ? {
                        ...t,
                        label: payload.label ?? t.label,
                        status: payload.status ?? 'done',
                        summary: payload.summary,
                        output: payload.output,
                        durationMs: payload.durationMs,
                      }
                    : t,
                ),
              }));
            } else if (payload.type === 'os_note_saved' && payload.note) {
              saveOsSideEffectNote(payload.note);
            } else if (payload.type === 'blackboard_update' && payload.blackboard) {
              const snapshot = payload.blackboard;
              upsertBlackboard(snapshot);
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                blackboard: snapshot,
              }));
            } else if (payload.type === 'swarm_consensus' && typeof payload.agreementScore === 'number') {
              const consensus: SwarmConsensusSummary = {
                agreementScore: payload.agreementScore,
                agreedPoints: Array.isArray(payload.agreedPoints) ? payload.agreedPoints : [],
                contestedPoints: Array.isArray(payload.contestedPoints) ? payload.contestedPoints : [],
              };
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                swarmConsensus: consensus,
              }));
            } else if (payload.type === 'swarm_complete') {
              if (payload.pool) setPoolSnapshot(payload.pool);
              if (payload.blackboard) upsertBlackboard(payload.blackboard);
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                swarmPhase: 'complete',
                swarmStatusMessage: 'Together Deep-Think Complete',
                modelLabel:
                  payload.usedSynthesizer?.label ||
                  payload.usedSynthesizer?.model ||
                  m.modelLabel,
                metrics: payload.metrics ?? m.metrics,
                blackboard: payload.blackboard ?? m.blackboard,
              }));
            } else if (payload.type === 'error' && payload.error) {
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                text: payload.error ?? 'Model error',
                isError: true,
              }));
            }
          } catch {
            // Ignore malformed SSE frame
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Streaming connection interrupted.';
        updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
          ...m,
          text: msg,
          isError: true,
        }));
      }
    } finally {
      setLiveDebateSeats((prev) => {
        if (!(assistantMessageId in prev)) return prev;
        const next = {...prev};
        delete next[assistantMessageId];
        return next;
      });
      abortRef.current = null;
      setIsStreaming(false);
      if (!controller.signal.aborted && targetSession.useMemory !== false) {
        window.setTimeout(() => {
          void fetchMemories();
        }, 900);
      }
      if (!controller.signal.aborted && mode === 'swarm') {
        void fetchPoolSnapshot();
        void fetchBlackboards();
      }
    }
  };

  const handleSend = async (overrideText?: string, overrideMode?: ExecutionMode) => {
    if (isStreaming) return;
    const text = (overrideText ?? promptInput).trim();
    if (!text && !attachment) return;

    const targetMode = overrideMode ?? activeSession.mode;
    if (overrideMode && overrideMode !== activeSession.mode) {
      updateActiveSession({mode: overrideMode});
    }

    if (
      !attachment &&
      text.length >= 16 &&
      !/\s/.test(text) &&
      /^(?:AIza|sk-|gsk_|xai-|pplx-|csk-|fw_|nvapi-|hf_|sk-or-)/i.test(text)
    ) {
      setPromptInput('');
      const masked = `${text.slice(0, 4)}••••${text.slice(-4)}`;
      const userMsg: ChatMessage = {
        id: `msg-u-${Date.now()}`,
        role: 'user',
        text: `🔑 Auto-Connect API Key: ${masked}`,
        timestamp: new Date().toISOString(),
      };

      try {
        const resp = await fetch('/api/ai/vault', {
          method: 'POST',
          headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
          body: JSON.stringify({apiKey: text}),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          entry?: {
            id: string;
            label: string;
            providerName: string;
            lastStatusMessage: string;
            defaultModels: Array<{id: string; label: string}>;
          };
          error?: string;
        };

        const entry = data.entry;
        const replyText = entry
          ? `✨ **${entry.label} Auto-Connected & Ready!**\n\n• **Provider**: ${entry.providerName}\n• **Verification**: ${entry.lastStatusMessage}\n• **Models Ready** (${entry.defaultModels.length}): ${entry.defaultModels.map((m) => m.label).join(', ')}\n\nYour key is permanently saved and ready. You can now chat immediately!`
          : `⚠️ Could not connect key: ${data.error || 'Please check key format'}`;

        const assistantMsg: ChatMessage = {
          id: `msg-a-${Date.now() + 1}`,
          role: 'assistant',
          text: replyText,
          mode: targetMode,
          timestamp: new Date().toISOString(),
          modelLabel: entry?.providerName ?? 'Universal Vault',
        };

        updateSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? {
                  ...s,
                  messages: [...s.messages, userMsg, assistantMsg],
                  updatedAt: new Date().toISOString(),
                  ...(entry?.defaultModels?.[0]?.id
                    ? {slotId: entry.id, model: entry.defaultModels[0].id}
                    : {}),
                }
              : s,
          ),
        );
        await fetchProviders(true);
        return;
      } catch (err) {
        const assistantMsg: ChatMessage = {
          id: `msg-a-${Date.now() + 1}`,
          role: 'assistant',
          text: `Failed to connect API key: ${err instanceof Error ? err.message : 'Network error'}`,
          mode: targetMode,
          timestamp: new Date().toISOString(),
          modelLabel: 'Universal Vault',
        };
        updateSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? {
                  ...s,
                  messages: [...s.messages, userMsg, assistantMsg],
                  updatedAt: new Date().toISOString(),
                }
              : s,
          ),
        );
        return;
      }
    }

    const userMsg: ChatMessage = {
      id: `msg-u-${Date.now()}`,
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
      attachment: attachment ?? undefined,
    };

    const assistantLabel =
      targetMode === 'swarm'
        ? `Together Swarm · ${poolSnapshot?.healthyKeys ?? Math.max(1, verifiedCount)} Pooled AI${(poolSnapshot?.healthyKeys ?? verifiedCount) === 1 ? '' : 's'}`
        : targetMode === 'king'
          ? `King · ${ensembleConfig.kingTarget.label || ensembleConfig.kingTarget.model}`
          : targetMode === 'council'
            ? `Multi-AI Council (${ensembleConfig.councilTargets.length} models)`
            : targetMode === 'debate'
              ? `Debate Panel (${enabledDebateSeats.length} seats)`
              : `${activeSlot?.providerName ?? 'AI'} · ${activeModelInfo?.label ?? activeSession.model}`;

    const assistantMsg: ChatMessage = {
      id: `msg-a-${Date.now() + 1}`,
      role: 'assistant',
      text: '',
      mode: targetMode,
      timestamp: new Date().toISOString(),
      modelLabel: assistantLabel,
    };

    const targetSession = activeSession;
    const nextTitle =
      targetSession.messages.length === 0
        ? text.slice(0, 42) || attachment?.name || 'New Chat'
        : targetSession.title;

    const nextHistory = [...targetSession.messages, userMsg];

    updateSessions((prev) =>
      prev.map((s) =>
        s.id === targetSession.id
          ? {
              ...s,
              mode: targetMode,
              title: nextTitle,
              messages: [...nextHistory, assistantMsg],
              updatedAt: new Date().toISOString(),
            }
          : s,
      ),
    );

    if (!overrideText) setPromptInput('');
    setAttachment(null);

    await streamExecution(targetSession, targetMode, nextHistory, assistantMsg.id);
  };

  const handleRegenerateLast = async () => {
    if (isStreaming || activeSession.messages.length === 0) return;
    stopSpeech();
    const targetSession = activeSession;
    const lastMsg = targetSession.messages[targetSession.messages.length - 1];
    const baseHistory =
      lastMsg.role === 'assistant'
        ? targetSession.messages.slice(0, -1)
        : targetSession.messages;
    if (baseHistory.length === 0) return;

    const assistantMsg: ChatMessage = {
      id: `msg-a-${Date.now()}`,
      role: 'assistant',
      text: '',
      mode: targetSession.mode,
      timestamp: new Date().toISOString(),
      modelLabel:
        targetSession.mode === 'swarm'
          ? `Together Swarm · ${poolSnapshot?.healthyKeys ?? Math.max(1, verifiedCount)} Pooled AIs`
          : targetSession.mode === 'king'
            ? `King · ${ensembleConfig.kingTarget.label || ensembleConfig.kingTarget.model}`
            : targetSession.mode === 'council'
              ? `Multi-AI Council (${ensembleConfig.councilTargets.length} models)`
              : targetSession.mode === 'debate'
                ? `Debate Panel (${enabledDebateSeats.length} seats)`
                : `${activeSlot?.providerName ?? 'AI'} · ${activeModelInfo?.label ?? targetSession.model}`,
    };

    updateSessions((prev) =>
      prev.map((s) =>
        s.id === targetSession.id
          ? {...s, messages: [...baseHistory, assistantMsg], updatedAt: new Date().toISOString()}
          : s,
      ),
    );

    await streamExecution(targetSession, targetSession.mode, baseHistory, assistantMsg.id);
  };

  const handleStopStreaming = () => {
    abortRef.current?.abort();
    stopSpeech();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void handleSend();
    }
  };

  const handleCopyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMessageId(id);
      window.setTimeout(() => setCopiedMessageId(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleToggleReadMessage = (id: string, text: string) => {
    if (!speechSupported) return;
    if (speakingMessageId === id) {
      stopSpeech();
      return;
    }
    stopSpeech();
    enqueueSpeech(text, 'Calm & Decisive', id);
  };

  const availableThinkingOptions: {value: ThinkingPreset; label: string}[] =
    activeSession.model === 'gemini-3.5-flash-lite' ||
    activeSession.model === 'gemini-3.1-flash-lite'
      ? [
          {value: 'AUTO', label: 'Smart Auto'},
          {value: 'MINIMAL', label: 'Minimal'},
          {value: 'LOW', label: 'Low'},
        ]
      : [
          {value: 'AUTO', label: 'Smart Auto'},
          {value: 'LOW', label: 'Low'},
          {value: 'MEDIUM', label: 'Medium'},
          {value: 'HIGH', label: 'High'},
          {value: 'XHIGH', label: 'Max'},
        ];

  const isGeminiSearchAvailable =
    activeSession.mode === 'swarm'
      ? providers.some((p) => p.provider === 'gemini' && p.configured)
      : activeSession.mode === 'king'
        ? ensembleConfig.kingTarget.slotId.startsWith('gemini')
        : activeSession.mode === 'debate'
          ? enabledDebateSeats.some((s) => s.slotId.startsWith('gemini')) ||
            ensembleConfig.kingTarget.slotId.startsWith('gemini')
          : activeSlot?.provider === 'gemini';

  const modalInitialTab =
    modalTabOverride ??
    (activeSession.mode === 'debate'
      ? 'debate'
      : activeSession.mode === 'council'
        ? 'council'
        : 'king');

  return (
    <div className="flex h-[calc(100dvh-9.25rem)] min-h-[480px] flex-col overflow-hidden rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] shadow-xs lg:h-[calc(100vh-8.5rem)] lg:min-h-[600px]">
      {/* Studio Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--k-border)] p-2.5 md:px-3">
        {/* Execution Mode Segmented Switcher */}
        <div
          role="group"
          aria-label="Execution mode"
          className="grid w-full grid-cols-5 items-center gap-0.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-0.5 xl:inline-flex xl:w-auto"
        >
          {(
            [
              {id: 'swarm', label: 'Swarm Think', shortLabel: 'Swarm', icon: Cpu},
              {id: 'king', label: 'King Mode', shortLabel: 'King', icon: Crown},
              {id: 'council', label: 'Multi-AI', shortLabel: 'Multi', icon: Users},
              {id: 'debate', label: 'Debate', shortLabel: 'Debate', icon: Scale},
              {id: 'single', label: 'Single AI', shortLabel: 'Single', icon: Sparkles},
            ] as const
          ).map((modeOpt) => {
            const Icon = modeOpt.icon;
            const isSelected = activeSession.mode === modeOpt.id;
            return (
              <button
                key={modeOpt.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => updateActiveSession({mode: modeOpt.id})}
                style={isSelected ? {backgroundColor: 'var(--k-accent)'} : undefined}
                className={`inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 sm:gap-1 sm:px-1.5 sm:text-xs ${
                  isSelected
                    ? 'text-white shadow-xs'
                    : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
                }`}
              >
                <Icon className="hidden h-3.5 w-3.5 shrink-0 sm:block" aria-hidden="true" />
                <span className="hidden sm:inline">{modeOpt.label}</span>
                <span className="sm:hidden">{modeOpt.shortLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="flex w-full flex-wrap items-center justify-between gap-1 xl:w-auto xl:flex-1 xl:flex-nowrap xl:justify-end">
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setShowHistory((prev) => !prev)}
              aria-pressed={showHistory}
              style={showHistory ? {backgroundColor: 'var(--k-accent)', borderColor: 'var(--k-accent)'} : undefined}
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl border px-1.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showHistory
                  ? 'text-white'
                  : 'border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#474D59] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white'
              }`}
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Chats</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setModalTabOverride(null);
                setEnsembleModalOpen(true);
              }}
              className="inline-flex min-h-[36px] min-w-0 max-w-[116px] items-center gap-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-1.5 py-1.5 text-xs font-medium text-[#111318] transition-colors dark:text-white sm:max-w-[122px] shrink-0"
            >
              {(
                activeSession.mode === 'swarm'
                  ? (poolSnapshot ? poolSnapshot.healthyKeys > 0 : verifiedCount > 0)
                  : activeSession.mode === 'king'
                    ? kingSlot?.verified
                    : activeSession.mode === 'debate'
                      ? debateReady
                      : activeSlot?.verified
              ) ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#16A34A]" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#D97706]" aria-hidden="true" />
              )}
              <span className="truncate">
                {activeSession.mode === 'swarm'
                  ? poolSnapshot && poolSnapshot.totalKeys > 0
                    ? `Swarm · ${poolSnapshot.healthyKeys}/${poolSnapshot.totalKeys}`
                    : 'Swarm · Keys'
                  : activeSession.mode === 'king'
                    ? `${ensembleConfig.kingTarget.label || ensembleConfig.kingTarget.model}`
                    : activeSession.mode === 'council'
                      ? `${ensembleConfig.councilTargets.length} AIs`
                      : activeSession.mode === 'debate'
                        ? `${enabledDebateSeats.length} Seats`
                        : `${activeModelInfo?.label ?? activeSession.model}`}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1 xl:flex-nowrap shrink-0">
            {speechSupported && speakingMessageId && (
              <button
                type="button"
                onClick={stopSpeech}
                aria-label="Stop voice playback"
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] px-1.5 py-1.5 text-xs font-medium text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5] whitespace-nowrap shrink-0"
              >
                <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Stop</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setQuickKeyError(null);
                setQuickKeyNotice(null);
                setQuickKeyModalOpen(true);
              }}
              aria-label="Add AI key"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-1.5 py-1.5 text-xs font-semibold text-[var(--k-accent)] transition-colors hover:border-[var(--k-accent)] dark:text-[var(--k-accent)] whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />
              <span>Key</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void fetchMemories();
                setMemoryModalOpen(true);
              }}
              aria-label="Open cross-chat memory vault"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-1.5 py-1.5 text-xs font-medium text-[#111318] transition-colors hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
            >
              <Brain className="h-3.5 w-3.5 text-[var(--k-accent)]" aria-hidden="true" />
              <span className="hidden sm:inline">Memory</span>
              <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                ({memories.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                void fetchBlackboards();
                setBlackboardDrawerOpen(true);
              }}
              aria-label="Open Shared Blackboard and OS Tools"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-1.5 py-1.5 text-xs font-medium text-[#111318] transition-colors hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
            >
              <ClipboardList className="h-3.5 w-3.5 text-[var(--k-accent)]" aria-hidden="true" />
              <span className="hidden sm:inline">Board</span>
              {activeBlackboard && activeBlackboard.counts.total > 0 && (
                <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                  ({activeBlackboard.counts.total})
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                void fetchMissions();
                setMissionsDrawerOpen(true);
              }}
              aria-label="Open Autonomous Swarm Wakeups"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-1.5 py-1.5 text-xs font-medium text-[#111318] transition-colors hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
            >
              <Clock className="h-3.5 w-3.5 text-[var(--k-accent)]" aria-hidden="true" />
              <span className="hidden sm:inline">Auto</span>
              {missionUnreadCount > 0 && (
                <span className="font-mono text-[11px] font-semibold text-[var(--k-accent)] tabular-nums">
                  ({missionUnreadCount})
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleNewChat}
              aria-label="New chat"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-1.5 py-1.5 text-xs font-medium text-[#111318] transition-colors hover:bg-[var(--k-surface-muted)] dark:text-white whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">New</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSettings((prev) => !prev)}
              aria-pressed={showSettings}
              aria-label="Models and configuration"
              style={showSettings ? {backgroundColor: 'var(--k-accent)', borderColor: 'var(--k-accent)'} : undefined}
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-xl border px-1.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showSettings
                  ? 'text-white'
                  : 'border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#474D59] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Models</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main 3-Pane Studio Body */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Left Chat History Drawer */}
        {showHistory && (
          <>
            <div
              className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs md:hidden"
              onClick={() => setShowHistory(false)}
            />
            <aside className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] shrink-0 flex-col border-r border-[var(--k-border)] bg-[var(--k-surface)] shadow-2xl md:static md:z-auto md:w-64 md:bg-[var(--k-surface-muted)] md:shadow-none">
              <div className="flex items-center justify-between border-b border-[var(--k-border)] px-4 py-3.5">
                <span className="text-xs font-semibold text-[#525866] dark:text-[#9CA3AF]">
                  Saved Conversations
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-[#6B7280] tabular-nums">
                    {sessions.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowHistory(false)}
                    aria-label="Close chat history"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#525866] hover:bg-[var(--k-surface-muted)] dark:text-[#9CA3AF] md:hidden"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <ul className="flex-1 space-y-1 overflow-y-auto p-2.5 pb-8 md:pb-2.5">
                {sessions.map((session) => {
                  const isSelected = session.id === activeSession.id;
                  return (
                    <li key={session.id} className="group flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSessionId(session.id);
                          if (typeof window !== 'undefined' && window.innerWidth < 768) {
                            setShowHistory(false);
                          }
                        }}
                        className={`min-h-[44px] min-w-0 flex-1 rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                          isSelected
                            ? 'bg-white font-semibold text-[#111318] shadow-xs dark:bg-[#1A2338] dark:text-white'
                            : 'text-[#474D59] hover:bg-white/60 dark:text-[#9CA3AF] dark:hover:bg-[#161A23]'
                        }`}
                      >
                        <p className="truncate">{session.title}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#6B7280] tabular-nums">
                          {session.mode} · {session.messages.length} msgs
                        </p>
                      </button>
                      <button
                        type="button"
                        aria-label="Delete conversation"
                        onClick={() => handleDeleteSession(session.id)}
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#6B7280] opacity-75 transition-opacity hover:text-[#B91C1C] md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>
          </>
        )}

        {/* Center Chat Stage */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto px-3.5 py-4 sm:px-6 md:px-8 md:py-6">
            {activeSession.messages.length === 0 ? (
              <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-start py-1 sm:justify-center sm:py-4">
                <p className="text-[11px] font-medium text-[var(--k-accent)] sm:text-xs">
                  {activeSession.mode === 'swarm'
                    ? `Together Deep-Think Mesh · ${poolSnapshot?.healthyKeys ?? verifiedCount} Pooled AI${(poolSnapshot?.healthyKeys ?? verifiedCount) === 1 ? '' : 's'} · ${memories.length} Shared Memories`
                    : `Universal Multi-AI Ensemble · ${verifiedCount} Verified Provider${verifiedCount === 1 ? '' : 's'} · ${memories.length} Shared Memories`}
                </p>
                <h2
                  className="mt-1.5 font-display text-xl font-semibold tracking-tight text-[#111318] dark:text-white sm:mt-2 sm:text-2xl md:text-3xl"
                  style={{textWrap: 'balance'}}
                >
                  {activeSession.mode === 'swarm'
                    ? 'All connected AIs think together — split, cross-critique, and fuse one verified answer.'
                    : 'Run one model, broadcast to all AIs, debate across seats, or let your King orchestrate.'}
                </h2>
                <p className="mt-2 max-w-2xl text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF] sm:mt-2.5 sm:text-sm">
                  {activeSession.mode === 'swarm' ? (
                    <>
                      <strong className="font-semibold text-[#111318] dark:text-white">
                        Together Swarm
                      </strong>{' '}
                      splits complex goals across your Infinite Key Pool, cross-critiques every
                      draft, rotates around rate limits, and races fast answers when{' '}
                      <strong className="font-semibold text-[#111318] dark:text-white">
                        Fast Race
                      </strong>{' '}
                      is active.
                    </>
                  ) : (
                    <>
                      Your designated{' '}
                      <strong className="font-semibold text-[#111318] dark:text-white">
                        King AI
                      </strong>{' '}
                      adaptive-thinks fast on simple questions and deep on complex ones, recalls
                      context across chats, and switches automatically on quota limits.
                    </>
                  )}
                </p>

                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      onNavigate
                        ? onNavigate('ai-vault')
                        : (() => {
                            setModalTabOverride('providers');
                            setEnsembleModalOpen(true);
                          })()
                    }
                    className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      verifiedCount === 0
                        ? 'bg-[var(--k-accent)] text-white shadow-xs hover:bg-[var(--k-accent-hover)]'
                        : 'border border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#111318] hover:border-[var(--k-accent)] dark:text-white'
                    }`}
                  >
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {verifiedCount === 0
                        ? 'Paste Any AI Key in Vault'
                        : `Manage AI Keys (${verifiedCount} ready)`}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setModalTabOverride(null);
                      setEnsembleModalOpen(true);
                    }}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-4 py-2 text-xs font-semibold text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
                  >
                    <Crown className="h-4 w-4 text-[var(--k-accent)]" aria-hidden="true" />
                    <span>Configure King &amp; Ensemble</span>
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 sm:mt-6 sm:gap-3 lg:grid-cols-4">
                  {STARTER_PROMPTS.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => void handleSend(item.prompt, item.mode)}
                      className="flex flex-col justify-between rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3 text-left transition-colors duration-150 hover:border-[var(--k-accent)] hover:bg-[var(--k-surface)] sm:p-4"
                    >
                      <p className="text-xs font-semibold text-[#111318] dark:text-white">
                        {item.title}
                      </p>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#525866] dark:text-[#9CA3AF] sm:mt-1.5 sm:line-clamp-3 sm:text-xs">
                        {item.prompt}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-6">
                {activeSession.messages.map((msg, idx) => {
                  const isUser = msg.role === 'user';
                  const isLastAssistant =
                    !isUser && idx === activeSession.messages.length - 1;
                  const tracesOpen = expandedTraces[msg.id] ?? false;
                  const thinkingOpen = expandedThinking[msg.id] ?? false;
                  const memoriesOpen = expandedMemories[msg.id] ?? false;
                  const debateOpen = expandedDebates[msg.id] ?? false;
                  const liveSeatsForMsg = liveDebateSeats[msg.id] ?? [];

                  return (
                    <div
                      key={msg.id}
                      className={`rounded-xl border p-4 md:p-5 ${
                        isUser
                          ? 'border-[var(--k-border)] bg-[var(--k-surface-muted)]'
                          : msg.isError
                            ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]'
                            : 'border-[var(--k-border)] bg-[var(--k-surface)]'
                      }`}
                    >
                      {/* Message Header */}
                      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                          <span className="truncate font-semibold text-[#111318] dark:text-white">
                            {isUser ? 'You' : msg.modelLabel || 'Model'}
                          </span>
                          <span aria-hidden="true" className="text-[#9CA3AF]">
                            ·
                          </span>
                          <span className="font-mono text-[#6B7280] whitespace-nowrap shrink-0 tabular-nums">
                            {new Date(msg.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          {!isUser && msg.metrics && (
                            <>
                              <span aria-hidden="true" className="text-[#9CA3AF]">
                                ·
                              </span>
                              <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums whitespace-nowrap">
                                {(msg.metrics.ttftMs / 1000).toFixed(2)}s TTFT ·{' '}
                                {(msg.metrics.totalMs / 1000).toFixed(1)}s · {msg.metrics.thinkingUsed}
                              </span>
                            </>
                          )}
                        </div>

                        {!isUser && msg.text && !msg.isError && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            {speechSupported && (
                              <button
                                type="button"
                                onClick={() => handleToggleReadMessage(msg.id, msg.text)}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[#525866] hover:bg-[#F3F4F6] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:bg-[#1A1F2B] dark:hover:text-white"
                              >
                                {speakingMessageId === msg.id ? (
                                  <>
                                    <VolumeX className="h-3.5 w-3.5 text-[#B91C1C] dark:text-[#FCA5A5]" />
                                    <span>Mute</span>
                                  </>
                                ) : (
                                  <>
                                    <Volume2 className="h-3.5 w-3.5" />
                                    <span>Read</span>
                                  </>
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => void handleCopyMessage(msg.id, msg.text)}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[#525866] hover:bg-[#F3F4F6] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:bg-[#1A1F2B] dark:hover:text-white"
                            >
                              {copiedMessageId === msg.id ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>

                            {isLastAssistant && !isStreaming && (
                              <button
                                type="button"
                                onClick={() => void handleRegenerateLast()}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[#525866] hover:bg-[#F3F4F6] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:bg-[#1A1F2B] dark:hover:text-white"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>Retry</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Attachment Preview */}
                      {msg.attachment && msg.attachment.kind === 'image' && (
                        <div className="mb-3 overflow-hidden rounded-lg border border-[var(--k-border)]">
                          <img
                            src={`data:${msg.attachment.mimeType};base64,${msg.attachment.data}`}
                            alt={msg.attachment.name}
                            className="max-h-64 w-auto object-contain"
                          />
                        </div>
                      )}

                      {msg.attachment && msg.attachment.kind === 'text' && (
                        <div className="mb-3 rounded-lg border border-[var(--k-border)] bg-white px-3 py-2 font-mono text-xs text-[#474D59] dark:bg-[var(--k-surface-muted)] dark:text-[#B4BCC8]">
                          Attached Document: {msg.attachment.name}
                        </div>
                      )}

                      {/* Failover Event Notice */}
                      {msg.failovers && msg.failovers.length > 0 && (
                        <div className="mb-3 space-y-1 rounded-lg border border-[#FCD34D] bg-[#FFFBEB] p-3 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/30 dark:text-[#FCD34D]">
                          {msg.failovers.map((fo, fIdx) => (
                            <p key={fIdx}>
                              <strong>Failover Activated:</strong> {fo.fromLabel} failed ({fo.reason}
                              ) — automatically switched to {fo.toLabel}.
                            </p>
                          ))}
                        </div>
                      )}

                      {/* Cross-Chat Memory Recall Trace */}
                      {!isUser && msg.recalledMemories && msg.recalledMemories.length > 0 && (
                        <div className="mb-2.5 border-b border-[var(--k-border)] pb-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedMemories((prev) => ({
                                ...prev,
                                [msg.id]: !memoriesOpen,
                              }))
                            }
                            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--k-accent)] hover:underline"
                          >
                            <Brain className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              Recalled {msg.recalledMemories.length} cross-chat memor
                              {msg.recalledMemories.length === 1 ? 'y' : 'ies'}
                            </span>
                            {memoriesOpen ? (
                              <ChevronUp className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </button>
                          {memoriesOpen && (
                            <ul className="mt-1.5 space-y-1 pl-5 text-xs text-[#474D59] dark:text-[#B4BCC8]">
                              {msg.recalledMemories.map((rm) => (
                                <li key={rm.id} className="list-disc">
                                  <span className="font-mono text-[10px] uppercase text-[#6B7280] dark:text-[#9CA3AF]">
                                    [{rm.category}]
                                  </span>{' '}
                                  {rm.fact}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      {/* Deep Reasoning / Thinking Trace */}
                      {!isUser && msg.thinkingText && (
                        <div className="mb-3 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)]/70 px-3 py-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedThinking((prev) => ({
                                ...prev,
                                [msg.id]: !thinkingOpen,
                              }))
                            }
                            className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-semibold text-[#474D59] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white"
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <Brain className="h-3.5 w-3.5 text-[var(--k-accent)]" aria-hidden="true" />
                              <span>Reasoning Trace</span>
                            </span>
                            {thinkingOpen ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {thinkingOpen && (
                            <div className="mt-2 max-h-56 overflow-y-auto border-t border-[var(--k-border)] pt-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[#474D59] dark:text-[#B4BCC8]">
                              {msg.thinkingText}
                            </div>
                          )}
                        </div>
                      )}

                      {/* King Status & Specialist Delegations */}
                      {!isUser &&
                        (msg.kingStatusMessage ||
                          (msg.specialistTraces && msg.specialistTraces.length > 0)) && (
                          <div className="mb-4 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2 font-medium text-[#111318] dark:text-white">
                                <Crown
                                  className="h-3.5 w-3.5 text-[var(--k-accent)] dark:text-[#60A5FA]"
                                  aria-hidden="true"
                                />
                                <span>{msg.kingStatusMessage || 'King Orchestrator'}</span>
                              </div>

                              {msg.specialistTraces && msg.specialistTraces.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedTraces((prev) => ({
                                      ...prev,
                                      [msg.id]: !tracesOpen,
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--k-accent)] dark:text-[#60A5FA]"
                                >
                                  <span>
                                    {msg.specialistTraces.length} Specialist
                                    {msg.specialistTraces.length === 1 ? '' : 's'}
                                  </span>
                                  {tracesOpen ? (
                                    <ChevronUp className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              )}
                            </div>

                            {tracesOpen && msg.specialistTraces && (
                              <div className="mt-3 space-y-2 border-t border-[var(--k-border)] pt-3">
                                {msg.specialistTraces.map((tr, tIdx) => (
                                  <div
                                    key={`${tr.slotId}-${tIdx}`}
                                    className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-3 text-xs"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-semibold text-[#111318] dark:text-white">
                                        {tr.role} · {tr.providerName} ({tr.model})
                                      </span>
                                      <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                                        {tr.status === 'running'
                                          ? 'Running...'
                                          : tr.status === 'done'
                                            ? 'Completed'
                                            : 'Failed'}
                                      </span>
                                    </div>
                                    {tr.output && (
                                      <p className="mt-2 line-clamp-6 whitespace-pre-wrap text-[#474D59] dark:text-[#B4BCC8]">
                                        {tr.output}
                                      </p>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                      {/* Multi-Seat Adversarial Debate Transcript */}
                      {!isUser &&
                        (msg.debateStatusMessage ||
                          liveSeatsForMsg.length > 0 ||
                          (msg.debateTurns && msg.debateTurns.length > 0)) && (
                          <div className="mb-4 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex min-w-0 items-center gap-2 font-medium text-[#111318] dark:text-white">
                                <Scale
                                  className="h-3.5 w-3.5 shrink-0 text-[var(--k-accent)] dark:text-[#60A5FA]"
                                  aria-hidden="true"
                                />
                                <span className="truncate">
                                  {msg.debateStatusMessage || 'Multi-Seat Adversarial Debate'}
                                </span>
                              </div>

                              {(liveSeatsForMsg.length > 0 ||
                                (msg.debateTurns && msg.debateTurns.length > 0)) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedDebates((prev) => ({
                                      ...prev,
                                      [msg.id]: !debateOpen,
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E40AF] dark:text-[#60A5FA] whitespace-nowrap shrink-0"
                                >
                                  <span>
                                    Transcript ({msg.debateTurns?.length ?? 0} turn
                                    {(msg.debateTurns?.length ?? 0) === 1 ? '' : 's'})
                                  </span>
                                  {debateOpen ? (
                                    <ChevronUp className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              )}
                            </div>

                            {liveSeatsForMsg.length > 0 && (
                              <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 border-t border-[var(--k-border)] pt-2.5 text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                                {liveSeatsForMsg.map((ls) => (
                                  <span
                                    key={`${ls.seatId}-${ls.round}-${ls.phase}`}
                                    className="font-mono"
                                  >
                                    Round {ls.round} · {ls.phase} · {ls.roleName} ({ls.model})
                                    ...
                                  </span>
                                ))}
                              </div>
                            )}

                            {debateOpen && msg.debateTurns && msg.debateTurns.length > 0 && (
                              <div className="mt-3 divide-y divide-[var(--k-border)] border-t border-[var(--k-border)] pt-1 ">
                                {msg.debateTurns.map((turn, tIdx) => (
                                  <div
                                    key={`${turn.seatId}-${turn.round}-${turn.phase}-${tIdx}`}
                                    className="py-3 first:pt-2 last:pb-1"
                                  >
                                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-semibold text-[#111318] dark:text-white">
                                          {turn.roleName}
                                        </span>
                                        <span aria-hidden="true" className="text-[#9CA3AF]">
                                          ·
                                        </span>
                                        <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                                          Round {turn.round} · {turn.phase} · {turn.model}
                                        </span>
                                      </div>
                                      <span
                                        className={`font-mono text-[11px] ${
                                          turn.ok
                                            ? 'text-[#15803D] dark:text-[#4ADE80]'
                                            : 'text-[#B91C1C] dark:text-[#F87171]'
                                        }`}
                                      >
                                        {turn.ok ? 'Submitted' : 'Error'}
                                      </span>
                                    </div>
                                    <div className="max-h-72 overflow-y-auto pr-1 text-[#374151] dark:text-[#D1D5DB]">
                                      <MessageRenderer content={turn.output} />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                      {/* Parallel Multi-AI Council Results */}
                      {!isUser && msg.councilResults && msg.councilResults.length > 0 && (
                        <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                          {msg.councilResults.map((item, cIdx) => (
                            <div
                              key={`${item.slotId}-${item.model}-${cIdx}`}
                              className="rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3.5 "
                            >
                              <div className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--k-border)] pb-2 text-xs ">
                                <span className="truncate font-semibold text-[#111318] dark:text-white">
                                  {item.label}
                                </span>
                                <span
                                  className={`font-mono text-[11px] ${
                                    item.ok
                                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                                      : 'text-[#B91C1C] dark:text-[#F87171]'
                                  }`}
                                >
                                  {item.ok ? 'Responded' : 'Error'}
                                </span>
                              </div>
                              <div className="max-h-72 overflow-y-auto pr-1">
                                <MessageRenderer content={item.text} />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Together Deep-Think Swarm Trace */}
                      {!isUser &&
                        (msg.swarmStatusMessage ||
                          (msg.swarmTasks && msg.swarmTasks.length > 0) ||
                          (msg.swarmTools && msg.swarmTools.length > 0) ||
                          msg.blackboard ||
                          msg.swarmConsensus) && (
                          <SwarmTraceCard
                            phase={msg.swarmPhase}
                            statusMessage={msg.swarmStatusMessage}
                            tasks={msg.swarmTasks}
                            critiques={msg.swarmCritiques}
                            tools={msg.swarmTools}
                            consensus={msg.swarmConsensus}
                            blackboard={msg.blackboard}
                            onOpenBlackboard={(b) => {
                              if (b) upsertBlackboard(b);
                              setBlackboardDrawerOpen(true);
                            }}
                          />
                        )}

                      {/* Main / Synthesized Output */}
                      {msg.text ? (
                        <>
                          {msg.mode === 'swarm' && (
                            <p className="mb-2 text-xs font-semibold text-[var(--k-accent)]">
                              Together Swarm · Golden Consensus
                            </p>
                          )}
                          {msg.councilResults && msg.councilResults.length > 0 && (
                            <p className="mb-2 text-xs font-semibold text-[#1E40AF] dark:text-[#60A5FA]">
                              King AI Master Synthesis
                            </p>
                          )}
                          {(msg.mode === 'debate' ||
                            (msg.debateTurns && msg.debateTurns.length > 0)) && (
                            <p className="mb-2 text-xs font-semibold text-[#1E40AF] dark:text-[#60A5FA]">
                              Consensus Judge Verdict
                            </p>
                          )}
                          <MessageRenderer content={msg.text} />
                        </>
                      ) : !msg.councilResults || msg.councilResults.length === 0 ? (
                        <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF]">
                          {msg.swarmStatusMessage ||
                            msg.debateStatusMessage ||
                            msg.kingStatusMessage ||
                            'Generating response...'}
                        </p>
                      ) : null}

                      {/* Grounded Search Citations */}
                      {msg.sources && msg.sources.length > 0 && (
                        <div className="mt-4 border-t border-[var(--k-border)] pt-3 ">
                          <p className="text-[11px] font-semibold text-[#525866] dark:text-[#9CA3AF]">
                            Web Sources
                          </p>
                          <div className="mt-1.5 flex flex-wrap gap-2">
                            {msg.sources.map((src, sIdx) => (
                              <a
                                key={sIdx}
                                href={safeExternalUrl(src.uri)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex max-w-xs items-center gap-1 rounded-md border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 py-1 text-[11px] text-[#1E40AF] hover:border-[#1E40AF] dark:text-[#60A5FA]"
                              >
                                <span className="truncate">{src.title}</span>
                                <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {/* Prompt Composer */}
          <div className="border-t border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3 sm:p-4">
            <div className="mx-auto max-w-3xl">
              {attachment && (
                <div className="mb-2.5 inline-flex items-center gap-2 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs">
                  <span className="max-w-[220px] truncate font-medium text-[#111318] dark:text-white">
                    {attachment.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachment(null)}
                    aria-label="Remove attachment"
                    className="text-[#6B7280] hover:text-[#111318] dark:hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              <div className="flex flex-col gap-2 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-3 focus-within:border-[var(--k-accent)]">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,.txt,.md,.ts,.tsx,.js,.json,.py,.csv,.html,.css"
                  onChange={handleFileChange}
                  className="hidden"
                />

                <textarea
                  rows={2}
                  value={promptInput}
                  onChange={(e) => setPromptInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    activeSession.mode === 'swarm'
                      ? 'Give a complex goal — all connected AIs will split, cross-critique & fuse the best answer...'
                      : activeSession.mode === 'king'
                        ? 'Give a goal to your King AI orchestrator...'
                        : activeSession.mode === 'council'
                          ? `Send prompt to ${ensembleConfig.councilTargets.length} AIs simultaneously...`
                          : activeSession.mode === 'debate'
                            ? `Present a proposal or dilemma for the ${enabledDebateSeats.length}-seat AI debate...`
                            : 'Ask anything, paste code, or attach an image/file...'
                  }
                  className="max-h-40 min-h-[52px] w-full resize-none bg-transparent px-1 py-1 text-base text-[#111318] placeholder:text-[#8A94A6] focus:outline-none dark:text-white sm:text-sm"
                />

                <div className="flex items-center justify-between gap-2 border-t border-[var(--k-border)]/60 pt-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      aria-label="Attach image or code/text file"
                      title="Attach image or code/text file"
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#525866] transition-colors hover:bg-[var(--k-surface-muted)] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white"
                    >
                      <Paperclip className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        updateActiveSession({useMemory: !activeSession.useMemory})
                      }
                      aria-pressed={activeSession.useMemory}
                      title="Cross-Chat Persistent Memory: recall relevant context across all conversations"
                      className={`inline-flex h-10 items-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        activeSession.useMemory
                          ? 'border-[var(--k-accent)] bg-[var(--k-accent-soft)] text-[var(--k-accent)]'
                          : 'border-transparent text-[#525866] hover:bg-[var(--k-surface-muted)] dark:text-[#9CA3AF]'
                      }`}
                    >
                      <Brain className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Memory</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        updateActiveSession({verifyAccuracy: !activeSession.verifyAccuracy})
                      }
                      aria-pressed={activeSession.verifyAccuracy}
                      title="Deep Accuracy Verification: cross-check math, code, edge cases, and uncertainty"
                      className={`inline-flex h-10 items-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        activeSession.verifyAccuracy
                          ? 'border-[var(--k-accent)] bg-[var(--k-accent-soft)] text-[var(--k-accent)]'
                          : 'border-transparent text-[#525866] hover:bg-[var(--k-surface-muted)] dark:text-[#9CA3AF]'
                      }`}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Deep Verify</span>
                    </button>

                    {activeSession.mode === 'swarm' && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            updateActiveSession({speedRace: !activeSession.speedRace})
                          }
                          aria-pressed={Boolean(activeSession.speedRace)}
                          title="Fast Race Mode: race fastest AIs simultaneously and stream the first clean winner"
                          className={`inline-flex h-10 items-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            activeSession.speedRace
                              ? 'border-[var(--k-accent)] bg-[var(--k-accent-soft)] text-[var(--k-accent)]'
                              : 'border-transparent text-[#525866] hover:bg-[var(--k-surface-muted)] dark:text-[#9CA3AF]'
                          }`}
                        >
                          <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Fast Race</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            updateActiveSession({
                              enableTools: activeSession.enableTools === false,
                            })
                          }
                          aria-pressed={activeSession.enableTools !== false}
                          title="OS Tools & Shared Blackboard: search notes & memory, execute sandboxed JS, read URLs, and save notes"
                          className={`inline-flex h-10 items-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            activeSession.enableTools !== false
                              ? 'border-[var(--k-accent)] bg-[var(--k-accent-soft)] text-[var(--k-accent)]'
                              : 'border-transparent text-[#525866] hover:bg-[var(--k-surface-muted)] dark:text-[#9CA3AF]'
                          }`}
                        >
                          <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>OS Tools</span>
                        </button>
                      </>
                    )}

                    {isGeminiSearchAvailable && (
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveSession({enableSearch: !activeSession.enableSearch})
                        }
                        aria-pressed={activeSession.enableSearch}
                        title="Toggle Google Search Grounding"
                        className={`inline-flex h-10 items-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          activeSession.enableSearch
                            ? 'border-[var(--k-accent)] bg-[var(--k-accent-soft)] text-[var(--k-accent)]'
                            : 'border-transparent text-[#525866] hover:bg-[var(--k-surface-muted)] dark:text-[#9CA3AF]'
                        }`}
                      >
                        <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Search</span>
                      </button>
                    )}
                  </div>

                  <div className="shrink-0">
                    {isStreaming ? (
                      <button
                        type="button"
                        onClick={handleStopStreaming}
                        className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[#111318] px-4 text-xs font-medium text-white hover:bg-[#374151] dark:bg-white dark:text-[#111318] whitespace-nowrap shrink-0"
                      >
                        <Square className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Stop</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!promptInput.trim() && !attachment}
                        onClick={() => void handleSend()}
                        style={{backgroundColor: 'var(--k-accent)'}}
                        className="inline-flex h-11 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
                      >
                        <span>Send</span>
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Run Config & Connected Providers Inspector */}
        {showSettings && (
          <>
            <div
              className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs lg:hidden"
              onClick={() => setShowSettings(false)}
            />
            <aside className="fixed inset-y-0 right-0 z-50 flex w-80 max-w-[88vw] shrink-0 flex-col overflow-y-auto border-l border-[var(--k-border)] bg-[var(--k-surface)] p-5 pb-10 shadow-2xl lg:static lg:z-auto lg:bg-[var(--k-surface-muted)] lg:pb-5 lg:shadow-none">
              <div className="mb-3 flex items-center justify-between border-b border-[var(--k-border)] pb-3 lg:hidden">
                <span className="font-display text-sm font-bold text-[#111318] dark:text-white">
                  Models &amp; Ensemble
                </span>
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  aria-label="Close config drawer"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--k-border)] text-[#111318] dark:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {/* King & Ensemble Quick Card */}
              <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111318] dark:text-white">
                  <Crown className="h-3.5 w-3.5 text-[#1E40AF] dark:text-[#60A5FA]" />
                  <span>King &amp; Ensemble</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setModalTabOverride(null);
                    setEnsembleModalOpen(true);
                  }}
                  className="text-xs font-medium text-[#1E40AF] hover:underline dark:text-[#60A5FA]"
                >
                  Configure
                </button>
              </div>
              <p className="mt-1.5 truncate text-xs text-[#474D59] dark:text-[#B4BCC8]">
                King: {ensembleConfig.kingTarget.label || ensembleConfig.kingTarget.model}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                {ensembleConfig.fallbackTargets.length} failover ·{' '}
                {ensembleConfig.specialists.filter((s) => s.enabled).length} specialists ·{' '}
                {enabledDebateSeats.length} debate seats
              </p>
              {poolSnapshot && (
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--k-border)] pt-2 text-[11px]">
                  <span className="font-mono text-[#474D59] dark:text-[#B4BCC8] tabular-nums">
                    {poolSnapshot.totalKeys === 0
                      ? 'Pool: Standby (add keys to activate)'
                      : `Pool: ${poolSnapshot.healthyKeys}/${poolSnapshot.totalKeys} healthy${
                          poolSnapshot.avgLatencyMs ? ` · ${poolSnapshot.avgLatencyMs}ms` : ''
                        }`}
                  </span>
                  {poolSnapshot.cooldownKeys > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        void fetch('/api/ai/pool/reset', {
                          method: 'POST',
                          headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
                          body: JSON.stringify({}),
                        }).then(() => fetchPoolSnapshot());
                      }}
                      className="font-medium text-[var(--k-accent)] hover:underline whitespace-nowrap"
                    >
                      Reset ({poolSnapshot.cooldownKeys})
                    </button>
                  )}
                </div>
              )}
              <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--k-border)] pt-2 text-[11px]">
                <span className="font-mono text-[#474D59] dark:text-[#B4BCC8] tabular-nums">
                  {activeBlackboard
                    ? `Board: ${activeBlackboard.counts.total} entries`
                    : 'Board: 7 OS tools ready'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void fetchBlackboards();
                    setBlackboardDrawerOpen(true);
                  }}
                  className="font-medium text-[var(--k-accent)] hover:underline whitespace-nowrap"
                >
                  Open Board
                </button>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--k-border)] pt-2 text-[11px]">
                <span className="font-mono text-[#474D59] dark:text-[#B4BCC8] tabular-nums">
                  {missions.filter((m) => m.enabled && m.cadence !== 'manual').length} auto-wake ·{' '}
                  {missionUnreadCount} new
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void fetchMissions();
                    setMissionsDrawerOpen(true);
                  }}
                  className="font-medium text-[var(--k-accent)] hover:underline whitespace-nowrap"
                >
                  Open Auto
                </button>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
                Providers &amp; Models
              </h3>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setModalTabOverride('providers');
                    setEnsembleModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2 py-1 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  <span>Add Key</span>
                </button>
                <button
                  type="button"
                  onClick={() => void fetchProviders(true)}
                  disabled={providersLoading}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#1E40AF] hover:bg-[#1E40AF]/10 disabled:opacity-50 dark:text-[#60A5FA] whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${providersLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Verify</span>
                </button>
              </div>
            </div>

            <div className="relative mt-2.5">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder="Search models..."
                className="w-full rounded-lg border border-[var(--k-border)] bg-white py-1.5 pr-2.5 pl-8 text-xs text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[#1E40AF] dark:bg-[var(--k-surface-muted)] dark:text-white"
              />
            </div>

            {providersError && (
              <div className="mt-3 space-y-2 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]">
                <p>{providersError}</p>
                {lockedByPasskey && !authenticated && onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('security')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#111318] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#1E40AF] dark:bg-[#1E40AF] dark:hover:bg-[#2563EB]"
                  >
                    Unlock Owner Session
                  </button>
                )}
              </div>
            )}

            <div className="mt-3 space-y-3">
              {providers.map((slot) => {
                const isSlotSelected = slot.slotId === activeSession.slotId;
                const q = modelSearch.trim().toLowerCase();
                const visibleModels = q
                  ? slot.models.filter(
                      (m) =>
                        m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q),
                    )
                  : slot.models;

                return (
                  <div
                    key={slot.slotId}
                    className={`rounded-xl border p-3 transition-colors ${
                      isSlotSelected
                        ? 'border-[var(--k-accent)] bg-[var(--k-surface)] shadow-xs'
                        : 'border-[var(--k-border)] bg-[var(--k-surface)]/80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[#111318] dark:text-white">
                          {slot.label || slot.providerName}
                        </p>
                        <p className="truncate font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                          {slot.envVar}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                          slot.verified
                            ? 'text-[#15803D] dark:text-[#4ADE80]'
                            : 'text-[#B45309] dark:text-[#FBBF24]'
                        }`}
                      >
                        {slot.verified ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Verified</span>
                          </>
                        ) : (
                          <>
                            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Check Key</span>
                          </>
                        )}
                      </span>
                    </div>

                    {!slot.verified && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#B45309] dark:text-[#FBBF24]">
                        {slot.statusMessage}
                      </p>
                    )}

                    {visibleModels.length > 0 && (
                      <div className="mt-2.5 max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
                        {visibleModels.map((model) => {
                          const isModelActive =
                            isSlotSelected && activeSession.model === model.id;
                          return (
                            <button
                              key={model.id}
                              type="button"
                              onClick={() =>
                                updateActiveSession({
                                  slotId: slot.slotId,
                                  model: model.id,
                                  thinkingLevel: 'AUTO',
                                })
                              }
                              style={
                                isModelActive
                                  ? {
                                      backgroundColor: 'var(--k-accent)',
                                      borderColor: 'var(--k-accent)',
                                    }
                                  : undefined
                              }
                              className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                                isModelActive
                                  ? 'font-medium text-white'
                                  : 'border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#111318] hover:border-[var(--k-accent)] dark:text-[#E5E7EB]'
                              }`}
                            >
                              <span className="truncate">{model.label}</span>
                              {slot.verified && (
                                <CheckCircle2
                                  className={`h-3.5 w-3.5 shrink-0 ${
                                    isModelActive ? 'text-white' : 'text-[#16A34A]'
                                  }`}
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Custom Model ID Override for Selected Slot */}
            {activeSlot && activeSlot.configured && (
              <div className="mt-4 border-t border-[var(--k-border)] pt-4">
                <label
                  htmlFor="custom-model-override"
                  className="block text-xs font-semibold text-[#111318] dark:text-white"
                >
                  Use Any Custom Model ID ({activeSlot.providerName})
                </label>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <input
                    id="custom-model-override"
                    type="text"
                    value={customModelInput}
                    onChange={(e) => setCustomModelInput(e.target.value)}
                    placeholder="e.g. gpt-4.1, deepseek-chat..."
                    className="min-w-0 flex-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-1.5 font-mono text-xs text-[#111318] placeholder:text-[#8A94A6] dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={!customModelInput.trim()}
                    onClick={() => {
                      const nextId = customModelInput.trim();
                      if (!nextId) return;
                      updateActiveSession({model: nextId});
                      setCustomModelInput('');
                    }}
                    className="rounded-lg bg-[var(--k-accent)] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-40"
                  >
                    Set
                  </button>
                </div>
              </div>
            )}

            {/* Thinking Depth Control */}
            {(activeModelInfo?.supportsThinking ||
              activeSession.mode === 'king' ||
              activeSession.mode === 'council' ||
              activeSession.mode === 'debate') && (
              <div className="mt-5 border-t border-[var(--k-border)] pt-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="block text-xs font-semibold text-[#111318] dark:text-white">
                    Reasoning Depth
                  </span>
                  <span className="font-mono text-[10px] text-[#6B7280] dark:text-[#9CA3AF]">
                    {activeSession.thinkingLevel === 'AUTO' ? 'Speed + Accuracy' : activeSession.thinkingLevel}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {availableThinkingOptions.map((opt) => {
                    const isSelected = activeSession.thinkingLevel === opt.value;
                    const spanFull =
                      opt.value === 'AUTO' && availableThinkingOptions.length % 2 === 1;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => updateActiveSession({thinkingLevel: opt.value})}
                        style={
                          isSelected
                            ? {
                                backgroundColor: 'var(--k-accent)',
                                borderColor: 'var(--k-accent)',
                              }
                            : undefined
                        }
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          spanFull ? 'col-span-2' : ''
                        } ${
                          isSelected
                            ? 'text-white'
                            : 'border-[var(--k-border)] bg-[var(--k-surface)] text-[#474D59] hover:text-[#111318] dark:text-[#B4BCC8]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* System Instructions */}
            <div className="mt-5 border-t border-[var(--k-border)] pt-4">
              <label
                htmlFor="ai-system-instruction"
                className="block text-xs font-semibold text-[#111318] dark:text-white"
              >
                System Instructions
              </label>
              <textarea
                id="ai-system-instruction"
                rows={3}
                value={activeSession.systemInstruction}
                onChange={(e) => updateActiveSession({systemInstruction: e.target.value})}
                placeholder="Optional rules or persona for this chat..."
                className="mt-2 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] p-2.5 text-xs leading-relaxed text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-offset-0 focus:outline-[var(--k-accent)] dark:text-white"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowSettings(false)}
              className="mt-4 inline-flex min-h-[42px] items-center justify-center rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] text-xs font-medium text-[#111318] dark:text-white lg:hidden"
            >
              Done
            </button>
          </aside>
          </>
        )}
      </div>

      {/* Cross-Chat Persistent Memory Vault Modal */}
      {memoryModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="memory-vault-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setMemoryModalOpen(false)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] text-[#111318] shadow-2xl dark:text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--k-border)] px-5 py-4">
              <div className="flex items-center gap-2">
                <Brain className="h-4 w-4 text-[var(--k-accent)]" aria-hidden="true" />
                <div>
                  <h2 id="memory-vault-title" className="font-display text-base font-semibold">
                    Cross-Chat Memory Vault ({memories.length})
                  </h2>
                  <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                    Shared durable facts &amp; preferences recalled automatically across all AI chats.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {memories.length > 0 && (
                  <button
                    type="button"
                    disabled={memoryBusy}
                    onClick={() => void handleClearMemories()}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEE2E2] disabled:opacity-40 dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Clear All</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMemoryModalOpen(false)}
                  aria-label="Close Memory Vault"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--k-border)] text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="border-b border-[var(--k-border)] bg-[var(--k-surface-muted)] px-5 py-3.5">
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={newMemoryFact}
                  onChange={(e) => setNewMemoryFact(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddMemory();
                    }
                  }}
                  placeholder="Pin a permanent rule, preference, or project fact across all chats..."
                  className="min-w-0 flex-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={newMemoryCategory}
                    onChange={(e) =>
                      setNewMemoryCategory(
                        e.target.value as 'preference' | 'project' | 'decision' | 'person',
                      )
                    }
                    aria-label="Memory category"
                    className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-2 text-xs text-[#111318] dark:text-white"
                  >
                    <option value="preference">Preference</option>
                    <option value="project">Project</option>
                    <option value="decision">Decision</option>
                    <option value="person">Identity</option>
                  </select>
                  <button
                    type="button"
                    disabled={newMemoryFact.trim().length < 4 || memoryBusy}
                    onClick={() => void handleAddMemory()}
                    style={{backgroundColor: 'var(--k-accent)'}}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Pin Fact</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-5">
              {memories.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--k-border)] bg-[var(--k-surface-muted)]/60 p-5 text-center text-xs text-[#525866] dark:text-[#9CA3AF]">
                  No shared memories yet. Chat naturally with Memory enabled or pin an important rule
                  above—every future conversation will automatically recall it.
                </p>
              ) : (
                memories.map((mem) => (
                  <div
                    key={mem.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)]/60 p-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-mono font-semibold uppercase text-[var(--k-accent)]">
                          {mem.category}
                        </span>
                        {mem.pinned && (
                          <span className="font-mono text-[#15803D] dark:text-[#4ADE80]">
                            · Pinned
                          </span>
                        )}
                        {mem.sourceChatTitle && (
                          <span className="truncate text-[#6B7280] dark:text-[#9CA3AF]">
                            · from {mem.sourceChatTitle}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#111318] dark:text-[#F1F3F5]">
                        {mem.fact}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={memoryBusy}
                        onClick={() => void handleTogglePinMemory(mem)}
                        aria-label={mem.pinned ? 'Unpin memory' : 'Pin memory'}
                        title={mem.pinned ? 'Unpin memory' : 'Pin memory'}
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                          mem.pinned
                            ? 'border-[var(--k-accent)] bg-[var(--k-accent-soft)] text-[var(--k-accent)]'
                            : 'border-[var(--k-border)] text-[#6B7280] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
                        }`}
                      >
                        <Pin className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={memoryBusy}
                        onClick={() => void handleDeleteMemory(mem.id)}
                        aria-label="Delete memory"
                        title="Delete memory"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--k-border)] text-[#B91C1C] hover:bg-[#FEE2E2] dark:text-[#FCA5A5] dark:hover:bg-[#7F1D1D]/30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {quickKeyModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-5 shadow-xl sm:p-6">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--k-border)]">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[var(--k-accent)]" />
                <h3 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                  Add Any AI API Key
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setQuickKeyModalOpen(false)}
                className="text-xs text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white"
              >
                ✕ Close
              </button>
            </div>

            <p className="mt-2.5 text-xs text-[#525866] dark:text-[#9CA3AF]">
              Paste any API key (Gemini, Claude, OpenAI, DeepSeek, Groq, OpenRouter, or custom). The system auto-detects the provider and activates all models instantly.
            </p>

            {quickKeyNotice && (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-xs font-medium text-[#166534] dark:border-[#14532D] dark:bg-[#052E16]/40 dark:text-[#4ADE80]">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{quickKeyNotice}</span>
              </div>
            )}

            {quickKeyError && (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{quickKeyError}</span>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleQuickConnectKey();
              }}
              className="mt-4 space-y-3"
            >
              <input
                type="password"
                value={quickKeyInput}
                onChange={(e) => setQuickKeyInput(e.target.value)}
                placeholder="Paste API key here (AIza..., sk-proj..., sk-ant..., etc.)"
                autoFocus
                className="w-full min-h-[44px] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)]/70 px-3.5 font-mono text-xs text-[#111318] focus:border-[var(--k-accent)] focus:bg-[var(--k-surface)] focus:outline-none dark:text-white"
              />

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setQuickKeyModalOpen(false)}
                  className="rounded-xl border border-[var(--k-border)] px-3.5 py-2 text-xs font-medium text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={quickKeyBusy || quickKeyInput.trim().length < 6}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
                  <span>{quickKeyBusy ? 'Connecting...' : 'Connect Key'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <EnsembleManagerModal
        isOpen={ensembleModalOpen}
        onClose={() => {
          setEnsembleModalOpen(false);
          setModalTabOverride(null);
        }}
        providers={providers}
        providersLoading={providersLoading}
        onRefreshProviders={() => void fetchProviders(true)}
        config={ensembleConfig}
        onChangeConfig={updateEnsemble}
        initialTab={modalInitialTab}
        onNavigateSecurity={() => {
          setEnsembleModalOpen(false);
          setModalTabOverride(null);
          onNavigate?.('security');
        }}
      />

      <BlackboardDrawer
        open={blackboardDrawerOpen}
        onClose={() => setBlackboardDrawerOpen(false)}
        blackboard={activeBlackboard}
        allBoards={blackboards}
        tools={osTools}
        onSelectBoard={(id) => setActiveBoardId(id)}
        onClearBoard={handleClearBlackboard}
        onRunTool={handleRunOsTool}
      />

      <AutonomousMissionsDrawer
        open={missionsDrawerOpen}
        onClose={() => setMissionsDrawerOpen(false)}
        missions={missions}
        reports={missionReports}
        unreadCount={missionUnreadCount}
        activePoolKeys={activePoolKeys}
        runningMissionId={runningMissionId}
        onCreateMission={handleCreateMission}
        onToggleEnabled={handleToggleMissionEnabled}
        onChangeCadence={handleChangeMissionCadence}
        onDeleteMission={handleDeleteMission}
        onRunMissionNow={handleRunMissionNow}
        onMarkRead={handleMarkMissionRead}
        onOpenBlackboardById={handleInspectMissionBlackboard}
      />
    </div>
  );
}
