import {GoogleGenAI} from '@google/genai';
import {getDecryptedVaultEntriesSync} from './db/evolveStore.ts';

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

export interface ProviderPresetDefinition {
  presetId: string;
  provider: ProviderKind;
  providerName: string;
  baseUrl: string | null;
  keyPlaceholder: string;
  notes: string;
  defaultModels: ModelInfo[];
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
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    description: 'Frontier reasoning with deep iterative thinking (XHIGH)',
    supportsThinking: true,
    supportsSearch: true,
    supportsImages: true,
    requiresPaidKey: true,
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    description: 'Ultra-fast production coding and agentic synthesis',
    supportsThinking: true,
    supportsSearch: true,
    supportsImages: true,
    requiresPaidKey: true,
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    description: 'Ultra-low-latency text and lightweight multimodal responses',
    supportsThinking: true,
    supportsSearch: true,
    supportsImages: true,
  },
];

const OPENAI_DEFAULT_MODELS: ModelInfo[] = [
  {
    id: 'gpt-4.1',
    label: 'GPT-4.1',
    description: 'Flagship reasoning and advanced instruction following',
    supportsThinking: true,
    supportsSearch: false,
    supportsImages: true,
  },
  {
    id: 'o4-mini',
    label: 'o4-mini',
    description: 'Ultra-fast mathematical and logical reasoning model',
    supportsThinking: true,
    supportsSearch: false,
    supportsImages: true,
  },
  {
    id: 'gpt-4.1-mini',
    label: 'GPT-4.1 Mini',
    description: 'Fast, cost-efficient multimodal everyday reasoning',
    supportsThinking: false,
    supportsSearch: false,
    supportsImages: true,
  },
  {
    id: 'o3',
    label: 'o3',
    description: 'Deep frontier research reasoning',
    supportsThinking: true,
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
    id: 'claude-sonnet-4-20250514',
    label: 'Claude Sonnet 4',
    description: 'Next-generation deep thinking and architectural coding',
    supportsThinking: true,
    supportsSearch: false,
    supportsImages: true,
  },
  {
    id: 'claude-3-7-sonnet-latest',
    label: 'Claude 3.7 Sonnet',
    description: 'Hybrid reasoning with dynamic thinking budget',
    supportsThinking: true,
    supportsSearch: false,
    supportsImages: true,
  },
  {
    id: 'claude-3-5-haiku-latest',
    label: 'Claude 3.5 Haiku',
    description: 'Sub-second lightweight responses',
    supportsThinking: false,
    supportsSearch: false,
    supportsImages: true,
  },
];

const OPENAI_COMPAT_PRESETS: Array<{
  presetId: string;
  envPrefix: string;
  providerName: string;
  baseUrl: string;
  keyPlaceholder: string;
  notes: string;
  defaultModels: ModelInfo[];
}> = [
  {
    presetId: 'openai',
    envPrefix: 'OPENAI_API_KEY',
    providerName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyPlaceholder: 'sk-proj-...',
    notes: 'Official OpenAI API (GPT-4o, o1, o3)',
    defaultModels: OPENAI_DEFAULT_MODELS,
  },
  {
    presetId: 'groq',
    envPrefix: 'GROQ_API_KEY',
    providerName: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyPlaceholder: 'gsk_...',
    notes: 'Ultra-fast Groq LPU inference',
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
    presetId: 'deepseek',
    envPrefix: 'DEEPSEEK_API_KEY',
    providerName: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    keyPlaceholder: 'sk-...',
    notes: 'DeepSeek Chat & Reasoner',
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
    presetId: 'openrouter',
    envPrefix: 'OPENROUTER_API_KEY',
    providerName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyPlaceholder: 'sk-or-v1-...',
    notes: 'Unified gateway for 100+ AI models',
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
    presetId: 'mistral',
    envPrefix: 'MISTRAL_API_KEY',
    providerName: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/v1',
    keyPlaceholder: 'mistral key...',
    notes: 'Mistral Large & Codestral',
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
    presetId: 'xai',
    envPrefix: 'XAI_API_KEY',
    providerName: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    keyPlaceholder: 'xai-...',
    notes: 'xAI Grok reasoning & chat API',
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
    presetId: 'together',
    envPrefix: 'TOGETHER_API_KEY',
    providerName: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    keyPlaceholder: 'together key...',
    notes: 'Open-weights Llama, Qwen & DeepSeek hosting',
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
    presetId: 'perplexity',
    envPrefix: 'PERPLEXITY_API_KEY',
    providerName: 'Perplexity',
    baseUrl: 'https://api.perplexity.ai',
    keyPlaceholder: 'pplx-...',
    notes: 'Web-grounded Sonar search models',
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
    presetId: 'cohere',
    envPrefix: 'COHERE_API_KEY',
    providerName: 'Cohere',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    keyPlaceholder: 'cohere key...',
    notes: 'Cohere Command A compatibility API',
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
    presetId: 'cerebras',
    envPrefix: 'CEREBRAS_API_KEY',
    providerName: 'Cerebras',
    baseUrl: 'https://api.cerebras.ai/v1',
    keyPlaceholder: 'csk-...',
    notes: 'Wafer-scale high-speed inference',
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
    presetId: 'fireworks',
    envPrefix: 'FIREWORKS_API_KEY',
    providerName: 'Fireworks AI',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    keyPlaceholder: 'fw_...',
    notes: 'Serverless fast open-model API',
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
    presetId: 'huggingface',
    envPrefix: 'HUGGINGFACE_API_KEY',
    providerName: 'Hugging Face',
    baseUrl: 'https://router.huggingface.co/v1',
    keyPlaceholder: 'hf_...',
    notes: 'Hugging Face Inference Router',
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
    presetId: 'nvidia',
    envPrefix: 'NVIDIA_API_KEY',
    providerName: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    keyPlaceholder: 'nvapi-...',
    notes: 'NVIDIA Build NIM catalog',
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
    presetId: 'dashscope',
    envPrefix: 'DASHSCOPE_API_KEY',
    providerName: 'Qwen (DashScope)',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    keyPlaceholder: 'sk-...',
    notes: 'Alibaba Qwen compatible API',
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
    presetId: 'sambanova',
    envPrefix: 'SAMBANOVA_API_KEY',
    providerName: 'SambaNova',
    baseUrl: 'https://api.sambanova.ai/v1',
    keyPlaceholder: 'sambanova key...',
    notes: 'SambaNova RDU Cloud inference',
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

export const PROVIDER_PRESETS: ProviderPresetDefinition[] = [
  {
    presetId: 'gemini',
    provider: 'gemini',
    providerName: 'Google Gemini',
    baseUrl: null,
    keyPlaceholder: 'AIza...',
    notes: 'Google AI Studio / Gemini API key with native Search & Vision',
    defaultModels: GEMINI_DEFAULT_MODELS,
  },
  {
    presetId: 'anthropic',
    provider: 'anthropic',
    providerName: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    keyPlaceholder: 'sk-ant-...',
    notes: 'Anthropic Messages API (Claude 3.7 Sonnet / 3.5 Haiku)',
    defaultModels: ANTHROPIC_DEFAULT_MODELS,
  },
  ...OPENAI_COMPAT_PRESETS.map((p) => ({
    presetId: p.presetId,
    provider: 'openai-compatible' as const,
    providerName: p.providerName,
    baseUrl: p.baseUrl,
    keyPlaceholder: p.keyPlaceholder,
    notes: p.notes,
    defaultModels: p.defaultModels,
  })),
  {
    presetId: 'custom',
    provider: 'openai-compatible',
    providerName: 'Custom OpenAI-Compatible AI',
    baseUrl: null,
    keyPlaceholder: 'Bearer API key...',
    notes: 'Any HTTPS OpenAI-compatible provider, LiteLLM gateway, vLLM, or custom cloud endpoint',
    defaultModels: [
      {
        id: 'default',
        label: 'Default Remote Model',
        description: 'Auto-discovered or custom-entered model ID',
        supportsThinking: false,
        supportsSearch: false,
        supportsImages: true,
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

  // 6. Unlimited In-App Encrypted AI Provider Vault Keys
  const vaultEntries = getDecryptedVaultEntriesSync();
  for (const {record, apiKey} of vaultEntries) {
    if (!isRealSecret(apiKey)) continue;
    const preset = PROVIDER_PRESETS.find((p) => p.presetId === record.presetId);
    const rawUrl = record.baseUrl || preset?.baseUrl || '';
    const resolvedBaseUrl = rawUrl ? validateSafeBaseUrl(rawUrl) : null;
    if (record.provider === 'openai-compatible' && !resolvedBaseUrl) {
      continue;
    }

    slots.push({
      slotId: record.id,
      label: record.label,
      provider: record.provider,
      providerName: record.providerName,
      envVar: `Vault · ${record.maskedKey}`,
      apiKey: apiKey.trim(),
      baseUrl: resolvedBaseUrl ?? undefined,
      isDefault: false,
      defaultModels:
        record.defaultModels.length > 0
          ? record.defaultModels
          : preset?.defaultModels ?? [],
    });
  }

  return slots;
}

export function createGeminiClient(apiKey: string, baseUrl?: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      ...(baseUrl ? {baseUrl} : {}),
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function formatProviderError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('400')) {
    return 'API key rejected (400). Check your key in AI Key Vault.';
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return 'Permission denied (403). Check key permissions in AI Key Vault.';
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
      statusMessage: 'Not configured. Add an API key in AI Key Vault.',
      models: slot.defaultModels,
    };
  }

  if (slot.provider === 'gemini') {
    try {
      const ai = createGeminiClient(slot.apiKey, slot.baseUrl);
      const pager = await ai.models.list({config: {pageSize: 50}});
      const discovered: ModelInfo[] = [];

      for await (const model of pager) {
        const rawName = model.name?.replace(/^models\//, '') ?? '';
        if (!rawName) continue;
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
    const anthropicBase = slot.baseUrl || 'https://api.anthropic.com/v1';
    try {
      const resp = await fetch(`${anthropicBase}/models`, {
        headers: {
          'x-api-key': slot.apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) {
        if ((resp.status === 404 || resp.status === 405) && slot.defaultModels.length > 0) {
          return {
            slotId: slot.slotId,
            label: slot.label,
            provider: slot.provider,
            providerName: slot.providerName,
            envVar: slot.envVar,
            isDefault: slot.isDefault,
            configured: true,
            verified: true,
            statusMessage: 'Configured with custom/default catalog',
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
          statusMessage: `Verification failed (${resp.status}). Check key in AI Key Vault.`,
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
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) {
      if ((resp.status === 404 || resp.status === 405) && slot.defaultModels.length > 0) {
        return {
          slotId: slot.slotId,
          label: slot.label,
          provider: slot.provider,
          providerName: slot.providerName,
          envVar: slot.envVar,
          isDefault: slot.isDefault,
          configured: true,
          verified: true,
          statusMessage: 'Configured with custom/default catalog',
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
        statusMessage: `${slot.providerName} verification failed (${resp.status}). Check key or Base URL.`,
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

export function inferModelSupportsThinking(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return (
    lower.includes('gemini-4') ||
    lower.includes('gemini-3.5') ||
    lower.includes('gemini-3.1') ||
    lower.includes('claude-3-7') ||
    lower.includes('claude-sonnet-4') ||
    lower.includes('claude-4') ||
    lower.includes('r1') ||
    lower.includes('reasoner') ||
    lower.includes('o1') ||
    lower.includes('o3') ||
    lower.includes('o4') ||
    lower.includes('grok-3') ||
    lower.includes('gpt-4.1') ||
    lower.includes('deepseek-r1')
  );
}

export interface KeyDetectionResult {
  presetId: string;
  provider: ProviderKind;
  providerName: string;
  baseUrl: string | null;
  defaultModels: ModelInfo[];
  detectedBy: string;
  requiresBaseUrl: boolean;
}

export function detectProviderFromKeyPattern(
  rawApiKey: string,
  explicitBaseUrl?: string | null,
): KeyDetectionResult {
  const key = rawApiKey.trim();
  const url = explicitBaseUrl?.trim() || null;

  if (url) {
    try {
      const host = new URL(url).hostname;
      return {
        presetId: 'custom',
        provider: 'openai-compatible',
        providerName: host,
        baseUrl: url,
        defaultModels: [
          {
            id: 'custom-model',
            label: `Custom Model (${host})`,
            description: `Auto-configured from ${host}`,
            supportsThinking: false,
            supportsSearch: false,
            supportsImages: true,
          },
        ],
        detectedBy: `Custom URL (${host})`,
        requiresBaseUrl: false,
      };
    } catch {
      // Keep going
    }
  }

  if (/^AIza/i.test(key)) {
    return {
      presetId: 'gemini',
      provider: 'gemini',
      providerName: 'Google Gemini',
      baseUrl: null,
      defaultModels: GEMINI_DEFAULT_MODELS,
      detectedBy: 'Prefix pattern: AIza…',
      requiresBaseUrl: false,
    };
  }

  if (/^sk-ant-/i.test(key)) {
    return {
      presetId: 'anthropic',
      provider: 'anthropic',
      providerName: 'Anthropic',
      baseUrl: null,
      defaultModels: ANTHROPIC_DEFAULT_MODELS,
      detectedBy: 'Prefix pattern: sk-ant-…',
      requiresBaseUrl: false,
    };
  }

  if (/^sk-or-v1-/i.test(key)) {
    return {
      presetId: 'openrouter',
      provider: 'openai-compatible',
      providerName: 'OpenRouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      defaultModels: [
        {
          id: 'google/gemini-2.5-flash',
          label: 'Gemini 2.5 Flash (OpenRouter)',
          description: 'Auto-routed via OpenRouter',
          supportsThinking: true,
          supportsSearch: false,
          supportsImages: true,
        },
        {
          id: 'anthropic/claude-3.7-sonnet',
          label: 'Claude 3.7 Sonnet (OpenRouter)',
          description: 'Auto-routed via OpenRouter',
          supportsThinking: true,
          supportsSearch: false,
          supportsImages: true,
        },
      ],
      detectedBy: 'Prefix pattern: sk-or-v1-…',
      requiresBaseUrl: false,
    };
  }

  if (/^gsk_/i.test(key)) {
    return {
      presetId: 'groq',
      provider: 'openai-compatible',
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
        {
          id: 'deepseek-r1-distill-llama-70b',
          label: 'DeepSeek R1 Distill Llama 70B',
          description: 'High-speed reasoning model on Groq',
          supportsThinking: true,
          supportsSearch: false,
          supportsImages: false,
        },
      ],
      detectedBy: 'Prefix pattern: gsk_…',
      requiresBaseUrl: false,
    };
  }

  if (/^xai-/i.test(key)) {
    return {
      presetId: 'xai',
      provider: 'openai-compatible',
      providerName: 'xAI (Grok)',
      baseUrl: 'https://api.x.ai/v1',
      defaultModels: [
        {
          id: 'grok-3-mini',
          label: 'Grok 3 Mini',
          description: 'Fast lightweight reasoning',
          supportsThinking: true,
          supportsSearch: false,
          supportsImages: true,
        },
        {
          id: 'grok-3',
          label: 'Grok 3',
          description: 'Frontier model with reasoning capabilities',
          supportsThinking: true,
          supportsSearch: false,
          supportsImages: true,
        },
      ],
      detectedBy: 'Prefix pattern: xai-…',
      requiresBaseUrl: false,
    };
  }

  if (/^pplx-/i.test(key)) {
    return {
      presetId: 'perplexity',
      provider: 'openai-compatible',
      providerName: 'Perplexity',
      baseUrl: 'https://api.perplexity.ai',
      defaultModels: [
        {
          id: 'sonar-pro',
          label: 'Sonar Pro',
          description: 'Live web-grounded research',
          supportsThinking: true,
          supportsSearch: true,
          supportsImages: false,
        },
      ],
      detectedBy: 'Prefix pattern: pplx-…',
      requiresBaseUrl: false,
    };
  }

  if (/^csk-/i.test(key)) {
    return {
      presetId: 'cerebras',
      provider: 'openai-compatible',
      providerName: 'Cerebras',
      baseUrl: 'https://api.cerebras.ai/v1',
      defaultModels: [
        {
          id: 'llama3.3-70b',
          label: 'Llama 3.3 70B (Cerebras)',
          description: 'Wafer-scale high-speed inference',
          supportsThinking: false,
          supportsSearch: false,
          supportsImages: false,
        },
      ],
      detectedBy: 'Prefix pattern: csk-…',
      requiresBaseUrl: false,
    };
  }

  if (/^fw_/i.test(key)) {
    return {
      presetId: 'fireworks',
      provider: 'openai-compatible',
      providerName: 'Fireworks AI',
      baseUrl: 'https://api.fireworks.ai/inference/v1',
      defaultModels: [
        {
          id: 'accounts/fireworks/models/deepseek-r1',
          label: 'DeepSeek R1 (Fireworks)',
          description: 'Serverless reasoning model',
          supportsThinking: true,
          supportsSearch: false,
          supportsImages: false,
        },
      ],
      detectedBy: 'Prefix pattern: fw_…',
      requiresBaseUrl: false,
    };
  }

  if (/^hf_/i.test(key)) {
    return {
      presetId: 'huggingface',
      provider: 'openai-compatible',
      providerName: 'Hugging Face',
      baseUrl: 'https://api-inference.huggingface.co/v1',
      defaultModels: [
        {
          id: 'meta-llama/Llama-3.3-70B-Instruct',
          label: 'Llama 3.3 70B (HF)',
          description: 'Hugging Face Router model',
          supportsThinking: false,
          supportsSearch: false,
          supportsImages: false,
        },
      ],
      detectedBy: 'Prefix pattern: hf_…',
      requiresBaseUrl: false,
    };
  }

  if (/^nvapi-/i.test(key)) {
    return {
      presetId: 'nvidia',
      provider: 'openai-compatible',
      providerName: 'NVIDIA NIM',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      defaultModels: [
        {
          id: 'meta/llama-3.3-70b-instruct',
          label: 'Llama 3.3 70B (NIM)',
          description: 'NVIDIA NIM microservice',
          supportsThinking: false,
          supportsSearch: false,
          supportsImages: false,
        },
      ],
      detectedBy: 'Prefix pattern: nvapi-…',
      requiresBaseUrl: false,
    };
  }

  if (/^sk-(?:proj|svcacct|admin|None)-/i.test(key)) {
    return {
      presetId: 'openai',
      provider: 'openai-compatible',
      providerName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      defaultModels: OPENAI_DEFAULT_MODELS,
      detectedBy: 'Prefix pattern: sk-proj-…',
      requiresBaseUrl: false,
    };
  }

  // Fallback for sk-... or unknown token
  return {
    presetId: 'openai',
    provider: 'openai-compatible',
    providerName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModels: OPENAI_DEFAULT_MODELS,
    detectedBy: 'Default OpenAI-compatible candidate',
    requiresBaseUrl: false,
  };
}

export async function resolveAndProbeApiKey(params: {
  apiKey: string;
  presetId?: string;
  providerKind?: ProviderKind;
  providerName?: string;
  baseUrl?: string;
}): Promise<KeyDetectionResult & {verification?: ProviderSlotPublic}> {
  const rawKey = params.apiKey.trim();
  const explicitPreset = params.presetId && params.presetId !== 'auto'
    ? PROVIDER_PRESETS.find((p) => p.presetId === params.presetId)
    : undefined;

  let baseResult: KeyDetectionResult;
  if (explicitPreset) {
    baseResult = {
      presetId: explicitPreset.presetId,
      provider: params.providerKind ?? explicitPreset.provider,
      providerName: params.providerName || explicitPreset.providerName,
      baseUrl: params.baseUrl || explicitPreset.baseUrl,
      defaultModels: explicitPreset.defaultModels,
      detectedBy: `Explicit preset: ${explicitPreset.providerName}`,
      requiresBaseUrl: !explicitPreset.baseUrl && explicitPreset.provider === 'openai-compatible',
    };
  } else {
    baseResult = detectProviderFromKeyPattern(rawKey, params.baseUrl);
    if (params.providerKind) baseResult.provider = params.providerKind;
    if (params.providerName) baseResult.providerName = params.providerName;
  }

  // Probe candidates if ambiguous sk-... key
  if (
    !explicitPreset &&
    !params.baseUrl &&
    rawKey.startsWith('sk-') &&
    !rawKey.startsWith('sk-ant-') &&
    !rawKey.startsWith('sk-or-v1-')
  ) {
    const candidates = [
      {presetId: 'openai', baseUrl: 'https://api.openai.com/v1', name: 'OpenAI', models: OPENAI_DEFAULT_MODELS},
      {
        presetId: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        name: 'DeepSeek',
        models: [
          {id: 'deepseek-chat', label: 'DeepSeek Chat', description: 'DeepSeek-V3 flagship', supportsThinking: false, supportsSearch: false, supportsImages: false},
          {id: 'deepseek-reasoner', label: 'DeepSeek Reasoner (R1)', description: 'DeepSeek R1 reasoning', supportsThinking: true, supportsSearch: false, supportsImages: false},
        ],
      },
      {
        presetId: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        name: 'OpenRouter',
        models: baseResult.defaultModels,
      },
    ];

    const probeSlot = async (c: typeof candidates[number]) => {
      const slot: ProviderSlotInternal = {
        slotId: `probe-${c.presetId}`,
        label: c.name,
        provider: 'openai-compatible',
        providerName: c.name,
        envVar: 'PROBE',
        apiKey: rawKey,
        baseUrl: c.baseUrl,
        isDefault: false,
        defaultModels: c.models,
      };
      const v = await verifySlot(slot);
      return {candidate: c, verification: v};
    };

    const results = await Promise.allSettled(candidates.map((c) => probeSlot(c)));
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value.verification.verified) {
        return {
          presetId: r.value.candidate.presetId,
          provider: 'openai-compatible',
          providerName: r.value.candidate.name,
          baseUrl: r.value.candidate.baseUrl,
          defaultModels: r.value.verification.models.length > 0 ? r.value.verification.models : r.value.candidate.models,
          detectedBy: `Live probed: ${r.value.candidate.name} API confirmed`,
          verification: r.value.verification,
          requiresBaseUrl: false,
        };
      }
    }
  }

  // Single probe for determined provider
  const slotToVerify: ProviderSlotInternal = {
    slotId: `probe-${baseResult.presetId}`,
    label: baseResult.providerName,
    provider: baseResult.provider,
    providerName: baseResult.providerName,
    envVar: 'PROBE',
    apiKey: rawKey,
    baseUrl: baseResult.baseUrl ?? undefined,
    isDefault: false,
    defaultModels: baseResult.defaultModels,
  };

  const verification = await verifySlot(slotToVerify);
  return {
    ...baseResult,
    verification,
  };
}
