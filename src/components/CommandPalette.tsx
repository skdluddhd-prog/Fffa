import {useEffect, useMemo, useState} from 'react';
import {Search, ArrowRight, Sun, Moon, X} from 'lucide-react';
import type {AppModuleDefinition, AppModuleId} from '@/src/core/types';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  modules: AppModuleDefinition[];
  onSelectModule: (id: AppModuleId) => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

export function CommandPalette({
  isOpen,
  onClose,
  modules,
  onSelectModule,
  isDark,
  onToggleTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return modules;
    return modules.filter(
      (mod) =>
        mod.label.toLowerCase().includes(q) || mod.description.toLowerCase().includes(q),
    );
  }, [modules, query]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick command palette"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 p-4 pt-20 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-[#E4E7EC] bg-white text-[#111318] shadow-2xl dark:border-[#232938] dark:bg-[#11141B] dark:text-[#F1F3F5]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[#E4E7EC] px-4 py-3 dark:border-[#232938]">
          <Search className="h-4 w-4 shrink-0 text-[#6B7280]" aria-hidden="true" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && filteredModules.length > 0) {
                e.preventDefault();
                onSelectModule(filteredModules[0].id);
                onClose();
              }
            }}
            placeholder="Jump to a module or action..."
            className="w-full bg-transparent text-sm text-[#111318] placeholder:text-[#8A94A6] focus:outline-none dark:text-white"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111318] dark:hover:bg-[#1A1F2B] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          <p className="px-3 py-1.5 text-xs font-medium text-[#6B7280] dark:text-[#7D8596]">
            Installed Modules
          </p>
          {filteredModules.length > 0 ? (
            <ul className="space-y-1">
              {filteredModules.map((mod) => (
                <li key={mod.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectModule(mod.id);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 hover:bg-[#F3F4F6] dark:hover:bg-[#1A1F2B]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#111318] dark:text-white">
                        {mod.label}
                      </p>
                      <p className="truncate text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                        {mod.description}
                      </p>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-[#6B7280]" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 py-4 text-center text-xs text-[#6B7280]">
              No matching modules found.
            </p>
          )}

          <div className="mt-2 border-t border-[#E4E7EC] pt-2 dark:border-[#232938]">
            <p className="px-3 py-1.5 text-xs font-medium text-[#6B7280] dark:text-[#7D8596]">
              Preferences
            </p>
            <button
              type="button"
              onClick={() => {
                onToggleTheme();
                onClose();
              }}
              className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 hover:bg-[#F3F4F6] dark:hover:bg-[#1A1F2B]"
            >
              <div className="flex items-center gap-2.5 text-sm font-medium text-[#111318] dark:text-white">
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                <span>{isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
              </div>
              <span className="font-mono text-xs text-[#6B7280]">Theme</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
