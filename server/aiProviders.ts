import {GoogleGenAI} from '@google/genai';

export type ProviderKind = 'gemini' | 'anthropic' | 'openai-compatible';

export interface ModelInfo {
  id: string;
  label: string;
  description: string;
  supportsThinking: boolean;
  supportsSearch: boolean;
  supportsImages: boolean;
  requiresPaidKey?: boolean;
}

export interface ProviderSlotInternal {
  slotId: string;
  label: string;
  provider: ProviderKind;
  providerName: string;
  envVar: string;
  apiKey: string;
  baseUrl?: string;
  isDefault: boolean;
  defaultModels: ModelInfo[];
}

export interface ProviderSlotPublic {
  slotId: string;
  label: string;
  provider: ProviderKind;
  providerName: string;
  envVar: string;
  isDefault: boolean;
  configured: boolean;
  verified: boolean;
  statusMessage: string;
  models: ModelInfo[];
}

const PAID_GEMINI_MODEL_IDS = new Set([
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-3-pro-image',
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-lite-image',
  'gemini-omni-1.2-flash',
  'genie-4',
  'lyria-3-clip-preview',
  'lyria-3-pro-preview',
]);

const GEMINI_DEFAULT_MODELS: ModelInfo[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    description: 'Balanced speed, coding, multimodal understanding, and reasoning',
    supportsThinking: true,
    supportsSearch: true,
    supportsImages: true,
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite',
    description: 'Ultra-low-latency text and lightweight multimodal responses',
    supportsThinking: true,
    supportsSearch: true,
    supportsImages: true,
  },
];

const OPENAI_DEFAULT_MODELS: ModelInfo[] = [
  {
    id: 'gpt-4o-mini',
    label: 'GPT-4o Mini',
    description: 'Fast everyday reasoning and multimodal chat',
    supportsThinking: false,
    supportsSearch: false,
    supportsImages: true,
  },
  {
    id: 'gpt-4o',
    label: 'GPT-4o',
    description: 'General-purpose flagship multimodal model',
    supportsThinking: false,
    supportsSearch: false,
    supportsImages: true,
  },
];

const ANTHROPIC_DEFAULT_MODELS: ModelInfo[] = [
  {
    id: 'claude-3-7-sonnet-latest',
    label: 'Claude 3.7 Sonnet',
    description: 'High-precision writing, coding, and structured reasoning',
    supportsThinking: false,
    supportsSearch: false,
    supportsImages: true,
  },
  {
    id: 'claude-3-5-haiku-latest',
    label: 'Claude 3.5 Haiku',
    description: 'Fast lightweight responses',
    supportsThinking: false,
    supportsSearch: false,
    supportsImages: true,
  },
];

const OPENAI_COMPAT_PRESETS: Array<{
  envPrefix: string;
  providerName: string;
  baseUrl: string;
  defaultModels: ModelInfo[];
}> = [
  {
    envPrefix: 'OPENAI_API_KEY',
    providerName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModels: OPENAI_DEFAULT_MODELS,
  },
  {
    envPrefix: 'GROQ_API_KEY',
    providerName: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModels: [
      {
        id: 'llama-3.3-70b-versatile',
        label: 'Llama 3.3 70B Versatile',
        description: 'Ultra-fast inference on Groq LPU',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'DEEPSEEK_API_KEY',
    providerName: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModels: [
      {
        id: 'deepseek-chat',
        label: 'DeepSeek Chat',
        description: 'General coding and reasoning model',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
      {
        id: 'deepseek-reasoner',
        label: 'DeepSeek Reasoner',
        description: 'Step-by-step deep reasoning model',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'OPENROUTER_API_KEY',
    providerName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModels: [
      {
        id: 'openrouter/auto',
        label: 'OpenRouter Auto',
        description: 'Automatic model routing across OpenRouter catalog',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: true,
      },
    ],
  },
  {
    envPrefix: 'MISTRAL_API_KEY',
    providerName: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModels: [
      {
        id: 'mistral-large-latest',
        label: 'Mistral Large',
        description: 'Flagship multilingual and coding model',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'XAI_API_KEY',
    providerName: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    defaultModels: [
      {
        id: 'grok-2-latest',
        label: 'Grok 2',
        description: 'Real-time reasoning and conversational model',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'TOGETHER_API_KEY',
    providerName: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    defaultModels: [
      {
        id: 'meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo',
        label: 'Llama 3.1 70B Turbo',
        description: 'High-throughput open-weights inference',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'PERPLEXITY_API_KEY',
    providerName: 'Perplexity',
    baseUrl: 'https://api.perplexity.ai',
    defaultModels: [
      {
        id: 'sonar',
        label: 'Sonar',
        description: 'Web-grounded fast research model',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
      {
        id: 'sonar-pro',
        label: 'Sonar Pro',
        description: 'Deep multi-step web research model',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'COHERE_API_KEY',
    providerName: 'Cohere',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    defaultModels: [
      {
        id: 'command-a-03-2025',
        label: 'Command A',
        description: 'Enterprise reasoning and tool-use model',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'CEREBRAS_API_KEY',
    providerName: 'Cerebras',
    baseUrl: 'https://api.cerebras.ai/v1',
    defaultModels: [
      {
        id: 'llama-3.3-70b',
        label: 'Llama 3.3 70B (Cerebras)',
        description: 'Wafer-scale ultra-fast inference',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'FIREWORKS_API_KEY',
    providerName: 'Fireworks AI',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultModels: [
      {
        id: 'accounts/fireworks/models/deepseek-v3',
        label: 'DeepSeek V3 (Fireworks)',
        description: 'High-speed serverless open model inference',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'HUGGINGFACE_API_KEY',
    providerName: 'Hugging Face',
    baseUrl: 'https://router.huggingface.co/v1',
    defaultModels: [
      {
        id: 'Qwen/Qwen2.5-72B-Instruct',
        label: 'Qwen 2.5 72B Instruct',
        description: 'Open-weights reasoning via HF Router',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'NVIDIA_API_KEY',
    providerName: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModels: [
      {
        id: 'meta/llama-3.3-70b-instruct',
        label: 'Llama 3.3 70B (NIM)',
        description: 'NVIDIA hosted inference microservice',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'DASHSCOPE_API_KEY',
    providerName: 'Qwen (DashScope)',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    defaultModels: [
      {
        id: 'qwen-plus',
        label: 'Qwen Plus',
        description: 'Alibaba Qwen flagship multilingual model',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
  {
    envPrefix: 'SAMBANOVA_API_KEY',
    providerName: 'SambaNova',
    baseUrl: 'https://api.sambanova.ai/v1',
    defaultModels: [
      {
        id: 'Meta-Llama-3.3-70B-Instruct',
        label: 'Llama 3.3 70B (SambaNova)',
        description: 'High-throughput SambaNova RDU inference',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: false,
      },
    ],
  },
];

export function isRealSecret(val: string | undefined): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (trimmed === 'MY_GEMINI_API_KEY' || trimmed === 'MY_API_KEY') return false;
  return true;
}

function isPrivateOrBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower === '169.254.169.254' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\.\d+\.\d+\.\d+$/.test(lower)) return true;
  if (/^192\.168\.\d+\.\d+$/.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(lower)) return true;
  if (/^169\.254\.\d+\.\d+$/.test(lower)) return true;
  return false;
}

export function validateSafeBaseUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return null;
    }
    if (isPrivateOrBlockedHostname(parsed.hostname)) {
      return null;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function collectConfiguredSlots(): ProviderSlotInternal[] {
  const slots: ProviderSlotInternal[] = [];

  // 1. Default Gemini Key
  const defaultGemini = process.env.GEMINI_API_KEY;
  slots.push({
    slotId: 'gemini-default',
    label: 'Default Gemini Workspace Key',
    provider: 'gemini',
    providerName: 'Google Gemini',
    envVar: 'GEMINI_API_KEY',
    apiKey: isRealSecret(defaultGemini) ? defaultGemini.trim() : '',
    isDefault: true,
    defaultModels: GEMINI_DEFAULT_MODELS,
  });

  // 2. Unlimited Extra Gemini Keys (GEMINI_API_KEY_2, GEMINI_API_KEY_WORK, etc.)
  const extraGeminiVars = Object.keys(process.env)
    .filter((k) => /^GEMINI_API_KEY_[A-Z0-9_]+$/.test(k))
    .sort();

  extraGeminiVars.forEach((envKey, index) => {
    const val = process.env[envKey];
    if (isRealSecret(val)) {
      slots.push({
        slotId: `gemini-extra-${index + 1}`,
        label: `Google Gemini (${envKey})`,
        provider: 'gemini',
        providerName: 'Google Gemini',
        envVar: envKey,
        apiKey: val.trim(),
        isDefault: false,
        defaultModels: GEMINI_DEFAULT_MODELS,
      });
    }
  });

  // 3. Anthropic (ANTHROPIC_API_KEY and optional ANTHROPIC_API_KEY_*)
  const anthropicVars = Object.keys(process.env)
    .filter((k) => k === 'ANTHROPIC_API_KEY' || /^ANTHROPIC_API_KEY_[A-Z0-9_]+$/.test(k))
    .sort();
  anthropicVars.forEach((envKey, idx) => {
    const val = process.env[envKey];
    if (isRealSecret(val)) {
      slots.push({
        slotId: idx === 0 ? 'anthropic-default' : `anthropic-extra-${idx}`,
        label: idx === 0 ? 'Anthropic Claude' : `Anthropic (${envKey})`,
        provider: 'anthropic',
        providerName: 'Anthropic Claude',
        envVar: envKey,
        apiKey: val.trim(),
        isDefault: false,
        defaultModels: ANTHROPIC_DEFAULT_MODELS,
      });
    }
  });

  // 4. All OpenAI-Compatible Presets (plus numbered suffixes like OPENAI_API_KEY_2)
  for (const preset of OPENAI_COMPAT_PRESETS) {
    const matchingVars = Object.keys(process.env)
      .filter((k) => k === preset.envPrefix || k.startsWith(`${preset.envPrefix}_`))
      .sort();

    matchingVars.forEach((envKey, idx) => {
      const val = process.env[envKey];
      if (isRealSecret(val)) {
        const slug = preset.envPrefix.toLowerCase().replace(/_api_key$/, '');
        slots.push({
          slotId: idx === 0 ? `${slug}-default` : `${slug}-extra-${idx}`,
          label: idx === 0 ? preset.providerName : `${preset.providerName} (${envKey})`,
          provider: 'openai-compatible',
          providerName: preset.providerName,
          envVar: envKey,
          apiKey: val.trim(),
          baseUrl: preset.baseUrl,
          isDefault: false,
          defaultModels: preset.defaultModels,
        });
      }
    });
  }

  // 5. Unlimited Custom OpenAI-Compatible Providers: CUSTOM_AI_<ID>_BASE_URL + CUSTOM_AI_<ID>_API_KEY
  const customPrefixes = new Set<string>();
  for (const key of Object.keys(process.env)) {
    const match = key.match(/^(CUSTOM_AI_[A-Z0-9]+)_API_KEY$/);
    if (match) {
      customPrefixes.add(match[1]);
    }
  }
  Array.from(customPrefixes)
    .sort()
    .forEach((prefix) => {
      const rawKey = process.env[`${prefix}_API_KEY`];
      const rawUrl = process.env[`${prefix}_BASE_URL`];
      const customName = process.env[`${prefix}_NAME`]?.trim() || prefix.replace(/_/g, ' ');
      if (isRealSecret(rawKey) && rawUrl) {
        const safeUrl = validateSafeBaseUrl(rawUrl);
        if (safeUrl) {
          slots.push({
            slotId: prefix.toLowerCase(),
            label: customName,
            provider: 'openai-compatible',
            providerName: customName,
            envVar: `${prefix}_API_KEY`,
            apiKey: rawKey.trim(),
            baseUrl: safeUrl,
            isDefault: false,
            defaultModels: [],
          });
        }
      }
    });

  return slots;
}

export function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function formatProviderError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('400')) {
    return 'API key rejected (400). Check Settings > Secrets.';
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return 'Permission denied (403). Check key permissions in Settings > Secrets.';
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return 'Quota exceeded (429).';
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return 'Requested model was not found or is unavailable for this key.';
  }
  return raw || 'Provider connection failed.';
}

function mergeModels(discovered: ModelInfo[], defaults: ModelInfo[]): ModelInfo[] {
  const byId = new Map<string, ModelInfo>();
  for (const m of defaults) {
    byId.set(m.id, m);
  }
  for (const m of discovered) {
    if (!byId.has(m.id)) {
      byId.set(m.id, m);
    }
  }
  return Array.from(byId.values());
}

export async function verifySlot(slot: ProviderSlotInternal): Promise<ProviderSlotPublic> {
  if (!slot.apiKey) {
    return {
      slotId: slot.slotId,
      label: slot.label,
      provider: slot.provider,
      providerName: slot.providerName,
      envVar: slot.envVar,
      isDefault: slot.isDefault,
      configured: false,
      verified: false,
      statusMessage: `Not configured. Set ${slot.envVar} in Settings > Secrets.`,
      models: slot.defaultModels,
    };
  }

  if (slot.provider === 'gemini') {
    try {
      const ai = createGeminiClient(slot.apiKey);
      const pager = await ai.models.list({config: {pageSize: 50}});
      const discovered: ModelInfo[] = [];

      for await (const model of pager) {
        const rawName = model.name?.replace(/^models\//, '') ?? '';
        if (!rawName) continue;
        // Skip embedding/aqa/legacy unsupported deprecated names
        if (
          rawName.includes('embedding') ||
          rawName.includes('aqa') ||
          rawName.startsWith('gemini-1.') ||
          rawName.startsWith('gemini-2.0') ||
          rawName === 'gemini-pro'
        ) {
          continue;
        }
        const actions = model.supportedActions ?? [];
        if (actions.length > 0 && !actions.includes('generateContent')) {
          continue;
        }

        discovered.push({
          id: rawName,
          label: model.displayName || rawName,
          description: model.description || 'Discovered from Google Gemini API',
          supportsThinking: rawName.includes('gemini-3') || rawName.includes('gemini-4'),
          supportsSearch: rawName.includes('gemini-3') || rawName.includes('gemini-4'),
          supportsImages: true,
          requiresPaidKey: PAID_GEMINI_MODEL_IDS.has(rawName),
        });
      }

      return {
        slotId: slot.slotId,
        label: slot.label,
        provider: slot.provider,
        providerName: slot.providerName,
        envVar: slot.envVar,
        isDefault: slot.isDefault,
        configured: true,
        verified: true,
        statusMessage: 'Verified and ready',
        models: mergeModels(discovered, slot.defaultModels),
      };
    } catch (error) {
      return {
        slotId: slot.slotId,
        label: slot.label,
        provider: slot.provider,
        providerName: slot.providerName,
        envVar: slot.envVar,
        isDefault: slot.isDefault,
        configured: true,
        verified: false,
        statusMessage: formatProviderError(error),
        models: slot.defaultModels,
      };
    }
  }

  if (slot.provider === 'anthropic') {
    try {
      const resp = await fetch('https://api.anthropic.com/v1/models', {
        headers: {
          'x-api-key': slot.apiKey,
          'anthropic-version': '2023-06-01',
        },
      });
      if (!resp.ok) {
        return {
          slotId: slot.slotId,
          label: slot.label,
          provider: slot.provider,
          providerName: slot.providerName,
          envVar: slot.envVar,
          isDefault: slot.isDefault,
          configured: true,
          verified: false,
          statusMessage: `Verification failed (${resp.status}). Check Settings > Secrets.`,
          models: slot.defaultModels,
        };
      }
      const payload = (await resp.json()) as {
        data?: Array<{id: string; display_name?: string}>;
      };
      const discovered: ModelInfo[] = (payload.data ?? []).slice(0, 40).map((m) => ({
        id: m.id,
        label: m.display_name || m.id,
        description: 'Discovered from Anthropic API',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: true,
      }));
      return {
        slotId: slot.slotId,
        label: slot.label,
        provider: slot.provider,
        providerName: slot.providerName,
        envVar: slot.envVar,
        isDefault: slot.isDefault,
        configured: true,
        verified: true,
        statusMessage: 'Verified and ready',
        models: mergeModels(discovered, slot.defaultModels),
      };
    } catch {
      return {
        slotId: slot.slotId,
        label: slot.label,
        provider: slot.provider,
        providerName: slot.providerName,
        envVar: slot.envVar,
        isDefault: slot.isDefault,
        configured: true,
        verified: false,
        statusMessage: 'Network error verifying Anthropic key.',
        models: slot.defaultModels,
      };
    }
  }

  // OpenAI-compatible provider (OpenAI, Groq, DeepSeek, OpenRouter, Mistral, xAI, Together, Perplexity, Custom)
  const baseUrl = slot.baseUrl ?? 'https://api.openai.com/v1';
  try {
    const resp = await fetch(`${baseUrl}/models`, {
      headers: {Authorization: `Bearer ${slot.apiKey}`},
    });
    if (!resp.ok) {
      // Some providers (e.g., Perplexity) don't expose GET /models even with a valid key
      if (resp.status === 404 && slot.defaultModels.length > 0) {
        return {
          slotId: slot.slotId,
          label: slot.label,
          provider: slot.provider,
          providerName: slot.providerName,
          envVar: slot.envVar,
          isDefault: slot.isDefault,
          configured: true,
          verified: true,
          statusMessage: 'Configured with default catalog',
          models: slot.defaultModels,
        };
      }
      return {
        slotId: slot.slotId,
        label: slot.label,
        provider: slot.provider,
        providerName: slot.providerName,
        envVar: slot.envVar,
        isDefault: slot.isDefault,
        configured: true,
        verified: false,
        statusMessage: `${slot.providerName} verification failed (${resp.status}). Check Settings > Secrets.`,
        models: slot.defaultModels,
      };
    }

    const payload = (await resp.json()) as {
      data?: Array<{id: string; name?: string}>;
    };
    const discovered: ModelInfo[] = (payload.data ?? [])
      .filter((m) => {
        const lower = m.id.toLowerCase();
        return (
          !lower.includes('embedding') &&
          !lower.includes('whisper') &&
          !lower.includes('tts') &&
          !lower.includes('dall-e') &&
          !lower.includes('moderation')
        );
      })
      .slice(0, 60)
      .map((m) => ({
        id: m.id,
        label: m.name || m.id,
        description: `Discovered from ${slot.providerName}`,
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: true,
      }));

    return {
      slotId: slot.slotId,
      label: slot.label,
      provider: slot.provider,
      providerName: slot.providerName,
      envVar: slot.envVar,
      isDefault: slot.isDefault,
      configured: true,
      verified: true,
      statusMessage: 'Verified and ready',
      models: mergeModels(discovered, slot.defaultModels),
    };
  } catch {
    return {
      slotId: slot.slotId,
      label: slot.label,
      provider: slot.provider,
      providerName: slot.providerName,
      envVar: slot.envVar,
      isDefault: slot.isDefault,
      configured: true,
      verified: false,
      statusMessage: `Network error verifying ${slot.providerName}.`,
      models: slot.defaultModels,
    };
  }
}
