import {
  collectConfiguredSlots,
  createGeminiClient,
} from '../aiProviders.ts';
import {assertSafePublicUrl} from '../security/urlGuard.ts';

export interface VaultDocumentInput {
  id: string;
  title: string;
  sourceType: 'note' | 'url' | 'file' | 'scratchpad' | 'forge' | 'research';
  sourceRef?: string;
  tags: string[];
  content: string;
  updatedAt?: string;
}

export interface IndexedVaultChunk {
  id: string;
  docId: string;
  docTitle: string;
  sourceType: VaultDocumentInput['sourceType'];
  tags: string[];
  chunkIndex: number;
  text: string;
  embedding?: number[];
}

export interface HybridSearchMatch {
  chunkId: string;
  docId: string;
  docTitle: string;
  sourceType: VaultDocumentInput['sourceType'];
  tags: string[];
  chunkIndex: number;
  text: string;
  score: number;
  vectorScore: number | null;
  lexicalScore: number;
}

const STOP_WORDS = new Set([
  'the', 'is', 'at', 'which', 'on', 'in', 'a', 'an', 'and', 'or', 'of', 'to', 'for',
  'with', 'by', 'as', 'from', 'that', 'this', 'it', 'be', 'are', 'was', 'were', 'been',
  'have', 'has', 'had', 'do', 'does', 'did', 'not', 'but', 'if', 'into', 'about', 'can',
  'will', 'just', 'your', 'our', 'their', 'what', 'how', 'when', 'where', 'why', 'who',
]);

export function tokenizeText(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

export function chunkDocumentContent(
  doc: VaultDocumentInput,
  maxChars = 750,
  overlapChars = 120,
): IndexedVaultChunk[] {
  const clean = doc.content.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];

  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: IndexedVaultChunk[] = [];
  let buffer = '';

  const pushBuffer = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    chunks.push({
      id: `${doc.id}::c${chunks.length}`,
      docId: doc.id,
      docTitle: doc.title,
      sourceType: doc.sourceType,
      tags: doc.tags,
      chunkIndex: chunks.length,
      text: trimmed,
    });
  };

  for (const para of paragraphs) {
    if (para.length > maxChars) {
      if (buffer) {
        pushBuffer(buffer);
        buffer = '';
      }
      let cursor = 0;
      while (cursor < para.length) {
        const slice = para.slice(cursor, cursor + maxChars);
        pushBuffer(slice);
        if (cursor + maxChars >= para.length) break;
        cursor += Math.max(1, maxChars - overlapChars);
      }
      continue;
    }

    const candidate = buffer ? `${buffer}\n\n${para}` : para;
    if (candidate.length > maxChars) {
      pushBuffer(buffer);
      const tail = buffer.slice(-overlapChars).trim();
      buffer = tail ? `${tail}\n\n${para}` : para;
    } else {
      buffer = candidate;
    }
  }

  if (buffer) {
    pushBuffer(buffer);
  }

  return chunks;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

export async function embedTextsWithGemini(
  texts: string[],
): Promise<{embeddings: number[][] | null; modelUsed: string | null}> {
  if (texts.length === 0) {
    return {embeddings: [], modelUsed: null};
  }
  const geminiSlot = collectConfiguredSlots().find(
    (s) => s.provider === 'gemini' && s.apiKey.length > 0,
  );
  if (!geminiSlot) {
    return {embeddings: null, modelUsed: null};
  }

  try {
    const ai = createGeminiClient(geminiSlot.apiKey);
    const allVectors: number[][] = [];
    const batchSize = 20;

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize).map((t) => t.slice(0, 4000));
      const res = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: batch,
      });
      const vectors = (res.embeddings ?? []).map((e) => e.values ?? []);
      if (vectors.length !== batch.length || vectors.some((v) => v.length === 0)) {
        return {embeddings: null, modelUsed: null};
      }
      allVectors.push(...vectors);
    }

    return {embeddings: allVectors, modelUsed: 'gemini-embedding-2'};
  } catch {
    return {embeddings: null, modelUsed: null};
  }
}

export async function searchVaultHybrid(params: {
  query: string;
  documents: VaultDocumentInput[];
  cachedEmbeddings?: Record<string, number[]>;
  topK?: number;
}): Promise<{
  matches: HybridSearchMatch[];
  usedVectorSearch: boolean;
  embeddingModel: string | null;
  totalChunks: number;
  generatedEmbeddings: Record<string, number[]>;
}> {
  const topK = Math.max(1, Math.min(20, params.topK ?? 8));
  const chunks: IndexedVaultChunk[] = [];
  for (const doc of params.documents) {
    chunks.push(...chunkDocumentContent(doc));
  }

  if (chunks.length === 0 || !params.query.trim()) {
    return {
      matches: [],
      usedVectorSearch: false,
      embeddingModel: null,
      totalChunks: chunks.length,
      generatedEmbeddings: {},
    };
  }

  const cachedMap = params.cachedEmbeddings ?? {};
  const missingTexts: Array<{chunkId: string; text: string}> = [];
  for (const chunk of chunks) {
    const existingVec = cachedMap[chunk.id];
    if (Array.isArray(existingVec) && existingVec.length > 0) {
      chunk.embedding = existingVec;
    } else {
      missingTexts.push({chunkId: chunk.id, text: `${chunk.docTitle}\n${chunk.text}`});
    }
  }

  const generatedEmbeddings: Record<string, number[]> = {};
  let embeddingModel: string | null = null;
  let queryVector: number[] | null = null;

  // Attempt Gemini embeddings for query + uncached chunks if a Gemini key exists
  const geminiSlot = collectConfiguredSlots().find(
    (s) => s.provider === 'gemini' && s.apiKey.length > 0,
  );
  if (geminiSlot) {
    const textsToEmbed = [params.query.trim(), ...missingTexts.map((m) => m.text)];
    const embRes = await embedTextsWithGemini(textsToEmbed);
    if (embRes.embeddings && embRes.embeddings.length === textsToEmbed.length) {
      embeddingModel = embRes.modelUsed;
      queryVector = embRes.embeddings[0];
      missingTexts.forEach((item, idx) => {
        const vec = embRes.embeddings![idx + 1];
        generatedEmbeddings[item.chunkId] = vec;
        const target = chunks.find((c) => c.id === item.chunkId);
        if (target) target.embedding = vec;
      });
    }
  }

  // BM25 lexical scoring across all chunks
  const queryTokens = tokenizeText(params.query);
  const chunkTokensList = chunks.map((c) =>
    tokenizeText(`${c.docTitle} ${c.tags.join(' ')} ${c.text}`),
  );
  const avgLen =
    chunkTokensList.reduce((acc, toks) => acc + toks.length, 0) / Math.max(1, chunks.length);

  const docFreq = new Map<string, number>();
  for (const toks of chunkTokensList) {
    const unique = new Set(toks);
    for (const t of unique) {
      docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
    }
  }

  const k1 = 1.4;
  const b = 0.72;
  const rawLexical = chunkTokensList.map((toks, idx) => {
    if (queryTokens.length === 0) return 0;
    const tfMap = new Map<string, number>();
    for (const t of toks) {
      tfMap.set(t, (tfMap.get(t) ?? 0) + 1);
    }
    let score = 0;
    for (const qt of queryTokens) {
      const df = docFreq.get(qt) ?? 0;
      const idf = Math.log(1 + (chunks.length - df + 0.5) / (df + 0.5));
      const tf = tfMap.get(qt) ?? 0;
      if (tf > 0) {
        score +=
          idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (toks.length / Math.max(1, avgLen)))));
      }
    }
    // Tag/title phrase boost
    const titleLower = chunks[idx].docTitle.toLowerCase();
    if (titleLower.includes(params.query.trim().toLowerCase())) {
      score += 2.0;
    }
    return score;
  });

  const maxLex = Math.max(0.0001, ...rawLexical);
  const usedVectorSearch = Boolean(
    queryVector && chunks.some((c) => Array.isArray(c.embedding) && c.embedding.length > 0),
  );

  const scored: HybridSearchMatch[] = chunks.map((chunk, idx) => {
    const lexicalNorm = rawLexical[idx] > 0 ? Math.min(1, rawLexical[idx] / maxLex) : 0;
    const vecScore =
      queryVector && chunk.embedding ? cosineSimilarity(queryVector, chunk.embedding) : null;

    const combined =
      vecScore !== null ? vecScore * 0.72 + lexicalNorm * 0.28 : lexicalNorm;

    return {
      chunkId: chunk.id,
      docId: chunk.docId,
      docTitle: chunk.docTitle,
      sourceType: chunk.sourceType,
      tags: chunk.tags,
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      score: Number(combined.toFixed(4)),
      vectorScore: vecScore !== null ? Number(vecScore.toFixed(4)) : null,
      lexicalScore: Number(lexicalNorm.toFixed(4)),
    };
  });

  const filtered = scored
    .filter((m) => m.score > 0.01)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return {
    matches: filtered,
    usedVectorSearch,
    embeddingModel,
    totalChunks: chunks.length,
    generatedEmbeddings,
  };
}


function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function extractReadableFromHtml(html: string, fallbackTitle: string): {
  title: string;
  content: string;
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()).slice(0, 140)
    : fallbackTitle;

  const stripped = html
    .replace(/<(script|style|noscript|svg|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const text = decodeHtmlEntities(stripped)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    title: title || fallbackTitle,
    content: text.slice(0, 45_000),
  };
}

export async function fetchAndExtractUrl(rawUrl: string): Promise<{
  finalUrl: string;
  title: string;
  content: string;
  contentType: string;
}> {
  let currentUrl = await assertSafePublicUrl(rawUrl);

  for (let hop = 0; hop < 3; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let resp: Response;
    try {
      resp = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Kestrel-Workspace-Reader/1.0',
          Accept: 'text/html,text/plain,application/json,text/markdown;q=0.9,*/*;q=0.5',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) {
        throw new Error('Redirect response missing Location header.');
      }
      const resolvedNext = new URL(location, currentUrl).toString();
      currentUrl = await assertSafePublicUrl(resolvedNext);
      continue;
    }

    if (!resp.ok) {
      throw new Error(`Target URL returned HTTP ${resp.status}.`);
    }

    const contentType = (resp.headers.get('content-type') || 'text/plain').toLowerCase();
    if (
      !contentType.includes('text/') &&
      !contentType.includes('json') &&
      !contentType.includes('xml') &&
      !contentType.includes('xhtml')
    ) {
      throw new Error(`Unsupported content-type "${contentType}". Only readable text/HTML/JSON pages are supported.`);
    }

    const buf = Buffer.from(await resp.arrayBuffer());
    const bounded = buf.subarray(0, 1_500_000).toString('utf8');

    if (contentType.includes('html')) {
      const extracted = extractReadableFromHtml(bounded, currentUrl.hostname);
      if (!extracted.content) {
        throw new Error('Page loaded but contained no readable text content.');
      }
      return {
        finalUrl: currentUrl.toString(),
        title: extracted.title,
        content: extracted.content,
        contentType,
      };
    }

    return {
      finalUrl: currentUrl.toString(),
      title: currentUrl.pathname.split('/').filter(Boolean).pop() || currentUrl.hostname,
      content: bounded.slice(0, 45_000).trim(),
      contentType,
    };
  }

  throw new Error('Too many redirects while fetching URL.');
}
