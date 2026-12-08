import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  Cloud,
  Download,
  FileUp,
  Link2,
  Network,
  NotebookPen,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {AppModuleProps} from '@/src/core/types';
import {useAuth} from '@/src/core/authContext';
import type {AiProviderSlot} from '@/src/modules/ai-studio/types';
import {MessageRenderer} from '@/src/modules/ai-studio/MessageRenderer';
import {loadNotes, saveNotes} from '@/src/modules/scratchpad/notesStorage';
import {loadForgeProjects} from '@/src/modules/web-forge/forgeStorage';
import {KnowledgeGraphView} from './KnowledgeGraphView';
import {
  loadCachedEmbeddings,
  loadVaultDocuments,
  loadVaultQaHistory,
  saveCachedEmbeddings,
  saveVaultDocuments,
  saveVaultQaHistory,
} from './vaultStorage';
import type {
  VaultCitationMatch,
  VaultDocument,
  VaultQaEntry,
  VaultSnapshotSummary,
} from './types';

type BrainWorkspaceTab = 'ask' | 'search' | 'inspector' | 'graph';
type IngestTab = 'note' | 'url';

export function SecondBrainModule({onNavigate}: AppModuleProps) {
  const {authenticated, lockedByPasskey, token, getAuthHeaders} = useAuth();

  const [documents, setDocuments] = useState<VaultDocument[]>(() => loadVaultDocuments());
  const [activeDocId, setActiveDocId] = useState<string>(() => documents[0]?.id ?? '');
  const [qaHistory, setQaHistory] = useState<VaultQaEntry[]>(() => loadVaultQaHistory());
  const [cachedEmbeddings, setCachedEmbeddings] = useState<Record<string, number[]>>(() =>
    loadCachedEmbeddings(),
  );

  const [providers, setProviders] = useState<AiProviderSlot[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState('gemini-default');
  const [selectedModel, setSelectedModel] = useState('gemini-4-hydrogen');

  const [workspaceTab, setWorkspaceTab] = useState<BrainWorkspaceTab>('ask');
  const [mobileView, setMobileView] = useState<'workbench' | 'vault'>('workbench');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'note' | 'url' | 'synced'>('all');
  const [vaultFilterText, setVaultFilterText] = useState('');

  // Ingestion form state
  const [ingestTab, setIngestTab] = useState<IngestTab>('note');
  const [newTitle, setNewTitle] = useState('');
  const [newTags, setNewTags] = useState('');
  const [newContent, setNewContent] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [urlTagsInput, setUrlTagsInput] = useState('web-reference');
  const [ingestingUrl, setIngestingUrl] = useState(false);
  const [ingestFeedback, setIngestFeedback] = useState<string | null>(null);
  const [ingestError, setIngestError] = useState<string | null>(null);

  // RAG Q&A state
  const [questionInput, setQuestionInput] = useState('');
  const [answerLanguage, setAnswerLanguage] = useState('Same language as question');
  const [isAsking, setIsAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);

  // Hybrid Search state
  const [hybridQuery, setHybridQuery] = useState('');
  const [hybridMatches, setHybridMatches] = useState<VaultCitationMatch[]>([]);
  const [hybridSearching, setHybridSearching] = useState(false);
  const [hybridMeta, setHybridMeta] = useState<{
    usedVectorSearch: boolean;
    embeddingModel: string | null;
    totalChunks: number;
  } | null>(null);

  // Document editor / indexing
  const [editTitle, setEditTitle] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editContent, setEditContent] = useState('');
  const [indexingEmbeddings, setIndexingEmbeddings] = useState(false);
  const [indexMessage, setIndexMessage] = useState<string | null>(null);

  // Cloud Snapshots drawer
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [snapshots, setSnapshots] = useState<VaultSnapshotSummary[]>([]);
  const [storageMode, setStorageMode] = useState('ephemeral-preview');
  const [snapshotMessage, setSnapshotMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocId) ?? documents[0] ?? null,
    [documents, activeDocId],
  );

  useEffect(() => {
    if (activeDoc) {
      setEditTitle(activeDoc.title);
      setEditTags(activeDoc.tags.join(', '));
      setEditContent(activeDoc.content);
    }
  }, [activeDoc]);

  const updateDocuments = useCallback((updater: (prev: VaultDocument[]) => VaultDocument[]) => {
    setDocuments((prev) => {
      const next = updater(prev);
      saveVaultDocuments(next);
      return next;
    });
  }, []);

  const updateQaHistory = useCallback((updater: (prev: VaultQaEntry[]) => VaultQaEntry[]) => {
    setQaHistory((prev) => {
      const next = updater(prev);
      saveVaultQaHistory(next);
      return next;
    });
  }, []);

  const mergeEmbeddingsCache = useCallback((newEntries: Record<string, number[]>) => {
    if (!newEntries || Object.keys(newEntries).length === 0) return;
    setCachedEmbeddings((prev) => {
      const next = {...prev, ...newEntries};
      saveCachedEmbeddings(next);
      return next;
    });
  }, []);

  const loadProviders = useCallback(async () => {
    try {
      const resp = await fetch('/api/ai/providers', {headers: getAuthHeaders()});
      if (!resp.ok) return;
      const data = (await resp.json()) as {providers?: AiProviderSlot[]};
      const list = data.providers ?? [];
      setProviders(list);
      const preferred = list.find((p) => p.verified) ?? list.find((p) => p.configured) ?? list[0];
      if (preferred && preferred.models.length > 0) {
        setSelectedSlotId((curr) =>
          list.some((p) => p.slotId === curr && p.configured) ? curr : preferred.slotId,
        );
        setSelectedModel((curr) =>
          preferred.models.some((m) => m.id === curr) ? curr : preferred.models[0].id,
        );
      }
    } catch {
      // Surfacing occurs on AI calls if unavailable
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void loadProviders();
  }, [authenticated, token, loadProviders]);

  const filteredDocuments = useMemo(() => {
    const q = vaultFilterText.trim().toLowerCase();
    return documents.filter((doc) => {
      if (sourceFilter === 'note' && doc.sourceType !== 'note' && doc.sourceType !== 'file') {
        return false;
      }
      if (sourceFilter === 'url' && doc.sourceType !== 'url') return false;
      if (
        sourceFilter === 'synced' &&
        doc.sourceType !== 'scratchpad' &&
        doc.sourceType !== 'forge' &&
        doc.sourceType !== 'research'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.content.toLowerCase().includes(q) ||
        doc.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [documents, sourceFilter, vaultFilterText]);

  const vaultStats = useMemo(() => {
    const tagSet = new Set<string>();
    let totalChars = 0;
    for (const doc of documents) {
      totalChars += doc.content.length;
      for (const t of doc.tags) tagSet.add(t);
    }
    return {
      docCount: documents.length,
      totalKb: Math.max(1, Math.round(totalChars / 1024)),
      tagCount: tagSet.size,
      cachedVectors: Object.keys(cachedEmbeddings).length,
    };
  }, [documents, cachedEmbeddings]);

  const handleAddNote = () => {
    setIngestError(null);
    if (!newTitle.trim() || !newContent.trim()) {
      setIngestError('Provide both a title and knowledge content.');
      return;
    }
    const now = new Date().toISOString();
    const parsedTags = newTags
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    const doc: VaultDocument = {
      id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: newTitle.trim(),
      sourceType: 'note',
      tags: parsedTags.length > 0 ? parsedTags : ['general'],
      content: newContent.trim(),
      createdAt: now,
      updatedAt: now,
    };
    updateDocuments((prev) => [doc, ...prev]);
    setActiveDocId(doc.id);
    setNewTitle('');
    setNewTags('');
    setNewContent('');
    setIngestFeedback(`Added "${doc.title}" to Vault`);
    window.setTimeout(() => setIngestFeedback(null), 2400);
  };

  const handleUploadLocalFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIngestError(null);
    try {
      const text = await file.text();
      if (!text.trim()) {
        setIngestError('Selected file was empty.');
        return;
      }
      const now = new Date().toISOString();
      const doc: VaultDocument = {
        id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: file.name,
        sourceType: 'file',
        sourceRef: file.name,
        tags: ['imported-file'],
        content: text.slice(0, 50_000),
        createdAt: now,
        updatedAt: now,
      };
      updateDocuments((prev) => [doc, ...prev]);
      setActiveDocId(doc.id);
      setWorkspaceTab('inspector');
      setIngestFeedback(`Imported "${file.name}" (${Math.round(text.length / 1024)} KB)`);
      window.setTimeout(() => setIngestFeedback(null), 2400);
    } catch {
      setIngestError('Unable to read the selected file.');
    }
  };

  const handleIngestUrl = async () => {
    setIngestError(null);
    const raw = urlInput.trim();
    if (!raw) {
      setIngestError('Enter a valid http/https webpage URL.');
      return;
    }
    setIngestingUrl(true);
    try {
      const resp = await fetch('/api/brain/ingest-url', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({url: raw}),
      });
      const data = (await resp.json()) as {
        url?: string;
        title?: string;
        content?: string;
        error?: string;
      };
      if (!resp.ok || !data.content) {
        throw new Error(data.error || 'Failed to read webpage content.');
      }
      const now = new Date().toISOString();
      const parsedTags = urlTagsInput
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      const doc: VaultDocument = {
        id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: data.title || raw,
        sourceType: 'url',
        sourceRef: data.url || raw,
        tags: parsedTags.length > 0 ? parsedTags : ['web-reference'],
        content: data.content,
        createdAt: now,
        updatedAt: now,
      };
      updateDocuments((prev) => [doc, ...prev]);
      setActiveDocId(doc.id);
      setUrlInput('');
      setWorkspaceTab('inspector');
      setIngestFeedback(`Ingested "${doc.title}"`);
      window.setTimeout(() => setIngestFeedback(null), 2400);
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : 'URL extraction failed.');
    } finally {
      setIngestingUrl(false);
    }
  };

  const handleSyncWorkspaceData = () => {
    const notes = loadNotes();
    const forgeProjects = loadForgeProjects();
    const now = new Date().toISOString();

    let addedCount = 0;
    let updatedCount = 0;

    updateDocuments((prev) => {
      const map = new Map<string, VaultDocument>();
      for (const d of prev) map.set(d.id, d);

      for (const note of notes) {
        if (!note.content.trim()) continue;
        const syncId = `sync-scratchpad-${note.id}`;
        if (map.has(syncId)) updatedCount += 1;
        else addedCount += 1;
        map.set(syncId, {
          id: syncId,
          title: note.title || 'Scratchpad Note',
          sourceType: 'scratchpad',
          sourceRef: `scratchpad:${note.id}`,
          tags: ['scratchpad', ...(note.pinned ? ['pinned'] : [])],
          content: note.content,
          createdAt: map.get(syncId)?.createdAt ?? note.updatedAt ?? now,
          updatedAt: note.updatedAt || now,
        });
      }

      for (const proj of forgeProjects) {
        if (!proj.prompt.trim() && !proj.blueprint) continue;
        const syncId = `sync-forge-${proj.id}`;
        if (map.has(syncId)) updatedCount += 1;
        else addedCount += 1;
        const bpDetails = proj.blueprint
          ? `\nDesign Direction: ${proj.blueprint.designDirection}\nSections: ${proj.blueprint.sections.join(', ')}\nFeatures: ${proj.blueprint.interactiveFeatures.join(', ')}`
          : '';
        map.set(syncId, {
          id: syncId,
          title: `Web Forge · ${proj.title}`,
          sourceType: 'forge',
          sourceRef: `forge:${proj.id}`,
          tags: ['web-forge', proj.mode],
          content: `Project: ${proj.title}\nPrompt: ${proj.prompt}\nLanguage: ${proj.language}\nPalette: ${proj.palettePreference}${bpDetails}`,
          createdAt: map.get(syncId)?.createdAt ?? proj.updatedAt ?? now,
          updatedAt: proj.updatedAt || now,
        });
      }

      return Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });

    setIngestFeedback(`Synced workspace (${addedCount} new · ${updatedCount} updated)`);
    window.setTimeout(() => setIngestFeedback(null), 2600);
  };

  const handleDeleteDocument = (docId: string) => {
    updateDocuments((prev) => {
      const remaining = prev.filter((d) => d.id !== docId);
      if (activeDocId === docId) {
        setActiveDocId(remaining[0]?.id ?? '');
      }
      return remaining;
    });
  };

  const handleSaveEditedDocument = () => {
    if (!activeDoc) return;
    const parsedTags = editTags
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    updateDocuments((prev) =>
      prev.map((d) =>
        d.id === activeDoc.id
          ? {
              ...d,
              title: editTitle.trim() || d.title,
              tags: parsedTags.length > 0 ? parsedTags : ['general'],
              content: editContent,
              updatedAt: new Date().toISOString(),
            }
          : d,
      ),
    );
    setIndexMessage('Saved document changes locally.');
    window.setTimeout(() => setIndexMessage(null), 2000);
  };

  const handleRebuildVectorIndex = async () => {
    if (documents.length === 0) return;
    setIndexingEmbeddings(true);
    setIndexMessage(null);
    try {
      const resp = await fetch('/api/brain/index', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({documents}),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(err.error || 'Indexing failed.');
      }
      const data = (await resp.json()) as {
        chunkCount: number;
        embeddingModel: string | null;
        embeddings: Record<string, number[]>;
      };
      if (data.embeddings && Object.keys(data.embeddings).length > 0) {
        mergeEmbeddingsCache(data.embeddings);
        setIndexMessage(
          `Indexed ${data.chunkCount} chunks with ${data.embeddingModel || 'Gemini Embeddings'}.`,
        );
      } else {
        setIndexMessage(
          `Chunked ${data.chunkCount} segments (lexical BM25 active; add GEMINI_API_KEY in Settings > Secrets for dense embeddings).`,
        );
      }
    } catch (err) {
      setIndexMessage(err instanceof Error ? err.message : 'Unable to rebuild index.');
    } finally {
      setIndexingEmbeddings(false);
    }
  };

  const handleRunHybridSearch = async () => {
    const q = hybridQuery.trim();
    if (!q || documents.length === 0) return;
    setHybridSearching(true);
    try {
      const resp = await fetch('/api/brain/search', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({
          query: q,
          documents,
          cachedEmbeddings,
          topK: 10,
        }),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        matches: VaultCitationMatch[];
        usedVectorSearch: boolean;
        embeddingModel: string | null;
        totalChunks: number;
        generatedEmbeddings?: Record<string, number[]>;
      };
      setHybridMatches(data.matches ?? []);
      setHybridMeta({
        usedVectorSearch: data.usedVectorSearch,
        embeddingModel: data.embeddingModel,
        totalChunks: data.totalChunks,
      });
      if (data.generatedEmbeddings) {
        mergeEmbeddingsCache(data.generatedEmbeddings);
      }
    } finally {
      setHybridSearching(false);
    }
  };

  const handleAskVault = async () => {
    const q = questionInput.trim();
    if (!q || isAsking) return;
    if (lockedByPasskey && !authenticated) {
      setAskError('Workspace is locked by Passkey Security. Unlock it first.');
      return;
    }

    setAskError(null);
    setIsAsking(true);
    setQuestionInput('');

    const entryId = `qa-${Date.now()}`;
    const slot = providers.find((p) => p.slotId === selectedSlotId) ?? providers[0];
    const modelLabel = slot ? `${slot.providerName} · ${selectedModel}` : selectedModel;

    const initialEntry: VaultQaEntry = {
      id: entryId,
      question: q,
      answer: '',
      citations: [],
      usedVectorSearch: false,
      embeddingModel: null,
      modelLabel,
      createdAt: new Date().toISOString(),
    };
    updateQaHistory((prev) => [initialEntry, ...prev]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const fallbackTargets = providers
        .filter((p) => p.verified && p.slotId !== selectedSlotId && p.models.length > 0)
        .map((p) => ({
          slotId: p.slotId,
          model: p.models[0].id,
          label: `${p.providerName} · ${p.models[0].label}`,
        }));

      const resp = await fetch('/api/brain/ask', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        signal: controller.signal,
        body: JSON.stringify({
          query: q,
          documents,
          cachedEmbeddings,
          language: answerLanguage,
          primaryTarget: {
            slotId: selectedSlotId,
            model: selectedModel,
            label: modelLabel,
          },
          fallbackTargets,
        }),
      });

      if (!resp.ok || !resp.body) {
        const err = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(err.error || `Vault Q&A failed (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream: true});
        const events = buffer.split('\n\n');
        buffer = events.pop() ?? '';

        for (const rawEvent of events) {
          const line = rawEvent.trim();
          if (!line.startsWith('data: ')) continue;
          try {
            const evt = JSON.parse(line.slice(6)) as {
              type: string;
              text?: string;
              error?: string;
              matches?: VaultCitationMatch[];
              usedVectorSearch?: boolean;
              embeddingModel?: string | null;
              generatedEmbeddings?: Record<string, number[]>;
            };
            if (evt.type === 'vault_citations') {
              if (evt.generatedEmbeddings) {
                mergeEmbeddingsCache(evt.generatedEmbeddings);
              }
              updateQaHistory((prev) =>
                prev.map((item) =>
                  item.id === entryId
                    ? {
                        ...item,
                        citations: evt.matches ?? [],
                        usedVectorSearch: Boolean(evt.usedVectorSearch),
                        embeddingModel: evt.embeddingModel ?? null,
                      }
                    : item,
                ),
              );
            } else if (evt.type === 'delta' && evt.text) {
              updateQaHistory((prev) =>
                prev.map((item) =>
                  item.id === entryId ? {...item, answer: item.answer + evt.text} : item,
                ),
              );
            } else if (evt.type === 'error' && evt.error) {
              setAskError(evt.error);
              updateQaHistory((prev) =>
                prev.map((item) =>
                  item.id === entryId ? {...item, error: evt.error} : item,
                ),
              );
            }
          } catch {
            // Ignore malformed SSE event
          }
        }
      }
    } catch (err) {
      if ((err as {name?: string})?.name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Vault Q&A request failed.';
        setAskError(msg);
        updateQaHistory((prev) =>
          prev.map((item) => (item.id === entryId ? {...item, error: msg} : item)),
        );
      }
    } finally {
      setIsAsking(false);
      abortRef.current = null;
    }
  };

  const handleSaveQaToVault = (entry: VaultQaEntry) => {
    if (!entry.answer.trim()) return;
    const now = new Date().toISOString();
    const doc: VaultDocument = {
      id: `doc-${Date.now()}`,
      title: `Synthesis · ${entry.question.slice(0, 64)}`,
      sourceType: 'note',
      tags: ['qa-synthesis'],
      content: `Question: ${entry.question}\n\n${entry.answer}`,
      createdAt: now,
      updatedAt: now,
    };
    updateDocuments((prev) => [doc, ...prev]);
    setActiveDocId(doc.id);
    setIngestFeedback('Saved synthesis answer into Vault');
    window.setTimeout(() => setIngestFeedback(null), 2200);
  };

  const handlePinQaToScratchpad = (entry: VaultQaEntry) => {
    if (!entry.answer.trim()) return;
    const notes = loadNotes();
    saveNotes([
      {
        id: `note-${Date.now()}`,
        title: `Second Brain · ${entry.question.slice(0, 48)}`,
        content: entry.answer,
        pinned: true,
        updatedAt: new Date().toISOString(),
      },
      ...notes,
    ]);
    setIngestFeedback('Pinned answer to Scratchpad');
    window.setTimeout(() => setIngestFeedback(null), 2200);
  };

  const handleExportVaultMarkdown = () => {
    if (documents.length === 0) return;
    const md = documents
      .map(
        (d) =>
          `# ${d.title}\nSource: ${d.sourceType}${d.sourceRef ? ` (${d.sourceRef})` : ''}\nTags: ${d.tags.join(', ')}\nUpdated: ${d.updatedAt}\n\n${d.content}\n\n---\n`,
      )
      .join('\n');
    const blob = new Blob([md], {type: 'text/markdown;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kestrel-second-brain-vault.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const fetchSnapshots = useCallback(async () => {
    setSnapshotsLoading(true);
    try {
      const resp = await fetch('/api/brain/snapshots', {headers: getAuthHeaders()});
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        mode: string;
        objects: VaultSnapshotSummary[];
      };
      setStorageMode(data.mode || 'ephemeral-preview');
      setSnapshots(data.objects ?? []);
    } finally {
      setSnapshotsLoading(false);
    }
  }, [getAuthHeaders]);

  const handleSaveCloudBackup = async () => {
    if (documents.length === 0) return;
    setSnapshotMessage('Saving Vault backup...');
    try {
      const resp = await fetch('/api/brain/snapshots', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({documents, label: 'vault'}),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as {error?: string};
        throw new Error(err.error || 'Backup failed.');
      }
      setSnapshotMessage('Vault backup saved to Object Storage');
      if (snapshotsOpen) await fetchSnapshots();
      window.setTimeout(() => setSnapshotMessage(null), 2400);
    } catch (err) {
      setSnapshotMessage(err instanceof Error ? err.message : 'Backup failed.');
    }
  };

  const handleRestoreBackup = async (key: string) => {
    setSnapshotMessage('Restoring backup...');
    try {
      const resp = await fetch(`/api/brain/snapshots/load?key=${encodeURIComponent(key)}`, {
        headers: getAuthHeaders(),
      });
      if (!resp.ok) throw new Error('Unable to load backup.');
      const data = (await resp.json()) as {backup?: {documents?: VaultDocument[]}};
      const restoredDocs = data.backup?.documents;
      if (!Array.isArray(restoredDocs) || restoredDocs.length === 0) {
        throw new Error('Backup contained no documents.');
      }
      updateDocuments(() => restoredDocs);
      setActiveDocId(restoredDocs[0].id);
      setSnapshotsOpen(false);
      setSnapshotMessage(`Restored ${restoredDocs.length} documents from backup`);
      window.setTimeout(() => setSnapshotMessage(null), 2400);
    } catch (err) {
      setSnapshotMessage(err instanceof Error ? err.message : 'Restore failed.');
    }
  };

  const handleDeleteBackup = async (key: string) => {
    const resp = await fetch(`/api/brain/snapshots?key=${encodeURIComponent(key)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    if (resp.ok) await fetchSnapshots();
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Top Header & Workspace Controls */}
      <section className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5">
        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold tracking-tight text-[#111318] dark:text-white sm:text-xl">
              Kestrel Second Brain
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#525866] dark:text-[#9CA3AF]">
              <span className="font-mono tabular-nums">{vaultStats.docCount} docs</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{vaultStats.totalKb} KB</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{vaultStats.tagCount} topics</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{vaultStats.cachedVectors} vectors</span>
              {(ingestFeedback || snapshotMessage) && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[var(--k-accent)] dark:text-[#60A5FA]">
                    {ingestFeedback || snapshotMessage}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="no-scrollbar -mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 shrink-0">
            <button
              type="button"
              onClick={handleSyncWorkspaceData}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-medium text-[#111318] transition-colors hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
            >
              <NotebookPen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sync Notes &amp; Sites</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !snapshotsOpen;
                setSnapshotsOpen(next);
                if (next) void fetchSnapshots();
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-medium text-[#111318] transition-colors hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
            >
              <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Backups</span>
            </button>

            <button
              type="button"
              onClick={handleSaveCloudBackup}
              disabled={documents.length === 0}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3.5 py-2 text-xs font-medium text-[#111318] transition-colors hover:border-[var(--k-accent)] disabled:opacity-40 dark:text-white whitespace-nowrap shrink-0"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save Backup</span>
            </button>

            <button
              type="button"
              onClick={handleExportVaultMarkdown}
              disabled={documents.length === 0}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--k-accent-hover)] disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export Vault</span>
            </button>
          </div>
        </div>

        {/* Cloud Backups Drawer */}
        {snapshotsOpen && (
          <div className="mt-4 border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
                  Object Storage Vault Backups
                </h2>
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                  Storage tier: <span className="font-mono">{storageMode}</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void fetchSnapshots()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#D5DBE5] px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232938] dark:text-white dark:hover:bg-[#1A1F2B] whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${snapshotsLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSnapshotsOpen(false)}
                  aria-label="Close backups panel"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#525866] hover:bg-[#F3F4F6] dark:text-[#9CA3AF] dark:hover:bg-[#1A1F2B]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {snapshots.length > 0 ? (
              <ul className="mt-3 divide-y divide-[#E4E7EC] rounded-lg border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                {snapshots.map((snap) => (
                  <li
                    key={snap.key}
                    className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono font-medium text-[#111318] dark:text-white">
                        {snap.key.replace(/^brain-vault\//, '')}
                      </p>
                      <p className="text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                        {Math.round(snap.sizeBytes / 1024)} KB · {new Date(snap.lastModified).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleRestoreBackup(snap.key)}
                        className="inline-flex min-h-[34px] items-center rounded-md bg-[#111318] px-3 py-1 text-xs font-medium text-white hover:bg-[#1E40AF] dark:bg-[#1E40AF] whitespace-nowrap shrink-0"
                      >
                        Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteBackup(snap.key)}
                        aria-label={`Delete ${snap.key}`}
                        className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-md border border-[#E4E7EC] text-[#525866] hover:text-[#B91C1C] dark:border-[#232938] dark:text-[#9CA3AF]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-[#525866] dark:text-[#9CA3AF]">
                {snapshotsLoading
                  ? 'Loading backups...'
                  : 'No backups stored yet. Click Save Backup to snapshot your knowledge vault.'}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Phone Focus Switcher */}
      <div
        role="tablist"
        aria-label="Second Brain phone focus"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-1.5 shadow-xs xl:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === 'workbench'}
          onClick={() => setMobileView('workbench')}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
            mobileView === 'workbench'
              ? 'bg-[var(--k-accent)] text-white shadow-xs'
              : 'text-[#474D59] hover:bg-[var(--k-surface-muted)] dark:text-[#CBD2DF]'
          }`}
        >
          <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Ask AI &amp; Graph</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === 'vault'}
          onClick={() => setMobileView('vault')}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
            mobileView === 'vault'
              ? 'bg-[var(--k-accent)] text-white shadow-xs'
              : 'text-[#474D59] hover:bg-[var(--k-surface-muted)] dark:text-[#CBD2DF]'
          }`}
        >
          <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Vault &amp; Add ({filteredDocuments.length})</span>
        </button>
      </div>

      {/* Main Split: Vault Library & Ingestion Left + Intelligence Workbench Right */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left Column: Knowledge Ingestion + Document Library */}
        <section
          className={`${
            mobileView === 'vault' ? 'block' : 'hidden xl:block'
          } space-y-5 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5 xl:col-span-5`}
        >
          {/* Ingestion Switcher */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                Add to Vault
              </h2>
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.markdown,.json,.csv,.ts,.tsx,.js,.py,.html"
                onChange={handleUploadLocalFile}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#D5DBE5] bg-[#F6F7F9] px-2.5 py-1 text-xs font-medium text-[#111318] hover:border-[#1E40AF] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white whitespace-nowrap shrink-0"
              >
                <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Upload File</span>
              </button>
            </div>

            <div
              role="group"
              aria-label="Knowledge source mode"
              className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-[#F3F4F6] p-1 dark:bg-[#0B0D11]"
            >
              <button
                type="button"
                onClick={() => setIngestTab('note')}
                className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  ingestTab === 'note'
                    ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1E40AF] dark:text-white'
                    : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF]'
                }`}
              >
                Write Note / Spec
              </button>
              <button
                type="button"
                onClick={() => setIngestTab('url')}
                className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  ingestTab === 'url'
                    ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1E40AF] dark:text-white'
                    : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF]'
                }`}
              >
                Read Web URL
              </button>
            </div>

            {ingestTab === 'note' ? (
              <div className="mt-3 space-y-2.5">
                <input
                  type="text"
                  aria-label="New knowledge note title"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Document title..."
                  className="min-h-[40px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-xs text-[#111318] placeholder:text-[#8A94A6] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                />
                <input
                  type="text"
                  aria-label="Knowledge tags"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="Tags (comma-separated, e.g. architecture, pricing)"
                  className="min-h-[38px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-1.5 text-xs text-[#111318] placeholder:text-[#8A94A6] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                />
                <textarea
                  rows={3}
                  aria-label="Knowledge note content"
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  placeholder="Paste engineering docs, meeting notes, specs, or research excerpts..."
                  className="w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-xs text-[#111318] placeholder:text-[#8A94A6] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleAddNote}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#111318] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] dark:bg-[#1E40AF] dark:hover:bg-[#2563EB]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Save to Vault</span>
                </button>
              </div>
            ) : (
              <div className="mt-3 space-y-2.5">
                <input
                  type="url"
                  aria-label="Public webpage URL to read"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://example.com/documentation"
                  className="min-h-[40px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-2 text-xs text-[#111318] placeholder:text-[#8A94A6] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                />
                <input
                  type="text"
                  aria-label="URL reference tags"
                  value={urlTagsInput}
                  onChange={(e) => setUrlTagsInput(e.target.value)}
                  placeholder="Tags (e.g. docs, competitor)"
                  className="min-h-[38px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-1.5 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleIngestUrl()}
                  disabled={ingestingUrl}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#111318] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-40 dark:bg-[#1E40AF]"
                >
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{ingestingUrl ? 'Reading Page...' : 'Extract & Store Page'}</span>
                </button>
              </div>
            )}

            {ingestError && (
              <div
                role="alert"
                className="mt-2.5 flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-2.5 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#2A1416] dark:text-[#FCA5A5]"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{ingestError}</span>
              </div>
            )}
          </div>

          {/* Indexed Documents List */}
          <div className="border-t border-[#E4E7EC] pt-4 dark:border-[#1E2330]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-[#111318] dark:text-white">
                Indexed Knowledge ({filteredDocuments.length})
              </h2>
              <button
                type="button"
                onClick={() => void handleRebuildVectorIndex()}
                disabled={indexingEmbeddings || documents.length === 0}
                className="text-xs font-medium text-[#1E40AF] hover:underline disabled:opacity-40 dark:text-[#60A5FA] whitespace-nowrap shrink-0"
              >
                {indexingEmbeddings ? 'Indexing...' : 'Build Vector Index'}
              </button>
            </div>

            {indexMessage && (
              <p className="mt-1.5 text-xs text-[#15803D] dark:text-[#4ADE80]">{indexMessage}</p>
            )}

            <div className="mt-2.5 space-y-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-3 left-3 h-3.5 w-3.5 text-[#8A94A6]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  aria-label="Filter vault documents"
                  value={vaultFilterText}
                  onChange={(e) => setVaultFilterText(e.target.value)}
                  placeholder="Filter by title, content, or tag..."
                  className="min-h-[38px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] py-1.5 pr-3 pl-8 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                />
              </div>

              <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#F3F4F6] p-1 dark:bg-[#0B0D11]">
                {(
                  [
                    {id: 'all', label: 'All'},
                    {id: 'note', label: 'Notes'},
                    {id: 'url', label: 'URLs'},
                    {id: 'synced', label: 'Synced'},
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSourceFilter(f.id)}
                    className={`min-h-[32px] rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      sourceFilter === f.id
                        ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1E40AF] dark:text-white'
                        : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <ul className="mt-3 max-h-[380px] divide-y divide-[#E4E7EC] overflow-y-auto rounded-lg border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
              {filteredDocuments.length > 0 ? (
                filteredDocuments.map((doc) => {
                  const selected = activeDoc?.id === doc.id;
                  return (
                    <li
                      key={doc.id}
                      className={`flex items-start justify-between gap-2 px-3.5 py-2.5 transition-colors ${
                        selected
                          ? 'bg-[#EFF6FF] dark:bg-[#172554]/35'
                          : 'hover:bg-[#F9FAFB] dark:hover:bg-[#161A23]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveDocId(doc.id);
                          setWorkspaceTab('inspector');
                          setMobileView('workbench');
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-xs font-semibold text-[#111318] dark:text-white">
                          {doc.title}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-[#525866] dark:text-[#9CA3AF]">
                          {doc.sourceType} ·{' '}
                          <span className="font-mono tabular-nums">{doc.content.length} chars</span>
                          {doc.tags.length > 0 && ` · ${doc.tags.map((t) => `#${t}`).join(' ')}`}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDocument(doc.id)}
                        aria-label={`Remove ${doc.title}`}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#6B7280] hover:text-[#B91C1C] dark:text-[#9CA3AF]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })
              ) : (
                <li className="p-4 text-center text-xs text-[#525866] dark:text-[#9CA3AF]">
                  No vault documents match this filter.
                </li>
              )}
            </ul>
          </div>
        </section>

        {/* Right Column: Intelligence Workbench */}
        <section
          className={`${
            mobileView === 'workbench' ? 'flex' : 'hidden xl:flex'
          } min-w-0 flex-col rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] shadow-xs xl:col-span-7`}
        >
          {/* Workbench Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--k-border)] px-3.5 py-3 sm:px-4">
            <div
              role="tablist"
              aria-label="Second Brain workspace views"
              className="no-scrollbar flex w-full items-center gap-1 overflow-x-auto rounded-xl bg-[var(--k-surface-muted)] p-1 sm:w-auto"
            >
              {(
                [
                  {id: 'ask', label: 'Ask Vault (RAG)', icon: Sparkles},
                  {id: 'search', label: 'Hybrid Search', icon: Search},
                  {id: 'inspector', label: 'Document Editor', icon: BookOpen},
                  {id: 'graph', label: 'Knowledge Graph', icon: Network},
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = workspaceTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setWorkspaceTab(tab.id)}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-[#111318] shadow-xs dark:bg-[#1E40AF] dark:text-white'
                        : 'text-[#525866] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {providers.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  aria-label="Second Brain AI model"
                  value={`${selectedSlotId}::${selectedModel}`}
                  onChange={(e) => {
                    const [slot, model] = e.target.value.split('::');
                    if (slot && model) {
                      setSelectedSlotId(slot);
                      setSelectedModel(model);
                    }
                  }}
                  className="min-h-[36px] max-w-[220px] rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-2.5 py-1 text-xs font-medium text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                >
                  {providers.map((slot) =>
                    slot.models.map((m) => (
                      <option key={`${slot.slotId}::${m.id}`} value={`${slot.slotId}::${m.id}`}>
                        {slot.providerName} · {m.label}
                      </option>
                    )),
                  )}
                </select>
              </div>
            )}
          </div>

          {/* Tab 1: Ask Vault (Grounded RAG Q&A) */}
          {workspaceTab === 'ask' && (
            <div className="flex flex-1 flex-col justify-between p-5 space-y-5">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                      Cross-AI Grounded Knowledge Q&amp;A
                    </h2>
                    <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                      Retrieves the most relevant chunks across notes, synced specs, and web pages with inline citations.
                    </p>
                  </div>
                  <select
                    aria-label="Response language"
                    value={answerLanguage}
                    onChange={(e) => setAnswerLanguage(e.target.value)}
                    className="min-h-[36px] rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-2.5 py-1 text-xs font-medium text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                  >
                    <option value="Same language as question">Auto Language</option>
                    <option value="English">English</option>
                    <option value="Bengali (বাংলা)">Bengali (বাংলা)</option>
                  </select>
                </div>

                {/* Ask Input */}
                <div className="space-y-2 rounded-lg border border-[#E4E7EC] bg-[#F8F9FB] p-3.5 dark:border-[#232938] dark:bg-[#0B0D11]">
                  <textarea
                    rows={3}
                    aria-label="Ask a question across your Second Brain vault"
                    value={questionInput}
                    onChange={(e) => setQuestionInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && questionInput.trim() && !isAsking) {
                        e.preventDefault();
                        void handleAskVault();
                      }
                    }}
                    placeholder="Ask anything grounded in your vault (e.g. How does Kestrel database failover work? or Compare our Web Forge sandbox rules...)"
                    className="w-full resize-none bg-transparent text-sm text-[#111318] placeholder:text-[#8A94A6] focus:outline-none dark:text-white"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E4E7EC] pt-2.5 dark:border-[#1E2330]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setQuestionInput(
                            'Summarize how Kestrel persistence, failover, and Web Forge sandbox security work together.',
                          )
                        }
                        className="min-h-[30px] rounded-md border border-[#E4E7EC] bg-white px-2.5 py-1 text-xs text-[#474D59] hover:border-[#1E40AF] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#B4BCC8]"
                      >
                        Architecture Summary
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('research-war-room')}
                        className="min-h-[30px] rounded-md border border-[#E4E7EC] bg-white px-2.5 py-1 text-xs text-[#1E40AF] hover:border-[#1E40AF] dark:border-[#232938] dark:bg-[#161A23] dark:text-[#60A5FA]"
                      >
                        Open Research War Room
                      </button>
                    </div>
                    {isAsking ? (
                      <button
                        type="button"
                        onClick={() => abortRef.current?.abort()}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-1.5 text-xs font-medium text-white"
                      >
                        <Square className="h-3.5 w-3.5" />
                        <span>Stop</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleAskVault()}
                        disabled={!questionInput.trim() || documents.length === 0}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#111318] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-40 dark:bg-[#1E40AF]"
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Ask Vault</span>
                      </button>
                    )}
                  </div>
                </div>

                {askError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#2A1416] dark:text-[#FCA5A5]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{askError}</span>
                  </div>
                )}

                {/* Q&A History Feed */}
                {qaHistory.length > 0 ? (
                  <div className="space-y-4">
                    {qaHistory.map((entry) => (
                      <article
                        key={entry.id}
                        className="space-y-3 rounded-lg border border-[#E4E7EC] bg-white p-4 dark:border-[#232938] dark:bg-[#0E1117]"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-[#111318] dark:text-white">
                              {entry.question}
                            </p>
                            <p className="mt-0.5 text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                              {entry.modelLabel || 'AI'} ·{' '}
                              {entry.usedVectorSearch
                                ? `Vector (${entry.embeddingModel})`
                                : 'BM25 Hybrid Lexical'}{' '}
                              · {new Date(entry.createdAt).toLocaleTimeString()}
                            </p>
                          </div>

                          {entry.answer && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleSaveQaToVault(entry)}
                                className="min-h-[30px] rounded-md border border-[#E4E7EC] px-2.5 py-1 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232938] dark:text-white dark:hover:bg-[#1A1F2B]"
                              >
                                Save to Vault
                              </button>
                              <button
                                type="button"
                                onClick={() => handlePinQaToScratchpad(entry)}
                                className="min-h-[30px] rounded-md border border-[#E4E7EC] px-2.5 py-1 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232938] dark:text-white dark:hover:bg-[#1A1F2B]"
                              >
                                Pin Note
                              </button>
                            </div>
                          )}
                        </div>

                        {entry.error ? (
                          <p className="text-xs text-[#B91C1C] dark:text-[#F87171]">{entry.error}</p>
                        ) : entry.answer ? (
                          <div className="text-[#111318] dark:text-[#E5E7EB]">
                            <MessageRenderer content={entry.answer} />
                          </div>
                        ) : (
                          <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                            Retrieving relevant chunks and generating grounded response...
                          </p>
                        )}

                        {entry.citations.length > 0 && (
                          <div className="border-t border-[#E4E7EC] pt-3 dark:border-[#1E2330]">
                            <p className="text-xs font-semibold text-[#474D59] dark:text-[#B4BCC8]">
                              Matched Vault Excerpts ({entry.citations.length})
                            </p>
                            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {entry.citations.slice(0, 4).map((cit, idx) => (
                                <button
                                  key={cit.chunkId}
                                  type="button"
                                  onClick={() => {
                                    setActiveDocId(cit.docId);
                                    setWorkspaceTab('inspector');
                                  }}
                                  className="rounded-md border border-[#E4E7EC] bg-[#F8FAFC] p-2.5 text-left transition-colors hover:border-[#1E40AF] dark:border-[#232938] dark:bg-[#131720]"
                                >
                                  <p className="truncate text-xs font-semibold text-[#1E40AF] dark:text-[#60A5FA]">
                                    [S{idx + 1}] {cit.docTitle}
                                  </p>
                                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#525866] dark:text-[#9CA3AF]">
                                    {cit.text}
                                  </p>
                                  <p className="mt-1 font-mono text-[10px] text-[#6B7280] tabular-nums">
                                    score {cit.score}
                                  </p>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-[#D5DBE5] p-6 text-center dark:border-[#232938]">
                    <p className="text-sm font-medium text-[#111318] dark:text-white">
                      Your Private Knowledge Assistant is Ready
                    </p>
                    <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
                      Ask questions across all indexed notes, uploaded files, public URLs, Scratchpad notes, and Web Forge projects.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 2: Deterministic Hybrid Search Explorer */}
          {workspaceTab === 'search' && (
            <div className="space-y-4 p-5">
              <div>
                <h2 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                  Hybrid Semantic &amp; Lexical Chunk Search
                </h2>
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                  Combines Gemini dense embeddings (when configured) with deterministic BM25 scoring across every document chunk.
                </p>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="Hybrid search query"
                  value={hybridQuery}
                  onChange={(e) => setHybridQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleRunHybridSearch();
                  }}
                  placeholder="Search concepts, e.g. failover PostgreSQL sandbox security..."
                  className="min-h-[40px] flex-1 rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3.5 py-2 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleRunHybridSearch()}
                  disabled={hybridSearching || !hybridQuery.trim()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#111318] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-40 dark:bg-[#1E40AF] whitespace-nowrap shrink-0"
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{hybridSearching ? 'Searching...' : 'Search Vault'}</span>
                </button>
              </div>

              {hybridMeta && (
                <p className="text-xs text-[#525866] dark:text-[#9CA3AF] font-mono tabular-nums">
                  Searched {hybridMeta.totalChunks} chunks ·{' '}
                  {hybridMeta.usedVectorSearch
                    ? `Hybrid (${hybridMeta.embeddingModel} + BM25)`
                    : 'BM25 Lexical Engine'}{' '}
                  · {hybridMatches.length} matches
                </p>
              )}

              {hybridMatches.length > 0 ? (
                <ul className="divide-y divide-[#E4E7EC] rounded-lg border border-[#E4E7EC] dark:divide-[#1E2330] dark:border-[#1E2330]">
                  {hybridMatches.map((m) => (
                    <li key={m.chunkId} className="space-y-1.5 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveDocId(m.docId);
                            setWorkspaceTab('inspector');
                          }}
                          className="text-xs font-semibold text-[#1E40AF] hover:underline dark:text-[#60A5FA]"
                        >
                          {m.docTitle} · Chunk #{m.chunkIndex + 1}
                        </button>
                        <span className="font-mono text-[11px] text-[#525866] dark:text-[#9CA3AF] tabular-nums">
                          score {m.score} · lexical {m.lexicalScore}
                          {m.vectorScore !== null ? ` · vector ${m.vectorScore}` : ''}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-[#111318] dark:text-[#D1D5DB]">
                        {m.text}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="rounded-lg border border-dashed border-[#D5DBE5] p-6 text-center text-xs text-[#525866] dark:border-[#232938] dark:text-[#9CA3AF]">
                  Enter a query above to inspect matching chunks and relevance scoring across your Vault.
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Document Inspector & Editor */}
          {workspaceTab === 'inspector' && (
            <div className="space-y-4 p-5">
              {activeDoc ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-base font-semibold text-[#111318] dark:text-white">
                        Document Inspector
                      </h2>
                      <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
                        Source: {activeDoc.sourceType}
                        {activeDoc.sourceRef ? ` · ${activeDoc.sourceRef}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleSaveEditedDocument}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#111318] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] dark:bg-[#1E40AF] whitespace-nowrap shrink-0"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Save Changes</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="vault-edit-title"
                        className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
                      >
                        Title
                      </label>
                      <input
                        id="vault-edit-title"
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="mt-1 min-h-[38px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-1.5 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="vault-edit-tags"
                        className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
                      >
                        Topic Tags (for Graph linking)
                      </label>
                      <input
                        id="vault-edit-tags"
                        type="text"
                        value={editTags}
                        onChange={(e) => setEditTags(e.target.value)}
                        className="mt-1 min-h-[38px] w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] px-3 py-1.5 text-xs text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="vault-edit-content"
                      className="text-xs font-medium text-[#525866] dark:text-[#9CA3AF]"
                    >
                      Content
                    </label>
                    <textarea
                      id="vault-edit-content"
                      rows={15}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#D5DBE5] bg-[#F6F7F9] p-3.5 font-mono text-xs leading-relaxed text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-[#E5E7EB]"
                    />
                  </div>
                </>
              ) : (
                <div className="p-8 text-center text-xs text-[#525866] dark:text-[#9CA3AF]">
                  Select a document on the left to inspect or edit it.
                </div>
              )}
            </div>
          )}

          {/* Tab 4: Knowledge Graph */}
          {workspaceTab === 'graph' && (
            <div className="p-5">
              <KnowledgeGraphView
                documents={documents}
                activeDocId={activeDoc?.id ?? ''}
                onSelectDocument={(id) => {
                  setActiveDocId(id);
                  setWorkspaceTab('inspector');
                }}
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
