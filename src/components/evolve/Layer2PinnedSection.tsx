import {useCallback, useEffect, useState} from 'react';
import type {SandboxModuleDTO} from '@/shared/layer2Schema';
import {SandboxWidgetRunner} from '@/src/components/evolve/SandboxWidgetRunner';

export const LAYER2_UPDATED_EVENT = 'kestrel-layer2-updated';

export function emitLayer2Updated(): void {
  window.dispatchEvent(new CustomEvent(LAYER2_UPDATED_EVENT));
}

export function Layer2PinnedSection({
  placement,
  onOpenSecurity,
}: {
  placement: 'overview' | 'self-evolve';
  onOpenSecurity?: () => void;
}) {
  const [modules, setModules] = useState<SandboxModuleDTO[]>([]);

  const loadPinned = useCallback(async () => {
    try {
      const resp = await fetch('/api/evolve/layer2/modules');
      if (!resp.ok) return;
      const data = (await resp.json()) as {modules?: SandboxModuleDTO[]};
      setModules(Array.isArray(data.modules) ? data.modules : []);
    } catch {
      // Ignore network hiccup
    }
  }, []);

  useEffect(() => {
    void loadPinned();
    const handler = () => void loadPinned();
    window.addEventListener(LAYER2_UPDATED_EVENT, handler);
    return () => window.removeEventListener(LAYER2_UPDATED_EVENT, handler);
  }, [loadPinned]);

  const pinned = modules.filter(
    (m) => m.enabled && (m.pinnedTo === placement || m.pinnedTo === 'both'),
  );

  if (pinned.length === 0) return null;

  return (
    <section aria-label="Pinned sandbox micro-apps" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {pinned.map((mod) => (
        <SandboxWidgetRunner
          key={mod.id}
          moduleItem={mod}
          onOpenSecurity={onOpenSecurity}
          onExecuted={(updated) => {
            setModules((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
          }}
        />
      ))}
    </section>
  );
}
