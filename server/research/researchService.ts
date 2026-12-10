import {
  executeWithFailover,
  type GroundingSource,
  type ModelTarget,
} from '../aiExecutor.ts';
import {collectConfiguredSlots, formatProviderError} from '../aiProviders.ts';
import {searchVaultHybrid, type VaultDocumentInput} from '../brain/ragEngine.ts';

export interface ResearchAnglePlan {
  id: string;
  focusTitle: string;
  searchQuery: string;
  objective: string;
  verificationCriteria: string;
}

export interface ResearchPlan {
  missionTitle: string;
  hypothesis: string;
  angles: ResearchAnglePlan[];
}

export interface AgentFindingResult {
  angleId: string;
  focusTitle: string;
  searchQuery: string;
  findings: string;
  sources: GroundingSource[];
  usedTarget: ModelTarget;
  ok: boolean;
}

export interface ClaimLedgerEntry {
  id: string;
  claim: string;
  verdict: 'verified' | 'contested' | 'needs-evidence';
  confidenceLabel: string;
  rationale: string;
  sourceTitles: string[];
}

export interface FactCheckAuditResult {
  claims: ClaimLedgerEntry[];
  contradictions: string[];
  blindSpots: string[];
}

function safeParseJson<T>(raw: string): T | null {
  try {
    const fenced = raw.match(/```json\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1] : raw;
    const match = candidate.match(/\{[\s\S]*\}/);
    if (!match) return null;
    return JSON.parse(match[0]) as T;
  } catch {
    return null;
  }
}

function mergeSources(groups: GroundingSource[][]): GroundingSource[] {
  const seen = new Set<string>();
  const out: GroundingSource[] = [];
  for (const grp of groups) {
    for (const s of grp) {
      if (s.uri && !seen.has(s.uri)) {
        seen.add(s.uri);
        out.push(s);
      }
    }
  }
  return out;
}

export async function runDeepResearchPipeline(params: {
  topic: string;
  depth: 'standard' | 'deep';
  language: string;
  primaryTarget: ModelTarget;
  fallbackTargets: ModelTarget[];
  vaultDocuments?: VaultDocumentInput[];
  includeVaultContext?: boolean;
  abortSignal?: AbortSignal;
  emit: (event: Record<string, unknown>) => void;
}): Promise<void> {
  const slots = collectConfiguredSlots().filter((s) => s.apiKey.length > 0);
  if (slots.length === 0) {
    throw new Error('No active API keys configured. Add one in AI Key Vault.');
  }

  const angleCount = params.depth === 'deep' ? 4 : 3;

  // Optional Private Vault Context Retrieval
  let vaultBrief = '';
  if (params.includeVaultContext && params.vaultDocuments && params.vaultDocuments.length > 0) {
    params.emit({
      type: 'research_stage',
      stage: 'vault',
      message: 'Retrieving relevant excerpts from your Second Brain Vault...',
    });
    const vaultRes = await searchVaultHybrid({
      query: params.topic,
      documents: params.vaultDocuments,
      topK: 5,
    });
    if (vaultRes.matches.length > 0) {
      vaultBrief = vaultRes.matches
        .map(
          (m, idx) =>
            `[Vault-${idx + 1}] "${m.docTitle}" (${m.sourceType}, score=${m.score}):\n${m.text}`,
        )
        .join('\n\n');
      params.emit({
        type: 'research_vault_hits',
        matches: vaultRes.matches,
      });
    }
  }

  if (params.abortSignal?.aborted) return;

  // Stage 1: Lead Investigator Decomposer
  params.emit({
    type: 'research_stage',
    stage: 'planning',
    message: `Decomposing mission into ${angleCount} parallel investigation tracks...`,
  });

  const planPrompt = `You are the Lead Research Strategist in Kestrel War Room.
Topic / Research Objective:
"""
${params.topic}
"""
${vaultBrief ? `\nExisting Private Knowledge Excerpts:\n${vaultBrief}\n` : ''}
Design exactly ${angleCount} distinct, non-overlapping investigation tracks (e.g., Technical Architecture & Benchmarks, Market/Ecosystem Reality, Cost & Operational Trade-offs, Risks/Failure Modes & Counterarguments).
Respond ONLY with valid JSON:
{
  "missionTitle": "Concise executive title",
  "hypothesis": "Core thesis or central question to stress-test",
  "angles": [
    {
      "id": "track-1",
      "focusTitle": "Short track title",
      "searchQuery": "Specific web search query",
      "objective": "What concrete data/facts this agent must uncover",
      "verificationCriteria": "What counts as verifiable primary evidence"
    }
  ]
}`;

  const planResult = await executeWithFailover({
    primaryTarget: params.primaryTarget,
    fallbackTargets: params.fallbackTargets,
    messages: [{role: 'user', text: planPrompt}],
    thinkingLevel: 'HIGH',
    stream: false,
    abortSignal: params.abortSignal,
    onFailover: (ev) => params.emit({type: 'failover', ...ev}),
  });

  if (params.abortSignal?.aborted) return;

  const parsedPlan = safeParseJson<ResearchPlan>(planResult.text);
  const plan: ResearchPlan =
    parsedPlan && Array.isArray(parsedPlan.angles) && parsedPlan.angles.length > 0
      ? {
          missionTitle: parsedPlan.missionTitle || params.topic.slice(0, 72),
          hypothesis: parsedPlan.hypothesis || params.topic,
          angles: parsedPlan.angles.slice(0, 5).map((a, idx) => ({
            id: a.id || `track-${idx + 1}`,
            focusTitle: a.focusTitle || `Investigation Track ${idx + 1}`,
            searchQuery: a.searchQuery || params.topic,
            objective: a.objective || 'Investigate facts, benchmarks, and edge cases.',
            verificationCriteria:
              a.verificationCriteria || 'Cite verifiable facts, dates, and primary references.',
          })),
        }
      : {
          missionTitle: params.topic.slice(0, 72),
          hypothesis: params.topic,
          angles: [
            {
              id: 'track-1',
              focusTitle: 'Core Evidence & Architecture',
              searchQuery: params.topic,
              objective: 'Gather technical capabilities, benchmarks, and real-world implementations.',
              verificationCriteria: 'Primary documentation and concrete numbers.',
            },
            {
              id: 'track-2',
              focusTitle: 'Alternatives & Comparative Trade-offs',
              searchQuery: `${params.topic} alternatives comparison`,
              objective: 'Compare competing approaches on cost, reliability, and complexity.',
              verificationCriteria: 'Side-by-side operational metrics.',
            },
            {
              id: 'track-3',
              focusTitle: 'Risks, Limits & Counterarguments',
              searchQuery: `${params.topic} limitations drawbacks failure modes`,
              objective: 'Surface hidden pitfalls, vendor lock-in, and edge-case failure modes.',
              verificationCriteria: 'Concrete failure cases and mitigation steps.',
            },
          ],
        };

  params.emit({type: 'research_plan', plan});

  // Stage 2: Parallel Web-Grounded Sub-Agents
  params.emit({
    type: 'research_stage',
    stage: 'investigating',
    message: `Dispatching ${plan.angles.length} web-grounded research agents in parallel...`,
  });

  const agentFindings: AgentFindingResult[] = await Promise.all(
    plan.angles.map(async (angle) => {
      params.emit({
        type: 'agent_start',
        angleId: angle.id,
        focusTitle: angle.focusTitle,
        searchQuery: angle.searchQuery,
      });

      try {
        const res = await executeWithFailover({
          primaryTarget: params.primaryTarget,
          fallbackTargets: params.fallbackTargets,
          enableSearch: true,
          thinkingLevel: 'HIGH',
          stream: false,
          abortSignal: params.abortSignal,
          systemInstruction: `You are Specialist Investigator "${angle.focusTitle}". Write in ${params.language}.
Use web search grounding to verify current facts, versions, pricing, limits, and concrete trade-offs.
Never pad with generic filler. Every major claim must state specific context, conditions, or caveats.`,
          messages: [
            {
              role: 'user',
              text: `Overall Mission: ${params.topic}
Your Investigation Track: ${angle.focusTitle}
Suggested Search Focus: ${angle.searchQuery}
Objective: ${angle.objective}
Verification Standard: ${angle.verificationCriteria}
${vaultBrief ? `\nPrivate Vault Excerpts (cross-reference if relevant):\n${vaultBrief}\n` : ''}
Deliver a sharp, structured research memo with concrete facts, figures, and caveats.`,
            },
          ],
        });

        const item: AgentFindingResult = {
          angleId: angle.id,
          focusTitle: angle.focusTitle,
          searchQuery: angle.searchQuery,
          findings: res.text,
          sources: res.sources,
          usedTarget: res.usedTarget,
          ok: true,
        };
        params.emit({type: 'agent_done', result: item});
        return item;
      } catch (err) {
        const item: AgentFindingResult = {
          angleId: angle.id,
          focusTitle: angle.focusTitle,
          searchQuery: angle.searchQuery,
          findings: formatProviderError(err),
          sources: [],
          usedTarget: params.primaryTarget,
          ok: false,
        };
        params.emit({type: 'agent_done', result: item});
        return item;
      }
    }),
  );

  if (params.abortSignal?.aborted) return;

  const combinedSources = mergeSources(agentFindings.map((f) => f.sources));
  if (combinedSources.length > 0) {
    params.emit({type: 'sources', sources: combinedSources});
  }

  // Stage 3: Adversarial Fact-Checker & Contradiction Audit
  params.emit({
    type: 'research_stage',
    stage: 'auditing',
    message: 'Adversarial Fact-Checker auditing claims, contradictions, and evidence gaps...',
  });

  const combinedMemos = agentFindings
    .map(
      (f, idx) =>
        `### Track ${idx + 1}: ${f.focusTitle} (status=${f.ok ? 'ok' : 'error'}, citations=${f.sources.length})\n${f.findings}`,
    )
    .join('\n\n---\n\n');

  const auditPrompt = `You are the Adversarial Fact-Checker in Kestrel War Room.
Inspect these parallel investigator memos for "${params.topic}" and produce a strict Claim Verification Ledger.
Memos:
${combinedMemos.slice(0, 28_000)}

Respond ONLY with valid JSON:
{
  "claims": [
    {
      "id": "c-1",
      "claim": "Specific concrete claim extracted from research",
      "verdict": "verified" | "contested" | "needs-evidence",
      "confidenceLabel": "High" | "Medium" | "Low",
      "rationale": "Why this claim passes or needs caution",
      "sourceTitles": ["Source or track title"]
    }
  ],
  "contradictions": ["Any conflict or tension found between tracks or sources"],
  "blindSpots": ["Important question or metric that still lacks primary proof"]
}
Include 5 to 8 concrete claims.`;

  const auditResult = await executeWithFailover({
    primaryTarget: params.primaryTarget,
    fallbackTargets: params.fallbackTargets,
    messages: [{role: 'user', text: auditPrompt}],
    thinkingLevel: 'HIGH',
    stream: false,
    abortSignal: params.abortSignal,
  });

  if (params.abortSignal?.aborted) return;

  const parsedAudit = safeParseJson<FactCheckAuditResult>(auditResult.text);
  const validVerdicts = new Set<ClaimLedgerEntry['verdict']>([
    'verified',
    'contested',
    'needs-evidence',
  ]);
  const factCheck: FactCheckAuditResult = parsedAudit && Array.isArray(parsedAudit.claims)
    ? {
        claims: parsedAudit.claims.slice(0, 12).map((c, idx) => ({
          id: c.id || `claim-${idx + 1}`,
          claim: c.claim || 'Extracted research claim',
          verdict: validVerdicts.has(c.verdict) ? c.verdict : 'needs-evidence',
          confidenceLabel: c.confidenceLabel || 'Medium',
          rationale: c.rationale || 'Reviewed against multi-track findings.',
          sourceTitles: Array.isArray(c.sourceTitles) ? c.sourceTitles.slice(0, 4) : [],
        })),
        contradictions: Array.isArray(parsedAudit.contradictions)
          ? parsedAudit.contradictions.slice(0, 8)
          : [],
        blindSpots: Array.isArray(parsedAudit.blindSpots)
          ? parsedAudit.blindSpots.slice(0, 8)
          : [],
      }
    : {
        claims: [],
        contradictions: [],
        blindSpots: ['Structured claim extraction could not be parsed cleanly.'],
      };

  params.emit({type: 'fact_check', audit: factCheck});

  // Stage 4: Executive Dossier Synthesizer (Streaming)
  params.emit({
    type: 'research_stage',
    stage: 'synthesizing',
    message: 'Synthesizing final citation-backed Executive Research Dossier...',
  });

  const synthPrompt = `Research Topic: ${params.topic}
Mission Thesis: ${plan.hypothesis}

Investigator Reports:
${combinedMemos}

Adversarial Fact-Check Summary:
- Contradictions: ${factCheck.contradictions.join('; ') || 'None flagged'}
- Blind Spots: ${factCheck.blindSpots.join('; ') || 'None flagged'}
- Audited Claims: ${factCheck.claims.map((c) => `[${c.verdict.toUpperCase()}] ${c.claim}`).join(' | ')}

Verified External Web Sources Collected:
${combinedSources.map((s, i) => `[${i + 1}] ${s.title} (${s.uri})`).join('\n') || 'None returned by grounding tool'}

Write an executive, decision-grade Research Dossier in ${params.language}.
Use clean Markdown headings:
1. Executive Verdict (concise summary & thesis assessment)
2. Core Evidence & Quantitative Findings
3. Comparative Trade-offs & Contradictions
4. Actionable Decision Plan & Next Steps
5. Open Questions & Verification Checklist

Do not invent URLs or fake metrics. Highlight uncertainties transparently.`;

  const finalDossier = await executeWithFailover({
    primaryTarget: params.primaryTarget,
    fallbackTargets: params.fallbackTargets,
    enableSearch: true,
    thinkingLevel: 'HIGH',
    stream: true,
    abortSignal: params.abortSignal,
    messages: [{role: 'user', text: synthPrompt}],
    onDelta: (text) => params.emit({type: 'delta', text}),
    onFailover: (ev) => params.emit({type: 'failover', ...ev}),
  });

  if (params.abortSignal?.aborted) return;

  const allSources = mergeSources([combinedSources, finalDossier.sources]);
  if (allSources.length > 0) {
    params.emit({type: 'sources', sources: allSources});
  }

  params.emit({
    type: 'research_complete',
    usedTarget: finalDossier.usedTarget,
    sourceCount: allSources.length,
    claimCount: factCheck.claims.length,
  });
}

export async function verifySingleClaim(params: {
  claim: string;
  language: string;
  primaryTarget: ModelTarget;
  fallbackTargets: ModelTarget[];
}): Promise<{
  verdict: 'verified' | 'contested' | 'needs-evidence';
  analysis: string;
  sources: GroundingSource[];
}> {
  const res = await executeWithFailover({
    primaryTarget: params.primaryTarget,
    fallbackTargets: params.fallbackTargets,
    enableSearch: true,
    thinkingLevel: 'HIGH',
    stream: false,
    messages: [
      {
        role: 'user',
        text: `Verify the following claim using live web grounding. Respond in ${params.language}.
Claim: "${params.claim}"

Begin your response with exact verdict line:
VERDICT: VERIFIED | CONTESTED | NEEDS_EVIDENCE
Then give 2-4 crisp sentences explaining the supporting or contradicting evidence.`,
      },
    ],
  });

  const upper = res.text.slice(0, 120).toUpperCase();
  const verdict: 'verified' | 'contested' | 'needs-evidence' = upper.includes('VERIFIED')
    ? 'verified'
    : upper.includes('CONTESTED')
      ? 'contested'
      : 'needs-evidence';

  return {
    verdict,
    analysis: res.text,
    sources: res.sources,
  };
}

function escapeHtml(text: unknown): string {
  const safe = typeof text === 'string' ? text : text == null ? '' : String(text);
  return safe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderDossierAsHtml(params: {
  title: string;
  topic: string;
  dossierMarkdown: string;
  claims: ClaimLedgerEntry[];
  sources: GroundingSource[];
}): string {
  const claimsHtml = params.claims
    .map(
      (c) => `
      <tr>
        <td><strong>${escapeHtml((c.verdict || 'needs-evidence').toUpperCase())}</strong></td>
        <td>${escapeHtml(c.claim)}</td>
        <td>${escapeHtml(c.rationale)}</td>
      </tr>`,
    )
    .join('');

  const sourcesHtml = params.sources
    .map((s) => {
      const legacyUrl = (s as unknown as {url?: unknown}).url;
      const rawUri = typeof s.uri === 'string' ? s.uri : typeof legacyUrl === 'string' ? legacyUrl : '';
      let safeHref = '#';
      try {
        const u = new URL(rawUri);
        if (u.protocol === 'https:' || u.protocol === 'http:') safeHref = u.toString();
      } catch {
        safeHref = '#';
      }
      return `<li><a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.title || rawUri || 'Source')}</a> — <span>${escapeHtml(rawUri)}</span></li>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.title)} — Kestrel Research Dossier</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #111318; background: #F6F7F9; margin: 0; padding: 40px 20px; line-height: 1.65; }
    main { max-width: 920px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E4E7EC; border-radius: 12px; padding: 40px; }
    h1 { font-size: 28px; margin: 0 0 8px; line-height: 1.2; }
    .sub { color: #525866; font-size: 14px; margin-bottom: 28px; border-bottom: 1px solid #E4E7EC; padding-bottom: 16px; }
    pre { white-space: pre-wrap; font-family: inherit; background: #F8FAFC; border: 1px solid #E4E7EC; border-radius: 8px; padding: 20px; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px; }
    th, td { border: 1px solid #E4E7EC; padding: 10px; text-align: left; vertical-align: top; }
    th { background: #F6F7F9; }
    ul { padding-left: 20px; font-size: 13px; }
    a { color: #1E40AF; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(params.title)}</h1>
    <p class="sub">Research Query: ${escapeHtml(params.topic)}</p>
    <h2>Executive Dossier</h2>
    <pre>${escapeHtml(params.dossierMarkdown)}</pre>
    ${
      params.claims.length > 0
        ? `<h2>Audited Claim Ledger</h2><table><thead><tr><th>Verdict</th><th>Claim</th><th>Audit Rationale</th></tr></thead><tbody>${claimsHtml}</tbody></table>`
        : ''
    }
    ${
      params.sources.length > 0
        ? `<h2>Verified Sources</h2><ul>${sourcesHtml}</ul>`
        : ''
    }
  </main>
</body>
</html>`;
}
