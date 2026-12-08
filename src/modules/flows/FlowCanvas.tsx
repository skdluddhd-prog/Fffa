import {useRef, useState, type PointerEvent as ReactPointerEvent} from 'react';
import {
  BrainCircuit,
  Cpu,
  FileCode2,
  GitBranch,
  Link2,
  Play,
  Radar,
  Send,
  Trash2,
  Webhook,
} from 'lucide-react';
import type {FlowEdge, FlowNode, FlowNodeType, NodeRuntimeState} from './types';

interface FlowCanvasProps {
  nodes: FlowNode[];
  edges: FlowEdge[];
  selectedNodeId: string | null;
  connectSourceId: string | null;
  runtimeByNode: Record<string, NodeRuntimeState>;
  onSelectNode: (id: string) => void;
  onMoveNode: (id: string, x: number, y: number) => void;
  onStartConnect: (fromId: string) => void;
  onCompleteConnect: (toId: string) => void;
  onRemoveEdge: (edgeId: string) => void;
}

const NODE_WIDTH = 208;
const NODE_HEIGHT = 90;

function nodeIcon(type: FlowNodeType) {
  switch (type) {
    case 'trigger':
      return <Play className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'vault-rag':
      return <BrainCircuit className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'ai-agent':
      return <Cpu className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'research-audit':
      return <Radar className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'condition':
      return <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'transform':
      return <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'webhook':
      return <Webhook className="h-3.5 w-3.5" aria-hidden="true" />;
    case 'output-sink':
      return <Send className="h-3.5 w-3.5" aria-hidden="true" />;
  }
}

function nodeTypeSubtitle(node: FlowNode): string {
  switch (node.type) {
    case 'trigger':
      return 'Trigger Input';
    case 'vault-rag':
      return `Vault RAG · top ${node.config.topK ?? 4}`;
    case 'ai-agent':
      return `AI · ${node.config.model || node.config.slotId || 'auto'}`;
    case 'research-audit':
      return `Audit · ${node.config.language || 'English'}`;
    case 'condition':
      return `Gate · ${node.config.conditionOp || 'min-length'}`;
    case 'transform':
      return `Transform · ${node.config.transformMode || 'markdown-brief'}`;
    case 'webhook':
      return `${node.config.webhookMethod || 'POST'} Webhook`;
    case 'output-sink':
      return `Sink → ${node.config.sinkTarget || 'vault'}`;
  }
}

function statusBadgeStyle(status?: NodeRuntimeState['status']) {
  if (status === 'running') {
    return 'border-[#1E40AF] bg-[#EFF6FF] text-[#1E40AF] dark:border-[#60A5FA] dark:bg-[#1E3A8A]/40 dark:text-[#93C5FD]';
  }
  if (status === 'completed') {
    return 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] dark:border-[#065F46] dark:bg-[#064E3B]/40 dark:text-[#34D399]';
  }
  if (status === 'failed') {
    return 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] dark:border-[#7F1D1D] dark:bg-[#450A0A]/40 dark:text-[#FCA5A5]';
  }
  if (status === 'skipped') {
    return 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] dark:border-[#374151] dark:bg-[#1F2937] dark:text-[#9CA3AF]';
  }
  return '';
}

export function FlowCanvas({
  nodes,
  edges,
  selectedNodeId,
  connectSourceId,
  runtimeByNode,
  onSelectNode,
  onMoveNode,
  onStartConnect,
  onCompleteConnect,
  onRemoveEdge,
}: FlowCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dragState, setDragState] = useState<{
    id: string;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  const canvasWidth = Math.max(748, ...nodes.map((n) => n.x + NODE_WIDTH + 32));
  const canvasHeight = Math.max(400, ...nodes.map((n) => n.y + NODE_HEIGHT + 36));

  const handleNodePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    node: FlowNode,
  ) => {
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;

    if (connectSourceId && connectSourceId !== node.id) {
      onCompleteConnect(node.id);
      return;
    }

    onSelectNode(node.id);
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const scrollLeft = containerRef.current?.scrollLeft ?? 0;
    const scrollTop = containerRef.current?.scrollTop ?? 0;
    const pointerX = e.clientX - rect.left + scrollLeft;
    const pointerY = e.clientY - rect.top + scrollTop;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragState({
      id: node.id,
      offsetX: pointerX - node.x,
      offsetY: pointerY - node.y,
    });
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragState || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const pointerX = e.clientX - rect.left + containerRef.current.scrollLeft;
    const pointerY = e.clientY - rect.top + containerRef.current.scrollTop;
    const clampedX = Math.max(16, Math.min(1800, Math.round(pointerX - dragState.offsetX)));
    const clampedY = Math.max(16, Math.min(1100, Math.round(pointerY - dragState.offsetY)));
    onMoveNode(dragState.id, clampedX, clampedY);
  };

  const handlePointerUp = () => {
    if (dragState) {
      setDragState(null);
    }
  };

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className="relative h-[460px] w-full overflow-auto rounded-xl border border-[#E4E7EC] bg-[#F8FAFC] bg-[radial-gradient(#D5DBE5_1px,transparent_1px)] [background-size:20px_20px] dark:border-[#1E2330] dark:bg-[#0D1017] dark:bg-[radial-gradient(#232938_1px,transparent_1px)]"
    >
      <div
        className="relative"
        style={{width: `${canvasWidth}px`, height: `${canvasHeight}px`}}
      >
        {/* SVG Edges Layer */}
        <svg
          width={canvasWidth}
          height={canvasHeight}
          className="pointer-events-none absolute inset-0"
          aria-hidden="true"
        >
          <defs>
            <marker
              id="kestrel-flow-arrow"
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill="#64748B" />
            </marker>
            <marker
              id="kestrel-flow-arrow-active"
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill="#1E40AF" />
            </marker>
          </defs>
          {edges.map((edge) => {
            const from = nodeMap.get(edge.from);
            const to = nodeMap.get(edge.to);
            if (!from || !to) return null;
            const x1 = from.x + NODE_WIDTH;
            const y1 = from.y + NODE_HEIGHT / 2;
            const x2 = to.x;
            const y2 = to.y + NODE_HEIGHT / 2;
            const dx = Math.max(48, Math.abs(x2 - x1) * 0.45);
            const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
            const active =
              runtimeByNode[from.id]?.status === 'completed' ||
              runtimeByNode[to.id]?.status === 'running';
            return (
              <path
                key={edge.id}
                d={pathD}
                fill="none"
                stroke={active ? '#1E40AF' : '#94A3B8'}
                strokeWidth={active ? 2.25 : 1.75}
                strokeDasharray={runtimeByNode[to.id]?.status === 'running' ? '6 4' : undefined}
                markerEnd={active ? 'url(#kestrel-flow-arrow-active)' : 'url(#kestrel-flow-arrow)'}
              />
            );
          })}
        </svg>

        {/* Edge Delete Controls */}
        {edges.map((edge) => {
          const from = nodeMap.get(edge.from);
          const to = nodeMap.get(edge.to);
          if (!from || !to) return null;
          const midX = (from.x + NODE_WIDTH + to.x) / 2;
          const midY = (from.y + to.y + NODE_HEIGHT) / 2;
          return (
            <button
              key={`del-${edge.id}`}
              type="button"
              onClick={() => onRemoveEdge(edge.id)}
              title={`Disconnect ${from.label} → ${to.label}`}
              aria-label={`Disconnect ${from.label} to ${to.label}`}
              style={{left: `${midX - 11}px`, top: `${midY - 11}px`}}
              className="absolute z-10 inline-flex h-[22px] w-[22px] items-center justify-center rounded-full border border-[#D5DBE5] bg-white text-[#6B7280] opacity-75 transition hover:border-[#FCA5A5] hover:bg-[#FEF2F2] hover:text-[#B91C1C] hover:opacity-100 dark:border-[#2A3142] dark:bg-[#161A23] dark:text-[#9CA3AF] dark:hover:border-[#7F1D1D] dark:hover:text-[#FCA5A5]"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          );
        })}

        {/* Draggable Node Cards */}
        {nodes.map((node) => {
          const isSelected = node.id === selectedNodeId;
          const isConnectSource = node.id === connectSourceId;
          const runtime = runtimeByNode[node.id];
          const status = runtime?.status ?? 'idle';

          return (
            <div
              key={node.id}
              onPointerDown={(e) => handleNodePointerDown(e, node)}
              style={{
                left: `${node.x}px`,
                top: `${node.y}px`,
                width: `${NODE_WIDTH}px`,
                height: `${NODE_HEIGHT}px`,
              }}
              className={`absolute z-20 flex cursor-grab select-none flex-col justify-between rounded-xl border bg-white p-3 shadow-xs transition-shadow active:cursor-grabbing dark:bg-[#141821] ${
                isSelected
                  ? 'border-[#1E40AF] ring-2 ring-[#1E40AF]/20 dark:border-[#60A5FA] dark:ring-[#60A5FA]/20'
                  : isConnectSource
                    ? 'border-[#047857] ring-2 ring-[#047857]/25 dark:border-[#34D399]'
                    : 'border-[#DCE1EA] hover:border-[#94A3B8] dark:border-[#242B3B] dark:hover:border-[#3B465E]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#F1F5F9] text-[#111318] dark:bg-[#1E2433] dark:text-[#E5E7EB]">
                    {nodeIcon(node.type)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[#111318] dark:text-white">
                      {node.label}
                    </p>
                    <p className="truncate text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                      {nodeTypeSubtitle(node)}
                    </p>
                  </div>
                </div>

                {connectSourceId && connectSourceId !== node.id ? (
                  <button
                    type="button"
                    onClick={() => onCompleteConnect(node.id)}
                    className="shrink-0 rounded-md bg-[#047857] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#065F46]"
                  >
                    Target
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onStartConnect(node.id)}
                    title="Connect this node output to another node"
                    aria-label={`Connect from ${node.label}`}
                    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-xs transition ${
                      isConnectSource
                        ? 'border-[#047857] bg-[#ECFDF5] text-[#047857] dark:border-[#34D399] dark:bg-[#064E3B]/40 dark:text-[#34D399]'
                        : 'border-[#E4E7EC] text-[#6B7280] hover:border-[#1E40AF] hover:text-[#1E40AF] dark:border-[#2A3142] dark:text-[#9CA3AF] dark:hover:border-[#60A5FA] dark:hover:text-[#93C5FD]'
                    }`}
                  >
                    <Link2 className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px]">
                {status !== 'idle' ? (
                  <span
                    className={`inline-flex items-center rounded border px-1.5 py-0.5 font-medium capitalize ${statusBadgeStyle(status)}`}
                  >
                    {status}
                  </span>
                ) : (
                  <span className="font-mono text-[#6B7280] dark:text-[#7D8596]">{node.id}</span>
                )}
                {typeof runtime?.durationMs === 'number' && (
                  <span className="font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                    {runtime.durationMs}ms
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
