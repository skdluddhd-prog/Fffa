import {useEffect, useState} from 'react';
import type {AppModuleId} from '@/src/core/types';
import {
  getPaletteById,
  PALETTE_STORAGE_KEY,
  WORKSPACE_PALETTES,
  type WorkspacePaletteId,
} from '@/src/core/themePalette';
import {APP_MODULES} from '@/src/modules/appRegistry';
import {AppShell} from '@/src/components/layout/AppShell';
import {CommandPalette} from '@/src/components/CommandPalette';
import {AuthProvider} from '@/src/core/authContext';

const THEME_STORAGE_KEY = 'kestrel_workspace_theme';

export default function App() {
  const [activeModuleId, setActiveModuleId] = useState<AppModuleId>('ai-studio');
  const [commandOpen, setCommandOpen] = useState(false);
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });
  const [paletteId, setPaletteId] = useState<WorkspacePaletteId>(() => {
    try {
      const saved = window.localStorage.getItem(PALETTE_STORAGE_KEY);
      return getPaletteById(saved).id;
    } catch {
      return 'arctic-cobalt';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }

    const palette = getPaletteById(paletteId);
    const tokens = isDark ? palette.dark : palette.light;
    root.style.setProperty('--k-bg', tokens.bg);
    root.style.setProperty('--k-bg-glow', tokens.bgGlow);
    root.style.setProperty('--k-surface', tokens.surface);
    root.style.setProperty('--k-surface-muted', tokens.surfaceMuted);
    root.style.setProperty('--k-border', tokens.border);
    root.style.setProperty('--k-accent', tokens.accent);
    root.style.setProperty('--k-accent-hover', tokens.accentHover);
    root.style.setProperty('--k-accent-soft', tokens.accentSoft);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', tokens.themeColor);
    }

    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
      window.localStorage.setItem(PALETTE_STORAGE_KEY, palette.id);
    } catch {
      // Ignore storage errors cleanly
    }
  }, [isDark, paletteId]);

  const activeModule =
    APP_MODULES.find((mod) => mod.id === activeModuleId) ?? APP_MODULES[0];
  const ActiveComponent = activeModule.component;

  return (
    <AuthProvider>
      <AppShell
        modules={APP_MODULES}
        activeModuleId={activeModule.id}
        onSelectModule={setActiveModuleId}
        onOpenCommandPalette={() => setCommandOpen(true)}
        isDark={isDark}
        onToggleTheme={() => setIsDark((prev) => !prev)}
        paletteId={paletteId}
        palettes={WORKSPACE_PALETTES}
        onSelectPalette={setPaletteId}
      >
        <ActiveComponent onNavigate={setActiveModuleId} />
      </AppShell>

      <CommandPalette
        isOpen={commandOpen}
        onClose={() => setCommandOpen(false)}
        modules={APP_MODULES}
        onSelectModule={setActiveModuleId}
        isDark={isDark}
        onToggleTheme={() => setIsDark((prev) => !prev)}
        paletteId={paletteId}
        palettes={WORKSPACE_PALETTES}
        onSelectPalette={setPaletteId}
      />
    </AuthProvider>
  );
}
