import {useMemo, useState} from 'react';
import type {VaultDocument} from './types';

interface KnowledgeGraphViewProps {
  documents: VaultDocument[];
  activeDocId: string;
  onSelectDocument: (docId: string) => void;
}

interface GraphNode {
  id: string;
  title: string;
  tags: string[];
  x: number;
  y: number;
  sourceType: VaultDocument['sourceType'];
}

interface GraphEdge {
  from: string;
  to: string;
  sharedTags: string[];
}

export function KnowledgeGraphView({
  documents,
  activeDocId,
  onSelectDocument,
}: KnowledgeGraphViewProps) {
  const [selectedTag, setSelectedTag] = useState<string>('all');

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of documents) {
      for (const t of d.tags) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([tag, count]) => ({tag, count}));
  }, [documents]);

  const {nodes, edges} = useMemo(() => {
    const filteredDocs =
      selectedTag === 'all'
        ? documents.slice(0, 16)
        : documents.filter((d) => d.tags.includes(selectedTag)).slice(0, 16);

    const cx = 360;
    const cy = 195;
    const rx = 235;
    const ry = 130;

    const computedNodes: GraphNode[] = filteredDocs.map((doc, idx) => {
      if (filteredDocs.length === 1) {
        return {
          id: doc.id,
          title: doc.title,
          tags: doc.tags,
          sourceType: doc.sourceType,
          x: cx,
          y: cy,
        };
      }
      const angle = (idx / filteredDocs.length) * Math.PI * 2 - Math.PI / 2;
      const ringFactor = idx % 2 === 0 ? 1 : 0.72;
      return {
        id: doc.id,
        title: doc.title,
        tags: doc.tags,
        sourceType: doc.sourceType,
        x: Math.round(cx + Math.cos(angle) * rx * ringFactor),
        y: Math.round(cy + Math.sin(angle) * ry * ringFactor),
      };
    });

    const computedEdges: GraphEdge[] = [];
    for (let i = 0; i < computedNodes.length; i++) {
      for (let j = i + 1; j < computedNodes.length; j++) {
        const shared = computedNodes[i].tags.filter((t) => computedNodes[j].tags.includes(t));
        if (shared.length > 0) {
          computedEdges.push({
            from: computedNodes[i].id,
            to: computedNodes[j].id,
            sharedTags: shared,
          });
        }
      }
    }

    return {nodes: computedNodes, edges: computedEdges};
  }, [documents, selectedTag]);

  if (documents.length === 0) {
    return (
      <div className="flex min-h-[360px] flex-col items-center justify-center rounded-lg border border-dashed border-[#D5DBE5] p-8 text-center dark:border-[#232938]">
        <p className="text-sm font-medium text-[#111318] dark:text-white">
          No documents in Vault yet
        </p>
        <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF]">
          Add tagged notes, URLs, or synced Scratchpad notes to map relationships.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-semibold text-[#111318] dark:text-white">
            Concept &amp; Document Graph
          </h3>
          <p className="text-xs text-[#525866] dark:text-[#9CA3AF]">
            Connected by shared knowledge tags ({nodes.length} nodes · {edges.length} topic links). Click any node to open it.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setSelectedTag('all')}
            className={`min-h-[32px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              selectedTag === 'all'
                ? 'bg-[#111318] text-white dark:bg-[#1E40AF]'
                : 'border border-[#E4E7EC] bg-[#F6F7F9] text-[#525866] hover:text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-[#9CA3AF] dark:hover:text-white'
            }`}
          >
            All Topics
          </button>
          {allTags.slice(0, 6).map((item) => (
            <button
              key={item.tag}
              type="button"
              onClick={() => setSelectedTag(item.tag)}
              className={`min-h-[32px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                selectedTag === item.tag
                  ? 'bg-[#111318] text-white dark:bg-[#1E40AF]'
                  : 'border border-[#E4E7EC] bg-[#F6F7F9] text-[#525866] hover:text-[#111318] dark:border-[#232938] dark:bg-[#0B0D11] dark:text-[#9CA3AF] dark:hover:text-white'
              }`}
            >
              #{item.tag} ({item.count})
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-[#E4E7EC] bg-[#F8FAFC] dark:border-[#232938] dark:bg-[#0B0D11]">
        <svg
          viewBox="0 0 720 390"
          width="720"
          height="390"
          role="img"
          aria-label="Second Brain knowledge relationship graph"
          className="h-auto w-full block"
        >
          {/* Connection lines */}
          {edges.map((edge) => {
            const fromNode = nodes.find((n) => n.id === edge.from);
            const toNode = nodes.find((n) => n.id === edge.to);
            if (!fromNode || !toNode) return null;
            const highlighted = edge.from === activeDocId || edge.to === activeDocId;
            return (
              <g key={`${edge.from}-${edge.to}`}>
                <line
                  x1={fromNode.x}
                  y1={fromNode.y}
                  x2={toNode.x}
                  y2={toNode.y}
                  className={
                    highlighted
                      ? 'stroke-[#1E40AF] dark:stroke-[#60A5FA]'
                      : 'stroke-[#94A3B8] dark:stroke-[#475569]'
                  }
                  strokeOpacity={highlighted ? 0.9 : 0.45}
                  strokeWidth={highlighted ? 2.2 : 1.3}
                  strokeDasharray={highlighted ? undefined : '4 4'}
                />
                {highlighted && (
                  <text
                    x={(fromNode.x + toNode.x) / 2}
                    y={(fromNode.y + toNode.y) / 2 - 4}
                    textAnchor="middle"
                    fontSize="10"
                    className="fill-[#1E40AF] font-medium dark:fill-[#93C5FD]"
                  >
                    #{edge.sharedTags[0]}
                  </text>
                )}
              </g>
            );
          })}

          {/* Nodes */}
          {nodes.map((node) => {
            const isActive = node.id === activeDocId;
            const shortTitle =
              node.title.length > 22 ? `${node.title.slice(0, 20)}...` : node.title;
            const rawMeta = `${node.sourceType} · ${node.tags
              .slice(0, 2)
              .map((t) => `#${t}`)
              .join(' ')}`;
            const shortMeta = rawMeta.length > 26 ? `${rawMeta.slice(0, 24)}...` : rawMeta;
            return (
              <g
                key={node.id}
                onClick={() => onSelectDocument(node.id)}
                className="cursor-pointer"
                role="button"
                tabIndex={0}
                aria-label={`Open ${node.title}`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectDocument(node.id);
                  }
                }}
              >
                <rect
                  x={node.x - 90}
                  y={node.y - 25}
                  width="180"
                  height="50"
                  rx="8"
                  className={
                    isActive
                      ? 'fill-[#1E40AF] stroke-[#1E40AF] dark:fill-[#1E40AF] dark:stroke-[#60A5FA]'
                      : 'fill-white stroke-[#CBD5E1] dark:fill-[#161A23] dark:stroke-[#2D3548]'
                  }
                  strokeWidth={isActive ? 2 : 1.25}
                />
                <text
                  x={node.x}
                  y={node.y - 4}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="600"
                  className={isActive ? 'fill-white' : 'fill-[#111318] dark:fill-[#F3F4F6]'}
                >
                  {shortTitle}
                </text>
                <text
                  x={node.x}
                  y={node.y + 13}
                  textAnchor="middle"
                  fontSize="9.5"
                  className={isActive ? 'fill-[#DBEAFE]' : 'fill-[#64748B] dark:fill-[#9CA3AF]'}
                >
                  {shortMeta}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
