import type {ScreenplayDraft, VoiceSessionArchive} from './types';

const SESSIONS_KEY = 'kestrel_voice_sessions_v1';
const SCREENPLAY_KEY = 'kestrel_voice_screenplay_v1';

export function getDefaultScreenplayDraft(): ScreenplayDraft {
  return {
    mode: 'dual',
    voiceName: 'Kore',
    style: 'Clear, natural studio narrator',
    singleText:
      'Kestrel control plane telemetry is nominal. Dual database failover and biometric passkey gates are standing by.',
    speakerAName: 'Alex',
    speakerAVoice: 'Puck',
    speakerAStyle: 'Energetic technical podcast host',
    speakerAText:
      'Welcome back to the Kestrel engineering desk. How does our multi-cloud failover keep writes alive if one Postgres node drops?',
    speakerBName: 'Sam',
    speakerBVoice: 'Kore',
    speakerBStyle: 'Calm principal systems engineer',
    speakerBText:
      '|mhm| Good question! Every credential and orchestrator write hits Neon first, then automatically fails over to Supabase if latency spikes.',
  };
}

export function loadVoiceSessions(): VoiceSessionArchive[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as VoiceSessionArchive[]).slice(0, 30) : [];
  } catch {
    return [];
  }
}

export function saveVoiceSessions(sessions: VoiceSessionArchive[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions.slice(0, 30)));
  } catch {
    // Ignore storage quota overflow cleanly
  }
}

export function loadScreenplayDraft(): ScreenplayDraft {
  if (typeof window === 'undefined' || !window.localStorage) {
    return getDefaultScreenplayDraft();
  }
  try {
    const raw = window.localStorage.getItem(SCREENPLAY_KEY);
    if (!raw) return getDefaultScreenplayDraft();
    const parsed = JSON.parse(raw) as Partial<ScreenplayDraft>;
    return {
      ...getDefaultScreenplayDraft(),
      ...parsed,
    };
  } catch {
    return getDefaultScreenplayDraft();
  }
}

export function saveScreenplayDraft(draft: ScreenplayDraft): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(SCREENPLAY_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota overflow cleanly
  }
}
