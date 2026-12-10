import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_A2UI_CONFIG,
  sanitizeA2uiConfig,
  type A2uiConfig,
  type A2uiPaletteId,
  type A2uiSafeAction,
} from '@/shared/a2uiSchema';
import {useAuth} from '@/src/core/authContext';
import {getPaletteById, PALETTE_STORAGE_KEY} from '@/src/core/themePalette';
import type {AppModuleId} from '@/src/core/types';

export interface A2uiSnapshotMeta {
  id: string;
  version: number;
  summary: string;
  createdBy: string;
  createdAt: string;
  config: A2uiConfig;
}

export interface A2uiPromptRunResult {
  ok: boolean;
  dryRun: boolean;
  mode: 'ai' | 'local-compiler';
  usedTarget: {slotId: string; model: string; label?: string} | null;
  summary: string;
  changes: string[];
  previewConfig?: A2uiConfig;
  fallbackNote?: string | null;
}

interface A2uiContextValue {
  config: A2uiConfig;
  version: number;
  updatedAt: string;
  updatedBy: string;
  snapshots: A2uiSnapshotMeta[];
  hydrated: boolean;
  loading: boolean;
  saving: boolean;
  isDark: boolean;
  effectivePaletteId: A2uiPaletteId;
  activeToast: {id: string; message: string} | null;
  refreshState: () => Promise<void>;
  applyUiPatch: (patch: unknown, summary?: string) => Promise<boolean>;
  runUiPrompt: (
    prompt: string,
    options?: {dryRun?: boolean; target?: {slotId: string; model: string; label?: string}},
  ) => Promise<A2uiPromptRunResult>;
  rollbackToSnapshot: (snapshotId: string) => Promise<boolean>;
  resetUiToDefault: () => Promise<boolean>;
  toggleChecklistItem: (widgetId: string, itemId: string) => Promise<void>;
  toggleThemeQuick: () => void;
  selectPaletteQuick: (paletteId: A2uiPaletteId) => void;
  executeA2uiAction: (
    action: A2uiSafeAction,
    callbacks: {
      onNavigate: (moduleId: AppModuleId) => void;
      onOpenCommandPalette?: () => void;
    },
  ) => void;
  showToast: (message: string) => void;
  dismissToast: () => void;
}

const THEME_STORAGE_KEY = 'kestrel_workspace_theme';

const A2uiContext = createContext<A2uiContextValue | null>(null);

function normalizeSnapshots(raw: unknown): A2uiSnapshotMeta[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      id: String(item.id ?? ''),
      version: Number(item.version ?? 1),
      summary: String(item.summary ?? ''),
      createdBy: String(item.createdBy ?? 'owner'),
      createdAt: String(item.createdAt ?? new Date().toISOString()),
      config: sanitizeA2uiConfig(item.config),
    }));
}

export function A2uiProvider({children}: {children: ReactNode}) {
  const {authenticated, getAuthHeaders} = useAuth();

  const [config, setConfig] = useState<A2uiConfig>(DEFAULT_A2UI_CONFIG);
  const [version, setVersion] = useState(1);
  const [updatedAt, setUpdatedAt] = useState<string>(new Date().toISOString());
  const [updatedBy, setUpdatedBy] = useState<string>('system');
  const [snapshots, setSnapshots] = useState<A2uiSnapshotMeta[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeToast, setActiveToast] = useState<{id: string; message: string} | null>(null);

  // Local immediate preference overrides (for quick header/command-palette toggles)
  const [systemDark, setSystemDark] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });
  const [localPaletteFallback, setLocalPaletteFallback] = useState<A2uiPaletteId>(() => {
    try {
      return getPaletteById(window.localStorage.getItem(PALETTE_STORAGE_KEY)).id;
    } catch {
      return 'arctic-cobalt';
    }
  });
  const [localModeOverride, setLocalModeOverride] = useState<'light' | 'dark' | null>(null);
  const [localPaletteOverride, setLocalPaletteOverride] = useState<A2uiPaletteId | null>(null);

  const showToast = useCallback((message: string) => {
    const id = `toast-${Date.now()}`;
    setActiveToast({id, message});
    window.setTimeout(() => {
      setActiveToast((curr) => (curr?.id === id ? null : curr));
    }, 3800);
  }, []);

  const dismissToast = useCallback(() => setActiveToast(null), []);

  const applyServerStatePayload = useCallback(
    (payload: {
      state?: {
        version?: number;
        config?: unknown;
        updatedBy?: string;
        updatedAt?: string;
      };
      snapshots?: unknown;
    }) => {
      if (payload.state) {
        const sanitized = sanitizeA2uiConfig(payload.state.config);
        setConfig(sanitized);
        setVersion(Number(payload.state.version ?? 1));
        setUpdatedBy(String(payload.state.updatedBy ?? 'owner'));
        setUpdatedAt(String(payload.state.updatedAt ?? new Date().toISOString()));
        setLocalModeOverride(null);
        setLocalPaletteOverride(null);
      }
      if (payload.snapshots !== undefined) {
        setSnapshots(normalizeSnapshots(payload.snapshots));
      }
    },
    [],
  );

  const refreshState = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch('/api/evolve/layer1/state');
      if (resp.ok) {
        const data = await resp.json();
        applyServerStatePayload(data);
      }
    } catch {
      // Keep default/current config gracefully if network hiccups
    } finally {
      setHydrated(true);
      setLoading(false);
    }
  }, [applyServerStatePayload]);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onMediaChange = (e: MediaQueryListEvent) => {
      try {
        const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
        if (!saved) setSystemDark(e.matches);
      } catch {
        setSystemDark(e.matches);
      }
    };
    mq.addEventListener('change', onMediaChange);
    return () => mq.removeEventListener('change', onMediaChange);
  }, []);

  const isDark = useMemo(() => {
    if (localModeOverride !== null) return localModeOverride === 'dark';
    if (config.appearance.mode === 'dark') return true;
    if (config.appearance.mode === 'light') return false;
    return systemDark;
  }, [config.appearance.mode, localModeOverride, systemDark]);

  const effectivePaletteId: A2uiPaletteId = useMemo(() => {
    if (localPaletteOverride) return localPaletteOverride;
    if (version > 1 || updatedBy !== 'system') {
      return config.appearance.paletteId;
    }
    return localPaletteFallback || config.appearance.paletteId;
  }, [
    config.appearance.paletteId,
    localPaletteFallback,
    localPaletteOverride,
    updatedBy,
    version,
  ]);

  // Apply live CSS tokens, overrides, radius, typography scale, and density to documentElement (<1ms)
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }

    const palette = getPaletteById(effectivePaletteId);
    const tokens = isDark ? palette.dark : palette.light;

    const accent = config.appearance.accentOverride || tokens.accent;
    const accentHover = config.appearance.accentOverride
      ? `color-mix(in srgb, ${config.appearance.accentOverride} 84%, #000000)`
      : tokens.accentHover;
    const accentSoft = config.appearance.accentOverride
      ? `color-mix(in srgb, ${config.appearance.accentOverride} 16%, transparent)`
      : tokens.accentSoft;

    const bg = config.appearance.bgOverride || tokens.bg;
    const bgGlow = config.appearance.bgOverride ? 'none' : tokens.bgGlow;
    const surface = config.appearance.surfaceOverride || tokens.surface;
    const surfaceMuted = config.appearance.surfaceOverride
      ? `color-mix(in srgb, ${config.appearance.surfaceOverride} 92%, ${isDark ? '#ffffff' : '#000000'})`
      : tokens.surfaceMuted;

    root.style.setProperty('--k-bg', bg);
    root.style.setProperty('--k-bg-glow', bgGlow);
    root.style.setProperty('--k-surface', surface);
    root.style.setProperty('--k-surface-muted', surfaceMuted);
    root.style.setProperty('--k-border', tokens.border);
    root.style.setProperty('--k-accent', accent);
    root.style.setProperty('--k-accent-hover', accentHover);
    root.style.setProperty('--k-accent-soft', accentSoft);

    root.setAttribute('data-k-radius', config.appearance.borderRadiusScale);
    root.setAttribute('data-k-density', config.appearance.density);
    root.setAttribute('data-k-fontscale', config.appearance.fontScale);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', bg);
    }

    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
      window.localStorage.setItem(PALETTE_STORAGE_KEY, palette.id);
    } catch {
      // Ignore storage failures
    }
  }, [
    config.appearance.accentOverride,
    config.appearance.bgOverride,
    config.appearance.borderRadiusScale,
    config.appearance.density,
    config.appearance.fontScale,
    config.appearance.surfaceOverride,
    effectivePaletteId,
    isDark,
  ]);

  const applyUiPatch = useCallback(
    async (patch: unknown, summary?: string): Promise<boolean> => {
      setSaving(true);
      try {
        const resp = await fetch('/api/evolve/layer1/state', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaders(),
          },
          body: JSON.stringify({patch, summary}),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          showToast(data.error || `Failed to save UI update (${resp.status})`);
          return false;
        }
        applyServerStatePayload(data);
        showToast(summary || data.snapshot?.summary || 'Live UI updated');
        return true;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Network error updating UI.');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [applyServerStatePayload, getAuthHeaders, showToast],
  );

  const runUiPrompt = useCallback(
    async (
      prompt: string,
      options?: {dryRun?: boolean; target?: {slotId: string; model: string; label?: string}},
    ): Promise<A2uiPromptRunResult> => {
      setSaving(true);
      try {
        const resp = await fetch('/api/evolve/layer1/evolve-prompt', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaders(),
          },
          body: JSON.stringify({
            prompt,
            dryRun: Boolean(options?.dryRun),
            target: options?.target,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(data.error || `Prompt evolution rejected (${resp.status})`);
        }
        if (!options?.dryRun) {
          applyServerStatePayload(data);
          showToast(data.summary || 'UI evolved live');
        }
        return {
          ok: true,
          dryRun: Boolean(options?.dryRun),
          mode: data.mode ?? 'local-compiler',
          usedTarget: data.usedTarget ?? null,
          summary: String(data.summary ?? ''),
          changes: Array.isArray(data.changes) ? data.changes : [],
          previewConfig: data.previewConfig ? sanitizeA2uiConfig(data.previewConfig) : undefined,
          fallbackNote: data.fallbackNote ?? null,
        };
      } finally {
        setSaving(false);
      }
    },
    [applyServerStatePayload, getAuthHeaders, showToast],
  );

  const rollbackToSnapshot = useCallback(
    async (snapshotId: string): Promise<boolean> => {
      setSaving(true);
      try {
        const resp = await fetch('/api/evolve/layer1/rollback', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaders(),
          },
          body: JSON.stringify({snapshotId}),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          showToast(data.error || `Rollback failed (${resp.status})`);
          return false;
        }
        applyServerStatePayload(data);
        showToast(`Rolled back UI to v${data.restoredFromVersion}`);
        return true;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Rollback request failed.');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [applyServerStatePayload, getAuthHeaders, showToast],
  );

  const resetUiToDefault = useCallback(async (): Promise<boolean> => {
    setSaving(true);
    try {
      const resp = await fetch('/api/evolve/layer1/reset', {
        method: 'POST',
        headers: {
          ...getAuthHeaders(),
        },
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        showToast(data.error || `Reset failed (${resp.status})`);
        return false;
      }
      applyServerStatePayload(data);
      showToast('Restored Factory Default UI');
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Reset request failed.');
      return false;
    } finally {
      setSaving(false);
    }
  }, [applyServerStatePayload, getAuthHeaders, showToast]);

  const toggleChecklistItem = useCallback(
    async (widgetId: string, itemId: string) => {
      if (!authenticated) {
        showToast('Unlock Owner session in Security / Self-Evolve to save checklist changes.');
        return;
      }
      try {
        const resp = await fetch('/api/evolve/layer1/checklist', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...getAuthHeaders(),
          },
          body: JSON.stringify({widgetId, itemId}),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          showToast(data.error || 'Could not update checklist item.');
          return;
        }
        applyServerStatePayload(data);
      } catch {
        showToast('Network error saving checklist update.');
      }
    },
    [applyServerStatePayload, authenticated, getAuthHeaders, showToast],
  );

  const toggleThemeQuick = useCallback(() => {
    const nextDark = !isDark;
    const nextMode: 'dark' | 'light' = nextDark ? 'dark' : 'light';
    setLocalModeOverride(nextMode);
    setSystemDark(nextDark);
    if (authenticated) {
      void applyUiPatch(
        {appearance: {mode: nextMode}},
        `Switched color mode to ${nextMode}`,
      );
    }
  }, [applyUiPatch, authenticated, isDark]);

  const selectPaletteQuick = useCallback(
    (paletteId: A2uiPaletteId) => {
      setLocalPaletteOverride(paletteId);
      setLocalPaletteFallback(paletteId);
      if (authenticated) {
        void applyUiPatch(
          {appearance: {paletteId}},
          `Switched palette to ${getPaletteById(paletteId).label}`,
        );
      }
    },
    [applyUiPatch, authenticated],
  );

  const executeA2uiAction = useCallback(
    (
      action: A2uiSafeAction,
      callbacks: {
        onNavigate: (moduleId: AppModuleId) => void;
        onOpenCommandPalette?: () => void;
      },
    ) => {
      switch (action.type) {
        case 'navigate':
          callbacks.onNavigate(action.targetModuleId as AppModuleId);
          return;
        case 'toggle-theme':
          toggleThemeQuick();
          return;
        case 'set-palette':
          selectPaletteQuick(action.paletteId);
          return;
        case 'open-command-palette':
          callbacks.onOpenCommandPalette?.();
          return;
        case 'notify':
          showToast(action.message);
          return;
        case 'open-https-url':
          showToast(`External link ready: ${action.url}`);
          return;
      }
    },
    [selectPaletteQuick, showToast, toggleThemeQuick],
  );

  const value: A2uiContextValue = {
    config,
    version,
    updatedAt,
    updatedBy,
    snapshots,
    hydrated,
    loading,
    saving,
    isDark,
    effectivePaletteId,
    activeToast,
    refreshState,
    applyUiPatch,
    runUiPrompt,
    rollbackToSnapshot,
    resetUiToDefault,
    toggleChecklistItem,
    toggleThemeQuick,
    selectPaletteQuick,
    executeA2uiAction,
    showToast,
    dismissToast,
  };

  return <A2uiContext.Provider value={value}>{children}</A2uiContext.Provider>;
}

export function useA2ui(): A2uiContextValue {
  const ctx = useContext(A2uiContext);
  if (!ctx) {
    throw new Error('useA2ui must be used within an A2uiProvider');
  }
  return ctx;
}
