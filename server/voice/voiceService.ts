import {GoogleGenAI} from '@google/genai';
import {
  collectConfiguredSlots,
  createGeminiClient,
  formatProviderError,
} from '../aiProviders.ts';

export interface VoicePresetInfo {
  id: string;
  displayName: string;
  gender: string;
  accent: string;
  description: string;
}

export const CURATED_VOICES: VoicePresetInfo[] = [
  {
    id: 'Zephyr',
    displayName: 'Zephyr',
    gender: 'Neutral / Bright',
    accent: 'en-US',
    description: 'Clear, responsive conversational co-pilot voice',
  },
  {
    id: 'Kore',
    displayName: 'Kore',
    gender: 'Female',
    accent: 'en-US',
    description: 'Warm, articulate studio host and reader voice',
  },
  {
    id: 'Puck',
    displayName: 'Puck',
    gender: 'Male',
    accent: 'en-US',
    description: 'Energetic, crisp technical presenter voice',
  },
  {
    id: 'Charon',
    displayName: 'Charon',
    gender: 'Male',
    accent: 'en-US',
    description: 'Deep, grounded analytical narrator voice',
  },
  {
    id: 'Fenrir',
    displayName: 'Fenrir',
    gender: 'Male',
    accent: 'en-US',
    description: 'Confident, decisive executive briefing voice',
  },
];

// Cached v1beta clients keyed by API key (TTS & Live API require v1beta on @google/genai 3.x)
const v1BetaClientCache = new Map<string, GoogleGenAI>();

export function getActiveGeminiApiKey(): string | null {
  const slot = collectConfiguredSlots().find(
    (s) => s.provider === 'gemini' && s.apiKey.length > 0,
  );
  return slot ? slot.apiKey : null;
}

export function getV1BetaGeminiClient(apiKey: string): GoogleGenAI {
  let cached = v1BetaClientCache.get(apiKey);
  if (!cached) {
    cached = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    v1BetaClientCache.set(apiKey, cached);
  }
  return cached;
}

export async function listAvailableVoices(): Promise<{
  configured: boolean;
  source: 'live-api' | 'catalog';
  voices: VoicePresetInfo[];
}> {
  const apiKey = getActiveGeminiApiKey();
  if (!apiKey) {
    return {
      configured: false,
      source: 'catalog',
      voices: CURATED_VOICES,
    };
  }

  try {
    const liveAi = getV1BetaGeminiClient(apiKey);
    const res = await liveAi.voices.list({
      type: ['prebuilt'],
      page_size: 100,
    });
    const list = (res.voices ?? [])
      .filter((v) => typeof v.id === 'string' && v.id.length > 0)
      .slice(0, 60)
      .map((v) => ({
        id: v.id as string,
        displayName: (v.display_name as string) || (v.id as string),
        gender: (v.gender as string) || 'Unspecified',
        accent: (v.accent as string) || (v.language_code as string) || 'Multi',
        description: (v.description as string) || 'Gemini prebuilt voice',
      }));
    return {
      configured: true,
      source: 'live-api',
      voices: list.length > 0 ? list : CURATED_VOICES,
    };
  } catch {
    return {
      configured: true,
      source: 'catalog',
      voices: CURATED_VOICES,
    };
  }
}

export async function generateSpeechWav(params: {
  mode: 'single' | 'dual';
  text: string;
  voiceName?: string;
  style?: string;
  speakerAName?: string;
  speakerAVoice?: string;
  speakerAText?: string;
  speakerAStyle?: string;
  speakerBName?: string;
  speakerBVoice?: string;
  speakerBText?: string;
  speakerBStyle?: string;
}): Promise<{audioBase64: string; mimeType: string; model: string}> {
  const apiKey = getActiveGeminiApiKey();
  if (!apiKey) {
    throw new Error('No active Gemini API key configured. Add a Gemini key in AI Key Vault.');
  }
  const ttsAi = getV1BetaGeminiClient(apiKey);

  if (params.mode === 'dual') {
    const speakerA = (params.speakerAName || 'Alex').trim().slice(0, 32);
    const speakerB = (params.speakerBName || 'Sam').trim().slice(0, 32);
    const textA = (params.speakerAText || '').trim().slice(0, 3000);
    const textB = (params.speakerBText || '').trim().slice(0, 3000);
    if (!textA || !textB) {
      throw new Error('Both Speaker A and Speaker B lines are required for dual-speaker audio.');
    }

    const response = await ttsAi.models.generateContent({
      model: 'gemini-3.8-flash-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `${speakerA}: ${textA}`,
              speechMetadata: {
                speaker: speakerA,
                style: (params.speakerAStyle || 'Articulate studio host').slice(0, 120),
              },
            } as never,
            {
              text: `${speakerB}: ${textB}`,
              speechMetadata: {
                speaker: speakerB,
                style: (params.speakerBStyle || 'Thoughtful engineering co-host').slice(0, 120),
              },
            } as never,
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          multiSpeakerVoiceConfig: {
            speakerVoiceConfigs: [
              {
                speaker: speakerA,
                voiceConfig: {
                  prebuiltVoiceConfig: {voiceName: params.speakerAVoice || 'Puck'},
                },
              },
              {
                speaker: speakerB,
                voiceConfig: {
                  prebuiltVoiceConfig: {voiceName: params.speakerBVoice || 'Kore'},
                },
              },
            ],
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      throw new Error('TTS model returned no audio output.');
    }
    return {
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
      model: 'gemini-3.8-flash-tts',
    };
  }

  const cleanText = params.text.trim().slice(0, 4500);
  if (!cleanText) {
    throw new Error('Speech text is required.');
  }

  const response = await ttsAi.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: cleanText,
            speechMetadata: {
              style: (params.style || 'Clear, natural studio narrator').slice(0, 120),
            },
          } as never,
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: params.voiceName || 'Kore',
          },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('TTS model returned no audio output.');
  }
  return {
    audioBase64: base64Audio,
    mimeType: 'audio/wav',
    model: 'gemini-3.8-flash-lite-tts',
  };
}

export async function transcribeAudioClip(params: {
  mimeType: string;
  base64Data: string;
  prompt?: string;
}): Promise<{transcript: string; model: string}> {
  const apiKey = getActiveGeminiApiKey();
  if (!apiKey) {
    throw new Error('No active Gemini API key configured. Add a Gemini key in AI Key Vault.');
  }
  const cleanMime = params.mimeType.trim().toLowerCase();
  if (!cleanMime.startsWith('audio/')) {
    throw new Error('Only audio/* MIME types are accepted for transcription.');
  }
  if (!params.base64Data.trim()) {
    throw new Error('Audio data is empty.');
  }

  const ai = createGeminiClient(apiKey);
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: params.base64Data.trim(),
            },
          },
          {
            text:
              params.prompt?.trim() ||
              'Transcribe this audio accurately with clear punctuation, speaker separation if distinct, and a 2-sentence executive takeaway at the end.',
          },
        ],
      },
    });

    const text = (response.text ?? '').trim();
    if (!text) {
      throw new Error('Transcription model returned empty text.');
    }
    return {
      transcript: text,
      model: 'gemini-3.5-transcribe',
    };
  } catch (err) {
    throw new Error(formatProviderError(err));
  }
}
