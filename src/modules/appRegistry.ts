import type {AppModuleDefinition} from '@/src/core/types';
import {OverviewModule} from '@/src/modules/overview/OverviewModule';
import {ScratchpadModule} from '@/src/modules/scratchpad/ScratchpadModule';
import {AiStudioModule} from '@/src/modules/ai-studio/AiStudioModule';
import {SecurityModule} from '@/src/modules/security/SecurityModule';
import {SystemHubModule} from '@/src/modules/system-hub/SystemHubModule';

/**
 * Central App Module Registry.
 * Every new personal feature added in future steps registers here as an isolated module
 * without modifying any existing module's implementation.
 */
export const APP_MODULES: AppModuleDefinition[] = [
  {
    id: 'overview',
    label: 'Overview',
    section: 'Core',
    description: 'Workspace home, live clock, and quick note capture',
    icon: 'layout',
    component: OverviewModule,
  },
  {
    id: 'scratchpad',
    label: 'Scratchpad',
    section: 'Core',
    description: 'Private local notes, drafts, and pinned snippets',
    icon: 'notebook',
    component: ScratchpadModule,
  },
  {
    id: 'ai-studio',
    label: 'AI Chat Studio',
    section: 'Features',
    description: 'Multi-model AI chat workspace with verified server keys & streaming',
    icon: 'layers',
    component: AiStudioModule,
  },
  {
    id: 'security',
    label: 'Passkey Security',
    section: 'Features',
    description: 'Biometric WebAuthn passkeys and private workspace session lock',
    icon: 'shield',
    component: SecurityModule,
  },
  {
    id: 'system-hub',
    label: 'System Hub',
    section: 'Features',
    description: 'Multi-cloud orchestrator, BrowserPod runner, dual DB & S3 storage',
    icon: 'cpu',
    component: SystemHubModule,
  },
];
