import {useEffect, useState, type ReactNode} from 'react';
import {
  LayoutGrid,
  NotebookPen,
  Layers,
  Search,
  Sun,
  Moon,
  Menu,
  X,
  Command,
  ShieldCheck,
  Cpu,
  Globe,
  BrainCircuit,
  Radar,
  Workflow,
  Mic,
} from 'lucide-react';
import type {AppModuleDefinition, AppModuleId} from '@/src/core/types';

interface AppShellProps {
  modules: AppModuleDefinition[];
  activeModuleId: AppModuleId;
  onSelectModule: (id: AppModuleId) => void;
  onOpenCommandPalette: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  children: ReactNode;
}

function ModuleIcon({icon}: {icon: AppModuleDefinition['icon']}) {
  if (icon === 'notebook') {
    return <NotebookPen className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
  if (icon === 'layers') {
    return <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
  if (icon === 'shield') {
    return <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
  if (icon === 'cpu') {
    return <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
  if (icon === 'globe') {
    return <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
  if (icon === 'brain') {
    return <BrainCircuit className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
  if (icon === 'radar') {
    return <Radar className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
  if (icon === 'workflow') {
    return <Workflow className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
  if (icon === 'mic') {
    return <Mic className="h-4 w-4 shrink-0" aria-hidden="true" />;
  }
  return <LayoutGrid className="h-4 w-4 shrink-0" aria-hidden="true" />;
}

export function AppShell({
  modules,
  activeModuleId,
  onSelectModule,
  onOpenCommandPalette,
  isDark,
  onToggleTheme,
  children,
}: AppShellProps) {
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const activeModule = modules.find((m) => m.id === activeModuleId) ?? modules[0];
  const coreModules = modules.filter((m) => m.section === 'Core');
  const featureModules = modules.filter((m) => m.section === 'Features');

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onOpenCommandPalette();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onOpenCommandPalette]);

  const handleNavSelect = (id: AppModuleId) => {
    onSelectModule(id);
    setMobileSidebarOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white dark:bg-[#11141B] border-r border-[#E4E7EC] dark:border-[#1E2330]">
      <div>
        {/* Workspace Identity */}
        <div className="flex h-14 items-center justify-between border-b border-[#E4E7EC] dark:border-[#1E2330] px-5">
          <button
            type="button"
            onClick={() => handleNavSelect('overview')}
            className="font-display text-base font-bold tracking-tight text-[#111318] dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF]"
          >
            Kestrel OS
          </button>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            aria-label="Close navigation"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#525866] hover:bg-[#F3F4F6] dark:text-[#9CA3AF] dark:hover:bg-[#1A1F2B] lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Groups */}
        <nav aria-label="Workspace modules" className="space-y-6 p-3.5">
          <div>
            <p className="px-2.5 text-xs font-medium text-[#6B7280] dark:text-[#7D8596]">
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
                      className={`flex min-h-[40px] w-full items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] ${
                        isActive
                          ? 'bg-[#111318] text-white dark:bg-[#1E40AF] dark:text-white'
                          : 'text-[#474D59] hover:bg-[#F3F4F6] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:bg-[#1A1F2B] dark:hover:text-white'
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
            <p className="px-2.5 text-xs font-medium text-[#6B7280] dark:text-[#7D8596]">
              Custom Modules
            </p>
            {featureModules.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {featureModules.map((mod) => {
                  const isActive = mod.id === activeModuleId;
                  return (
                    <li key={mod.id}>
                      <button
                        type="button"
                        onClick={() => handleNavSelect(mod.id)}
                        aria-current={isActive ? 'page' : undefined}
                        className={`flex min-h-[40px] w-full items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] ${
                          isActive
                            ? 'bg-[#111318] text-white dark:bg-[#1E40AF] dark:text-white'
                            : 'text-[#474D59] hover:bg-[#F3F4F6] hover:text-[#111318] dark:text-[#B4BCC8] dark:hover:bg-[#1A1F2B] dark:hover:text-white'
                        }`}
                      >
                        <ModuleIcon icon={mod.icon} />
                        <span className="truncate">{mod.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-2 px-2.5 text-xs leading-relaxed text-[#6B7280] dark:text-[#7D8596]">
                Each feature you request next mounts cleanly into this section.
              </p>
            )}
          </div>
        </nav>
      </div>

      {/* Bottom private workspace indicator */}
      <div className="border-t border-[#E4E7EC] dark:border-[#1E2330] p-4">
        <div className="flex items-center justify-between text-xs text-[#525866] dark:text-[#9CA3AF]">
          <span>Private App Mode</span>
          <span className="font-mono tabular-nums">{modules.length} active</span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F6F7F9] text-[#111318] dark:bg-[#0B0D11] dark:text-[#F1F3F5]">
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile Drawer Overlay */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Workspace navigation"
        >
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <div className="relative z-10 h-full w-72 max-w-[85vw]">{sidebarContent}</div>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top App Bar (Breadcrumb Left · Actions Right) */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-[#E4E7EC] bg-white/95 px-4 backdrop-blur-md dark:border-[#1E2330] dark:bg-[#11141B]/95 md:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E4E7EC] text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232938] dark:text-[#F1F3F5] dark:hover:bg-[#1A1F2B] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-[#6B7280] dark:text-[#7D8596] sm:inline whitespace-nowrap shrink-0">
                Personal Workspace
              </span>
              <span
                aria-hidden="true"
                className="hidden text-[#CBD2DF] dark:text-[#333B4D] sm:inline"
              >
                /
              </span>
              <span className="truncate font-semibold text-[#111318] dark:text-white">
                {activeModule?.label ?? 'Overview'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-[#E4E7EC] bg-[#F6F7F9] px-3 py-1.5 text-xs font-medium text-[#474D59] transition-colors duration-150 hover:border-[#CBD2DF] hover:text-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#B4BCC8] dark:hover:border-[#3A4358] dark:hover:text-white whitespace-nowrap shrink-0"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Quick Jump</span>
              <kbd className="hidden items-center gap-0.5 rounded border border-[#D5DBE5] bg-white px-1.5 py-0.5 font-mono text-[11px] text-[#6B7280] dark:border-[#2D3548] dark:bg-[#0F1218] dark:text-[#9CA3AF] md:inline-flex">
                <Command className="h-2.5 w-2.5" aria-hidden="true" />K
              </kbd>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-lg border border-[#E4E7EC] bg-white text-[#474D59] transition-colors duration-150 hover:bg-[#F3F4F6] hover:text-[#111318] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#B4BCC8] dark:hover:bg-[#1F2533] dark:hover:text-white shrink-0"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-5 md:p-8 lg:p-10">
          <div className="mx-auto w-full max-w-[1200px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
