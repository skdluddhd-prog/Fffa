export type VaultSourceType = 'note' | 'url' | 'file' | 'scratchpad' | 'forge' | 'research';

export interface VaultDocument {
  id: string;
  title: string;
  sourceType: VaultSourceType;
  sourceRef?: string;
  tags: string[];
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface VaultCitationMatch {
  chunkId: string;
  docId: string;
  docTitle: string;
  sourceType: VaultSourceType;
  tags: string[];
  chunkIndex: number;
  text: string;
  score: number;
  vectorScore: number | null;
  lexicalScore: number;
}

export interface VaultQaEntry {
  id: string;
  question: string;
  answer: string;
  citations: VaultCitationMatch[];
  usedVectorSearch: boolean;
  embeddingModel: string | null;
  modelLabel?: string;
  error?: string;
  createdAt: string;
}

export interface VaultSnapshotSummary {
  key: string;
  sizeBytes: number;
  lastModified: string;
  mode: string;
}
