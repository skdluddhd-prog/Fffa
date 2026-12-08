export type ForgeBuildMode = 'multi-ai' | 'fast' | 'vision' | 'refine';

export type ViewportMode = 'desktop' | 'tablet' | 'mobile';

export type WorkspaceTab = 'preview' | 'code' | 'audit' | 'history';

export type CodeFileTab = 'unified' | 'index.html' | 'styles.css' | 'app.js';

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

export interface AuditCheck {
  id: string;
  category:
    | 'structure'
    | 'responsiveness'
    | 'accessibility'
    | 'seo'
    | 'security'
    | 'interactivity';
  status: 'pass' | 'warn' | 'fail';
  label: string;
  detail: string;
}

export interface WebsiteAuditReport {
  summary: {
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
  };
  checks: AuditCheck[];
  watchdogNotes?: string;
  auditedAt: string;
}

export interface SplitProjectFiles {
  indexHtml: string;
  stylesCss: string;
  appJs: string;
  readmeMd: string;
}

export interface ForgeVersionEntry {
  id: string;
  label: string;
  prompt: string;
  mode: ForgeBuildMode | 'manual' | 'template';
  html: string;
  blueprint?: ForgeBlueprint | null;
  audit?: WebsiteAuditReport | null;
  createdAt: string;
}

export interface ForgeProject {
  id: string;
  title: string;
  prompt: string;
  mode: ForgeBuildMode;
  language: string;
  palettePreference: string;
  html: string;
  blueprint: ForgeBlueprint | null;
  audit: WebsiteAuditReport | null;
  files: SplitProjectFiles | null;
  versions: ForgeVersionEntry[];
  updatedAt: string;
}

export interface CloudSnapshotSummary {
  key: string;
  sizeBytes: number;
  lastModified: string;
  mode: string;
}
