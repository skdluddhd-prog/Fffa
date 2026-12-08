export type VoiceStudioTab = 'assistant' | 'translate' | 'transcribe' | 'tts-studio';

export interface VoicePreset {
  id: string;
  displayName: string;
  gender: string;
  accent: string;
  description: string;
}

export interface VoiceTranscriptTurn {
  id: string;
  speaker: 'user' | 'assistant' | 'tool';
  text: string;
  timestamp: string;
}

export interface VoiceSessionArchive {
  id: string;
  title: string;
  mode: VoiceStudioTab;
  voiceName: string;
  targetLanguage?: string;
  turns: VoiceTranscriptTurn[];
  createdAt: string;
}

export interface VoiceSnapshotSummary {
  key: string;
  sizeBytes: number;
  lastModified: string;
  mode: string;
}

export interface ScreenplayDraft {
  mode: 'single' | 'dual';
  voiceName: string;
  style: string;
  singleText: string;
  speakerAName: string;
  speakerAVoice: string;
  speakerAStyle: string;
  speakerAText: string;
  speakerBName: string;
  speakerBVoice: string;
  speakerBStyle: string;
  speakerBText: string;
}
