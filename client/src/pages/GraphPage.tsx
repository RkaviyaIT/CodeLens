import { useMemo, useState } from 'react';
import { RefreshCw, Zap, FileCode2 } from 'lucide-react';
import { CytoscapeGraph, type CytoEdgeInput, type CytoNodeInput } from '../components/CytoscapeGraph';
import type { GraphEdge, GraphNode } from '../types';

interface Props {
  nodes: GraphNode[];
  edges: GraphEdge[];
  cycles: string[][];
  onOpenFile: (filePath: string) => void;
  onJumpToImpact: (filePath: string) => void;
}

export function GraphPage({
  nodes,
  edges,
  cycles,
  onOpenFile,
  onJumpToImpact,
}: Props) {
  const [layout, setLayout] = useState<'cose' | 'breadthfirst' | 'circle' | 'concentric'>('cose');
  const [filterMode, setFilterMode] = useState<'all' | 'cycles' | 'prod'>('all');
  const [search, setSearch] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return nodes.filter((n) => {
      if (filterMode === 'cycles' && !n.inCycle) return false;
      if (filterMode === 'prod' && n.isTest) return false;
      if (q && !n.fullPath.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [nodes, filterMode, search]);

  const filteredNodeSet = useMemo(() => new Set(filteredNodes.map((n) => n.id)), [filteredNodes]);

  const cytoNodes: CytoNodeInput[] = useMemo(
    () =>
      filteredNodes.map((n) => ({
        id: n.id,
        label: n.label,
        color: n.inCycle
          ? '#e11d48'
          : n.isEntryPoint
            ? '#0284c7'
            : n.fanIn + n.fanOut >= 5
              ? '#d97706'
              : n.isTest
                ? '#059669'
                : '#64748b',
        size: Math.max(28, Math.min(48, 24 + (n.fanIn + n.fanOut) * 3)),
        shape: n.isEntryPoint ? 'diamond' : 'round-rectangle',
      })),
    [filteredNodes]
  );

  const cytoEdges: CytoEdgeInput[] = useMemo(() => {
    const seen = new Set<string>();
    const out: CytoEdgeInput[] = [];
    for (const e of edges) {
      if (!filteredNodeSet.has(e.source_path) || !filteredNodeSet.has(e.target_path)) continue;
      const key = `${e.source_path}->${e.target_path}:${e.edge_type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: key,
        source: e.source_path,
        target: e.target_path,
        label: e.edge_type,
        color: e.edge_type === 'calls' ? '#0284c7' : '#94a3b8',
        dashed: e.edge_type === 'imports',
      });
    }
    return out;
  }, [edges, filteredNodeSet]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );

  const highCoupling = useMemo(
    () =>
      [...nodes]
        .filter((n) => !n.isTest)
        .sort((a, b) => b.fanIn + b.fanOut - (a.fanIn + a.fanOut))
        .slice(0, 8),
    [nodes]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter modules by path..."
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono text-slate-900 focus:border-sky-500 focus:outline-none w-56"
          />
          {(['all', 'prod', 'cycles'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setFilterMode(m)}
              className={`rounded-lg px-3 py-1.5 text-xs font-mono font-semibold cursor-pointer ${
                filterMode === m
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {m === 'all' ? 'All Modules' : m === 'prod' ? 'Production Only' : 'In Cycles Only'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-slate-500">Layout:</span>
          <select
            value={layout}
            onChange={(e) => setLayout(e.target.value as typeof layout)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-800"
          >
            <option value="cose">Force-Directed (COSE)</option>
            <option value="breadthfirst">Hierarchical (Breadthfirst)</option>
            <option value="concentric">Concentric</option>
            <option value="circle">Circle</option>
          </select>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <CytoscapeGraph
            nodes={cytoNodes}
            edges={cytoEdges}
            layoutName={layout}
            heightClass="h-[520px]"
            onSelectNode={(id) => setSelectedNodeId(id)}
          />
          <div className="mt-3 flex flex-wrap gap-4 text-[11px] font-mono text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-sky-600 inline-block" /> Entry Point
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-rose-600 inline-block" /> Circular Dependency
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-600 inline-block" /> High Coupling
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600 inline-block" /> Test
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-slate-500 inline-block" /> Standard Module
            </span>
          </div>
        </div>

        <div className="lg:col-span-4 space-y-5">
          {selectedNode && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4 space-y-3">
              <div className="font-mono text-xs font-bold text-slate-900 break-all">
                {selectedNode.fullPath}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                <div className="rounded bg-white p-2 border border-slate-200">
                  Fan-In: <strong>{selectedNode.fanIn}</strong>
                </div>
                <div className="rounded bg-white p-2 border border-slate-200">
                  Fan-Out: <strong>{selectedNode.fanOut}</strong>
                </div>
                <div className="rounded bg-white p-2 border border-slate-200">
                  Complexity: <strong>{selectedNode.complexity}</strong>
                </div>
                <div className="rounded bg-white p-2 border border-slate-200">
                  Instability: <strong>{selectedNode.instability}</strong>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => onOpenFile(selectedNode.fullPath)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white py-1.5 text-xs font-semibold text-slate-800 hover:border-sky-500 cursor-pointer"
                >
                  <FileCode2 className="h-3.5 w-3.5" /> View Code
                </button>
                <button
                  onClick={() => onJumpToImpact(selectedNode.fullPath)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 cursor-pointer"
                >
                  <Zap className="h-3.5 w-3.5" /> Impact
                </button>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h3 className="font-display-mono text-xs font-bold uppercase tracking-wider text-slate-700 mb-3 flex items-center gap-2">
              <RefreshCw className="h-3.5 w-3.5 text-rose-600" />
              Circular Dependencies ({cycles.length})
            </h3>
            {cycles.length === 0 ? (
              <p className="text-xs text-emerald-700">No circular dependency cycles detected.</p>
            ) : (
              <div className="space-y-2">
                {cycles.map((c, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-rose-200 bg-rose-50/60 p-2.5 font-mono text-[11px] text-rose-900 break-all"
                  >
                    {c.join(' → ')}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <h3 className="font-display-mono text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">
              Highest Coupling Modules
            </h3>
            <div className="space-y-2">
              {highCoupling.map((n) => (
                <div
                  key={n.id}
                  className="flex items-center justify-between text-xs border-b border-slate-100 pb-1.5"
                >
                  <button
                    onClick={() => setSelectedNodeId(n.id)}
                    className="font-mono text-slate-800 hover:text-sky-600 truncate pr-2 cursor-pointer text-left"
                  >
                    {n.fullPath}
                  </button>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">
                    in {n.fanIn} / out {n.fanOut}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
