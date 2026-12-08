import {useEffect, useMemo, useState} from 'react';
import {Search, ArrowRight, Sun, Moon, X, Check} from 'lucide-react';
import type {AppModuleDefinition, AppModuleId} from '@/src/core/types';
import type {WorkspacePalette, WorkspacePaletteId} from '@/src/core/themePalette';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  modules: AppModuleDefinition[];
  onSelectModule: (id: AppModuleId) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  paletteId: WorkspacePaletteId;
  palettes: WorkspacePalette[];
  onSelectPalette: (id: WorkspacePaletteId) => void;
}

export function CommandPalette({
  isOpen,
  onClose,
  modules,
  onSelectModule,
  isDark,
  onToggleTheme,
  paletteId,
  palettes,
  onSelectPalette,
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
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 p-3 pt-16 backdrop-blur-xs sm:p-4 sm:pt-20"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] text-[#111318] shadow-2xl dark:text-[#F1F3F5]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[var(--k-border)] px-4 py-3">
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
            className="w-full bg-transparent text-base text-[#111318] placeholder:text-[#8A94A6] focus:outline-none dark:text-white sm:text-sm"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[var(--k-surface-muted)] hover:text-[#111318] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70dvh] overflow-y-auto p-2">
          <p className="px-3 py-1.5 text-xs font-medium text-[#6B7280] dark:text-[#8E98AC]">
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
                    className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 hover:bg-[var(--k-surface-muted)]"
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

          <div className="mt-2 border-t border-[var(--k-border)] pt-2">
            <p className="px-3 py-1.5 text-xs font-medium text-[#6B7280] dark:text-[#8E98AC]">
              Appearance &amp; Colors
            </p>
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="flex items-center gap-2.5">
                {palettes.map((pal) => {
                  const selected = pal.id === paletteId;
                  return (
                    <button
                      key={pal.id}
                      type="button"
                      onClick={() => onSelectPalette(pal.id)}
                      aria-label={`Select ${pal.label} theme`}
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-transform ${
                        selected
                          ? 'scale-105 ring-2 ring-[#111318] ring-offset-2 ring-offset-[var(--k-surface)] dark:ring-white'
                          : 'opacity-85 hover:opacity-100'
                      }`}
                      style={{backgroundColor: pal.swatchHex}}
                    >
                      {selected && <Check className="h-3.5 w-3.5 text-white" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => {
                  onToggleTheme();
                  onClose();
                }}
                className="inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#111318] dark:text-white"
              >
                {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
