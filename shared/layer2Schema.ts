export type SandboxRuntime = 'browser-worker' | 'server-sandbox';
export type SandboxPinTarget = 'none' | 'overview' | 'self-evolve' | 'both';

export interface SandboxInputField {
  name: string;
  label: string;
  type: 'text' | 'number' | 'textarea' | 'select' | 'boolean';
  defaultValue: string | number | boolean;
  placeholder?: string;
  options?: string[];
}

export interface SandboxOutputMetric {
  label: string;
  value: string;
}

export interface SandboxOutputTable {
  columns: string[];
  rows: Array<Record<string, string | number | boolean>>;
}

export interface SandboxExecutionOutput {
  ok: boolean;
  runtime: SandboxRuntime;
  durationMs: number;
  summary?: string;
  metrics?: SandboxOutputMetric[];
  table?: SandboxOutputTable;
  text?: string;
  resultJson?: unknown;
  logs: string[];
  error?: string;
  executedAt: string;
}

export interface SandboxModuleDTO {
  id: string;
  title: string;
  description: string;
  prompt: string;
  runtime: SandboxRuntime;
  code: string;
  inputSchema: SandboxInputField[];
  pinnedTo: SandboxPinTarget;
  enabled: boolean;
  lastOutput: SandboxExecutionOutput | null;
  createdAt: string;
  updatedAt: string;
}

const VALID_FIELD_TYPES = new Set(['text', 'number', 'textarea', 'select', 'boolean']);

export function sanitizeSandboxRuntime(raw: unknown): SandboxRuntime {
  return raw === 'server-sandbox' ? 'server-sandbox' : 'browser-worker';
}

export function sanitizeSandboxPinTarget(raw: unknown): SandboxPinTarget {
  if (raw === 'overview' || raw === 'self-evolve' || raw === 'both') return raw;
  return 'none';
}

export function sanitizeSandboxInputSchema(raw: unknown): SandboxInputField[] {
  if (!Array.isArray(raw)) return [];
  const usedNames = new Set<string>();
  const fields: SandboxInputField[] = [];

  for (let i = 0; i < Math.min(raw.length, 12); i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
    const cleanedName = rawName.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 40) || `field_${i + 1}`;
    if (usedNames.has(cleanedName)) continue;
    usedNames.add(cleanedName);

    const type = VALID_FIELD_TYPES.has(String(obj.type))
      ? (obj.type as SandboxInputField['type'])
      : 'text';
    const label =
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim().slice(0, 60)
        : cleanedName;

    let defaultValue: string | number | boolean = '';
    if (type === 'number') {
      const n = Number(obj.defaultValue);
      defaultValue = Number.isFinite(n) ? n : 0;
    } else if (type === 'boolean') {
      defaultValue = Boolean(obj.defaultValue);
    } else if (obj.defaultValue !== undefined && obj.defaultValue !== null) {
      defaultValue = String(obj.defaultValue).slice(0, 1000);
    }

    const options =
      type === 'select' && Array.isArray(obj.options)
        ? obj.options
            .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
            .map((o) => o.trim().slice(0, 60))
            .slice(0, 20)
        : undefined;

    fields.push({
      name: cleanedName,
      label,
      type,
      defaultValue,
      placeholder:
        typeof obj.placeholder === 'string' && obj.placeholder.trim()
          ? obj.placeholder.trim().slice(0, 80)
          : undefined,
      ...(options && options.length > 0 ? {options} : {}),
    });
  }

  return fields;
}

export function sanitizeSandboxExecutionInput(
  raw: unknown,
  schema: SandboxInputField[] = [],
): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  for (const field of schema) {
    const val = src[field.name] !== undefined ? src[field.name] : field.defaultValue;
    if (field.type === 'number') {
      const n = Number(val);
      result[field.name] = Number.isFinite(n) ? n : Number(field.defaultValue) || 0;
    } else if (field.type === 'boolean') {
      result[field.name] = typeof val === 'string' ? val === 'true' : Boolean(val);
    } else {
      result[field.name] = String(val ?? '').slice(0, 8000);
    }
  }

  // Also preserve extra safe primitive keys (up to 16 total) for direct API tests
  for (const [k, v] of Object.entries(src)) {
    if (Object.keys(result).length >= 16) break;
    if (result[k] !== undefined) continue;
    const cleanKey = k.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 40);
    if (!cleanKey) continue;
    if (typeof v === 'number' && Number.isFinite(v)) result[cleanKey] = v;
    else if (typeof v === 'boolean') result[cleanKey] = v;
    else if (typeof v === 'string') result[cleanKey] = v.slice(0, 8000);
  }

  return result;
}

export function buildDefaultInputValues(
  schema: SandboxInputField[],
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const f of schema) {
    out[f.name] = f.defaultValue;
  }
  return out;
}

export function normalizeSandboxOutputPayload(
  rawResult: unknown,
  runtime: SandboxRuntime,
  durationMs: number,
  logs: string[],
): SandboxExecutionOutput {
  const now = new Date().toISOString();
  const safeLogs = logs.slice(0, 50).map((l) => String(l).slice(0, 300));

  if (rawResult && typeof rawResult === 'object' && !Array.isArray(rawResult)) {
    const obj = rawResult as Record<string, unknown>;
    const summary =
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim().slice(0, 200)
        : undefined;
    const text =
      typeof obj.text === 'string' && obj.text.trim() ? obj.text.slice(0, 12000) : undefined;

    const metrics: SandboxOutputMetric[] | undefined = Array.isArray(obj.metrics)
      ? obj.metrics
          .slice(0, 8)
          .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
          .map((m) => ({
            label: String(m.label ?? 'Metric').slice(0, 60),
            value: String(m.value ?? '—').slice(0, 80),
          }))
      : undefined;

    let table: SandboxOutputTable | undefined;
    if (obj.table && typeof obj.table === 'object') {
      const t = obj.table as Record<string, unknown>;
      if (Array.isArray(t.columns) && Array.isArray(t.rows)) {
        const columns = t.columns.slice(0, 8).map((c) => String(c).slice(0, 40));
        const rows = t.rows
          .slice(0, 50)
          .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
          .map((r) => {
            const cleanRow: Record<string, string | number | boolean> = {};
            for (const col of columns) {
              const v = r[col];
              cleanRow[col] =
                typeof v === 'number' || typeof v === 'boolean' ? v : String(v ?? '').slice(0, 120);
            }
            return cleanRow;
          });
        if (columns.length > 0) {
          table = {columns, rows};
        }
      }
    }

    return {
      ok: true,
      runtime,
      durationMs,
      summary,
      metrics,
      table,
      text,
      resultJson: obj,
      logs: safeLogs,
      executedAt: now,
    };
  }

  return {
    ok: true,
    runtime,
    durationMs,
    text: rawResult === undefined ? 'Completed with no return value.' : String(rawResult).slice(0, 12000),
    resultJson: rawResult ?? null,
    logs: safeLogs,
    executedAt: now,
  };
}
