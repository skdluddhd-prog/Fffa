import crypto from 'crypto';
import {
  DEFAULT_A2UI_CONFIG,
  sanitizeA2uiConfig,
  sanitizeHexColor,
  type A2uiConfig,
  type A2uiHeaderAction,
  type A2uiIconName,
  type A2uiPaletteId,
  type A2uiWidget,
} from '../../shared/a2uiSchema.ts';
import {executeWithFailover, type ModelTarget} from '../aiExecutor.ts';
import {collectConfiguredSlots} from '../aiProviders.ts';

export interface Layer1PromptCompileResult {
  mode: 'ai' | 'local-compiler';
  usedTarget: ModelTarget | null;
  summary: string;
  changes: string[];
  config: A2uiConfig;
  fallbackNote?: string;
}

const KNOWN_MODULES: Array<{id: string; label: string; keywords: string[]; icon: A2uiIconName}> = [
  {id: 'overview', label: 'Overview', keywords: ['overview', 'home', 'হোম'], icon: 'compass'},
  {id: 'scratchpad', label: 'Scratchpad', keywords: ['scratchpad', 'notes', 'নোট'], icon: 'plus'},
  {id: 'ai-studio', label: 'AI Chat', keywords: ['ai-studio', 'ai chat', 'chat', 'চ্যাট'], icon: 'sparkles'},
  {id: 'self-evolve', label: 'Self-Evolve', keywords: ['self-evolve', 'evolve'], icon: 'zap'},
  {id: 'web-forge', label: 'Web Forge', keywords: ['web-forge', 'web forge', 'forge'], icon: 'globe'},
  {id: 'second-brain', label: 'Second Brain', keywords: ['second-brain', 'brain', 'ব্রেইন'], icon: 'brain'},
  {id: 'research-war-room', label: 'Research', keywords: ['research', 'war room'], icon: 'radar'},
  {id: 'flows', label: 'Flows', keywords: ['flows', 'workflow'], icon: 'workflow'},
  {id: 'voice-copilot', label: 'Voice', keywords: ['voice', 'mic', 'ভয়েস'], icon: 'mic'},
  {id: 'security', label: 'Security', keywords: ['security', 'passkey', 'লক'], icon: 'shield'},
  {id: 'system-hub', label: 'System Hub', keywords: ['system-hub', 'system', 'hub'], icon: 'layers'},
];

export function mergeA2uiPatch(baseConfig: A2uiConfig, rawInput: unknown): A2uiConfig {
  if (!rawInput || typeof rawInput !== 'object') {
    return sanitizeA2uiConfig(baseConfig);
  }
  const raw = rawInput as Record<string, unknown>;
  const cloned = JSON.parse(JSON.stringify(baseConfig)) as A2uiConfig;

  const rawApp =
    raw.appearance && typeof raw.appearance === 'object'
      ? (raw.appearance as Record<string, unknown>)
      : {};
  const rawLayout =
    raw.layout && typeof raw.layout === 'object' ? (raw.layout as Record<string, unknown>) : {};
  const rawSlots =
    raw.slots && typeof raw.slots === 'object' ? (raw.slots as Record<string, unknown>) : {};

  // Allow additive convenience directives (useful both for AI output and UI controls)
  let nextHeaderActions = Array.isArray(rawSlots.headerActions)
    ? rawSlots.headerActions
    : [...cloned.slots.headerActions];
  if (raw.addHeaderAction && typeof raw.addHeaderAction === 'object') {
    nextHeaderActions = [...nextHeaderActions, raw.addHeaderAction];
  }
  if (typeof raw.removeHeaderActionId === 'string') {
    nextHeaderActions = nextHeaderActions.filter(
      (item) => (item as {id?: string})?.id !== raw.removeHeaderActionId,
    );
  }

  let nextWidgets = Array.isArray(rawSlots.overviewWidgets)
    ? rawSlots.overviewWidgets
    : [...cloned.slots.overviewWidgets];
  if (raw.addWidget && typeof raw.addWidget === 'object') {
    nextWidgets = [...nextWidgets, raw.addWidget];
  }
  if (typeof raw.removeWidgetId === 'string') {
    nextWidgets = nextWidgets.filter((item) => (item as {id?: string})?.id !== raw.removeWidgetId);
  }

  let nextPanels = Array.isArray(rawSlots.customPanels)
    ? rawSlots.customPanels
    : [...cloned.slots.customPanels];
  if (raw.addPanel && typeof raw.addPanel === 'object') {
    nextPanels = [...nextPanels, raw.addPanel];
  }
  if (typeof raw.removePanelId === 'string') {
    nextPanels = nextPanels.filter((item) => (item as {id?: string})?.id !== raw.removePanelId);
  }

  let nextHiddenModules = Array.isArray(rawLayout.hiddenModules)
    ? rawLayout.hiddenModules
    : [...cloned.layout.hiddenModules];
  if (typeof raw.hideModule === 'string') {
    nextHiddenModules = [...nextHiddenModules, raw.hideModule];
  }
  if (typeof raw.showModule === 'string') {
    nextHiddenModules = nextHiddenModules.filter((m) => m !== raw.showModule);
  }

  const candidate = {
    appearance: {
      ...cloned.appearance,
      ...rawApp,
    },
    layout: {
      ...cloned.layout,
      ...rawLayout,
      hiddenModules: nextHiddenModules,
    },
    slots: {
      headerActions: nextHeaderActions,
      overviewWidgets: nextWidgets,
      customPanels: nextPanels,
    },
  };

  return sanitizeA2uiConfig(candidate, cloned);
}

export function diffA2uiConfigs(before: A2uiConfig, after: A2uiConfig): string[] {
  const changes: string[] = [];

  if (before.appearance.paletteId !== after.appearance.paletteId) {
    changes.push(`Theme palette: ${before.appearance.paletteId} -> ${after.appearance.paletteId}`);
  }
  if (before.appearance.mode !== after.appearance.mode) {
    changes.push(`Color mode: ${before.appearance.mode} -> ${after.appearance.mode}`);
  }
  if (before.appearance.accentOverride !== after.appearance.accentOverride) {
    changes.push(
      `Accent color override: ${before.appearance.accentOverride ?? 'default'} -> ${
        after.appearance.accentOverride ?? 'default'
      }`,
    );
  }
  if (before.appearance.bgOverride !== after.appearance.bgOverride) {
    changes.push(
      `Background color override: ${before.appearance.bgOverride ?? 'default'} -> ${
        after.appearance.bgOverride ?? 'default'
      }`,
    );
  }
  if (before.appearance.surfaceOverride !== after.appearance.surfaceOverride) {
    changes.push(
      `Card surface override: ${before.appearance.surfaceOverride ?? 'default'} -> ${
        after.appearance.surfaceOverride ?? 'default'
      }`,
    );
  }
  if (before.appearance.borderRadiusScale !== after.appearance.borderRadiusScale) {
    changes.push(
      `Corner radius: ${before.appearance.borderRadiusScale} -> ${after.appearance.borderRadiusScale}`,
    );
  }
  if (before.appearance.density !== after.appearance.density) {
    changes.push(`Spacing density: ${before.appearance.density} -> ${after.appearance.density}`);
  }
  if (before.appearance.fontScale !== after.appearance.fontScale) {
    changes.push(`Typography scale: ${before.appearance.fontScale} -> ${after.appearance.fontScale}`);
  }
  if (before.appearance.customHeading !== after.appearance.customHeading) {
    changes.push(
      `Workspace heading: "${before.appearance.customHeading || 'Kestrel OS'}" -> "${
        after.appearance.customHeading || 'Kestrel OS'
      }"`,
    );
  }
  if (before.appearance.heroSubtitle !== after.appearance.heroSubtitle) {
    changes.push('Updated Overview hero subtitle copy');
  }

  if (before.layout.sidebarPosition !== after.layout.sidebarPosition) {
    changes.push(
      `Sidebar position: ${before.layout.sidebarPosition} -> ${after.layout.sidebarPosition}`,
    );
  }
  if (before.layout.defaultModule !== after.layout.defaultModule) {
    changes.push(
      `Startup module: ${before.layout.defaultModule} -> ${after.layout.defaultModule}`,
    );
  }
  if (
    JSON.stringify(before.layout.hiddenModules) !== JSON.stringify(after.layout.hiddenModules)
  ) {
    changes.push(
      `Hidden navigation modules: ${after.layout.hiddenModules.length ? after.layout.hiddenModules.join(', ') : 'none'}`,
    );
  }
  if (
    JSON.stringify(before.layout.overviewOrder) !== JSON.stringify(after.layout.overviewOrder)
  ) {
    changes.push(`Overview section order: ${after.layout.overviewOrder.join(' -> ')}`);
  }

  if (before.slots.headerActions.length !== after.slots.headerActions.length) {
    changes.push(
      `Header buttons: ${before.slots.headerActions.length} -> ${after.slots.headerActions.length}`,
    );
  } else if (
    JSON.stringify(before.slots.headerActions) !== JSON.stringify(after.slots.headerActions)
  ) {
    changes.push('Updated Header quick-action buttons');
  }

  if (before.slots.overviewWidgets.length !== after.slots.overviewWidgets.length) {
    changes.push(
      `Overview widgets: ${before.slots.overviewWidgets.length} -> ${after.slots.overviewWidgets.length}`,
    );
  } else if (
    JSON.stringify(before.slots.overviewWidgets) !== JSON.stringify(after.slots.overviewWidgets)
  ) {
    changes.push('Updated Overview widgets');
  }

  if (before.slots.customPanels.length !== after.slots.customPanels.length) {
    changes.push(
      `Custom panels: ${before.slots.customPanels.length} -> ${after.slots.customPanels.length}`,
    );
  } else if (
    JSON.stringify(before.slots.customPanels) !== JSON.stringify(after.slots.customPanels)
  ) {
    changes.push('Updated Custom A2UI panels');
  }

  return changes.length > 0 ? changes : ['Applied declarative configuration state'];
}

function extractQuotedText(prompt: string): string | null {
  const match = prompt.match(/["'“”]([^"'“”]{2,60})["'“”]/);
  return match?.[1]?.trim() ?? null;
}

function compileLocalUiPrompt(prompt: string, currentConfig: A2uiConfig): Layer1PromptCompileResult {
  const lower = prompt.toLowerCase();

  if (
    /\b(factory reset|reset default|reset ui|default ui)\b/.test(lower) ||
    prompt.includes('রিসেট') ||
    prompt.includes('ডিফল্ট ডিজাইন')
  ) {
    const next = sanitizeA2uiConfig(DEFAULT_A2UI_CONFIG);
    return {
      mode: 'local-compiler',
      usedTarget: null,
      summary: 'Reset UI layout, colors, and custom slots to Factory Default',
      changes: diffA2uiConfigs(currentConfig, next),
      config: next,
    };
  }

  const patch: Record<string, unknown> = {};
  const appearancePatch: Record<string, unknown> = {};
  const layoutPatch: Record<string, unknown> = {};
  const summaryParts: string[] = [];

  // 1. Theme mode (Dark / Light / System)
  if (
    /\b(dark|night)\b/.test(lower) ||
    prompt.includes('ডার্ক') ||
    prompt.includes('কালো') ||
    prompt.includes('রাত')
  ) {
    appearancePatch.mode = 'dark';
    summaryParts.push('Dark mode');
  } else if (
    /\b(light|day|white)\b/.test(lower) ||
    prompt.includes('লাইট') ||
    prompt.includes('সাদা')
  ) {
    appearancePatch.mode = 'light';
    summaryParts.push('Light mode');
  } else if (/\b(system|auto)\b/.test(lower)) {
    appearancePatch.mode = 'system';
    summaryParts.push('System theme mode');
  }

  // 2. Palette selection
  const paletteKeywords: Array<{id: A2uiPaletteId; label: string; patterns: string[]}> = [
    {id: 'emerald-pine', label: 'Emerald Mist', patterns: ['emerald', 'green', 'pine', 'সবুজ']},
    {id: 'arctic-cobalt', label: 'Arctic Cobalt', patterns: ['cobalt', 'blue', 'arctic', 'নীল']},
    {
      id: 'warm-sandstone',
      label: 'Warm Sandstone',
      patterns: ['sandstone', 'amber', 'gold', 'orange', 'warm', 'সোনালি', 'কমলা'],
    },
    {
      id: 'royal-plum',
      label: 'Midnight Violet',
      patterns: ['plum', 'violet', 'purple', 'royal', 'বেগুনি'],
    },
    {
      id: 'crimson-graphite',
      label: 'Rose Graphite',
      patterns: ['crimson', 'rose', 'red', 'magenta', 'লাল', 'গোলাপি'],
    },
  ];
  for (const p of paletteKeywords) {
    if (p.patterns.some((kw) => lower.includes(kw) || prompt.includes(kw))) {
      appearancePatch.paletteId = p.id;
      summaryParts.push(`${p.label} palette`);
      break;
    }
  }

  // 3. Explicit Hex color overrides (supports multiple hex codes in one prompt using nearest keyword)
  const hexRegex = /#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
  let hexMatch: RegExpExecArray | null;
  while ((hexMatch = hexRegex.exec(prompt)) !== null) {
    const safeHex = sanitizeHexColor(hexMatch[0]);
    if (!safeHex) continue;
    const beforeCtx = prompt.slice(Math.max(0, hexMatch.index - 28), hexMatch.index).toLowerCase();
    const lastIdxOfAny = (patterns: string[]) =>
      Math.max(...patterns.map((p) => beforeCtx.lastIndexOf(p)));
    const bgScore = lastIdxOfAny(['bg', 'background', 'canvas', 'ব্যাকগ্রাউন্ড']);
    const cardScore = lastIdxOfAny(['card', 'surface', 'panel', 'কার্ড']);
    const accentScore = lastIdxOfAny(['accent', 'button', 'primary', 'বাটন']);

    if (bgScore >= cardScore && bgScore >= accentScore && bgScore >= 0) {
      appearancePatch.bgOverride = safeHex;
      summaryParts.push(`Background ${safeHex}`);
    } else if (cardScore >= bgScore && cardScore >= accentScore && cardScore >= 0) {
      appearancePatch.surfaceOverride = safeHex;
      summaryParts.push(`Card surface ${safeHex}`);
    } else {
      appearancePatch.accentOverride = safeHex;
      summaryParts.push(`Accent ${safeHex}`);
    }
  }
  if (/\b(clear|remove)\s+(custom\s+)?colou?rs?\b/.test(lower)) {
    appearancePatch.accentOverride = null;
    appearancePatch.bgOverride = null;
    appearancePatch.surfaceOverride = null;
    summaryParts.push('Cleared custom color overrides');
  }

  // Optional show / hide module command
  if (/\b(hide|remove)\b/.test(lower)) {
    const targetMod = KNOWN_MODULES.find((m) =>
      m.keywords.some((k) => lower.includes(k)),
    );
    if (targetMod && targetMod.id !== 'self-evolve' && targetMod.id !== 'security') {
      patch.hideModule = targetMod.id;
      summaryParts.push(`Hid ${targetMod.label}`);
    }
  } else if (/\b(show|unhide|restore)\b/.test(lower)) {
    const targetMod = KNOWN_MODULES.find((m) =>
      m.keywords.some((k) => lower.includes(k)),
    );
    if (targetMod) {
      patch.showModule = targetMod.id;
      summaryParts.push(`Shown ${targetMod.label}`);
    }
  }

  // 4. Radius, Density, Typography
  if (/\b(rounded|pill|soft)\b/.test(lower) || prompt.includes('গোল')) {
    appearancePatch.borderRadiusScale = 'rounded';
    summaryParts.push('Rounded corners');
  } else if (/\b(sharp|square|flat)\b/.test(lower) || prompt.includes('কোণা')) {
    appearancePatch.borderRadiusScale = 'sharp';
    summaryParts.push('Sharp corners');
  } else if (/\b(balanced)\b/.test(lower)) {
    appearancePatch.borderRadiusScale = 'balanced';
  }

  if (/\b(compact|dense|tight)\b/.test(lower) || prompt.includes('ঘন')) {
    appearancePatch.density = 'compact';
    summaryParts.push('Compact spacing');
  } else if (/\b(spacious|relaxed|wide)\b/.test(lower)) {
    appearancePatch.density = 'spacious';
    summaryParts.push('Spacious layout');
  }

  if (/\b(large font|bigger text|lg font)\b/.test(lower) || prompt.includes('বড় লেখা')) {
    appearancePatch.fontScale = 'lg';
    summaryParts.push('Large text');
  } else if (/\b(small font|smaller text)\b/.test(lower)) {
    appearancePatch.fontScale = 'sm';
    summaryParts.push('Compact text');
  }

  // 5. Sidebar & Heading
  if (/\b(right sidebar|sidebar right|move sidebar right)\b/.test(lower) || prompt.includes('ডান')) {
    layoutPatch.sidebarPosition = 'right';
    summaryParts.push('Right sidebar');
  } else if (/\b(left sidebar|sidebar left|move sidebar left)\b/.test(lower) || prompt.includes('বাম')) {
    layoutPatch.sidebarPosition = 'left';
    summaryParts.push('Left sidebar');
  }

  const quoted = extractQuotedText(prompt);
  if (
    quoted &&
    (/\b(heading|title|brand|name)\b/.test(lower) || prompt.includes('শিরোনাম') || prompt.includes('নাম'))
  ) {
    appearancePatch.customHeading = quoted;
    summaryParts.push(`Heading "${quoted}"`);
  }

  // 6. Add Header Button
  const wantsButton = /\b(button|btn|shortcut|header action|link)\b/.test(lower) || prompt.includes('বাটন');
  if (wantsButton) {
    const matchedMod = KNOWN_MODULES.find((m) =>
      m.keywords.some((k) => lower.includes(k) || prompt.includes(k)),
    );
    const label = quoted || (matchedMod ? `Open ${matchedMod.label}` : 'Quick Launch');
    const headerAction: A2uiHeaderAction = {
      id: `hdr-${crypto.randomUUID().slice(0, 6)}`,
      label: label.slice(0, 28),
      icon: matchedMod?.icon ?? 'rocket',
      variant: 'primary',
      action: matchedMod
        ? {type: 'navigate', targetModuleId: matchedMod.id}
        : {type: 'notify', message: `${label} triggered`},
    };
    patch.addHeaderAction = headerAction;
    summaryParts.push(`Added header button "${headerAction.label}"`);
  }

  // 7. Add Overview Widgets (KPI, Banner, Checklist, Note Capture, Action Card)
  const wantsChecklist = /\b(checklist|todo|task list)\b/.test(lower) || prompt.includes('টাস্ক');
  const wantsBanner = /\b(banner|notice|announcement)\b/.test(lower) || prompt.includes('নোটিশ');
  const wantsKpi = /\b(kpi|metric|stat|counter)\b/.test(lower);
  const wantsNoteWidget = /\b(note widget|quick note card)\b/.test(lower);
  const wantsCard = !wantsButton && (/\b(widget|card)\b/.test(lower) || prompt.includes('কার্ড'));

  if (wantsChecklist) {
    const widget: A2uiWidget = {
      id: `wgt-${crypto.randomUUID().slice(0, 6)}`,
      kind: 'checklist-card',
      title: quoted || 'Priority Launch Checklist',
      subtitle: 'Interactive live Layer 1 checklist',
      tone: 'info',
      items: [
        {id: 'chk-1', label: 'Verify AI Key Vault slot status', done: true},
        {id: 'chk-2', label: 'Test instant UI evolution & rollback', done: false},
        {id: 'chk-3', label: 'Review private workspace security', done: false},
      ],
    };
    patch.addWidget = widget;
    summaryParts.push(`Added checklist "${widget.title}"`);
  } else if (wantsBanner) {
    const widget: A2uiWidget = {
      id: `wgt-${crypto.randomUUID().slice(0, 6)}`,
      kind: 'announcement-banner',
      title: quoted || 'Live Workspace Notice',
      subtitle: 'Rendered dynamically via Layer 1 A2UI store with instant rollback protection.',
      tone: 'success',
      ctaLabel: 'Open Self-Evolve',
      action: {type: 'navigate', targetModuleId: 'self-evolve'},
    };
    patch.addWidget = widget;
    summaryParts.push(`Added banner "${widget.title}"`);
  } else if (wantsKpi) {
    const widget: A2uiWidget = {
      id: `wgt-${crypto.randomUUID().slice(0, 6)}`,
      kind: 'kpi-card',
      title: quoted || 'Evolved UI Velocity',
      subtitle: 'Live A2UI runtime updates',
      value: '< 50ms',
      delta: 'Zero Reload',
      tone: 'success',
    };
    patch.addWidget = widget;
    summaryParts.push(`Added KPI widget "${widget.title}"`);
  } else if (wantsNoteWidget) {
    const widget: A2uiWidget = {
      id: `wgt-${crypto.randomUUID().slice(0, 6)}`,
      kind: 'note-capture',
      title: quoted || 'Instant Idea Box',
      subtitle: 'Saves directly to your Scratchpad storage',
      tone: 'info',
    };
    patch.addWidget = widget;
    summaryParts.push(`Added note capture widget "${widget.title}"`);
  } else if (wantsCard) {
    const matchedMod = KNOWN_MODULES.find((m) =>
      m.keywords.some((k) => lower.includes(k) || prompt.includes(k)),
    );
    const widget: A2uiWidget = {
      id: `wgt-${crypto.randomUUID().slice(0, 6)}`,
      kind: 'action-card',
      title: quoted || (matchedMod ? `Launch ${matchedMod.label}` : 'Custom Action Card'),
      subtitle: 'Added via Layer 1 A2UI designer',
      tone: 'info',
      ctaLabel: matchedMod ? `Go to ${matchedMod.label}` : 'Run Action',
      action: matchedMod
        ? {type: 'navigate', targetModuleId: matchedMod.id}
        : {type: 'notify', message: 'Custom A2UI widget triggered'},
    };
    patch.addWidget = widget;
    summaryParts.push(`Added card "${widget.title}"`);
  }

  if (Object.keys(appearancePatch).length > 0) {
    patch.appearance = appearancePatch;
  }
  if (Object.keys(layoutPatch).length > 0) {
    patch.layout = layoutPatch;
  }

  // Fallback informative toast/banner if natural language didn't match specific tokens
  if (Object.keys(patch).length === 0) {
    patch.addWidget = {
      id: `wgt-${crypto.randomUUID().slice(0, 6)}`,
      kind: 'announcement-banner',
      title: 'Custom Evolution Note',
      subtitle: prompt.trim().slice(0, 180),
      tone: 'info',
      ctaLabel: 'Customize in Self-Evolve',
      action: {type: 'navigate', targetModuleId: 'self-evolve'},
    } satisfies A2uiWidget;
    summaryParts.push('Added live notice from prompt');
  }

  const next = mergeA2uiPatch(currentConfig, patch);
  return {
    mode: 'local-compiler',
    usedTarget: null,
    summary: summaryParts.join(' · ') || 'Applied prompt UI update',
    changes: diffA2uiConfigs(currentConfig, next),
    config: next,
  };
}

function parseJsonObjectLoose(raw: string): Record<string, unknown> | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1] ?? raw.match(/\{[\s\S]*\}/)?.[0];
  if (!candidate) return null;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function compileUiPrompt(params: {
  prompt: string;
  currentConfig: A2uiConfig;
  preferredTarget?: ModelTarget;
}): Promise<Layer1PromptCompileResult> {
  const prompt = params.prompt.trim();
  if (!prompt) {
    return {
      mode: 'local-compiler',
      usedTarget: null,
      summary: 'No changes requested',
      changes: ['Empty prompt'],
      config: params.currentConfig,
    };
  }

  const configuredSlots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
  if (configuredSlots.length === 0) {
    return compileLocalUiPrompt(prompt, params.currentConfig);
  }

  const primarySlot =
    (params.preferredTarget?.slotId
      ? configuredSlots.find((s) => s.slotId === params.preferredTarget!.slotId)
      : undefined) ?? configuredSlots[0];

  const primaryTarget: ModelTarget = params.preferredTarget?.model
    ? {
        slotId: primarySlot.slotId,
        model: params.preferredTarget.model,
        label: params.preferredTarget.label ?? `${primarySlot.label} · ${params.preferredTarget.model}`,
      }
    : {
        slotId: primarySlot.slotId,
        model: primarySlot.defaultModels[0]?.id || 'gemini-4-hydrogen',
        label: `${primarySlot.label} · ${primarySlot.defaultModels[0]?.label || 'Default'}`,
      };

  const systemInstruction = `You are the Layer 1 A2UI Declarative UI Compiler for Kestrel OS.
Your job is to convert the owner's natural language request (which may be in English or Bengali) into a SAFE JSON patch object describing UI design tokens, layout changes, header buttons, or overview widgets.

STRICT RULES:
- Return ONLY a single valid JSON object. No prose outside JSON.
- Do NOT generate raw HTML, <script>, CSS strings, or eval code.
- Only include fields that should change. Existing items remain intact unless you pass full arrays in "slots" or use the additive helpers below.

Schema Reference:
{
  "summary": "Short 1-line summary of the UI update",
  "patch": {
    "appearance": {
      "paletteId": "arctic-cobalt" | "emerald-pine" | "warm-sandstone" | "royal-plum" | "crimson-graphite",
      "mode": "system" | "light" | "dark",
      "accentOverride": "#RRGGBB" | null,
      "bgOverride": "#RRGGBB" | null,
      "surfaceOverride": "#RRGGBB" | null,
      "borderRadiusScale": "sharp" | "balanced" | "rounded",
      "density": "compact" | "comfortable" | "spacious",
      "fontScale": "sm" | "md" | "lg",
      "customHeading": "string",
      "heroSubtitle": "string"
    },
    "layout": {
      "sidebarPosition": "left" | "right",
      "defaultModule": "overview" | "scratchpad" | "ai-studio" | "self-evolve" | "web-forge" | "second-brain" | "research-war-room" | "flows" | "voice-copilot" | "security" | "system-hub",
      "overviewOrder": ["hero", "custom-widgets", "capture-notes"]
    },
    "addHeaderAction": {
      "id": "hdr-unique",
      "label": "Short Label",
      "icon": "sparkles" | "rocket" | "globe" | "shield" | "layers" | "brain" | "workflow" | "radar" | "mic" | "plus" | "zap" | "compass",
      "variant": "primary" | "secondary" | "outline",
      "action": { "type": "navigate", "targetModuleId": "web-forge" } | { "type": "toggle-theme" } | { "type": "notify", "message": "..." } | { "type": "open-https-url", "url": "https://..." }
    },
    "addWidget": {
      "id": "wgt-unique",
      "kind": "kpi-card" | "action-card" | "announcement-banner" | "checklist-card" | "note-capture",
      "title": "Widget Title",
      "subtitle": "Optional description",
      "value": "99%",
      "delta": "+12%",
      "tone": "info" | "success" | "warning",
      "ctaLabel": "Open",
      "action": { "type": "navigate", "targetModuleId": "ai-studio" },
      "items": [{ "id": "chk-1", "label": "Task 1", "done": false }]
    }
  }
}`;

  try {
    const res = await executeWithFailover({
      primaryTarget,
      fallbackTargets: [],
      systemInstruction,
      messages: [
        {
          role: 'user',
          text: `Current Active Config:\n${JSON.stringify(params.currentConfig, null, 2)}\n\nOwner Request:\n"""\n${prompt}\n"""\n\nGenerate the JSON response with "summary" and "patch".`,
        },
      ],
      thinkingLevel: 'LOW',
      stream: false,
    });

    const parsed = parseJsonObjectLoose(res.text);
    const patchObj = parsed?.patch && typeof parsed.patch === 'object' ? parsed.patch : parsed;
    if (!patchObj || typeof patchObj !== 'object') {
      const local = compileLocalUiPrompt(prompt, params.currentConfig);
      return {
        ...local,
        fallbackNote: 'AI response was not valid JSON; applied deterministic local compiler instead.',
      };
    }

    const nextConfig = mergeA2uiPatch(params.currentConfig, patchObj);
    const changes = diffA2uiConfigs(params.currentConfig, nextConfig);
    const summary =
      typeof parsed?.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim().slice(0, 140)
        : changes[0] ?? 'AI UI evolution applied';

    return {
      mode: 'ai',
      usedTarget: res.usedTarget,
      summary,
      changes,
      config: nextConfig,
    };
  } catch (err) {
    const local = compileLocalUiPrompt(prompt, params.currentConfig);
    return {
      ...local,
      fallbackNote: `AI provider fallback triggered (${
        err instanceof Error ? err.message : 'unavailable'
      }); applied deterministic local compiler.`,
    };
  }
}
