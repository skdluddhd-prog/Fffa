import {STARTER_TEMPLATES} from './starterSites';
import type {ForgeBuildMode, ForgeProject, ForgeVersionEntry} from './types';

const FORGE_PROJECTS_KEY = 'kestrel_web_forge_projects_v1';
const VALID_MODES = new Set<ForgeBuildMode>(['multi-ai', 'fast', 'vision', 'refine']);

export function createStarterProject(): ForgeProject {
  const tpl = STARTER_TEMPLATES[0];
  const now = new Date().toISOString();
  const initialVersion: ForgeVersionEntry = {
    id: `ver-${Date.now()}`,
    label: 'Starter Template · Meridian Edge',
    prompt: tpl.prompt,
    mode: 'template',
    html: tpl.html,
    createdAt: now,
  };

  return {
    id: `forge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: tpl.title,
    prompt: tpl.prompt,
    mode: 'multi-ai',
    language: 'English',
    palettePreference: tpl.palettePreference,
    html: tpl.html,
    blueprint: null,
    audit: null,
    files: null,
    versions: [initialVersion],
    updatedAt: now,
  };
}

export function createBlankProject(): ForgeProject {
  const now = new Date().toISOString();
  return {
    id: `forge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'Untitled Web Project',
    prompt: '',
    mode: 'multi-ai',
    language: 'English',
    palettePreference: 'Clean neutral canvas with high-contrast ink and cobalt accent',
    html: '',
    blueprint: null,
    audit: null,
    files: null,
    versions: [],
    updatedAt: now,
  };
}

function normalizeProject(raw: unknown): ForgeProject | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.id !== 'string' || !p.id.trim()) return null;

  const versions = Array.isArray(p.versions)
    ? (p.versions as ForgeVersionEntry[])
        .filter((v) => v && typeof v.id === 'string' && typeof v.html === 'string')
        .slice(0, 15)
    : [];

  return {
    id: p.id,
    title: typeof p.title === 'string' && p.title.trim() ? p.title : 'Untitled Web Project',
    prompt: typeof p.prompt === 'string' ? p.prompt : '',
    mode: VALID_MODES.has(p.mode as ForgeBuildMode) ? (p.mode as ForgeBuildMode) : 'multi-ai',
    language: typeof p.language === 'string' && p.language.trim() ? p.language : 'English',
    palettePreference:
      typeof p.palettePreference === 'string'
        ? p.palettePreference
        : 'Clean neutral canvas with high-contrast ink and cobalt accent',
    html: typeof p.html === 'string' ? p.html : '',
    blueprint: (p.blueprint as ForgeProject['blueprint']) ?? null,
    audit: (p.audit as ForgeProject['audit']) ?? null,
    files: (p.files as ForgeProject['files']) ?? null,
    versions,
    updatedAt:
      typeof p.updatedAt === 'string' && p.updatedAt ? p.updatedAt : new Date().toISOString(),
  };
}

export function loadForgeProjects(): ForgeProject[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [createStarterProject()];
  }
  try {
    const raw = window.localStorage.getItem(FORGE_PROJECTS_KEY);
    if (!raw) return [createStarterProject()];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [createStarterProject()];
    const normalized = parsed
      .map(normalizeProject)
      .filter((p): p is ForgeProject => p !== null);
    return normalized.length > 0 ? normalized : [createStarterProject()];
  } catch {
    return [createStarterProject()];
  }
}

export function saveForgeProjects(projects: ForgeProject[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(FORGE_PROJECTS_KEY, JSON.stringify(projects.slice(0, 15)));
  } catch {
    // Compact older versions if storage quota is tight
    try {
      const compacted = projects.slice(0, 10).map((proj) => ({
        ...proj,
        versions: proj.versions.slice(0, 4),
      }));
      window.localStorage.setItem(FORGE_PROJECTS_KEY, JSON.stringify(compacted));
    } catch {
      // Ignore storage errors cleanly
    }
  }
}
