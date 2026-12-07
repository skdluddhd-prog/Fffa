import {useEffect, useState} from 'react';
import type {AppModuleId} from '@/src/core/types';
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

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors cleanly
    }
  }, [isDark]);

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
      />
    </AuthProvider>
  );
}
