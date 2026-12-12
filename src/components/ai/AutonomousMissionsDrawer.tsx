import {useState, type FormEvent} from 'react';
import {
  X,
  Clock,
  Play,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  ClipboardList,
  CheckCheck,
  Pause,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type {
  AutonomousMissionRecord,
  MissionCadence,
  MissionRunReport,
} from '@/src/modules/ai-studio/types';
import {MessageRenderer} from '@/src/modules/ai-studio/MessageRenderer';

interface AutonomousMissionsDrawerProps {
  open: boolean;
  onClose: () => void;
  missions: AutonomousMissionRecord[];
  reports: MissionRunReport[];
  unreadCount: number;
  activePoolKeys: number;
  runningMissionId: string | null;
  onCreateMission: (input: {
    title: string;
    goal: string;
    cadence: MissionCadence;
    enabled: boolean;
    enableTools: boolean;
    fastRace: boolean;
    saveToScratchpad: boolean;
  }) => Promise<{ok: boolean; error?: string}>;
  onToggleEnabled: (mission: AutonomousMissionRecord) => Promise<void>;
  onChangeCadence: (mission: AutonomousMissionRecord, cadence: MissionCadence) => Promise<void>;
  onDeleteMission: (id: string) => Promise<void>;
  onRunMissionNow: (id: string) => Promise<void>;
  onMarkRead: (reportId?: string) => Promise<void>;
  onOpenBlackboardById: (missionId: string) => void;
}

const CADENCE_OPTIONS: Array<{value: MissionCadence; label: string}> = [
  {value: 'manual', label: 'Manual Only'},
  {value: '15m', label: 'Every 15 min'},
  {value: '1h', label: 'Hourly'},
  {value: '6h', label: 'Every 6 hours'},
  {value: '24h', label: 'Daily'},
];

const CADENCE_LABEL: Record<MissionCadence, string> = {
  manual: 'Manual',
  '15m': '15m auto',
  '1h': 'Hourly auto',
  '6h': '6h auto',
  '24h': 'Daily auto',
};

export function AutonomousMissionsDrawer({
  open,
  onClose,
  missions,
  reports,
  unreadCount,
  activePoolKeys,
  runningMissionId,
  onCreateMission,
  onToggleEnabled,
  onChangeCadence,
  onDeleteMission,
  onRunMissionNow,
  onMarkRead,
  onOpenBlackboardById,
}: AutonomousMissionsDrawerProps) {
  const [tab, setTab] = useState<'missions' | 'briefings'>('missions');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [cadence, setCadence] = useState<MissionCadence>('1h');
  const [autoEnable, setAutoEnable] = useState(true);
  const [enableTools, setEnableTools] = useState(true);
  const [saveToScratchpad, setSaveToScratchpad] = useState(true);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [expandedReportIds, setExpandedReportIds] = useState<Record<string, boolean>>({});

  if (!open) return null;

  const activeScheduledCount = missions.filter((m) => m.enabled && m.cadence !== 'manual').length;

  const handleSubmitCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (createBusy) return;
    setCreateError(null);
    setCreateBusy(true);
    try {
      const res = await onCreateMission({
        title: title.trim(),
        goal: goal.trim(),
        cadence,
        enabled: cadence !== 'manual' && autoEnable,
        enableTools,
        fastRace: false,
        saveToScratchpad,
      });
      if (!res.ok) {
        setCreateError(res.error || 'Could not create mission.');
        return;
      }
      setTitle('');
      setGoal('');
      setShowCreateForm(false);
    } finally {
      setCreateBusy(false);
    }
  };

  const handleRunAndView = async (missionId: string) => {
    await onRunMissionNow(missionId);
    setTab('briefings');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-black/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Autonomous Swarm Wakeup and Missions"
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-[var(--k-border)] bg-[var(--k-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--k-border)] px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <Clock className="h-4 w-4 shrink-0 text-[var(--k-accent)]" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="truncate font-display text-base font-semibold text-[#111318] dark:text-white">
                Autonomous Swarm Wakeups
              </h2>
              <p className="truncate text-xs text-[#525866] dark:text-[#9CA3AF]">
                {activeScheduledCount} scheduled · {activePoolKeys} pooled AI key
                {activePoolKeys === 1 ? '' : 's'} · {unreadCount} unread briefing
                {unreadCount === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setTab('missions');
                setShowCreateForm((prev) => !prev);
              }}
              style={!showCreateForm ? {backgroundColor: 'var(--k-accent)'} : undefined}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                showCreateForm
                  ? 'border border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#111318] dark:text-white'
                  : 'text-white hover:opacity-90'
              }`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{showCreateForm ? 'Close Form' : 'New Mission'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Autonomous Missions"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--k-border)] text-[#111318] hover:bg-[var(--k-surface-muted)] dark:text-white shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sub-nav Segmented Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k-border)] bg-[var(--k-surface-muted)]/50 px-5 py-2.5">
          <div
            role="tablist"
            aria-label="Autonomous workspace view"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'missions'}
              onClick={() => setTab('missions')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === 'missions'
                  ? 'bg-[var(--k-surface)] text-[#111318] shadow-xs dark:text-white'
                  : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
              }`}
            >
              Missions ({missions.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'briefings'}
              onClick={() => setTab('briefings')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === 'briefings'
                  ? 'bg-[var(--k-surface)] text-[#111318] shadow-xs dark:text-white'
                  : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
              }`}
            >
              Briefings ({reports.length})
              {unreadCount > 0 ? ` · ${unreadCount} new` : ''}
            </button>
          </div>

          {tab === 'briefings' && unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void onMarkRead()}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 py-1 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
            >
              <CheckCheck className="h-3.5 w-3.5 text-[var(--k-accent)]" aria-hidden="true" />
              <span>Mark All Read</span>
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {showCreateForm && tab === 'missions' && (
            <form
              onSubmit={(e) => void handleSubmitCreate(e)}
              className="space-y-3 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)]/60 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#111318] dark:text-white">
                  Schedule Autonomous Swarm Mission
                </h3>
                <span className="text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                  Runs into Shared Blackboard
                </span>
              </div>

              {createError && (
                <p className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/40 dark:text-[#FCA5A5]">
                  {createError}
                </p>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="mission-title-input"
                    className="mb-1 block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]"
                  >
                    Mission Name
                  </label>
                  <input
                    id="mission-title-input"
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Daily Workspace & Risk Digest"
                    className="min-h-[40px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="mission-cadence-select"
                    className="mb-1 block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]"
                  >
                    Wakeup Schedule
                  </label>
                  <select
                    id="mission-cadence-select"
                    value={cadence}
                    onChange={(e) => setCadence(e.target.value as MissionCadence)}
                    className="min-h-[40px] w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-1.5 text-xs text-[#111318] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
                  >
                    {CADENCE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="mission-goal-input"
                  className="mb-1 block text-[11px] font-medium text-[#525866] dark:text-[#9CA3AF]"
                >
                  Swarm Instructions
                </label>
                <textarea
                  id="mission-goal-input"
                  rows={2}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  placeholder="Describe what the AI Swarm should inspect, verify, or summarize on every wakeup..."
                  className="w-full rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] px-3 py-2 text-xs text-[#111318] placeholder:text-[#8A94A6] focus:outline-2 focus:outline-[var(--k-accent)] dark:text-white"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-4 text-xs text-[#374151] dark:text-[#D1D5DB]">
                  {cadence !== 'manual' && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={autoEnable}
                        onChange={(e) => setAutoEnable(e.target.checked)}
                        className="rounded border-[var(--k-border)]"
                      />
                      <span>Auto-wake active</span>
                    </label>
                  )}
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={enableTools}
                      onChange={(e) => setEnableTools(e.target.checked)}
                      className="rounded border-[var(--k-border)]"
                    />
                    <span>Run OS Tools</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={saveToScratchpad}
                      onChange={(e) => setSaveToScratchpad(e.target.checked)}
                      className="rounded border-[var(--k-border)]"
                    />
                    <span>Save brief to Scratchpad</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={createBusy}
                  style={{backgroundColor: 'var(--k-accent)'}}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{createBusy ? 'Saving...' : 'Create Mission'}</span>
                </button>
              </div>
            </form>
          )}

          {tab === 'missions' ? (
            missions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--k-border)] bg-[var(--k-surface-muted)]/40 p-8 text-center">
                <p className="text-sm font-medium text-[#111318] dark:text-white">
                  No autonomous missions configured
                </p>
                <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                  Create a scheduled mission so the Swarm wakes up automatically and writes a verified briefing.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--k-border)] rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)]">
                {missions.map((mission) => {
                  const isRunning =
                    mission.status === 'running' || runningMissionId === mission.id;
                  return (
                    <article key={mission.id} className="space-y-3 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-[#111318] dark:text-white">
                              {mission.title}
                            </h3>
                            <span aria-hidden="true" className="text-[#9CA3AF]">
                              ·
                            </span>
                            <span
                              className={`text-xs font-medium ${
                                mission.enabled && mission.cadence !== 'manual'
                                  ? 'text-[#15803D] dark:text-[#4ADE80]'
                                  : 'text-[#525866] dark:text-[#9CA3AF]'
                              }`}
                            >
                              {mission.enabled && mission.cadence !== 'manual'
                                ? CADENCE_LABEL[mission.cadence]
                                : 'Paused'}
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-[#474D59] dark:text-[#B4BCC8]">
                            {mission.goal}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() => void handleRunAndView(mission.id)}
                            style={{backgroundColor: 'var(--k-accent)'}}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{isRunning ? 'Running...' : 'Run Now'}</span>
                          </button>

                          {mission.cadence !== 'manual' && (
                            <button
                              type="button"
                              onClick={() => void onToggleEnabled(mission)}
                              aria-label={
                                mission.enabled
                                  ? `Pause schedule for ${mission.title}`
                                  : `Enable schedule for ${mission.title}`
                              }
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 py-1.5 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
                            >
                              {mission.enabled ? (
                                <>
                                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Pause</span>
                                </>
                              ) : (
                                <>
                                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Enable</span>
                                </>
                              )}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void onDeleteMission(mission.id)}
                            aria-label={`Delete mission ${mission.title}`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--k-border)] text-[#525866] hover:border-[#FCA5A5] hover:text-[#DC2626] dark:text-[#9CA3AF] dark:hover:text-[#FCA5A5] shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--k-border)]/70 pt-2.5 text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                        <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                          <span>Runs: {mission.runCount}</span>
                          <span>·</span>
                          <span>
                            {mission.lastRunAt
                              ? `Last: ${new Date(mission.lastRunAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}`
                              : 'Not yet run'}
                          </span>
                          {mission.enabled && mission.nextRunAt && (
                            <>
                              <span>·</span>
                              <span>
                                Next:{' '}
                                {new Date(mission.nextRunAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <label className="sr-only" htmlFor={`cadence-${mission.id}`}>
                            Schedule cadence for {mission.title}
                          </label>
                          <select
                            id={`cadence-${mission.id}`}
                            value={mission.cadence}
                            onChange={(e) =>
                              void onChangeCadence(mission, e.target.value as MissionCadence)
                            }
                            className="min-h-[30px] rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2 py-0.5 text-[11px] text-[#111318] dark:text-white"
                          >
                            {CADENCE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>

                          {mission.lastBlackboardId && (
                            <button
                              type="button"
                              onClick={() => onOpenBlackboardById(mission.lastBlackboardId!)}
                              className="inline-flex items-center gap-1 font-medium text-[var(--k-accent)] hover:underline whitespace-nowrap"
                            >
                              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Inspect Board</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : reports.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--k-border)] bg-[var(--k-surface-muted)]/40 p-8 text-center">
              <p className="text-sm font-medium text-[#111318] dark:text-white">
                No wakeup briefings generated yet
              </p>
              <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                Switch to the Missions tab and click <strong className="text-[#111318] dark:text-white">Run Now</strong> or enable a scheduled wakeup.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {reports.map((report) => {
                const isExpanded = expandedReportIds[report.id] ?? reports[0]?.id === report.id;
                return (
                  <article
                    key={report.id}
                    className="rounded-xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4"
                  >
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {report.status === 'completed' ? (
                            <CheckCircle2
                              className="h-3.5 w-3.5 shrink-0 text-[#16A34A]"
                              aria-hidden="true"
                            />
                          ) : (
                            <AlertCircle
                              className="h-3.5 w-3.5 shrink-0 text-[#DC2626]"
                              aria-hidden="true"
                            />
                          )}
                          <h3 className="font-semibold text-[#111318] dark:text-white">
                            {report.missionTitle}
                          </h3>
                          {report.unread && (
                            <span className="font-mono text-[11px] font-semibold text-[var(--k-accent)]">
                              · New
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                          <span>
                            {report.engineMode === 'together-swarm'
                              ? 'Together Swarm'
                              : 'OS Tools Pass'}
                          </span>
                          <span>·</span>
                          <span>{report.toolsCount} tools</span>
                          {report.workersCount > 0 && (
                            <>
                              <span>·</span>
                              <span>{report.workersCount} workers</span>
                            </>
                          )}
                          {typeof report.agreementScore === 'number' && (
                            <>
                              <span>·</span>
                              <span>{report.agreementScore}% consensus</span>
                            </>
                          )}
                          <span>·</span>
                          <span>{report.durationMs}ms</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {report.blackboardMissionId && (
                          <button
                            type="button"
                            onClick={() => onOpenBlackboardById(report.blackboardMissionId!)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 py-1 text-[11px] font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
                          >
                            <ClipboardList className="h-3 w-3 text-[var(--k-accent)]" aria-hidden="true" />
                            <span>Inspect Board</span>
                          </button>
                        )}
                        {report.unread && (
                          <button
                            type="button"
                            onClick={() => void onMarkRead(report.id)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--k-border)] px-2.5 py-1 text-[11px] font-medium text-[var(--k-accent)] hover:bg-[var(--k-surface-muted)] whitespace-nowrap shrink-0"
                          >
                            <span>Mark Read</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedReportIds((prev) => ({
                              ...prev,
                              [report.id]: !isExpanded,
                            }))
                          }
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? 'Collapse briefing' : 'Expand briefing'}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--k-border)] text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white"
                        >
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isExpanded ? (
                      <div className="mt-3 border-t border-[var(--k-border)] pt-3 text-xs text-[#111318] dark:text-[#E5E7EB]">
                        <MessageRenderer content={report.briefingMarkdown} />
                      </div>
                    ) : (
                      <p className="mt-2 line-clamp-2 text-xs text-[#474D59] dark:text-[#B4BCC8]">
                        {report.summary}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
