import type {ChatSession, EnsembleConfig, ExecutionMode} from './types';

const SESSIONS_STORAGE_KEY = 'kestrel_ai_studio_sessions_v2';
const ENSEMBLE_STORAGE_KEY = 'kestrel_ai_studio_ensemble_v1';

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
    thinkingLevel: 'HIGH',
    enableSearch: false,
    messages: [],
    updatedAt: new Date().toISOString(),
  };
}

export function loadChatSessions(): ChatSession[] {
  try {
    const raw = window.localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [createEmptySession()];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
    return [createEmptySession()];
  } catch {
    return [createEmptySession()];
  }
}

export function saveChatSessions(sessions: ChatSession[]): void {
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
        model: 'gemini-3.1-flash-lite',
        label: 'Google Gemini · Gemini 3.1 Flash Lite',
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
        model: 'gemini-3.1-flash-lite',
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
        model: 'gemini-3.1-flash-lite',
        label: 'Google Gemini · Gemini 3.1 Flash Lite',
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
          roleName: 'Strict Devil\'s Advocate',
          slotId: 'gemini-default',
          model: 'gemini-3.1-flash-lite',
          participation: 'targeted',
          voicePersona: 'Sharp & Skeptical',
          enabled: true,
        },
        {
          seatId: 'seat-3',
          roleName: 'Silent Watchdog & Security',
          slotId: 'gemini-default',
          model: 'gemini-3.1-flash-lite',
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
      hardGlobalRules: '1. No extra cost without permission. 2. Zero tolerance for security vulnerabilities. 3. Maintain strict TypeScript strictness.',
      autoPerfectionEnabled: true,
      liveWatchdogEnabled: true,
      voiceReadoutEnabled: false,
    },
  };
}

export function loadEnsembleConfig(): EnsembleConfig {
  try {
    const raw = window.localStorage.getItem(ENSEMBLE_STORAGE_KEY);
    if (!raw) return createDefaultEnsembleConfig();
    const parsed = JSON.parse(raw) as Partial<EnsembleConfig>;
    const defaults = createDefaultEnsembleConfig();
    return {
      kingTarget: parsed.kingTarget ?? defaults.kingTarget,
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
            seats: Array.isArray(parsed.debateConfig.seats)
              ? parsed.debateConfig.seats
              : defaults.debateConfig.seats,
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
  try {
    window.localStorage.setItem(ENSEMBLE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}
