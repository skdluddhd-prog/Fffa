export type A2uiPaletteId =
  | 'arctic-cobalt'
  | 'emerald-pine'
  | 'warm-sandstone'
  | 'royal-plum'
  | 'crimson-graphite';

export type A2uiThemeMode = 'system' | 'light' | 'dark';
export type A2uiRadiusScale = 'sharp' | 'balanced' | 'rounded';
export type A2uiDensity = 'compact' | 'comfortable' | 'spacious';
export type A2uiFontScale = 'sm' | 'md' | 'lg';
export type A2uiOverviewSectionId = 'hero' | 'custom-widgets' | 'capture-notes';
export type A2uiIconName =
  | 'sparkles'
  | 'rocket'
  | 'globe'
  | 'shield'
  | 'layers'
  | 'brain'
  | 'workflow'
  | 'radar'
  | 'mic'
  | 'plus'
  | 'zap'
  | 'compass';

export type A2uiSafeAction =
  | {type: 'navigate'; targetModuleId: string}
  | {type: 'toggle-theme'}
  | {type: 'set-palette'; paletteId: A2uiPaletteId}
  | {type: 'open-command-palette'}
  | {type: 'notify'; message: string}
  | {type: 'open-https-url'; url: string};

export interface A2uiHeaderAction {
  id: string;
  label: string;
  icon: A2uiIconName;
  variant: 'primary' | 'secondary' | 'outline';
  action: A2uiSafeAction;
}

export interface A2uiChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface A2uiWidget {
  id: string;
  kind: 'kpi-card' | 'action-card' | 'announcement-banner' | 'checklist-card' | 'note-capture';
  title: string;
  subtitle?: string;
  value?: string;
  delta?: string;
  tone?: 'info' | 'success' | 'warning';
  ctaLabel?: string;
  action?: A2uiSafeAction;
  items?: A2uiChecklistItem[];
}

export interface A2uiPanelField {
  id: string;
  type: 'text' | 'metric' | 'button' | 'divider';
  label: string;
  value?: string;
  action?: A2uiSafeAction;
}

export interface A2uiCustomPanel {
  id: string;
  title: string;
  description?: string;
  placement: 'overview' | 'self-evolve' | 'both';
  fields: A2uiPanelField[];
}

export interface A2uiConfig {
  appearance: {
    paletteId: A2uiPaletteId;
    mode: A2uiThemeMode;
    accentOverride: string | null;
    bgOverride: string | null;
    surfaceOverride: string | null;
    borderRadiusScale: A2uiRadiusScale;
    density: A2uiDensity;
    fontScale: A2uiFontScale;
    customHeading: string;
    heroSubtitle: string;
  };
  layout: {
    sidebarPosition: 'left' | 'right';
    defaultModule: string;
    hiddenModules: string[];
    overviewOrder: A2uiOverviewSectionId[];
  };
  slots: {
    headerActions: A2uiHeaderAction[];
    overviewWidgets: A2uiWidget[];
    customPanels: A2uiCustomPanel[];
  };
}

const VALID_PALETTES = new Set<A2uiPaletteId>([
  'arctic-cobalt',
  'emerald-pine',
  'warm-sandstone',
  'royal-plum',
  'crimson-graphite',
]);
const VALID_MODES = new Set<A2uiThemeMode>(['system', 'light', 'dark']);
const VALID_RADIUS = new Set<A2uiRadiusScale>(['sharp', 'balanced', 'rounded']);
const VALID_DENSITY = new Set<A2uiDensity>(['compact', 'comfortable', 'spacious']);
const VALID_FONT_SCALE = new Set<A2uiFontScale>(['sm', 'md', 'lg']);
const VALID_ICONS = new Set<A2uiIconName>([
  'sparkles',
  'rocket',
  'globe',
  'shield',
  'layers',
  'brain',
  'workflow',
  'radar',
  'mic',
  'plus',
  'zap',
  'compass',
]);
const PROTECTED_MODULES = new Set(['self-evolve', 'security']);
const VALID_SECTIONS: A2uiOverviewSectionId[] = ['hero', 'custom-widgets', 'capture-notes'];

export const DEFAULT_A2UI_CONFIG: A2uiConfig = {
  appearance: {
    paletteId: 'arctic-cobalt',
    mode: 'system',
    accentOverride: null,
    bgOverride: null,
    surfaceOverride: null,
    borderRadiusScale: 'balanced',
    density: 'comfortable',
    fontScale: 'md',
    customHeading: '',
    heroSubtitle: '',
  },
  layout: {
    sidebarPosition: 'left',
    defaultModule: 'ai-studio',
    hiddenModules: [],
    overviewOrder: ['hero', 'custom-widgets', 'capture-notes'],
  },
  slots: {
    headerActions: [],
    overviewWidgets: [],
    customPanels: [],
  },
};

export function sanitizeHexColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return null;
}

function sanitizeSafeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeSafeAction(raw: unknown): A2uiSafeAction {
  if (!raw || typeof raw !== 'object') {
    return {type: 'navigate', targetModuleId: 'self-evolve'};
  }
  const obj = raw as Record<string, unknown>;
  switch (obj.type) {
    case 'navigate': {
      const target =
        typeof obj.targetModuleId === 'string' && /^[a-z0-9-]{2,40}$/.test(obj.targetModuleId.trim())
          ? obj.targetModuleId.trim()
          : 'overview';
      return {type: 'navigate', targetModuleId: target};
    }
    case 'toggle-theme':
      return {type: 'toggle-theme'};
    case 'set-palette': {
      const p = obj.paletteId as A2uiPaletteId;
      return {
        type: 'set-palette',
        paletteId: VALID_PALETTES.has(p) ? p : 'arctic-cobalt',
      };
    }
    case 'open-command-palette':
      return {type: 'open-command-palette'};
    case 'notify': {
      const msg =
        typeof obj.message === 'string' && obj.message.trim()
          ? obj.message.trim().slice(0, 140)
          : 'Action triggered';
      return {type: 'notify', message: msg};
    }
    case 'open-https-url': {
      const safe = sanitizeSafeHttpsUrl(obj.url);
      if (safe) return {type: 'open-https-url', url: safe};
      return {type: 'notify', message: 'Blocked non-HTTPS external link.'};
    }
    default:
      return {type: 'navigate', targetModuleId: 'overview'};
  }
}

function cleanText(raw: unknown, fallback: string, maxLen = 120): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().replace(/[\u0000-\u001f]/g, '');
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function cleanId(raw: unknown, prefix: string, index: number): string {
  if (typeof raw === 'string' && /^[a-zA-Z0-9_-]{2,48}$/.test(raw.trim())) {
    return raw.trim();
  }
  return `${prefix}-${index + 1}`;
}

export function sanitizeA2uiConfig(
  rawInput: unknown,
  baseConfig: A2uiConfig = DEFAULT_A2UI_CONFIG,
): A2uiConfig {
  const base = JSON.parse(JSON.stringify(baseConfig)) as A2uiConfig;
  if (!rawInput || typeof rawInput !== 'object') {
    return base;
  }

  const root = rawInput as Record<string, unknown>;
  // Handle legacy flat structure (paletteId / mode / slots directly on root)
  const rawAppearance =
    root.appearance && typeof root.appearance === 'object'
      ? (root.appearance as Record<string, unknown>)
      : root;
  const rawLayout =
    root.layout && typeof root.layout === 'object'
      ? (root.layout as Record<string, unknown>)
      : {};
  const rawSlots =
    root.slots && typeof root.slots === 'object'
      ? (root.slots as Record<string, unknown>)
      : {};

  const paletteCandidate = rawAppearance.paletteId as A2uiPaletteId;
  const modeCandidate = rawAppearance.mode as A2uiThemeMode;
  const radiusCandidate = rawAppearance.borderRadiusScale as A2uiRadiusScale;
  const densityCandidate = rawAppearance.density as A2uiDensity;
  const fontScaleCandidate = rawAppearance.fontScale as A2uiFontScale;

  const appearance: A2uiConfig['appearance'] = {
    paletteId: VALID_PALETTES.has(paletteCandidate) ? paletteCandidate : base.appearance.paletteId,
    mode: VALID_MODES.has(modeCandidate) ? modeCandidate : base.appearance.mode,
    accentOverride:
      rawAppearance.accentOverride === null
        ? null
        : rawAppearance.accentOverride !== undefined
          ? sanitizeHexColor(rawAppearance.accentOverride)
          : base.appearance.accentOverride,
    bgOverride:
      rawAppearance.bgOverride === null
        ? null
        : rawAppearance.bgOverride !== undefined
          ? sanitizeHexColor(rawAppearance.bgOverride)
          : base.appearance.bgOverride,
    surfaceOverride:
      rawAppearance.surfaceOverride === null
        ? null
        : rawAppearance.surfaceOverride !== undefined
          ? sanitizeHexColor(rawAppearance.surfaceOverride)
          : base.appearance.surfaceOverride,
    borderRadiusScale: VALID_RADIUS.has(radiusCandidate)
      ? radiusCandidate
      : base.appearance.borderRadiusScale,
    density: VALID_DENSITY.has(densityCandidate) ? densityCandidate : base.appearance.density,
    fontScale: VALID_FONT_SCALE.has(fontScaleCandidate)
      ? fontScaleCandidate
      : base.appearance.fontScale,
    customHeading:
      typeof rawAppearance.customHeading === 'string'
        ? rawAppearance.customHeading.trim().slice(0, 60)
        : base.appearance.customHeading,
    heroSubtitle:
      typeof rawAppearance.heroSubtitle === 'string'
        ? rawAppearance.heroSubtitle.trim().slice(0, 240)
        : base.appearance.heroSubtitle,
  };

  const hiddenRaw = Array.isArray(rawLayout.hiddenModules)
    ? rawLayout.hiddenModules
        .filter((x): x is string => typeof x === 'string')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^[a-z0-9-]{2,40}$/.test(s) && !PROTECTED_MODULES.has(s))
    : base.layout.hiddenModules;

  const orderRaw = Array.isArray(rawLayout.overviewOrder)
    ? rawLayout.overviewOrder.filter((s): s is A2uiOverviewSectionId =>
        VALID_SECTIONS.includes(s as A2uiOverviewSectionId),
      )
    : base.layout.overviewOrder;
  const orderSet = new Set(orderRaw);
  for (const s of VALID_SECTIONS) {
    orderSet.add(s);
  }

  const layout: A2uiConfig['layout'] = {
    sidebarPosition:
      rawLayout.sidebarPosition === 'right' || rawLayout.sidebarPosition === 'left'
        ? rawLayout.sidebarPosition
        : base.layout.sidebarPosition,
    defaultModule:
      typeof rawLayout.defaultModule === 'string' &&
      /^[a-z0-9-]{2,40}$/.test(rawLayout.defaultModule.trim())
        ? rawLayout.defaultModule.trim()
        : base.layout.defaultModule,
    hiddenModules: Array.from(new Set(hiddenRaw)).slice(0, 8),
    overviewOrder: Array.from(orderSet),
  };

  const headerActions: A2uiHeaderAction[] = Array.isArray(rawSlots.headerActions)
    ? rawSlots.headerActions
        .slice(0, 6)
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => ({
          id: cleanId(item.id, 'hdr', idx),
          label: cleanText(item.label, `Action ${idx + 1}`, 28),
          icon: VALID_ICONS.has(item.icon as A2uiIconName)
            ? (item.icon as A2uiIconName)
            : 'sparkles',
          variant:
            item.variant === 'primary' || item.variant === 'outline' ? item.variant : 'secondary',
          action: sanitizeSafeAction(item.action),
        }))
    : base.slots.headerActions;

  const overviewWidgets: A2uiWidget[] = Array.isArray(rawSlots.overviewWidgets)
    ? rawSlots.overviewWidgets
        .slice(0, 8)
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => {
          const kind =
            item.kind === 'kpi-card' ||
            item.kind === 'action-card' ||
            item.kind === 'announcement-banner' ||
            item.kind === 'checklist-card' ||
            item.kind === 'note-capture'
              ? item.kind
              : 'action-card';
          const checklistItems = Array.isArray(item.items)
            ? item.items
                .slice(0, 10)
                .filter(
                  (c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'),
                )
                .map((c, cIdx) => ({
                  id: cleanId(c.id, 'chk', cIdx),
                  label: cleanText(c.label, `Task ${cIdx + 1}`, 100),
                  done: Boolean(c.done),
                }))
            : undefined;
          return {
            id: cleanId(item.id, 'wgt', idx),
            kind,
            title: cleanText(item.title, `Widget ${idx + 1}`, 70),
            subtitle:
              typeof item.subtitle === 'string' && item.subtitle.trim()
                ? cleanText(item.subtitle, '', 200)
                : undefined,
            value:
              typeof item.value === 'string' && item.value.trim()
                ? cleanText(item.value, '', 40)
                : undefined,
            delta:
              typeof item.delta === 'string' && item.delta.trim()
                ? cleanText(item.delta, '', 40)
                : undefined,
            tone:
              item.tone === 'success' || item.tone === 'warning' ? item.tone : 'info',
            ctaLabel:
              typeof item.ctaLabel === 'string' && item.ctaLabel.trim()
                ? cleanText(item.ctaLabel, '', 32)
                : undefined,
            action: item.action ? sanitizeSafeAction(item.action) : undefined,
            items: checklistItems,
          };
        })
    : base.slots.overviewWidgets;

  const customPanels: A2uiCustomPanel[] = Array.isArray(rawSlots.customPanels)
    ? rawSlots.customPanels
        .slice(0, 6)
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => {
          const placement =
            item.placement === 'overview' || item.placement === 'self-evolve'
              ? item.placement
              : 'both';
          const fields: A2uiPanelField[] = Array.isArray(item.fields)
            ? item.fields
                .slice(0, 10)
                .filter(
                  (f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'),
                )
                .map((f, fIdx) => ({
                  id: cleanId(f.id, 'fld', fIdx),
                  type:
                    f.type === 'metric' || f.type === 'button' || f.type === 'divider'
                      ? f.type
                      : 'text',
                  label: cleanText(f.label, `Item ${fIdx + 1}`, 100),
                  value:
                    typeof f.value === 'string' && f.value.trim()
                      ? cleanText(f.value, '', 120)
                      : undefined,
                  action: f.action ? sanitizeSafeAction(f.action) : undefined,
                }))
            : [];
          return {
            id: cleanId(item.id, 'pnl', idx),
            title: cleanText(item.title, `Custom Panel ${idx + 1}`, 70),
            description:
              typeof item.description === 'string' && item.description.trim()
                ? cleanText(item.description, '', 180)
                : undefined,
            placement,
            fields,
          };
        })
    : base.slots.customPanels;

  return {
    appearance,
    layout,
    slots: {
      headerActions,
      overviewWidgets,
      customPanels,
    },
  };
}
