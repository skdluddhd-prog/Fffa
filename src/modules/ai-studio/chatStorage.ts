import type {
  ChatMessage,
  ChatSession,
  DebateSeatConfig,
  EnsembleConfig,
  ExecutionMode,
  ThinkingPreset,
} from './types';

const SESSIONS_STORAGE_KEY = 'kestrel_ai_studio_sessions_v2';
const ENSEMBLE_STORAGE_KEY = 'kestrel_ai_studio_ensemble_v1';

const VALID_MODES = new Set<ExecutionMode>(['swarm', 'king', 'council', 'debate', 'single']);
const VALID_THINKING = new Set<ThinkingPreset>([
  'AUTO',
  'MINIMAL',
  'LOW',
  'MEDIUM',
  'HIGH',
  'XHIGH',
]);
const VALID_PARTICIPATION = new Set<DebateSeatConfig['participation']>([
  'active',
  'targeted',
  'watchdog',
  'judge',
]);

export function createEmptySession(
  slotId = 'gemini-default',
  model = 'gemini-4-hydrogen',
  mode: ExecutionMode = 'king',
): ChatSession {
  return {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'New Chat',
    mode,
    slotId,
    model,
    systemInstruction: '',
    thinkingLevel: 'AUTO',
    enableSearch: false,
    useMemory: true,
    verifyAccuracy: false,
    speedRace: false,
    enableTools: true,
    messages: [],
    updatedAt: new Date().toISOString(),
  };
}

function normalizeMessage(raw: unknown): ChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || !item.id.trim()) return null;
  if (item.role !== 'user' && item.role !== 'assistant') return null;
  // Support legacy 'content' field migration cleanly into 'text'
  const textValue =
    typeof item.text === 'string'
      ? item.text
      : typeof item.content === 'string'
        ? item.content
        : null;
  if (textValue === null) return null;

  const base = {...(item as Record<string, unknown>)};
  delete base.content;

  return {
    ...(base as unknown as ChatMessage),
    id: item.id,
    role: item.role,
    text: textValue,
    timestamp:
      typeof item.timestamp === 'string' && item.timestamp
        ? item.timestamp
        : new Date().toISOString(),
  };
}

function normalizeSession(raw: unknown): ChatSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || !item.id.trim()) return null;

  const rawMessages = Array.isArray(item.messages) ? item.messages : [];
  const messages = rawMessages
    .map(normalizeMessage)
    .filter((m): m is ChatMessage => m !== null);

  return {
    id: item.id,
    title: typeof item.title === 'string' && item.title.trim() ? item.title : 'Untitled Chat',
    mode: VALID_MODES.has(item.mode as ExecutionMode) ? (item.mode as ExecutionMode) : 'king',
    slotId:
      typeof item.slotId === 'string' && item.slotId.trim() ? item.slotId : 'gemini-default',
    model:
      typeof item.model === 'string' && item.model.trim() ? item.model : 'gemini-4-hydrogen',
    systemInstruction:
      typeof item.systemInstruction === 'string' ? item.systemInstruction : '',
    thinkingLevel: VALID_THINKING.has(item.thinkingLevel as ThinkingPreset)
      ? (item.thinkingLevel as ThinkingPreset)
      : 'AUTO',
    enableSearch: Boolean(item.enableSearch),
    useMemory: typeof item.useMemory === 'boolean' ? item.useMemory : true,
    verifyAccuracy: Boolean(item.verifyAccuracy),
    speedRace: Boolean(item.speedRace),
    enableTools: typeof item.enableTools === 'boolean' ? item.enableTools : true,
    messages,
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt
        ? item.updatedAt
        : new Date().toISOString(),
  };
}

export function loadChatSessions(): ChatSession[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [createEmptySession()];
  }
  try {
    const raw = window.localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [createEmptySession()];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [createEmptySession()];
    const normalized = parsed
      .map(normalizeSession)
      .filter((s): s is ChatSession => s !== null);
    return normalized.length > 0 ? normalized : [createEmptySession()];
  } catch {
    return [createEmptySession()];
  }
}

export function saveChatSessions(sessions: ChatSession[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    try {
      const compact = sessions.map((session) => ({
        ...session,
        messages: session.messages.map((m) => ({
          ...m,
          attachment: undefined,
        })),
      }));
      window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage quota overflow cleanly
    }
  }
}

export function createDefaultEnsembleConfig(): EnsembleConfig {
  return {
    kingTarget: {
      slotId: 'gemini-default',
      model: 'gemini-4-hydrogen',
      label: 'Google Gemini · Gemini 4 Hydrogen',
    },
    fallbackTargets: [
      {
        slotId: 'gemini-default',
        model: 'gemini-3.5-flash-lite',
        label: 'Google Gemini · Gemini 3.5 Flash Lite',
      },
    ],
    specialists: [
      {
        id: 'spec-coding',
        role: 'Coding & Architecture',
        slotId: 'gemini-default',
        model: 'gemini-4-hydrogen',
        providerName: 'Google Gemini',
        enabled: true,
      },
      {
        id: 'spec-fast',
        role: 'Fast Analysis & Summary',
        slotId: 'gemini-default',
        model: 'gemini-3.5-flash-lite',
        providerName: 'Google Gemini',
        enabled: true,
      },
    ],
    councilTargets: [
      {
        slotId: 'gemini-default',
        model: 'gemini-4-hydrogen',
        label: 'Google Gemini · Gemini 4 Hydrogen',
      },
      {
        slotId: 'gemini-default',
        model: 'gemini-3.5-flash-lite',
        label: 'Google Gemini · Gemini 3.5 Flash Lite',
      },
    ],
    synthesizeCouncilWithKing: true,
    debateConfig: {
      seats: [
        {
          seatId: 'seat-1',
          roleName: 'Lead Architect',
          slotId: 'gemini-default',
          model: 'gemini-4-hydrogen',
          participation: 'active',
          voicePersona: 'Deep & Authoritative',
          enabled: true,
        },
        {
          seatId: 'seat-2',
          roleName: "Strict Devil's Advocate",
          slotId: 'gemini-default',
          model: 'gemini-3.5-flash-lite',
          participation: 'targeted',
          voicePersona: 'Sharp & Skeptical',
          enabled: true,
        },
        {
          seatId: 'seat-3',
          roleName: 'Silent Watchdog & Security',
          slotId: 'gemini-default',
          model: 'gemini-3.5-flash-lite',
          participation: 'watchdog',
          voicePersona: 'Vigilant & Concise',
          enabled: true,
        },
        {
          seatId: 'seat-4',
          roleName: 'Consensus Judge',
          slotId: 'gemini-default',
          model: 'gemini-4-hydrogen',
          participation: 'judge',
          voicePersona: 'Calm & Decisive',
          enabled: true,
        },
      ],
      hardGlobalRules:
        '1. No extra cost without permission. 2. Zero tolerance for security vulnerabilities. 3. Maintain strict TypeScript strictness.',
      autoPerfectionEnabled: true,
      liveWatchdogEnabled: true,
      voiceReadoutEnabled: false,
    },
  };
}

function normalizeDebateSeat(raw: unknown): DebateSeatConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  if (typeof s.seatId !== 'string' || !s.seatId.trim()) return null;
  if (typeof s.slotId !== 'string' || !s.slotId.trim()) return null;
  if (typeof s.model !== 'string' || !s.model.trim()) return null;

  return {
    seatId: s.seatId,
    roleName: typeof s.roleName === 'string' && s.roleName.trim() ? s.roleName : 'Debate Seat',
    slotId: s.slotId,
    model: s.model,
    participation: VALID_PARTICIPATION.has(s.participation as DebateSeatConfig['participation'])
      ? (s.participation as DebateSeatConfig['participation'])
      : 'active',
    voicePersona:
      typeof s.voicePersona === 'string' && s.voicePersona.trim()
        ? s.voicePersona
        : 'Neutral & Clear',
    enabled: typeof s.enabled === 'boolean' ? s.enabled : true,
  };
}

export function loadEnsembleConfig(): EnsembleConfig {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createDefaultEnsembleConfig();
  }
  try {
    const raw = window.localStorage.getItem(ENSEMBLE_STORAGE_KEY);
    if (!raw) return createDefaultEnsembleConfig();
    const parsed = JSON.parse(raw) as Partial<EnsembleConfig>;
    if (!parsed || typeof parsed !== 'object') return createDefaultEnsembleConfig();
    const defaults = createDefaultEnsembleConfig();

    const parsedSeats = Array.isArray(parsed.debateConfig?.seats)
      ? parsed.debateConfig.seats
          .map(normalizeDebateSeat)
          .filter((s): s is DebateSeatConfig => s !== null)
      : [];

    return {
      kingTarget:
        parsed.kingTarget &&
        typeof parsed.kingTarget.slotId === 'string' &&
        typeof parsed.kingTarget.model === 'string'
          ? parsed.kingTarget
          : defaults.kingTarget,
      fallbackTargets: Array.isArray(parsed.fallbackTargets)
        ? parsed.fallbackTargets
        : defaults.fallbackTargets,
      specialists: Array.isArray(parsed.specialists)
        ? parsed.specialists
        : defaults.specialists,
      councilTargets: Array.isArray(parsed.councilTargets)
        ? parsed.councilTargets
        : defaults.councilTargets,
      synthesizeCouncilWithKing:
        typeof parsed.synthesizeCouncilWithKing === 'boolean'
          ? parsed.synthesizeCouncilWithKing
          : true,
      debateConfig: parsed.debateConfig
        ? {
            seats: parsedSeats.length > 0 ? parsedSeats : defaults.debateConfig.seats,
            hardGlobalRules:
              typeof parsed.debateConfig.hardGlobalRules === 'string'
                ? parsed.debateConfig.hardGlobalRules
                : defaults.debateConfig.hardGlobalRules,
            autoPerfectionEnabled:
              typeof parsed.debateConfig.autoPerfectionEnabled === 'boolean'
                ? parsed.debateConfig.autoPerfectionEnabled
                : defaults.debateConfig.autoPerfectionEnabled,
            liveWatchdogEnabled:
              typeof parsed.debateConfig.liveWatchdogEnabled === 'boolean'
                ? parsed.debateConfig.liveWatchdogEnabled
                : defaults.debateConfig.liveWatchdogEnabled,
            voiceReadoutEnabled:
              typeof parsed.debateConfig.voiceReadoutEnabled === 'boolean'
                ? parsed.debateConfig.voiceReadoutEnabled
                : defaults.debateConfig.voiceReadoutEnabled,
          }
        : defaults.debateConfig,
    };
  } catch {
    return createDefaultEnsembleConfig();
  }
}

export function saveEnsembleConfig(config: EnsembleConfig): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(ENSEMBLE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}
