import {useEffect, useMemo, useRef, useState} from 'react';
import type {AppModuleId} from '@/src/core/types';
import {WORKSPACE_PALETTES} from '@/src/core/themePalette';
import {APP_MODULES} from '@/src/modules/appRegistry';
import {AppShell} from '@/src/components/layout/AppShell';
import {CommandPalette} from '@/src/components/CommandPalette';
import {AuthProvider} from '@/src/core/authContext';
import {A2uiProvider, useA2ui} from '@/src/core/a2uiContext';
import {A2uiToastBanner} from '@/src/components/a2ui/A2uiRenderer';

const PROTECTED_MODULE_IDS = new Set(['ai-vault', 'self-evolve', 'security']);

function WorkspaceRoot() {
  const {
    config,
    hydrated,
    isDark,
    effectivePaletteId,
    toggleThemeQuick,
    selectPaletteQuick,
  } = useA2ui();

  const [activeModuleId, setActiveModuleId] = useState<AppModuleId>('ai-studio');
  const [commandOpen, setCommandOpen] = useState(false);
  const userNavigatedRef = useRef(false);
  const appliedInitialDefaultRef = useRef(false);

  const visibleModules = useMemo(() => {
    const hidden = new Set(config.layout.hiddenModules);
    return APP_MODULES.filter(
      (mod) => PROTECTED_MODULE_IDS.has(mod.id) || !hidden.has(mod.id),
    );
  }, [config.layout.hiddenModules]);

  useEffect(() => {
    if (!hydrated || appliedInitialDefaultRef.current || userNavigatedRef.current) return;
    appliedInitialDefaultRef.current = true;
    const desired = config.layout.defaultModule;
    if (desired && visibleModules.some((m) => m.id === desired)) {
      setActiveModuleId(desired as AppModuleId);
    }
  }, [config.layout.defaultModule, hydrated, visibleModules]);

  const handleSelectModule = (id: AppModuleId) => {
    userNavigatedRef.current = true;
    setActiveModuleId(id);
  };

  const activeModule =
    visibleModules.find((mod) => mod.id === activeModuleId) ??
    visibleModules[0] ??
    APP_MODULES[0];
  const ActiveComponent = activeModule.component;

  return (
    <>
      <AppShell
        modules={visibleModules}
        activeModuleId={activeModule.id}
        onSelectModule={handleSelectModule}
        onOpenCommandPalette={() => setCommandOpen(true)}
        isDark={isDark}
        onToggleTheme={toggleThemeQuick}
        paletteId={effectivePaletteId}
        palettes={WORKSPACE_PALETTES}
        onSelectPalette={selectPaletteQuick}
      >
        <ActiveComponent onNavigate={handleSelectModule} />
      </AppShell>

      <CommandPalette
        isOpen={commandOpen}
        onClose={() => setCommandOpen(false)}
        modules={visibleModules}
        onSelectModule={handleSelectModule}
        isDark={isDark}
        onToggleTheme={toggleThemeQuick}
        paletteId={effectivePaletteId}
        palettes={WORKSPACE_PALETTES}
        onSelectPalette={selectPaletteQuick}
      />

      <A2uiToastBanner />
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <A2uiProvider>
        <WorkspaceRoot />
      </A2uiProvider>
    </AuthProvider>
  );
}
