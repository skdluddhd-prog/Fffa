import {
  executeWithFailover,
  type GroundingSource,
  type IncomingAttachment,
  type IncomingMessage,
  type ModelTarget,
} from '../aiExecutor.ts';
import {collectConfiguredSlots} from '../aiProviders.ts';
import {
  auditWebsiteHtml,
  extractHtmlDocument,
  splitHtmlIntoProjectFiles,
  type WebsiteAuditReport,
} from './htmlAnalyzer.ts';

export type ForgeBuildMode = 'multi-ai' | 'fast' | 'vision' | 'refine';

export interface ForgeBlueprint {
  siteTitle: string;
  designDirection: string;
  palette: {
    background: string;
    surface: string;
    text: string;
    accent: string;
  };
  typography: {
    displayFont: string;
    bodyFont: string;
  };
  sections: string[];
  interactiveFeatures: string[];
}

export interface ForgeBuildParams {
  mode: ForgeBuildMode;
  prompt: string;
  projectTitle?: string;
  language?: string;
  palettePreference?: string;
  currentHtml?: string;
  attachment?: IncomingAttachment;
  primaryTarget?: ModelTarget;
  fallbackTargets?: ModelTarget[];
  enableWatchdog?: boolean;
  enableSearch?: boolean;
  thinkingLevel?: string;
  abortSignal?: AbortSignal;
  emit: (event: Record<string, unknown>) => void;
}

function safeParseBlueprint(raw: string, fallbackTitle: string): ForgeBlueprint | null {
  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]) as Partial<ForgeBlueprint>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      siteTitle:
        typeof parsed.siteTitle === 'string' && parsed.siteTitle.trim()
          ? parsed.siteTitle.trim().slice(0, 120)
          : fallbackTitle,
      designDirection:
        typeof parsed.designDirection === 'string' && parsed.designDirection.trim()
          ? parsed.designDirection.trim().slice(0, 400)
          : 'Clean modern editorial web architecture with high contrast and crisp grid rhythm.',
      palette: {
        background: parsed.palette?.background || '#F8FAFC',
        surface: parsed.palette?.surface || '#FFFFFF',
        text: parsed.palette?.text || '#0F172A',
        accent: parsed.palette?.accent || '#1E40AF',
      },
      typography: {
        displayFont: parsed.typography?.displayFont || 'Bricolage Grotesque',
        bodyFont: parsed.typography?.bodyFont || 'Plus Jakarta Sans',
      },
      sections: Array.isArray(parsed.sections)
        ? parsed.sections.filter((s): s is string => typeof s === 'string').slice(0, 10)
        : ['Header Navigation', 'Hero Showcase', 'Core Features', 'Interactive Showcase', 'Footer'],
      interactiveFeatures: Array.isArray(parsed.interactiveFeatures)
        ? parsed.interactiveFeatures.filter((s): s is string => typeof s === 'string').slice(0, 8)
        : ['Responsive mobile menu', 'Interactive filter tabs', 'Working contact/action form'],
    };
  } catch {
    return null;
  }
}

function buildCoreQualityRules(language?: string, palettePreference?: string): string {
  return `NON-NEGOTIABLE ENGINEERING & DESIGN STANDARDS:
1. Output ONE complete, self-contained HTML5 document starting with <!doctype html> and ending with </html>. Do NOT wrap output in markdown fences or add conversational commentary.
2. Include <meta charset="UTF-8" />, <meta name="viewport" content="width=device-width, initial-scale=1.0" />, a clear <title>, and <meta name="description" ... />.
3. Styling: Use clean responsive CSS inside <style> (CSS custom properties, modern CSS Grid / Flexbox, @media breakpoints for 375px mobile, 768px tablet, and 1280px+ desktop). Never use fragile external stock photo URLs like unsplash.com, picsum.photos, or placeholder.com! For visuals, charts, avatars, icons, and illustrations, craft crisp inline <svg> artwork and refined CSS gradients/patterns so zero images ever fail to load.
4. Fonts: Load tasteful Google Fonts (e.g., Bricolage Grotesque or Fraunces + Plus Jakarta Sans or DM Sans + JetBrains Mono) in <head>, with clean system fallbacks.
5. Accessibility & Structure: Include semantic <header>, <nav>, <main>, <footer>, exactly one primary <h1>, accessible contrast (>= 4.5:1), visible :focus-visible rings, and touch-friendly buttons (>= 40px height).
6. Real Interactivity in <script>: Every button, mobile menu toggle, tab switcher, filter, pricing toggle, calculator, modal, or form must have real working vanilla JS event listeners (no dead buttons, no document.write, no eval, no javascript: URLs).
7. Content Language: ${language?.trim() || 'Match the prompt language naturally (English or Bengali if requested)'}.
8. Visual Direction: ${palettePreference?.trim() || 'Choose an authentic, domain-tailored palette with 60% neutral canvas, 30% structural surface, 10% purposeful accent'}.`;
}

export async function runForgePipeline(params: ForgeBuildParams): Promise<void> {
  const configuredSlots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
  if (configuredSlots.length === 0) {
    throw new Error('No active API keys configured. Add one in AI Key Vault.');
  }

  const defaultSlot = configuredSlots[0];
  const primaryTarget: ModelTarget = params.primaryTarget?.slotId
    ? params.primaryTarget
    : {
        slotId: defaultSlot.slotId,
        model: defaultSlot.defaultModels[0]?.id || 'gemini-4-hydrogen',
        label: `${defaultSlot.providerName}`,
      };
  const fallbackTargets = params.fallbackTargets ?? [];

  const collectedSources: GroundingSource[] = [];
  const mergeSources = (next: GroundingSource[]) => {
    for (const s of next) {
      if (s.uri && !collectedSources.some((existing) => existing.uri === s.uri)) {
        collectedSources.push(s);
      }
    }
  };

  if (params.mode === 'vision' && !params.attachment?.data) {
    throw new Error('Attach a UI screenshot, sketch, or wireframe image for Vision-to-Site generation.');
  }

  if (params.mode === 'refine' && (!params.currentHtml || !params.currentHtml.trim())) {
    throw new Error('No existing site HTML found to refine. Generate or load a starter site first.');
  }

  let blueprint: ForgeBlueprint | null = null;
  let generatedHtml = '';
  let watchdogNotes: string | undefined;

  // STAGE 1: Architect / Vision Analysis (for multi-ai or vision modes)
  if (params.mode === 'multi-ai' || params.mode === 'vision') {
    if (params.abortSignal?.aborted) return;
    params.emit({
      type: 'forge_stage',
      stage: 'architect',
      message:
        params.mode === 'vision'
          ? 'Vision Architect analyzing uploaded screenshot/wireframe layout & design tokens'
          : 'Architect AI planning layout sections, palette, typography & interactive modules',
    });

    const architectPrompt =
      params.mode === 'vision'
        ? `Analyze the attached UI screenshot/sketch carefully along with the user's goal:
"${params.prompt}"
Extract the exact visual hierarchy, color tokens, typography feel, navigation items, sections, and interactive widgets needed to recreate and upgrade this design as a responsive modern web application.
Respond ONLY with valid JSON matching:
{
  "siteTitle": "short project title",
  "designDirection": "2-sentence summary of visual layout and aesthetic",
  "palette": { "background": "#hex", "surface": "#hex", "text": "#hex", "accent": "#hex" },
  "typography": { "displayFont": "font name", "bodyFont": "font name" },
  "sections": ["section 1", "section 2", "..."],
  "interactiveFeatures": ["feature 1", "feature 2", "..."]
}`
        : `You are the Lead Web Architect. Plan a high-craft, distinctive web application or landing page for:
"${params.prompt}"
Preferred palette/direction: ${params.palettePreference || 'Domain-authentic high-contrast studio aesthetic'}
Language: ${params.language || 'Match user prompt'}

Respond ONLY with valid JSON matching:
{
  "siteTitle": "short project title",
  "designDirection": "2-sentence summary of layout structure and aesthetic",
  "palette": { "background": "#hex", "surface": "#hex", "text": "#hex", "accent": "#hex" },
  "typography": { "displayFont": "font name", "bodyFont": "font name" },
  "sections": ["Header & Nav", "Hero", "..."],
  "interactiveFeatures": ["feature 1", "feature 2", "..."]
}`;

    const archMessages: IncomingMessage[] = [
      {
        role: 'user',
        text: architectPrompt,
        attachment: params.attachment,
      },
    ];

    const archResult = await executeWithFailover({
      primaryTarget,
      fallbackTargets,
      messages: archMessages,
      thinkingLevel: 'LOW',
      enableSearch: params.enableSearch,
      stream: false,
      abortSignal: params.abortSignal,
      onFailover: (ev) => params.emit({type: 'failover', ...ev}),
    });

    mergeSources(archResult.sources);
    blueprint = safeParseBlueprint(
      archResult.text,
      params.projectTitle?.trim() || 'Forged Web Project',
    );
    if (blueprint) {
      params.emit({type: 'forge_blueprint', blueprint});
    }
  }

  if (params.abortSignal?.aborted) return;

  // STAGE 2: Builder Code Generation (streaming HTML5/CSS/JS)
  params.emit({
    type: 'forge_stage',
    stage: 'builder',
    message:
      params.mode === 'refine'
        ? 'Builder AI applying surgical edits while preserving working sections'
        : 'Builder AI streaming responsive HTML5, CSS design system & interactive JS',
  });

  const qualityRules = buildCoreQualityRules(params.language, params.palettePreference);

  let builderPrompt: string;
  if (params.mode === 'refine' && params.currentHtml) {
    builderPrompt = `You are updating an existing self-contained HTML5 website.
USER EDIT REQUEST:
"${params.prompt}"

EXISTING HTML DOCUMENT:
\`\`\`html
${params.currentHtml.slice(0, 120_000)}
\`\`\`

Apply the user's requested changes cleanly while preserving existing working layout, styles, and interactive JS unless the edit asks to replace them.
${qualityRules}`;
  } else {
    const blueprintSection = blueprint
      ? `\nAPPROVED ARCHITECT BLUEPRINT:\n${JSON.stringify(blueprint, null, 2)}\n`
      : '';
    const visionNote =
      params.mode === 'vision'
        ? '\nRecreate and elevate the attached screenshot/wireframe faithfully with clean responsive CSS Grid/Flexbox and working interactive JS controls.\n'
        : '';

    builderPrompt = `Build a complete, production-quality website for this request:
"${params.prompt}"
${blueprintSection}${visionNote}
${qualityRules}`;
  }

  const builderResult = await executeWithFailover({
    primaryTarget,
    fallbackTargets,
    messages: [
      {
        role: 'user',
        text: builderPrompt,
        attachment: params.mode === 'vision' || params.mode === 'refine' ? params.attachment : undefined,
      },
    ],
    systemInstruction:
      'You are an elite frontend design engineer. Return ONLY pure, valid, self-contained HTML5 starting with <!doctype html>.',
    thinkingLevel: params.thinkingLevel || 'HIGH',
    enableSearch: params.enableSearch,
    stream: true,
    abortSignal: params.abortSignal,
    onDelta: (chunk) => params.emit({type: 'forge_delta', text: chunk}),
    onFailover: (ev) => params.emit({type: 'failover', ...ev}),
  });

  mergeSources(builderResult.sources);
  generatedHtml = extractHtmlDocument(builderResult.text);
  if (!generatedHtml || !/<body[\s>]/i.test(generatedHtml)) {
    throw new Error('Generated output did not contain a valid HTML5 document.');
  }

  params.emit({type: 'forge_html', html: generatedHtml, stage: 'builder'});

  if (params.abortSignal?.aborted) return;

  // STAGE 3: Deterministic Audit + Optional Watchdog AI Auto-Refine
  let auditReport: WebsiteAuditReport = auditWebsiteHtml(generatedHtml);

  const shouldRunWatchdog =
    params.enableWatchdog !== false &&
    (params.mode === 'multi-ai' ||
      params.mode === 'vision' ||
      auditReport.summary.failed > 0 ||
      auditReport.summary.warnings > 1);

  if (shouldRunWatchdog && params.enableWatchdog !== false) {
    params.emit({
      type: 'forge_stage',
      stage: 'watchdog',
      message:
        auditReport.summary.failed > 0
          ? `Watchdog AI fixing ${auditReport.summary.failed} critical issue(s) & hardening responsiveness`
          : 'Watchdog AI auditing accessibility, mobile layout & interactive wiring',
    });

    const watchdogPrompt = `You are the Watchdog QA & Design Auditor.
Inspect this generated HTML5 website against the user's request ("${params.prompt}") and these deterministic audit checks:
${JSON.stringify(auditReport.checks, null, 2)}

If ANY check failed/warned, OR if mobile responsiveness, contrast, spacing, or interactive JS handlers can be noticeably improved, output the COMPLETE repaired HTML5 document starting with <!doctype html>.
If everything is already excellent and all checks pass, respond ONLY with the exact string: APPROVED_AS_IS

CURRENT HTML:
\`\`\`html
${generatedHtml.slice(0, 120_000)}
\`\`\``;

    try {
      const watchdogResult = await executeWithFailover({
        primaryTarget,
        fallbackTargets,
        messages: [{role: 'user', text: watchdogPrompt}],
        systemInstruction:
          'You are a strict frontend QA & security auditor. Either reply APPROVED_AS_IS or return a complete improved <!doctype html> document with zero commentary.',
        thinkingLevel: 'MEDIUM',
        stream: false,
        abortSignal: params.abortSignal,
        onFailover: (ev) => params.emit({type: 'failover', ...ev}),
      });

      const rawWatchdog = watchdogResult.text.trim();
      if (rawWatchdog.toUpperCase().includes('APPROVED_AS_IS')) {
        watchdogNotes = 'Watchdog AI reviewed layout, interactivity, and safety checks — approved with no defects.';
      } else {
        const refined = extractHtmlDocument(rawWatchdog);
        if (refined && /<html[\s>]/i.test(refined) && /<body[\s>]/i.test(refined)) {
          generatedHtml = refined;
          watchdogNotes =
            'Watchdog AI audited and refined accessibility, responsive rules, and interactive controls.';
          params.emit({type: 'forge_html', html: generatedHtml, stage: 'watchdog'});
        } else {
          watchdogNotes = 'Watchdog AI review completed; retained Builder output.';
        }
      }
    } catch (err) {
      watchdogNotes = `Watchdog pass skipped (${err instanceof Error ? err.message : 'provider unavailable'}).`;
    }

    auditReport = auditWebsiteHtml(generatedHtml, watchdogNotes);
  }

  const splitFiles = splitHtmlIntoProjectFiles(
    generatedHtml,
    blueprint?.siteTitle || params.projectTitle || 'Kestrel Web Forge Site',
  );

  if (collectedSources.length > 0) {
    params.emit({type: 'sources', sources: collectedSources});
  }

  params.emit({
    type: 'forge_audit',
    audit: auditReport,
    files: splitFiles,
  });

  params.emit({
    type: 'forge_complete',
    usedTarget: builderResult.usedTarget,
    failovers: builderResult.failovers,
    blueprint,
    audit: auditReport,
  });
}
