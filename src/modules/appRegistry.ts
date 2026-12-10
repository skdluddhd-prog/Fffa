import type {AppModuleDefinition} from '@/src/core/types';
import {OverviewModule} from '@/src/modules/overview/OverviewModule';
import {ScratchpadModule} from '@/src/modules/scratchpad/ScratchpadModule';
import {AiStudioModule} from '@/src/modules/ai-studio/AiStudioModule';
import {SecurityModule} from '@/src/modules/security/SecurityModule';
import {SystemHubModule} from '@/src/modules/system-hub/SystemHubModule';
import {WebForgeModule} from '@/src/modules/web-forge/WebForgeModule';
import {SecondBrainModule} from '@/src/modules/second-brain/SecondBrainModule';
import {ResearchWarRoomModule} from '@/src/modules/research-war-room/ResearchWarRoomModule';
import {FlowsModule} from '@/src/modules/flows/FlowsModule';
import {VoiceCopilotModule} from '@/src/modules/voice-copilot/VoiceCopilotModule';
import {SelfEvolveModule} from '@/src/modules/self-evolve/SelfEvolveModule';
import {AiVaultModule} from '@/src/modules/ai-vault/AiVaultModule';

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
    id: 'ai-vault',
    label: 'AI Key Vault',
    section: 'Core',
    description: 'Unlimited API keys for Gemini, OpenAI, Claude, DeepSeek, Groq & any custom AI',
    icon: 'key',
    component: AiVaultModule,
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
    id: 'self-evolve',
    label: 'Self-Evolve',
    section: 'Features',
    description: '3-Layer Self-Evolving control plane, Owner Lock & Unlimited AI Key Vault',
    icon: 'sparkles',
    component: SelfEvolveModule,
  },
  {
    id: 'web-forge',
    label: 'Web Forge',
    section: 'Features',
    description: 'Multi-AI website creator, screenshot-to-site, live preview, audit & ZIP export',
    icon: 'globe',
    component: WebForgeModule,
  },
  {
    id: 'second-brain',
    label: 'Second Brain',
    section: 'Features',
    description: 'Private knowledge vault, hybrid RAG memory, URL reader & interactive graph',
    icon: 'brain',
    component: SecondBrainModule,
  },
  {
    id: 'research-war-room',
    label: 'Research War Room',
    section: 'Features',
    description: 'Autonomous multi-agent deep research, fact-check ledger & HTML/MD dossiers',
    icon: 'radar',
    component: ResearchWarRoomModule,
  },
  {
    id: 'flows',
    label: 'Kestrel Flows',
    section: 'Features',
    description: 'Visual multi-AI workflow DAG builder, conditions, webhooks & workspace sinks',
    icon: 'workflow',
    component: FlowsModule,
  },
  {
    id: 'voice-copilot',
    label: 'Live Voice Co-Pilot',
    section: 'Features',
    description: 'Gemini Live duplex voice & vision, live translator, dual-speaker TTS & transcribe',
    icon: 'mic',
    component: VoiceCopilotModule,
  },
  {
    id: 'security',
    label: 'Passkey Security',
    section: 'Features',
    description: 'Owner passcode lock, biometric WebAuthn passkeys & workspace session lock',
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
