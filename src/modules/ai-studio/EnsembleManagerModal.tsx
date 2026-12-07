import {useEffect, useRef, useState, type ChangeEvent} from 'react';
import {
  X,
  Crown,
  ShieldAlert,
  Users,
  CheckCircle2,
  AlertCircle,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  Search,
  Download,
  Upload,
  Scale,
  RotateCcw,
} from 'lucide-react';
import type {
  AiProviderSlot,
  DebateConfig,
  DebateParticipationType,
  DebateSeatConfig,
  EnsembleConfig,
  ModelTarget,
  SpecialistAssignment,
} from './types';
import {createDefaultEnsembleConfig} from './chatStorage';

export type EnsembleManagerTab = 'king' | 'specialists' | 'council' | 'debate' | 'providers';

interface EnsembleManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  providers: AiProviderSlot[];
  providersLoading: boolean;
  onRefreshProviders: () => void;
  config: EnsembleConfig;
  onChangeConfig: (next: EnsembleConfig) => void;
  initialTab?: EnsembleManagerTab;
}

const SECRET_GUIDE = [
  {env: 'GEMINI_API_KEY', desc: 'Default Google Gemini Workspace Key'},
  {env: 'GEMINI_API_KEY_2..N', desc: 'Unlimited extra Google Gemini keys'},
  {env: 'OPENAI_API_KEY', desc: 'OpenAI (GPT-4o, o1, o3, etc.)'},
  {env: 'ANTHROPIC_API_KEY', desc: 'Anthropic Claude models'},
  {env: 'GROQ_API_KEY', desc: 'Groq ultra-fast Llama / Mixtral'},
  {env: 'DEEPSEEK_API_KEY', desc: 'DeepSeek Chat & Reasoner'},
  {env: 'OPENROUTER_API_KEY', desc: 'OpenRouter (100+ multi-vendor models)'},
  {env: 'MISTRAL_API_KEY', desc: 'Mistral AI models'},
  {env: 'XAI_API_KEY', desc: 'xAI Grok models'},
  {env: 'TOGETHER_API_KEY', desc: 'Together AI open models'},
  {env: 'PERPLEXITY_API_KEY', desc: 'Perplexity Sonar web models'},
  {env: 'COHERE_API_KEY', desc: 'Cohere Command A models'},
  {env: 'CEREBRAS_API_KEY', desc: 'Cerebras ultra-fast inference'},
  {env: 'FIREWORKS_API_KEY', desc: 'Fireworks AI serverless models'},
  {env: 'HUGGINGFACE_API_KEY', desc: 'Hugging Face Router models'},
  {env: 'NVIDIA_API_KEY', desc: 'NVIDIA NIM microservices'},
  {env: 'DASHSCOPE_API_KEY', desc: 'Alibaba Qwen (DashScope)'},
  {env: 'SAMBANOVA_API_KEY', desc: 'SambaNova Cloud inference'},
  {env: 'CUSTOM_AI_1_NAME / _BASE_URL / _API_KEY', desc: 'Any custom OpenAI-compatible AI'},
];

const PARTICIPATION_LABELS: Record<DebateParticipationType, string> = {
  active: 'Active Debater (Proposes & Refines)',
  targeted: 'Challenger / Devil\'s Advocate',
  watchdog: 'Watchdog (Rules & Security Audit)',
  judge: 'Consensus Judge (Final Verdict)',
};

const VOICE_PERSONA_OPTIONS = [
  'Deep & Authoritative',
  'Sharp & Skeptical',
  'Vigilant & Concise',
  'Calm & Decisive',
  'Analytical & Measured',
];

export function EnsembleManagerModal({
  isOpen,
  onClose,
  providers,
  providersLoading,
  onRefreshProviders,
  config,
  onChangeConfig,
  initialTab,
}: EnsembleManagerModalProps) {
  const [activeTab, setActiveTab] = useState<EnsembleManagerTab>(initialTab ?? 'king');
  const [newRoleName, setNewRoleName] = useState('');
  const [newSeatRole, setNewSeatRole] = useState('');
  const [newSeatParticipation, setNewSeatParticipation] =
    useState<DebateParticipationType>('active');
  const [customModelDrafts, setCustomModelDrafts] = useState<Record<string, string>>({});
  const [modelSearch, setModelSearch] = useState('');
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen && initialTab) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const verifiedSlots = providers.filter((p) => p.configured && p.verified);
  const allTargets: Array<ModelTarget & {providerName: string; verified: boolean}> = [];
  for (const slot of providers) {
    if (!slot.configured) continue;
    for (const model of slot.models) {
      allTargets.push({
        slotId: slot.slotId,
        model: model.id,
        label: `${slot.providerName} · ${model.label}`,
        providerName: slot.providerName,
        verified: slot.verified,
      });
    }
  }

  const targetKey = (t: ModelTarget) => `${t.slotId}::${t.model}`;

  const handleSetKing = (target: ModelTarget) => {
    onChangeConfig({
      ...config,
      kingTarget: target,
    });
  };

  const handleToggleFallback = (target: ModelTarget) => {
    const exists = config.fallbackTargets.some((t) => targetKey(t) === targetKey(target));
    const next = exists
      ? config.fallbackTargets.filter((t) => targetKey(t) !== targetKey(target))
      : [...config.fallbackTargets, target];
    onChangeConfig({...config, fallbackTargets: next});
  };

  const handleMoveFallback = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= config.fallbackTargets.length) return;
    const next = [...config.fallbackTargets];
    const [moved] = next.splice(index, 1);
    next.splice(nextIndex, 0, moved);
    onChangeConfig({...config, fallbackTargets: next});
  };

  const handleToggleCouncilTarget = (target: ModelTarget) => {
    const exists = config.councilTargets.some((t) => targetKey(t) === targetKey(target));
    const next = exists
      ? config.councilTargets.filter((t) => targetKey(t) !== targetKey(target))
      : [...config.councilTargets, target];
    onChangeConfig({...config, councilTargets: next});
  };

  const handleSelectAllVerifiedCouncil = () => {
    const picked: ModelTarget[] = [];
    for (const slot of verifiedSlots) {
      const firstModel = slot.models[0];
      if (firstModel) {
        picked.push({
          slotId: slot.slotId,
          model: firstModel.id,
          label: `${slot.providerName} · ${firstModel.label}`,
        });
      }
    }
    onChangeConfig({...config, councilTargets: picked});
  };

  const handleAddSpecialist = () => {
    const role = newRoleName.trim();
    if (!role) return;
    const fallbackSlot = verifiedSlots[0] ?? providers[0];
    const fallbackModel = fallbackSlot?.models[0]?.id ?? 'gemini-4-hydrogen';
    const nextSpec: SpecialistAssignment = {
      id: `spec-${Date.now()}`,
      role,
      slotId: fallbackSlot?.slotId ?? 'gemini-default',
      model: fallbackModel,
      providerName: fallbackSlot?.providerName ?? 'Google Gemini',
      enabled: true,
    };
    onChangeConfig({
      ...config,
      specialists: [...config.specialists, nextSpec],
    });
    setNewRoleName('');
  };

  const handleUpdateSpecialist = (id: string, patch: Partial<SpecialistAssignment>) => {
    onChangeConfig({
      ...config,
      specialists: config.specialists.map((s) => (s.id === id ? {...s, ...patch} : s)),
    });
  };

  const handleDeleteSpecialist = (id: string) => {
    onChangeConfig({
      ...config,
      specialists: config.specialists.filter((s) => s.id !== id),
    });
  };

  const updateDebateConfig = (patch: Partial<DebateConfig>) => {
    onChangeConfig({
      ...config,
      debateConfig: {
        ...config.debateConfig,
        ...patch,
      },
    });
  };

  const handleAddDebateSeat = () => {
    const roleName = newSeatRole.trim();
    if (!roleName || config.debateConfig.seats.length >= 12) return;
    const fallbackSlot = verifiedSlots[0] ?? providers[0];
    const fallbackModel = fallbackSlot?.models[0]?.id ?? config.kingTarget.model;
    const nextSeat: DebateSeatConfig = {
      seatId: `seat-${Date.now()}`,
      roleName,
      slotId: fallbackSlot?.slotId ?? config.kingTarget.slotId,
      model: fallbackModel,
      participation: newSeatParticipation,
      voicePersona:
        newSeatParticipation === 'targeted'
          ? 'Sharp & Skeptical'
          : newSeatParticipation === 'watchdog'
            ? 'Vigilant & Concise'
            : newSeatParticipation === 'judge'
              ? 'Calm & Decisive'
              : 'Deep & Authoritative',
      enabled: true,
    };
    updateDebateConfig({
      seats: [...config.debateConfig.seats, nextSeat],
    });
    setNewSeatRole('');
  };

  const handleUpdateDebateSeat = (seatId: string, patch: Partial<DebateSeatConfig>) => {
    updateDebateConfig({
      seats: config.debateConfig.seats.map((seat) =>
        seat.seatId === seatId ? {...seat, ...patch} : seat,
      ),
    });
  };

  const handleRemoveDebateSeat = (seatId: string) => {
    updateDebateConfig({
      seats: config.debateConfig.seats.filter((seat) => seat.seatId !== seatId),
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ensemble-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs md:p-8"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[#E4E7EC] bg-white text-[#111318] shadow-2xl dark:border-[#232938] dark:bg-[#11141B] dark:text-[#F1F3F5]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[#E4E7EC] px-6 py-4 dark:border-[#1E2330]">
          <div>
            <h2 id="ensemble-modal-title" className="font-display text-lg font-semibold">
              AI Command Center &amp; Multi-Agent Orchestration
            </h2>
            <p className="mt-0.5 text-xs text-[#525866] dark:text-[#9CA3AF]">
              Configure your Master King AI, automatic failover chain, parallel council, multi-seat
              debate roster, and connected provider secrets.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI command center"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E4E7EC] text-[#525866] hover:bg-[#F3F4F6] hover:text-[#111318] dark:border-[#232938] dark:text-[#9CA3AF] dark:hover:bg-[#1A1F2B] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1 border-b border-[#E4E7EC] bg-[#FAFBFD] px-6 py-2.5 dark:border-[#1E2330] dark:bg-[#0E1117]">
          {(
            [
              {id: 'king', label: 'King & Failover', icon: Crown},
              {id: 'specialists', label: 'Task Roles', icon: ShieldAlert},
              {id: 'council', label: 'Parallel Multi-AI', icon: Users},
              {id: 'debate', label: 'Debate Room', icon: Scale},
              {id: 'providers', label: 'Connected Secrets', icon: CheckCircle2},
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex min-h-[36px] items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#111318] text-white dark:bg-[#1E40AF]'
                    : 'text-[#525866] hover:bg-[#E4E7EC]/60 hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:bg-[#1A1F2B] dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {activeTab === 'king' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Primary King Selection */}
              <div className="space-y-4 lg:col-span-6">
                <div>
                  <h3 className="font-display text-sm font-semibold">
                    Primary King AI (Master Controller)
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                    The King decides whether to respond directly or delegate sub-tasks to
                    specialists, then verifies and synthesizes the final master output.
                  </p>
                </div>

                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {allTargets.map((target) => {
                    const isKing =
                      config.kingTarget.slotId === target.slotId &&
                      config.kingTarget.model === target.model;
                    return (
                      <button
                        key={targetKey(target)}
                        type="button"
                        onClick={() => handleSetKing(target)}
                        className={`flex w-full items-center justify-between gap-3 rounded-lg border p-3 text-left text-xs transition-colors ${
                          isKing
                            ? 'border-[#1E40AF] bg-[#1E40AF] text-white'
                            : 'border-[#E4E7EC] bg-white hover:border-[#B6C0D0] dark:border-[#232938] dark:bg-[#161A23]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{target.label}</p>
                          <p
                            className={`mt-0.5 truncate font-mono text-[11px] ${
                              isKing ? 'text-white/80' : 'text-[#6B7280] dark:text-[#9CA3AF]'
                            }`}
                          >
                            {target.model}
                          </p>
                        </div>
                        {isKing ? (
                          <Crown className="h-4 w-4 shrink-0" aria-hidden="true" />
                        ) : target.verified ? (
                          <CheckCircle2
                            className="h-4 w-4 shrink-0 text-[#16A34A]"
                            aria-hidden="true"
                          />
                        ) : (
                          <AlertCircle
                            className="h-4 w-4 shrink-0 text-[#D97706]"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Automatic Failover Chain */}
              <div className="space-y-4 lg:col-span-6">
                <div>
                  <h3 className="font-display text-sm font-semibold">
                    Backup King Failover Chain
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                    If the Primary King fails, times out, or reaches quota, control automatically
                    transfers down this ordered list without dropping your request.
                  </p>
                </div>

                {config.fallbackTargets.length > 0 ? (
                  <ul className="space-y-2">
                    {config.fallbackTargets.map((fb, idx) => (
                      <li
                        key={targetKey(fb)}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] px-3 py-2.5 text-xs dark:border-[#232938] dark:bg-[#161A23]"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="font-mono text-[11px] font-semibold text-[#1E40AF] dark:text-[#60A5FA] tabular-nums">
                            #{idx + 1}
                          </span>
                          <span className="truncate font-medium">
                            {fb.label || `${fb.slotId} · ${fb.model}`}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleMoveFallback(idx, -1)}
                            disabled={idx === 0}
                            aria-label="Move backup up"
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-[#525866] hover:bg-[#E4E7EC] disabled:opacity-30 dark:text-[#9CA3AF] dark:hover:bg-[#1F2533]"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveFallback(idx, 1)}
                            disabled={idx === config.fallbackTargets.length - 1}
                            aria-label="Move backup down"
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-[#525866] hover:bg-[#E4E7EC] disabled:opacity-30 dark:text-[#9CA3AF] dark:hover:bg-[#1F2533]"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleFallback(fb)}
                            aria-label="Remove backup"
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-[#B91C1C] hover:bg-[#FEE2E2] dark:text-[#F87171] dark:hover:bg-[#7F1D1D]/25"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-lg border border-dashed border-[#D5DBE5] p-4 text-xs text-[#6B7280] dark:border-[#232938]">
                    No manual backups pinned—the server will still automatically fall back to any
                    other active secret if the Primary King fails.
                  </p>
                )}

                <div className="border-t border-[#E4E7EC] pt-3 dark:border-[#1E2330]">
                  <p className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]">
                    Add or Remove Failover Candidates
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {allTargets
                      .filter(
                        (t) =>
                          !(
                            t.slotId === config.kingTarget.slotId &&
                            t.model === config.kingTarget.model
                          ),
                      )
                      .slice(0, 8)
                      .map((t) => {
                        const included = config.fallbackTargets.some(
                          (fb) => targetKey(fb) === targetKey(t),
                        );
                        return (
                          <button
                            key={targetKey(t)}
                            type="button"
                            onClick={() => handleToggleFallback(t)}
                            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                              included
                                ? 'border-[#111318] bg-[#111318] text-white dark:border-[#1E40AF] dark:bg-[#1E40AF]'
                                : 'border-[#E4E7EC] bg-white text-[#474D59] hover:border-[#9CA3AF] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#B4BCC8]'
                            }`}
                          >
                            {included ? '✓ ' : '+ '}
                            {t.label}
                          </button>
                        );
                      })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'specialists' && (
            <div className="space-y-5">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                <div>
                  <h3 className="font-display text-sm font-semibold">
                    Specialist AI Role Assignments
                  </h3>
                  <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                    Assign specific AIs and models to dedicated tasks. In King Mode, the Master
                    King delegates sub-tasks to enabled specialists automatically.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newRoleName}
                    onChange={(e) => setNewRoleName(e.target.value)}
                    placeholder="New role (e.g. Security Review)..."
                    className="rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-1.5 text-xs text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={handleAddSpecialist}
                    disabled={!newRoleName.trim()}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#1E40AF] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E3A8A] disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Role</span>
                  </button>
                </div>
              </div>

              <div className="divide-y divide-[#E4E7EC] rounded-xl border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                {config.specialists.map((spec) => (
                  <div
                    key={spec.id}
                    className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center"
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={spec.enabled}
                        onChange={(e) =>
                          handleUpdateSpecialist(spec.id, {enabled: e.target.checked})
                        }
                        aria-label={`Enable ${spec.role}`}
                        className="h-4 w-4 accent-[#1E40AF]"
                      />
                      <div>
                        <p className="text-sm font-semibold">{spec.role}</p>
                        <p className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                          {spec.providerName} · {spec.model}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={`${spec.slotId}::${spec.model}`}
                        onChange={(e) => {
                          const [slotId, ...rest] = e.target.value.split('::');
                          const model = rest.join('::');
                          const matched = allTargets.find(
                            (t) => t.slotId === slotId && t.model === model,
                          );
                          handleUpdateSpecialist(spec.id, {
                            slotId,
                            model,
                            providerName: matched?.providerName ?? slotId,
                          });
                        }}
                        className="max-w-[260px] rounded-lg border border-[#D5DBE5] bg-white px-3 py-1.5 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-white"
                      >
                        {!allTargets.some(
                          (t) => t.slotId === spec.slotId && t.model === spec.model,
                        ) && (
                          <option value={`${spec.slotId}::${spec.model}`}>
                            {spec.slotId} · {spec.model}
                          </option>
                        )}
                        {allTargets.map((t) => (
                          <option key={targetKey(t)} value={targetKey(t)}>
                            {t.label}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => handleDeleteSpecialist(spec.id)}
                        aria-label={`Remove ${spec.role}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#B91C1C] hover:bg-[#FEE2E2] dark:text-[#F87171] dark:hover:bg-[#7F1D1D]/25"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'council' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-sm font-semibold">
                    Parallel Multi-AI Council ({config.councilTargets.length} selected)
                  </h3>
                  <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                    Select 2, 3, or all AIs to answer the exact same prompt simultaneously.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllVerifiedCouncil}
                    className="rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] px-3 py-1.5 text-xs font-medium hover:border-[#111318] dark:border-[#232938] dark:bg-[#161A23]"
                  >
                    1 Per Verified Provider
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        ...config,
                        councilTargets: allTargets.filter((t) => t.verified),
                      })
                    }
                    className="rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] px-3 py-1.5 text-xs font-medium hover:border-[#111318] dark:border-[#232938] dark:bg-[#161A23]"
                  >
                    Select All Verified
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeConfig({...config, councilTargets: []})}
                    className="rounded-lg border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#525866] hover:text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-[#9CA3AF]"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-3 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3.5 text-xs dark:border-[#232938] dark:bg-[#161A23]">
                <input
                  type="checkbox"
                  checked={config.synthesizeCouncilWithKing}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      synthesizeCouncilWithKing: e.target.checked,
                    })
                  }
                  className="h-4 w-4 accent-[#1E40AF]"
                />
                <span>
                  <strong className="font-semibold">Auto-Synthesize with King AI:</strong> After all
                  selected AIs reply, let the Master King combine the best points into one winning
                  answer.
                </span>
              </label>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {allTargets.map((t) => {
                  const checked = config.councilTargets.some(
                    (c) => targetKey(c) === targetKey(t),
                  );
                  return (
                    <button
                      key={targetKey(t)}
                      type="button"
                      onClick={() => handleToggleCouncilTarget(t)}
                      className={`flex items-center justify-between gap-3 rounded-lg border p-3 text-left text-xs transition-colors ${
                        checked
                          ? 'border-[#1E40AF] bg-[#1E40AF]/10 text-[#111318] dark:border-[#60A5FA] dark:bg-[#1E40AF]/20 dark:text-white'
                          : 'border-[#E4E7EC] bg-white text-[#474D59] hover:border-[#B6C0D0] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#B4BCC8]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{t.label}</p>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                          {t.model}
                        </p>
                      </div>
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          checked
                            ? 'bg-[#1E40AF] text-white'
                            : 'bg-[#F3F4F6] text-[#6B7280] dark:bg-[#0B0D11]'
                        }`}
                      >
                        {checked ? 'Active' : 'Add'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'debate' && (
            <div className="space-y-6">
              {/* Top Governance Controls */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <div className="space-y-2 lg:col-span-7">
                  <label
                    htmlFor="debate-hard-rules"
                    className="block font-display text-sm font-semibold text-[#111318] dark:text-white"
                  >
                    Hard Global Rules
                  </label>
                  <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                    Mandatory constraints injected into every seat and audited by the Watchdog.
                  </p>
                  <textarea
                    id="debate-hard-rules"
                    rows={4}
                    value={config.debateConfig.hardGlobalRules}
                    onChange={(e) => updateDebateConfig({hardGlobalRules: e.target.value})}
                    placeholder="e.g. 1. Strict TypeScript safety. 2. No extra paid dependencies. 3. Address failure recovery."
                    className="w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] p-3 text-xs leading-relaxed text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                  />
                </div>

                <div className="space-y-2.5 lg:col-span-5">
                  <span className="block font-display text-sm font-semibold text-[#111318] dark:text-white">
                    Debate Execution Rules
                  </span>

                  <label className="flex items-start gap-2.5 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3 text-xs dark:border-[#232938] dark:bg-[#161A23]">
                    <input
                      type="checkbox"
                      checked={config.debateConfig.autoPerfectionEnabled}
                      onChange={(e) =>
                        updateDebateConfig({autoPerfectionEnabled: e.target.checked})
                      }
                      className="mt-0.5 h-4 w-4 accent-[#1E40AF]"
                    />
                    <span>
                      <strong className="font-semibold">Auto-Perfection Round 2:</strong> Active
                      seats revise their Round 1 proposals against challenger &amp; Watchdog
                      critiques before Consensus Verdict.
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3 text-xs dark:border-[#232938] dark:bg-[#161A23]">
                    <input
                      type="checkbox"
                      checked={config.debateConfig.liveWatchdogEnabled}
                      onChange={(e) =>
                        updateDebateConfig({liveWatchdogEnabled: e.target.checked})
                      }
                      className="mt-0.5 h-4 w-4 accent-[#1E40AF]"
                    />
                    <span>
                      <strong className="font-semibold">Live Watchdog Compliance Audit:</strong>{' '}
                      Watchdog seats audit security &amp; Hard Global Rules concurrently with
                      challenges.
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] p-3 text-xs dark:border-[#232938] dark:bg-[#161A23]">
                    <input
                      type="checkbox"
                      checked={config.debateConfig.voiceReadoutEnabled}
                      onChange={(e) =>
                        updateDebateConfig({voiceReadoutEnabled: e.target.checked})
                      }
                      className="mt-0.5 h-4 w-4 accent-[#1E40AF]"
                    />
                    <span>
                      <strong className="font-semibold">Live Browser Voice Readout:</strong> Read
                      debate seat turns and final judge verdict aloud via Web Speech API.
                    </span>
                  </label>
                </div>
              </div>

              {/* Seat Roster Header & Add Seat */}
              <div className="border-t border-[#E4E7EC] pt-5 dark:border-[#1E2330]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-sm font-semibold">
                      Debate Seat Roster ({config.debateConfig.seats.length} / 12 seats)
                    </h3>
                    <p className="mt-0.5 text-xs text-[#525866] dark:text-[#9CA3AF]">
                      Assign roles, participation modes, backing AI models, and speech personas.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      updateDebateConfig(createDefaultEnsembleConfig().debateConfig)
                    }
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#474D59] hover:text-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#B4BCC8] dark:hover:text-white whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reset Default</span>
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={newSeatRole}
                    onChange={(e) => setNewSeatRole(e.target.value)}
                    placeholder="New seat role..."
                    className="min-w-[180px] flex-1 rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-1.5 text-xs text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                  />
                  <select
                    value={newSeatParticipation}
                    onChange={(e) =>
                      setNewSeatParticipation(e.target.value as DebateParticipationType)
                    }
                    aria-label="New seat role type"
                    className="rounded-lg border border-[#D5DBE5] bg-white px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-white"
                  >
                    <option value="active">Active Debater</option>
                    <option value="targeted">Challenger</option>
                    <option value="watchdog">Watchdog</option>
                    <option value="judge">Judge</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddDebateSeat}
                    disabled={!newSeatRole.trim() || config.debateConfig.seats.length >= 12}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#1E40AF] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E3A8A] disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Seat</span>
                  </button>
                </div>

                <div className="mt-4 divide-y divide-[#E4E7EC] rounded-xl border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                  {config.debateConfig.seats.map((seat) => (
                    <div
                      key={seat.seatId}
                      className="grid grid-cols-1 gap-3 p-4 md:grid-cols-12 md:items-center"
                    >
                      <div className="flex items-center gap-2.5 md:col-span-3">
                        <input
                          type="checkbox"
                          checked={seat.enabled}
                          onChange={(e) =>
                            handleUpdateDebateSeat(seat.seatId, {enabled: e.target.checked})
                          }
                          aria-label={`Enable ${seat.roleName}`}
                          className="h-4 w-4 shrink-0 accent-[#1E40AF]"
                        />
                        <input
                          type="text"
                          value={seat.roleName}
                          onChange={(e) =>
                            handleUpdateDebateSeat(seat.seatId, {roleName: e.target.value})
                          }
                          aria-label="Seat role name"
                          className="min-w-0 flex-1 rounded-md border border-[#E4E7EC] bg-[#F6F7F9] px-2.5 py-1.5 text-xs font-semibold text-[#111318] focus:outline-2 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                        />
                      </div>

                      <div className="md:col-span-3">
                        <select
                          value={seat.participation}
                          onChange={(e) =>
                            handleUpdateDebateSeat(seat.seatId, {
                              participation: e.target.value as DebateParticipationType,
                            })
                          }
                          aria-label={`Participation for ${seat.roleName}`}
                          className="w-full rounded-md border border-[#D5DBE5] bg-white px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-white"
                        >
                          {(Object.keys(PARTICIPATION_LABELS) as DebateParticipationType[]).map(
                            (key) => (
                              <option key={key} value={key}>
                                {PARTICIPATION_LABELS[key]}
                              </option>
                            ),
                          )}
                        </select>
                      </div>

                      <div className="md:col-span-3">
                        <select
                          value={`${seat.slotId}::${seat.model}`}
                          onChange={(e) => {
                            const [slotId, ...rest] = e.target.value.split('::');
                            const model = rest.join('::');
                            handleUpdateDebateSeat(seat.seatId, {slotId, model});
                          }}
                          aria-label={`Model for ${seat.roleName}`}
                          className="w-full rounded-md border border-[#D5DBE5] bg-white px-2.5 py-1.5 font-mono text-xs text-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-white"
                        >
                          {!allTargets.some(
                            (t) => t.slotId === seat.slotId && t.model === seat.model,
                          ) && (
                            <option value={`${seat.slotId}::${seat.model}`}>
                              {seat.slotId} · {seat.model}
                            </option>
                          )}
                          {allTargets.map((t) => (
                            <option key={targetKey(t)} value={targetKey(t)}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center justify-between gap-2 md:col-span-3">
                        <select
                          value={seat.voicePersona}
                          onChange={(e) =>
                            handleUpdateDebateSeat(seat.seatId, {voicePersona: e.target.value})
                          }
                          aria-label={`Voice persona for ${seat.roleName}`}
                          className="min-w-0 flex-1 rounded-md border border-[#D5DBE5] bg-white px-2 py-1.5 text-xs text-[#474D59] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#B4BCC8]"
                        >
                          {!VOICE_PERSONA_OPTIONS.includes(seat.voicePersona) && (
                            <option value={seat.voicePersona}>{seat.voicePersona}</option>
                          )}
                          {VOICE_PERSONA_OPTIONS.map((vp) => (
                            <option key={vp} value={vp}>
                              {vp}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => handleRemoveDebateSeat(seat.seatId)}
                          aria-label={`Remove ${seat.roleName}`}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#B91C1C] hover:bg-[#FEE2E2] dark:text-[#F87171] dark:hover:bg-[#7F1D1D]/25"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'providers' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[200px]">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6B7280]"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder="Filter discovered models across all connected providers..."
                    className="w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] py-2 pr-3 pl-9 text-xs text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={onRefreshProviders}
                  disabled={providersLoading}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#111318] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 dark:bg-[#1E40AF]"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${providersLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Verify All Secrets</span>
                </button>
              </div>

              <div className="space-y-4">
                {providers.map((slot) => {
                  const q = modelSearch.trim().toLowerCase();
                  const filtered = q
                    ? slot.models.filter(
                        (m) =>
                          m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q),
                      )
                    : slot.models;
                  const customDraft = customModelDrafts[slot.slotId] ?? '';

                  return (
                    <div
                      key={slot.slotId}
                      className="rounded-xl border border-[#E4E7EC] bg-[#FAFBFD] p-4 dark:border-[#232938] dark:bg-[#161A23]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold">
                            {slot.label}{' '}
                            <span className="font-mono text-xs font-normal text-[#6B7280] dark:text-[#9CA3AF]">
                              ({slot.envVar})
                            </span>
                          </p>
                          <p className="mt-0.5 text-xs text-[#525866] dark:text-[#9CA3AF]">
                            {slot.statusMessage}
                          </p>
                        </div>

                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold ${
                            slot.verified
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : 'text-[#B45309] dark:text-[#FBBF24]'
                          }`}
                        >
                          {slot.verified ? (
                            <>
                              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                              <span>Verified ({slot.models.length} models)</span>
                            </>
                          ) : (
                            <>
                              <AlertCircle className="h-4 w-4" aria-hidden="true" />
                              <span>Not Active</span>
                            </>
                          )}
                        </span>
                      </div>

                      {filtered.length > 0 && (
                        <div className="mt-3 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                          {filtered.map((m) => (
                            <span
                              key={m.id}
                              title={m.description}
                              className="inline-flex items-center gap-1 rounded-md border border-[#E4E7EC] bg-white px-2.5 py-1 font-mono text-[11px] text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-[#E5E7EB]"
                            >
                              {m.id}
                            </span>
                          ))}
                        </div>
                      )}

                      {slot.configured && (
                        <div className="mt-3 flex items-center gap-2 border-t border-[#E4E7EC] pt-3 dark:border-[#232938]">
                          <input
                            type="text"
                            value={customDraft}
                            onChange={(e) =>
                              setCustomModelDrafts((prev) => ({
                                ...prev,
                                [slot.slotId]: e.target.value,
                              }))
                            }
                            placeholder={`Set custom model ID as King on ${slot.providerName}...`}
                            className="flex-1 rounded-lg border border-[#D5DBE5] bg-white px-3 py-1.5 font-mono text-xs text-[#111318] placeholder:text-[#8A94A6] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                          />
                          <button
                            type="button"
                            disabled={!customDraft.trim()}
                            onClick={() => {
                              const modelId = customDraft.trim();
                              if (!modelId) return;
                              handleSetKing({
                                slotId: slot.slotId,
                                model: modelId,
                                label: `${slot.providerName} · ${modelId}`,
                              });
                              setCustomModelDrafts((prev) => ({...prev, [slot.slotId]: ''}));
                              setActiveTab('king');
                            }}
                            className="rounded-lg bg-[#1E40AF] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E3A8A] disabled:opacity-40 whitespace-nowrap shrink-0"
                          >
                            Use as King
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Supported Secrets Guide */}
              <div className="rounded-xl border border-[#E4E7EC] bg-white p-4 dark:border-[#232938] dark:bg-[#0E1117]">
                <h4 className="font-display text-xs font-semibold text-[#111318] dark:text-white">
                  Add Any AI Provider via Settings &gt; Secrets
                </h4>
                <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                  Add any of these environment secrets in your workspace Settings &gt; Secrets
                  panel, then click Verify All Secrets above:
                </p>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {SECRET_GUIDE.map((item) => (
                    <div
                      key={item.env}
                      className="flex items-baseline justify-between gap-2 border-b border-[#F3F4F6] py-1.5 text-xs dark:border-[#1A1F2B]"
                    >
                      <span className="font-mono text-[11px] font-medium text-[#1E40AF] dark:text-[#60A5FA]">
                        {item.env}
                      </span>
                      <span className="truncate text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                        {item.desc}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E7EC] px-6 py-3.5 dark:border-[#1E2330]">
          <div className="flex items-center gap-2 text-xs text-[#525866] dark:text-[#9CA3AF]">
            <span>
              Active King:{' '}
              <strong className="text-[#111318] dark:text-white">
                {config.kingTarget.label || config.kingTarget.model}
              </strong>
            </span>
            {backupNotice && (
              <span className="font-medium text-[#15803D] dark:text-[#4ADE80]">
                · {backupNotice}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                  try {
                    const parsed = JSON.parse(String(reader.result)) as Partial<EnsembleConfig>;
                    if (parsed.kingTarget && Array.isArray(parsed.specialists)) {
                      onChangeConfig({
                        ...config,
                        ...parsed,
                        debateConfig: parsed.debateConfig ?? config.debateConfig,
                      });
                      setBackupNotice('Backup imported');
                      window.setTimeout(() => setBackupNotice(null), 2500);
                    }
                  } catch {
                    setBackupNotice('Invalid JSON backup');
                    window.setTimeout(() => setBackupNotice(null), 2500);
                  }
                };
                reader.readAsText(file);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => {
                const blob = new Blob([JSON.stringify(config, null, 2)], {
                  type: 'application/json',
                });
                const url = URL.createObjectURL(blob);
                const anchor = document.createElement('a');
                anchor.href = url;
                anchor.download = 'kestrel-ensemble-config.json';
                anchor.click();
                URL.revokeObjectURL(url);
                setBackupNotice('Config exported');
                window.setTimeout(() => setBackupNotice(null), 2500);
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] px-3 py-1.5 text-xs font-medium text-[#111318] hover:border-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-white"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export Config</span>
            </button>

            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#E4E7EC] bg-[#FAFBFD] px-3 py-1.5 text-xs font-medium text-[#111318] hover:border-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-white"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Import</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] rounded-lg bg-[#111318] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] dark:bg-[#1E40AF]"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
