export type AuditCheckCategory =
  | 'structure'
  | 'responsiveness'
  | 'accessibility'
  | 'seo'
  | 'security'
  | 'interactivity';

export type AuditCheckStatus = 'pass' | 'warn' | 'fail';

export interface WebsiteAuditCheck {
  id: string;
  category: AuditCheckCategory;
  status: AuditCheckStatus;
  label: string;
  detail: string;
}

export interface WebsiteAuditSummary {
  totalChecks: number;
  passed: number;
  warnings: number;
  failed: number;
  byteSize: number;
  lineCount: number;
  interactiveControls: number;
  headingCount: number;
  imageCount: number;
  inlineSvgCount: number;
}

export interface WebsiteAuditReport {
  summary: WebsiteAuditSummary;
  checks: WebsiteAuditCheck[];
  watchdogNotes?: string;
  auditedAt: string;
}

export interface SplitProjectFiles {
  indexHtml: string;
  stylesCss: string;
  appJs: string;
  readmeMd: string;
}

export function extractHtmlDocument(raw: string): string {
  let cleaned = raw.trim();
  const fencedMatch = cleaned.match(/```(?:html|htm)?\s*\n([\s\S]*?)```/i);
  if (fencedMatch && fencedMatch[1]) {
    cleaned = fencedMatch[1].trim();
  } else {
    cleaned = cleaned
      .replace(/^```(?:html|htm)?\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();
  }

  const doctypeIdx = cleaned.search(/<!doctype\s+html/i);
  const htmlIdx = cleaned.search(/<html[\s>]/i);
  const startIdx = doctypeIdx >= 0 ? doctypeIdx : htmlIdx;
  if (startIdx > 0) {
    cleaned = cleaned.slice(startIdx);
  }

  const endHtmlIdx = cleaned.toLowerCase().lastIndexOf('</html>');
  if (endHtmlIdx >= 0) {
    cleaned = cleaned.slice(0, endHtmlIdx + '</html>'.length);
  }

  if (!/<!doctype\s+html/i.test(cleaned) && /<html[\s>]/i.test(cleaned)) {
    cleaned = `<!doctype html>\n${cleaned}`;
  }

  return cleaned;
}

const FRAGILE_IMAGE_HOSTS = [
  'images.unsplash.com',
  'source.unsplash.com',
  'picsum.photos',
  'via.placeholder.com',
  'placeholder.com',
];

export function auditWebsiteHtml(html: string, watchdogNotes?: string): WebsiteAuditReport {
  const source = html || '';
  const checks: WebsiteAuditCheck[] = [];

  const hasDoctype = /<!doctype\s+html/i.test(source);
  const hasHtml = /<html[\s>]/i.test(source) && /<\/html>/i.test(source);
  const hasHead = /<head[\s>]/i.test(source) && /<\/head>/i.test(source);
  const hasBody = /<body[\s>]/i.test(source) && /<\/body>/i.test(source);

  checks.push({
    id: 'doc-structure',
    category: 'structure',
    status: hasDoctype && hasHtml && hasHead && hasBody ? 'pass' : 'fail',
    label: 'Valid HTML5 document skeleton',
    detail:
      hasDoctype && hasHtml && hasHead && hasBody
        ? 'Contains <!doctype html>, <html>, <head>, and <body> landmarks.'
        : 'Missing one or more required root HTML5 elements (doctype, html, head, body).',
  });

  const hasViewport = /<meta[^>]+name=["']viewport["'][^>]*width=device-width/i.test(source);
  checks.push({
    id: 'viewport-meta',
    category: 'responsiveness',
    status: hasViewport ? 'pass' : 'fail',
    label: 'Mobile viewport meta tag',
    detail: hasViewport
      ? 'Configured with width=device-width for responsive rendering.'
      : 'Add <meta name="viewport" content="width=device-width, initial-scale=1.0" />.',
  });

  const hasResponsiveLayout =
    /@media\s*\(/i.test(source) ||
    /\b(?:sm:|md:|lg:|xl:|grid-cols-|flex-wrap|clamp\(|minmax\()/i.test(source);
  checks.push({
    id: 'responsive-rules',
    category: 'responsiveness',
    status: hasResponsiveLayout ? 'pass' : 'warn',
    label: 'Responsive layout breakpoints',
    detail: hasResponsiveLayout
      ? 'Detected responsive CSS breakpoints, fluid sizing, or grid utilities.'
      : 'No responsive breakpoints or fluid grid utilities detected.',
  });

  const titleMatch = source.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const hasTitle = Boolean(titleMatch && titleMatch[1].trim().length > 0);
  const hasMetaDesc = /<meta[^>]+name=["']description["'][^>]+content=["'][^"']+["']/i.test(source);
  checks.push({
    id: 'seo-head',
    category: 'seo',
    status: hasTitle && hasMetaDesc ? 'pass' : hasTitle ? 'warn' : 'fail',
    label: 'Document title and meta description',
    detail:
      hasTitle && hasMetaDesc
        ? `Title "${titleMatch![1].trim().slice(0, 60)}" and meta description present.`
        : hasTitle
          ? 'Title is present, but <meta name="description"> is missing.'
          : 'Missing <title> tag in <head>.',
  });

  const h1Matches = source.match(/<h1[\s>]/gi) ?? [];
  const headingMatches = source.match(/<h[1-6][\s>]/gi) ?? [];
  checks.push({
    id: 'heading-hierarchy',
    category: 'accessibility',
    status: h1Matches.length === 1 ? 'pass' : h1Matches.length > 1 ? 'warn' : 'fail',
    label: 'Primary H1 landmark',
    detail:
      h1Matches.length === 1
        ? `Exactly one <h1> found (${headingMatches.length} total headings).`
        : h1Matches.length > 1
          ? `Found ${h1Matches.length} <h1> elements; prefer a single primary <h1>.`
          : 'No <h1> heading found in document.',
  });

  const hasLandmarks =
    /<main[\s>]/i.test(source) && (/<header[\s>]/i.test(source) || /<nav[\s>]/i.test(source));
  checks.push({
    id: 'semantic-landmarks',
    category: 'accessibility',
    status: hasLandmarks ? 'pass' : 'warn',
    label: 'Semantic landmarks (<header>/<nav>/<main>)',
    detail: hasLandmarks
      ? 'Semantic navigation and main content landmarks present.'
      : 'Consider wrapping primary page content in <main> and navigation in <header>/<nav>.',
  });

  const imgTags = source.match(/<img\b[^>]*>/gi) ?? [];
  const imgsWithoutAlt = imgTags.filter((tag) => !/\balt\s*=\s*["'][^"']*["']/i.test(tag));
  const fragileExternalHits = FRAGILE_IMAGE_HOSTS.filter((host) =>
    source.toLowerCase().includes(host),
  );
  const inlineSvgCount = (source.match(/<svg[\s>]/gi) ?? []).length;

  checks.push({
    id: 'media-resilience',
    category: 'accessibility',
    status:
      fragileExternalHits.length > 0 || imgsWithoutAlt.length > 0
        ? fragileExternalHits.length > 0
          ? 'fail'
          : 'warn'
        : 'pass',
    label: 'Image accessibility and asset reliability',
    detail:
      fragileExternalHits.length > 0
        ? `Detected fragile external image host(s): ${fragileExternalHits.join(', ')}. Prefer inline SVG or embedded data assets.`
        : imgsWithoutAlt.length > 0
          ? `${imgsWithoutAlt.length} <img> tag(s) missing descriptive alt text.`
          : `All ${imgTags.length} image tag(s) and ${inlineSvgCount} inline SVG(s) verified.`,
  });

  const unsafeScriptPatterns = [
    {re: /\bdocument\.write\s*\(/i, label: 'document.write'},
    {re: /\beval\s*\(/i, label: 'eval()'},
    {re: /href\s*=\s*["']\s*javascript:/i, label: 'javascript: href'},
  ];
  const securityHits = unsafeScriptPatterns
    .filter((p) => p.re.test(source))
    .map((p) => p.label);

  checks.push({
    id: 'security-hygiene',
    category: 'security',
    status: securityHits.length === 0 ? 'pass' : 'fail',
    label: 'DOM & script safety hygiene',
    detail:
      securityHits.length === 0
        ? 'No document.write, eval(), or javascript: URI sinks detected.'
        : `Flagged unsafe pattern(s): ${securityHits.join(', ')}.`,
  });

  const interactiveMatches =
    source.match(/<(?:button|input|select|textarea|form|details)\b/gi) ?? [];
  const hasJsBehavior = /<script[\s>]/i.test(source) && /addEventListener|onclick|querySelector/i.test(source);
  checks.push({
    id: 'interactivity',
    category: 'interactivity',
    status: interactiveMatches.length > 0 && hasJsBehavior ? 'pass' : interactiveMatches.length > 0 ? 'warn' : 'fail',
    label: 'Interactive controls and wired JS handlers',
    detail:
      interactiveMatches.length > 0 && hasJsBehavior
        ? `${interactiveMatches.length} interactive elements with DOM event handlers wired.`
        : interactiveMatches.length > 0
          ? `${interactiveMatches.length} controls found, but limited JS event handling detected.`
          : 'No interactive controls (<button>, <form>, <input>) found.',
  });

  const passed = checks.filter((c) => c.status === 'pass').length;
  const warnings = checks.filter((c) => c.status === 'warn').length;
  const failed = checks.filter((c) => c.status === 'fail').length;

  return {
    summary: {
      totalChecks: checks.length,
      passed,
      warnings,
      failed,
      byteSize: Buffer.byteLength(source, 'utf-8'),
      lineCount: source.length === 0 ? 0 : source.split(/\r?\n/).length,
      interactiveControls: interactiveMatches.length,
      headingCount: headingMatches.length,
      imageCount: imgTags.length,
      inlineSvgCount,
    },
    checks,
    ...(watchdogNotes ? {watchdogNotes} : {}),
    auditedAt: new Date().toISOString(),
  };
}

export function splitHtmlIntoProjectFiles(html: string, projectTitle: string): SplitProjectFiles {
  const cleanTitle = projectTitle.trim() || 'Kestrel Web Forge Project';
  const styleBlocks: string[] = [];
  const scriptBlocks: string[] = [];

  let strippedHtml = html.replace(
    /<style(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/style>/gi,
    (_full, cssBody: string) => {
      const trimmed = cssBody.trim();
      if (trimmed) styleBlocks.push(trimmed);
      return '';
    },
  );

  strippedHtml = strippedHtml.replace(
    /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi,
    (full, attrs: string, jsBody: string) => {
      if (/\btype\s*=\s*["']application\/(?:ld\+json|json)["']/i.test(attrs)) {
        return full;
      }
      const trimmed = jsBody.trim();
      if (trimmed) scriptBlocks.push(trimmed);
      return '';
    },
  );

  const stylesCss =
    styleBlocks.length > 0
      ? styleBlocks.join('\n\n')
      : '/* Custom project stylesheet */\n';
  const appJs =
    scriptBlocks.length > 0
      ? scriptBlocks.join('\n\n')
      : '// Interactive client entry script\n';

  if (styleBlocks.length > 0) {
    if (/<\/head>/i.test(strippedHtml)) {
      strippedHtml = strippedHtml.replace(
        /<\/head>/i,
        '    <link rel="stylesheet" href="./styles.css" />\n  </head>',
      );
    }
  }

  if (scriptBlocks.length > 0) {
    if (/<\/body>/i.test(strippedHtml)) {
      strippedHtml = strippedHtml.replace(
        /<\/body>/i,
        '    <script src="./app.js"></script>\n  </body>',
      );
    }
  }

  // Clean up extra blank lines left by extracted tags
  const indexHtml = strippedHtml.replace(/\n{3,}/g, '\n\n').trim() + '\n';

  const readmeMd = `# ${cleanTitle}

Exported from **Kestrel Web Forge**.

## Files
- \`index.html\` — Semantic HTML5 document structure
- \`styles.css\` — Extracted project styling & design tokens
- \`app.js\` — Client-side interactive behavior

## Local Preview
Open \`index.html\` directly in a browser, or run any static file server:

\`\`\`bash
npx serve .
\`\`\`
`;

  return {indexHtml, stylesCss, appJs, readmeMd};
}
