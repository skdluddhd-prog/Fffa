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
} from 'lucide-react';
import type {AppModuleProps} from '@/src/core/types';
import {useAuth} from '@/src/core/authContext';
import type {
  AiProviderSlot,
  ChatAttachment,
  ChatMessage,
  ChatSession,
  CouncilResultItem,
  DebateTurnItem,
  EnsembleConfig,
  ExecutionMode,
  FailoverEvent,
  GroundingSource,
  SpecialistTraceItem,
  ThinkingPreset,
} from './types';
import {
  createEmptySession,
  loadChatSessions,
  loadEnsembleConfig,
  saveChatSessions,
  saveEnsembleConfig,
} from './chatStorage';
import {MessageRenderer} from './MessageRenderer';
import {EnsembleManagerModal} from './EnsembleManagerModal';

const STARTER_PROMPTS: Array<{title: string; prompt: string; mode: ExecutionMode}> = [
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
  {
    title: 'Direct Fast Reasoning',
    prompt:
      'Explain clean API proxy patterns in Express + TypeScript with concrete validation examples.',
    mode: 'single',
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
  const {authenticated, lockedByPasskey, token, getAuthHeaders} = useAuth();
  const [providers, setProviders] = useState<AiProviderSlot[]>([]);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [providersError, setProvidersError] = useState<string | null>(null);

  const [ensembleConfig, setEnsembleConfig] = useState<EnsembleConfig>(() =>
    loadEnsembleConfig(),
  );
  const [ensembleModalOpen, setEnsembleModalOpen] = useState(false);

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

  const fetchProviders = async (forceRefresh = false) => {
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
  }, [authenticated, token]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({behavior: 'smooth'});
  }, [activeSession.messages.length, isStreaming]);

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
      mode === 'king'
        ? '/api/ai/orchestrate'
        : mode === 'council'
          ? '/api/ai/council'
          : mode === 'debate'
            ? '/api/ai/debate'
            : '/api/ai/chat';

    const requestBody =
      mode === 'king'
        ? {
            kingTarget: ensembleConfig.kingTarget,
            fallbackTargets: ensembleConfig.fallbackTargets,
            specialists: ensembleConfig.specialists.filter((s) => s.enabled),
            systemInstruction: targetSession.systemInstruction,
            thinkingLevel: targetSession.thinkingLevel,
            enableSearch: targetSession.enableSearch,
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
                messages: serializedMessages,
              }
            : {
                slotId: targetSession.slotId,
                model: targetSession.model,
                systemInstruction: targetSession.systemInstruction,
                thinkingLevel: targetSession.thinkingLevel,
                enableSearch: targetSession.enableSearch,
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
              failovers?: FailoverEvent[];
              result?: CouncilResultItem;
              turn?: DebateTurnItem;
            };

            if (payload.type === 'delta' && payload.text) {
              bufferedVerdictText += payload.text;
              updateAssistantMessage(targetSessionId, assistantMessageId, (m) => ({
                ...m,
                text: m.text + payload.text,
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

    const userMsg: ChatMessage = {
      id: `msg-u-${Date.now()}`,
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
      attachment: attachment ?? undefined,
    };

    const assistantLabel =
      targetMode === 'king'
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
        targetSession.mode === 'king'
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
    activeSession.model === 'gemini-3.1-flash-lite'
      ? [
          {value: 'MINIMAL', label: 'Minimal'},
          {value: 'LOW', label: 'Low'},
        ]
      : [
          {value: 'LOW', label: 'Low'},
          {value: 'MEDIUM', label: 'Medium'},
          {value: 'HIGH', label: 'High'},
          {value: 'XHIGH', label: 'Max'},
        ];

  const isGeminiSearchAvailable =
    activeSession.mode === 'king'
      ? ensembleConfig.kingTarget.slotId.startsWith('gemini')
      : activeSession.mode === 'debate'
        ? enabledDebateSeats.some((s) => s.slotId.startsWith('gemini')) ||
          ensembleConfig.kingTarget.slotId.startsWith('gemini')
        : activeSlot?.provider === 'gemini';

  const modalInitialTab =
    activeSession.mode === 'debate'
      ? 'debate'
      : activeSession.mode === 'council'
        ? 'council'
        : 'king';

  return (
    <div className="flex h-[calc(100dvh-9.25rem)] min-h-[480px] flex-col overflow-hidden rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] shadow-xs lg:h-[calc(100vh-8.5rem)] lg:min-h-[600px]">
      {/* Studio Top Toolbar */}
      <div className="flex flex-col gap-2.5 border-b border-[var(--k-border)] p-3 md:px-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center justify-between gap-2 lg:order-2 lg:shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowHistory((prev) => !prev)}
              aria-pressed={showHistory}
              style={showHistory ? {backgroundColor: 'var(--k-accent)', borderColor: 'var(--k-accent)'} : undefined}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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
              onClick={() => setEnsembleModalOpen(true)}
              className="inline-flex min-h-[40px] max-w-[165px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 py-1.5 text-xs font-medium text-[#111318] transition-colors dark:text-white sm:max-w-[220px] shrink-0"
            >
              {(
                activeSession.mode === 'king'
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
                {activeSession.mode === 'king'
                  ? `${ensembleConfig.kingTarget.label || ensembleConfig.kingTarget.model}`
                  : activeSession.mode === 'council'
                    ? `${ensembleConfig.councilTargets.length} AIs`
                    : activeSession.mode === 'debate'
                      ? `${enabledDebateSeats.length} Seats`
                      : `${activeModelInfo?.label ?? activeSession.model}`}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {speechSupported && speakingMessageId && (
              <button
                type="button"
                onClick={stopSpeech}
                aria-label="Stop voice playback"
                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] px-2.5 py-1.5 text-xs font-medium text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5] whitespace-nowrap shrink-0"
              >
                <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Stop</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleNewChat}
              aria-label="New chat"
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-1.5 text-xs font-medium text-[#111318] transition-colors hover:bg-[var(--k-surface-muted)] dark:text-white whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">New Chat</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSettings((prev) => !prev)}
              aria-pressed={showSettings}
              aria-label="Models and configuration"
              style={showSettings ? {backgroundColor: 'var(--k-accent)', borderColor: 'var(--k-accent)'} : undefined}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showSettings
                  ? 'text-white'
                  : 'border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#474D59] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Models &amp; Config</span>
            </button>
          </div>
        </div>

        {/* Execution Mode Segmented Switcher */}
        <div
          role="group"
          aria-label="Execution mode"
          className="grid w-full grid-cols-4 items-center gap-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-1 lg:order-1 lg:inline-flex lg:w-auto"
        >
          {(
            [
              {id: 'king', label: 'King Mode', shortLabel: 'King', icon: Crown},
              {id: 'council', label: 'Multi-AI', shortLabel: 'Council', icon: Users},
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
                onClick={() => updateActiveSession({mode: modeOpt.id})}
                style={isSelected ? {backgroundColor: 'var(--k-accent)'} : undefined}
                className={`inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isSelected
                    ? 'text-white shadow-xs'
                    : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">{modeOpt.label}</span>
                <span className="sm:hidden">{modeOpt.shortLabel}</span>
              </button>
            );
          })}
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
              <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-start py-1 sm:justify-center sm:py-6">
                <p className="text-[11px] font-medium text-[var(--k-accent)] dark:text-[#60A5FA] sm:text-xs">
                  Universal Multi-AI Ensemble · {verifiedCount} Verified Provider
                  {verifiedCount === 1 ? '' : 's'}
                </p>
                <h2
                  className="mt-1.5 font-display text-xl font-semibold tracking-tight text-[#111318] dark:text-white sm:mt-2 sm:text-2xl md:text-3xl"
                  style={{textWrap: 'balance'}}
                >
                  Run one model, broadcast to all AIs, debate across seats, or let your King orchestrate.
                </h2>
                <p className="mt-2 max-w-2xl text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF] sm:mt-2.5 sm:text-sm">
                  Your designated <strong className="font-semibold text-[#111318] dark:text-white">King AI</strong>{' '}
                  routes sub-tasks to specialist roles, runs structured multi-round adversarial
                  debates with Watchdog rule audits, and switches automatically to your failover
                  chain on quota limits.
                </p>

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
                  const debateOpen = expandedDebates[msg.id] ?? false;
                  const liveSeatsForMsg = liveDebateSeats[msg.id] ?? [];

                  return (
                    <div
                      key={msg.id}
                      className={`rounded-xl border p-4 md:p-5 ${
                        isUser
                          ? 'border-[#E4E7EC] bg-[#F6F7F9] dark:border-[#232938] dark:bg-[#161A23]'
                          : msg.isError
                            ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/30 dark:text-[#FCA5A5]'
                            : 'border-[#E4E7EC] bg-white dark:border-[#1E2330] dark:bg-[#0E1117]'
                      }`}
                    >
                      {/* Message Header */}
                      <div className="mb-2.5 flex items-center justify-between gap-4">
                        <div className="flex min-w-0 items-center gap-2 text-xs">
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
                        <div className="mb-3 overflow-hidden rounded-lg border border-[#E4E7EC] dark:border-[#232938]">
                          <img
                            src={`data:${msg.attachment.mimeType};base64,${msg.attachment.data}`}
                            alt={msg.attachment.name}
                            className="max-h-64 w-auto object-contain"
                          />
                        </div>
                      )}

                      {msg.attachment && msg.attachment.kind === 'text' && (
                        <div className="mb-3 rounded-lg border border-[#E4E7EC] bg-white px-3 py-2 font-mono text-xs text-[#474D59] dark:border-[#232938] dark:bg-[#11141B] dark:text-[#B4BCC8]">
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

                      {/* King Status & Specialist Delegations */}
                      {!isUser &&
                        (msg.kingStatusMessage ||
                          (msg.specialistTraces && msg.specialistTraces.length > 0)) && (
                          <div className="mb-4 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3 dark:border-[#232938] dark:bg-[#161A23]">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2 font-medium text-[#111318] dark:text-white">
                                <Crown
                                  className="h-3.5 w-3.5 text-[#1E40AF] dark:text-[#60A5FA]"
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
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E40AF] dark:text-[#60A5FA]"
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
                              <div className="mt-3 space-y-2 border-t border-[#E4E7EC] pt-3 dark:border-[#232938]">
                                {msg.specialistTraces.map((tr, tIdx) => (
                                  <div
                                    key={`${tr.slotId}-${tIdx}`}
                                    className="rounded-md border border-[#E4E7EC] bg-white p-3 text-xs dark:border-[#232938] dark:bg-[#0E1117]"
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
                          <div className="mb-4 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3.5 dark:border-[#232938] dark:bg-[#161A23]">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex min-w-0 items-center gap-2 font-medium text-[#111318] dark:text-white">
                                <Scale
                                  className="h-3.5 w-3.5 shrink-0 text-[#1E40AF] dark:text-[#60A5FA]"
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
                              <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 border-t border-[#E4E7EC] pt-2.5 text-[11px] text-[#525866] dark:border-[#232938] dark:text-[#9CA3AF]">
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
                              <div className="mt-3 divide-y divide-[#E4E7EC] border-t border-[#E4E7EC] pt-1 dark:divide-[#232938] dark:border-[#232938]">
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
                              className="rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3.5 dark:border-[#232938] dark:bg-[#161A23]"
                            >
                              <div className="mb-2 flex items-center justify-between gap-2 border-b border-[#E4E7EC] pb-2 text-xs dark:border-[#232938]">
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

                      {/* Main / Synthesized Output */}
                      {msg.text ? (
                        <>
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
                          {msg.debateStatusMessage ||
                            msg.kingStatusMessage ||
                            'Generating response...'}
                        </p>
                      ) : null}

                      {/* Grounded Search Citations */}
                      {msg.sources && msg.sources.length > 0 && (
                        <div className="mt-4 border-t border-[#E4E7EC] pt-3 dark:border-[#232938]">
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
                                className="inline-flex max-w-xs items-center gap-1 rounded-md border border-[#E4E7EC] bg-[#FAFBFD] px-2.5 py-1 text-[11px] text-[#1E40AF] hover:border-[#1E40AF] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#60A5FA]"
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

              <div className="flex flex-col gap-2 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-2.5 focus-within:border-[var(--k-accent)] sm:flex-row sm:items-end">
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
                    activeSession.mode === 'king'
                      ? 'Give a goal to your King AI orchestrator...'
                      : activeSession.mode === 'council'
                        ? `Send prompt to ${ensembleConfig.councilTargets.length} AIs simultaneously...`
                        : activeSession.mode === 'debate'
                          ? `Present a proposal or dilemma for the ${enabledDebateSeats.length}-seat AI debate...`
                          : 'Ask anything, paste code, or attach an image/file...'
                  }
                  className="order-1 max-h-40 min-h-[48px] w-full resize-none bg-transparent px-1.5 py-1.5 text-base text-[#111318] placeholder:text-[#8A94A6] focus:outline-none dark:text-white sm:order-2 sm:min-h-[42px] sm:flex-1 sm:px-0 sm:py-2 sm:text-sm"
                />

                <div className="order-2 flex items-center justify-between gap-2 sm:contents">
                  <div className="flex items-center gap-1 sm:order-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      aria-label="Attach image or code/text file"
                      title="Attach image or code/text file"
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[#525866] transition-colors hover:bg-[var(--k-surface-muted)] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white"
                    >
                      <Paperclip className="h-4 w-4" />
                    </button>

                    {isGeminiSearchAvailable && (
                      <button
                        type="button"
                        onClick={() =>
                          updateActiveSession({enableSearch: !activeSession.enableSearch})
                        }
                        aria-pressed={activeSession.enableSearch}
                        title="Toggle Google Search Grounding"
                        className={`inline-flex h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          activeSession.enableSearch
                            ? 'border-[var(--k-accent)] bg-[var(--k-accent-soft)] text-[var(--k-accent)] dark:text-[#93C5FD]'
                            : 'border-transparent text-[#525866] hover:bg-[var(--k-surface-muted)] dark:text-[#9CA3AF]'
                        }`}
                      >
                        <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Search</span>
                      </button>
                    )}
                  </div>

                  <div className="sm:order-3">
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
                  onClick={() => setEnsembleModalOpen(true)}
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
            </div>

            <div className="mt-5 flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
                Providers &amp; Models
              </h3>
              <button
                type="button"
                onClick={() => void fetchProviders(true)}
                disabled={providersLoading}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#1E40AF] hover:bg-[#1E40AF]/10 disabled:opacity-50 dark:text-[#60A5FA]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${providersLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Verify</span>
              </button>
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
                className="w-full rounded-lg border border-[#D5DBE5] bg-white py-1.5 pr-2.5 pl-8 text-xs text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#11141B] dark:text-white"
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
                    Unlock with Passkey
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
                    className={`rounded-lg border p-3 transition-colors ${
                      isSlotSelected
                        ? 'border-[#111318] bg-white dark:border-[#60A5FA] dark:bg-[#161A23]'
                        : 'border-[#E4E7EC] bg-white/70 dark:border-[#232938] dark:bg-[#11141B]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[#111318] dark:text-white">
                          {slot.providerName}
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
                            <span>Check Secret</span>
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
                                  thinkingLevel:
                                    model.id === 'gemini-3.1-flash-lite'
                                      ? 'MINIMAL'
                                      : 'HIGH',
                                })
                              }
                              className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors ${
                                isModelActive
                                  ? 'border-[#1E40AF] bg-[#1E40AF] font-medium text-white'
                                  : 'border-[#E4E7EC] bg-[#F6F7F9] text-[#111318] hover:border-[#B6C0D0] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-[#E5E7EB]'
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
              <div className="mt-4 border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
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
                    className="min-w-0 flex-1 rounded-lg border border-[#D5DBE5] bg-white px-2.5 py-1.5 font-mono text-xs text-[#111318] placeholder:text-[#8A94A6] dark:border-[#232938] dark:bg-[#11141B] dark:text-white"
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
                    className="rounded-lg bg-[#111318] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-40 dark:bg-[#1E40AF]"
                  >
                    Set
                  </button>
                </div>
              </div>
            )}

            {/* Thinking Depth Control */}
            {activeModelInfo?.supportsThinking && (
              <div className="mt-5 border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
                <span className="block text-xs font-semibold text-[#111318] dark:text-white">
                  Reasoning Depth
                </span>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {availableThinkingOptions.map((opt) => {
                    const isSelected = activeSession.thinkingLevel === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => updateActiveSession({thinkingLevel: opt.value})}
                        className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          isSelected
                            ? 'border-[#111318] bg-[#111318] text-white dark:border-[#1E40AF] dark:bg-[#1E40AF]'
                            : 'border-[#E4E7EC] bg-white text-[#474D59] hover:text-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#B4BCC8]'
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
            <div className="mt-5 border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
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
                className="mt-2 w-full rounded-lg border border-[#D5DBE5] bg-white p-2.5 text-xs leading-relaxed text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-offset-0 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#11141B] dark:text-white"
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

      <EnsembleManagerModal
        isOpen={ensembleModalOpen}
        onClose={() => setEnsembleModalOpen(false)}
        providers={providers}
        providersLoading={providersLoading}
        onRefreshProviders={() => void fetchProviders(true)}
        config={ensembleConfig}
        onChangeConfig={updateEnsemble}
        initialTab={modalInitialTab}
      />
    </div>
  );
}
