import {useEffect, useRef, useState, type ReactNode} from 'react';
import {
  LayoutGrid,
  NotebookPen,
  Layers,
  Search,
  Sun,
  Moon,
  X,
  Command,
  ShieldCheck,
  Cpu,
  Globe,
  BrainCircuit,
  Radar,
  Workflow,
  Mic,
  Palette,
  Grid2x2,
  Check,
  Sparkles,
  KeyRound,
} from 'lucide-react';
import type {AppModuleDefinition, AppModuleId} from '@/src/core/types';
import type {WorkspacePalette, WorkspacePaletteId} from '@/src/core/themePalette';
import {useA2ui} from '@/src/core/a2uiContext';
import {A2uiHeaderActions} from '@/src/components/a2ui/A2uiRenderer';

interface AppShellProps {
  modules: AppModuleDefinition[];
  activeModuleId: AppModuleId;
  onSelectModule: (id: AppModuleId) => void;
  onOpenCommandPalette: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  paletteId: WorkspacePaletteId;
  palettes: WorkspacePalette[];
  onSelectPalette: (id: WorkspacePaletteId) => void;
  children: ReactNode;
}

function ModuleIcon({
  icon,
  className = 'h-4 w-4 shrink-0',
}: {
  icon: AppModuleDefinition['icon'];
  className?: string;
}) {
  if (icon === 'notebook') {
    return <NotebookPen className={className} aria-hidden="true" />;
  }
  if (icon === 'layers') {
    return <Layers className={className} aria-hidden="true" />;
  }
  if (icon === 'shield') {
    return <ShieldCheck className={className} aria-hidden="true" />;
  }
  if (icon === 'cpu') {
    return <Cpu className={className} aria-hidden="true" />;
  }
  if (icon === 'globe') {
    return <Globe className={className} aria-hidden="true" />;
  }
  if (icon === 'brain') {
    return <BrainCircuit className={className} aria-hidden="true" />;
  }
  if (icon === 'radar') {
    return <Radar className={className} aria-hidden="true" />;
  }
  if (icon === 'workflow') {
    return <Workflow className={className} aria-hidden="true" />;
  }
  if (icon === 'mic') {
    return <Mic className={className} aria-hidden="true" />;
  }
  if (icon === 'sparkles') {
    return <Sparkles className={className} aria-hidden="true" />;
  }
  if (icon === 'key') {
    return <KeyRound className={className} aria-hidden="true" />;
  }
  return <LayoutGrid className={className} aria-hidden="true" />;
}

const PHONE_PRIMARY_TABS: Array<{id: AppModuleId; shortLabel: string}> = [
  {id: 'ai-studio', shortLabel: 'AI Chat'},
  {id: 'web-forge', shortLabel: 'Forge'},
  {id: 'second-brain', shortLabel: 'Brain'},
  {id: 'flows', shortLabel: 'Flows'},
];

export function AppShell({
  modules,
  activeModuleId,
  onSelectModule,
  onOpenCommandPalette,
  isDark,
  onToggleTheme,
  paletteId,
  palettes,
  onSelectPalette,
  children,
}: AppShellProps) {
  const {config} = useA2ui();
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [colorPopoverOpen, setColorPopoverOpen] = useState(false);
  const colorPopoverRef = useRef<HTMLDivElement | null>(null);

  const brandHeading = config.appearance.customHeading.trim() || 'Kestrel OS';
  const sidebarOnRight = config.layout.sidebarPosition === 'right';
  const headerActions = config.slots.headerActions;
  const densityMainPadding =
    config.appearance.density === 'compact'
      ? 'px-2.5 pt-2.5 pb-20 sm:px-4 sm:pt-4 lg:p-5 lg:pb-8'
      : config.appearance.density === 'spacious'
        ? 'px-4 pt-5 pb-28 sm:px-6 sm:pt-7 lg:p-10 lg:pb-14'
        : 'px-3 pt-3.5 pb-24 sm:px-5 sm:pt-5 lg:p-8 lg:pb-10';

  const activeModule = modules.find((m) => m.id === activeModuleId) ?? modules[0];
  const activePalette = palettes.find((p) => p.id === paletteId) ?? palettes[0];
  const coreModules = modules.filter((m) => m.section === 'Core');
  const featureModules = modules.filter((m) => m.section === 'Features');

  const isPrimaryPhoneTab = PHONE_PRIMARY_TABS.some((t) => t.id === activeModuleId);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onOpenCommandPalette();
      } else if (event.key === 'Escape') {
        setColorPopoverOpen(false);
        setMobileSheetOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onOpenCommandPalette]);

  useEffect(() => {
    if (!colorPopoverOpen) return;
    const handlePointerOutside = (event: MouseEvent | TouchEvent) => {
      if (
        colorPopoverRef.current &&
        !colorPopoverRef.current.contains(event.target as Node)
      ) {
        setColorPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerOutside);
    document.addEventListener('touchstart', handlePointerOutside);
    return () => {
      document.removeEventListener('mousedown', handlePointerOutside);
      document.removeEventListener('touchstart', handlePointerOutside);
    };
  }, [colorPopoverOpen]);

  const handleNavSelect = (id: AppModuleId) => {
    onSelectModule(id);
    setMobileSheetOpen(false);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };

  const sidebarContent = (
    <div
      className={`flex h-full flex-col justify-between bg-[var(--k-surface)] ${
        sidebarOnRight ? 'border-l border-[var(--k-border)]' : 'border-r border-[var(--k-border)]'
      }`}
    >
      <div className="overflow-y-auto">
        {/* Workspace Identity */}
        <div className="flex h-14 items-center justify-between border-b border-[var(--k-border)] px-5">
          <button
            type="button"
            onClick={() => handleNavSelect('overview')}
            className="flex min-w-0 items-center gap-2.5 font-display text-base font-bold tracking-tight text-[#111318] dark:text-white whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--k-accent)]"
          >
            <span
              aria-hidden="true"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold text-white shadow-xs"
              style={{backgroundColor: activePalette.swatchHex}}
            >
              K
            </span>
            <span className="truncate">{brandHeading}</span>
          </button>
        </div>

        {/* Navigation Groups */}
        <nav aria-label="Workspace modules" className="space-y-6 p-3.5">
          <div>
            <p className="px-2.5 text-xs font-medium text-[#6B7280] dark:text-[#8E98AC]">
              Workspace
            </p>
            <ul className="mt-2 space-y-1">
              {coreModules.map((mod) => {
                const isActive = mod.id === activeModuleId;
                return (
                  <li key={mod.id}>
                    <button
                      type="button"
                      onClick={() => handleNavSelect(mod.id)}
                      aria-current={isActive ? 'page' : undefined}
                      style={isActive ? {backgroundColor: 'var(--k-accent)'} : undefined}
                      className={`flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--k-accent)] ${
                        isActive
                          ? 'text-white shadow-xs'
                          : 'text-[#474D59] hover:bg-[var(--k-surface-muted)] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white'
                      }`}
                    >
                      <ModuleIcon icon={mod.icon} />
                      <span className="truncate">{mod.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div>
            <p className="px-2.5 text-xs font-medium text-[#6B7280] dark:text-[#8E98AC]">
              Modules
            </p>
            <ul className="mt-2 space-y-1">
              {featureModules.map((mod) => {
                const isActive = mod.id === activeModuleId;
                return (
                  <li key={mod.id}>
                    <button
                      type="button"
                      onClick={() => handleNavSelect(mod.id)}
                      aria-current={isActive ? 'page' : undefined}
                      style={isActive ? {backgroundColor: 'var(--k-accent)'} : undefined}
                      className={`flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--k-accent)] ${
                        isActive
                          ? 'text-white shadow-xs'
                          : 'text-[#474D59] hover:bg-[var(--k-surface-muted)] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:text-white'
                      }`}
                    >
                      <ModuleIcon icon={mod.icon} />
                      <span className="truncate">{mod.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </nav>
      </div>

      {/* Bottom Desktop Background & Color Picker */}
      <div className="border-t border-[var(--k-border)] p-4">
        <p className="text-[11px] font-semibold text-[#525866] dark:text-[#9CA3AF]">
          Background Theme
        </p>
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2" role="group" aria-label="Workspace color palette">
            {palettes.map((pal) => {
              const selected = pal.id === paletteId;
              return (
                <button
                  key={pal.id}
                  type="button"
                  title={pal.label}
                  aria-label={`Select ${pal.label} background theme`}
                  aria-pressed={selected}
                  onClick={() => onSelectPalette(pal.id)}
                  className={`relative inline-flex h-7 w-7 items-center justify-center rounded-full transition-transform ${
                    selected
                      ? 'scale-110 ring-2 ring-[#111318] ring-offset-2 ring-offset-[var(--k-surface)] dark:ring-white'
                      : 'opacity-80 hover:scale-105 hover:opacity-100'
                  }`}
                  style={{backgroundColor: pal.swatchHex}}
                >
                  {selected && <Check className="h-3.5 w-3.5 text-white" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <span className="font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
            {modules.length} apps
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-dvh text-[#111318] dark:text-[#F1F3F5]">
      {/* Desktop Persistent Sidebar */}
      <aside
        className={`hidden w-64 shrink-0 lg:sticky lg:top-0 lg:block lg:h-screen ${
          sidebarOnRight ? 'lg:order-2' : 'lg:order-1'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Main Content Column */}
      <div className={`flex min-w-0 flex-1 flex-col ${sidebarOnRight ? 'lg:order-1' : 'lg:order-2'}`}>
        {/* Compact Sticky Top App Bar (52px mobile / 56px desktop) */}
        <header className="sticky top-0 z-30 flex h-[52px] items-center justify-between gap-2 border-b border-[var(--k-border)] bg-[var(--k-surface)]/88 px-3.5 backdrop-blur-xl md:h-14 md:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileSheetOpen(true)}
              aria-label="Open apps and appearance drawer"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#111318] transition-colors active:scale-95 dark:text-white lg:hidden shrink-0"
            >
              <Grid2x2 className="h-4 w-4" aria-hidden="true" />
            </button>

            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden max-w-[140px] truncate text-[#6B7280] dark:text-[#8E98AC] sm:inline shrink-0">
                {brandHeading}
              </span>
              <span
                aria-hidden="true"
                className="hidden text-[#CBD2DF] dark:text-[#333B4D] sm:inline"
              >
                /
              </span>
              <span className="truncate font-display text-[15px] font-bold tracking-tight text-[#111318] dark:text-white sm:text-base">
                {activeModule?.label ?? 'Overview'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {headerActions.length > 0 && (
              <div className="hidden md:flex md:max-w-[360px] xl:max-w-[520px]">
                <A2uiHeaderActions
                  actions={headerActions}
                  onNavigate={handleNavSelect}
                  onOpenCommandPalette={onOpenCommandPalette}
                />
              </div>
            )}
            <button
              type="button"
              onClick={() => handleNavSelect('ai-vault')}
              aria-label="Open AI Key Vault"
              style={
                activeModuleId === 'ai-vault'
                  ? {backgroundColor: 'var(--k-accent)', borderColor: 'var(--k-accent)'}
                  : undefined
              }
              className={`inline-flex h-10 min-w-[40px] items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors active:scale-95 sm:px-3 whitespace-nowrap shrink-0 ${
                activeModuleId === 'ai-vault'
                  ? 'text-white shadow-xs'
                  : 'border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#111318] hover:border-[var(--k-accent)] dark:text-white'
              }`}
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">AI Keys</span>
            </button>

            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="Search modules and commands"
              className="inline-flex h-10 min-w-[40px] items-center justify-center gap-2 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 text-xs font-medium text-[#474D59] transition-colors hover:text-[#111318] active:scale-95 dark:text-[#B4BCC8] dark:hover:text-white sm:px-3 whitespace-nowrap shrink-0"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Quick Jump</span>
              <kbd className="hidden items-center gap-0.5 rounded border border-[var(--k-border)] bg-[var(--k-surface)] px-1.5 py-0.5 font-mono text-[11px] text-[#6B7280] dark:text-[#9CA3AF] md:inline-flex">
                <Command className="h-2.5 w-2.5" aria-hidden="true" />K
              </kbd>
            </button>

            {/* Color & Background Theme Switcher Trigger */}
            <div ref={colorPopoverRef} className="relative">
              <button
                type="button"
                onClick={() => setColorPopoverOpen((prev) => !prev)}
                aria-expanded={colorPopoverOpen}
                aria-label="Change background and accent colors"
                className="inline-flex h-10 min-w-[40px] items-center justify-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-2.5 text-xs font-medium text-[#111318] transition-colors active:scale-95 dark:text-white shrink-0"
              >
                <span
                  aria-hidden="true"
                  className="h-4 w-4 rounded-full ring-2 ring-white/80 dark:ring-black/40"
                  style={{backgroundColor: activePalette.swatchHex}}
                />
                <Palette className="hidden h-3.5 w-3.5 text-[#525866] dark:text-[#9CA3AF] sm:block" />
              </button>

              {colorPopoverOpen && (
                <div
                  role="dialog"
                  aria-label="Workspace color themes"
                  className="absolute right-0 top-12 z-50 w-64 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-3.5 shadow-2xl"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-xs font-bold text-[#111318] dark:text-white">
                      Background &amp; Color
                    </span>
                    <span className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                      {activePalette.label}
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-5 gap-2">
                    {palettes.map((pal) => {
                      const selected = pal.id === paletteId;
                      return (
                        <button
                          key={pal.id}
                          type="button"
                          onClick={() => {
                            onSelectPalette(pal.id);
                            setColorPopoverOpen(false);
                          }}
                          aria-label={`Apply ${pal.label} theme`}
                          className={`flex h-10 w-10 items-center justify-center rounded-full transition-transform ${
                            selected
                              ? 'scale-105 ring-2 ring-[#111318] ring-offset-2 ring-offset-[var(--k-surface)] dark:ring-white'
                              : 'hover:scale-105'
                          }`}
                          style={{backgroundColor: pal.swatchHex}}
                        >
                          {selected && <Check className="h-4 w-4 text-white" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#474D59] transition-colors hover:text-[#111318] active:scale-95 dark:text-[#B4BCC8] dark:hover:text-white shrink-0"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Mobile Header Actions Strip (prevents 375px header overflow) */}
        {headerActions.length > 0 && (
          <div className="border-b border-[var(--k-border)] bg-[var(--k-surface)]/75 px-3.5 py-2 md:hidden">
            <A2uiHeaderActions
              actions={headerActions}
              onNavigate={handleNavSelect}
              onOpenCommandPalette={onOpenCommandPalette}
            />
          </div>
        )}

        {/* Active Module Viewport (Bottom-padded on mobile to clear Fixed Bottom Tab Bar) */}
        <main className={`flex-1 ${densityMainPadding}`}>
          <div className="mx-auto w-full max-w-[1200px]">{children}</div>
        </main>
      </div>

      {/* Mobile Fixed Thumb-Zone Bottom Tab Bar (< 1024px) */}
      {(() => {
        const visibleTabs = PHONE_PRIMARY_TABS.filter((tab) =>
          modules.some((m) => m.id === tab.id),
        );
        return (
          <nav
            aria-label="Primary phone navigation"
            className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--k-border)] bg-[var(--k-surface)]/92 backdrop-blur-xl pb-[env(safe-area-inset-bottom)] lg:hidden"
          >
            <div
              className="grid h-[60px] items-stretch"
              style={{
                gridTemplateColumns: `repeat(${visibleTabs.length + 1}, minmax(0, 1fr))`,
              }}
            >
              {visibleTabs.map((tab) => {
                const mod = modules.find((m) => m.id === tab.id);
                if (!mod) return null;
                const isActive = activeModuleId === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleNavSelect(tab.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold transition-colors active:scale-95 ${
                      isActive
                        ? 'text-[var(--k-accent)] dark:text-[#60A5FA]'
                        : 'text-[#525866] dark:text-[#9CA3AF]'
                    }`}
                  >
                    <span
                      className={`inline-flex h-7 w-11 items-center justify-center rounded-full transition-colors ${
                        isActive
                          ? 'bg-[var(--k-accent-soft)] text-[var(--k-accent)] dark:text-white'
                          : ''
                      }`}
                    >
                      <ModuleIcon icon={mod.icon} className="h-[18px] w-[18px]" />
                    </span>
                    <span className="truncate leading-none">{tab.shortLabel}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setMobileSheetOpen(true)}
                aria-expanded={mobileSheetOpen}
                className={`flex flex-col items-center justify-center gap-1 px-1 text-[11px] font-semibold transition-colors active:scale-95 ${
                  !isPrimaryPhoneTab || mobileSheetOpen
                    ? 'text-[var(--k-accent)] dark:text-[#60A5FA]'
                    : 'text-[#525866] dark:text-[#9CA3AF]'
                }`}
              >
                <span
                  className={`inline-flex h-7 w-11 items-center justify-center rounded-full transition-colors ${
                    !isPrimaryPhoneTab || mobileSheetOpen
                      ? 'bg-[var(--k-accent-soft)] text-[var(--k-accent)] dark:text-white'
                      : ''
                  }`}
                >
                  <Grid2x2 className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <span className="truncate leading-none">Apps</span>
              </button>
            </div>
          </nav>
        );
      })()}

      {/* Phone Rounded Bottom Sheet: All Apps + Appearance & Colors */}
      {mobileSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="All workspace apps and colors"
        >
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
            onClick={() => setMobileSheetOpen(false)}
          />
          <div className="relative z-10 max-h-[86dvh] overflow-y-auto rounded-t-3xl border-t border-[var(--k-border)] bg-[var(--k-surface)] px-4 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl">
            {/* Sheet Drag Handle */}
            <div className="mx-auto mb-3 h-1.5 w-11 rounded-full bg-[#CBD5E1] dark:bg-[#334155]" />

            <div className="flex items-center justify-between gap-2 pb-3">
              <div>
                <h2 className="font-display text-base font-bold text-[#111318] dark:text-white">
                  All Workspace Apps
                </h2>
                <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  Tap any module or switch workspace background colors
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                aria-label="Close apps drawer"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#111318] dark:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Background Color & Light/Dark Controls inside Bottom Sheet */}
            <div className="mb-4 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#111318] dark:text-white">
                  Background &amp; Accent · {activePalette.label}
                </span>
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface)] px-2.5 text-xs font-medium text-[#111318] dark:text-white"
                >
                  {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                  <span>{isDark ? 'Light' : 'Dark'}</span>
                </button>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2">
                {palettes.map((pal) => {
                  const selected = pal.id === paletteId;
                  return (
                    <button
                      key={pal.id}
                      type="button"
                      onClick={() => onSelectPalette(pal.id)}
                      aria-label={`Select ${pal.label} background color`}
                      className={`flex h-11 w-11 items-center justify-center rounded-full transition-transform ${
                        selected
                          ? 'scale-105 ring-2 ring-[#111318] ring-offset-2 ring-offset-[var(--k-surface-muted)] dark:ring-white'
                          : 'opacity-85 hover:opacity-100'
                      }`}
                      style={{backgroundColor: pal.swatchHex}}
                    >
                      {selected && <Check className="h-4 w-4 text-white" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* All 10 Apps Grid */}
            <div className="grid grid-cols-2 gap-2.5">
              {modules.map((mod) => {
                const isActive = mod.id === activeModuleId;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => handleNavSelect(mod.id)}
                    style={
                      isActive
                        ? {
                            backgroundColor: 'var(--k-accent)',
                            borderColor: 'var(--k-accent)',
                          }
                        : undefined
                    }
                    className={`flex min-h-[60px] items-center gap-3 rounded-2xl border p-3 text-left transition-transform active:scale-98 ${
                      isActive
                        ? 'text-white shadow-sm'
                        : 'border-[var(--k-border)] bg-[var(--k-surface-muted)] text-[#111318] dark:text-white'
                    }`}
                  >
                    <span
                      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-[var(--k-surface)] text-[var(--k-accent)] dark:text-[#60A5FA]'
                      }`}
                    >
                      <ModuleIcon icon={mod.icon} className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold leading-tight">{mod.label}</p>
                      <p
                        className={`mt-0.5 truncate text-[11px] leading-tight ${
                          isActive ? 'text-white/80' : 'text-[#6B7280] dark:text-[#9CA3AF]'
                        }`}
                      >
                        {mod.section}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
