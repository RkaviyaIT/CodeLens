import { useEffect, useMemo, useState } from 'react';
import { Download, Zap, FileCode2, ArrowRight, ShieldAlert } from 'lucide-react';
import { api } from '../api/client';
import { CytoscapeGraph, type CytoEdgeInput, type CytoNodeInput } from '../components/CytoscapeGraph';
import type { ImpactAnalysisResult, IndexedFile, IndexedSymbol } from '../types';

interface Props {
  repoId: string;
  files: IndexedFile[];
  initialTargetFile?: string | null;
  initialTargetSymbol?: string | null;
  onOpenFile: (filePath: string, startLine?: number, endLine?: number) => void;
}

export function ImpactPage({
  repoId,
  files,
  initialTargetFile,
  initialTargetSymbol,
  onOpenFile,
}: Props) {
  const codeFiles = useMemo(
    () => files.filter((f) => !f.is_test && f.language !== 'json' && f.language !== 'markdown'),
    [files]
  );

  const [targetFile, setTargetFile] = useState<string>(
    initialTargetFile || codeFiles[0]?.path || files[0]?.path || ''
  );
  const [symbolsInFile, setSymbolsInFile] = useState<IndexedSymbol[]>([]);
  const [targetSymbol, setTargetSymbol] = useState<string>(initialTargetSymbol || '');
  const [changeKind, setChangeKind] = useState<string>('signature_change');
  const [maxDepth, setMaxDepth] = useState<number>(5);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImpactAnalysisResult | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  useEffect(() => {
    if (initialTargetFile) {
      setTargetFile(initialTargetFile);
    } else if (!targetFile && (codeFiles[0] || files[0])) {
      setTargetFile(codeFiles[0]?.path || files[0]?.path || '');
    }
  }, [initialTargetFile, codeFiles, files, targetFile]);

  useEffect(() => {
    if (initialTargetSymbol !== undefined && initialTargetSymbol !== null) {
      setTargetSymbol(initialTargetSymbol);
    }
  }, [initialTargetSymbol]);

  useEffect(() => {
    if (!targetFile) return;
    api
      .getSymbols(repoId, targetFile)
      .then((res) => setSymbolsInFile(res.symbols))
      .catch(() => setSymbolsInFile([]));
  }, [repoId, targetFile]);

  const runAnalysis = async () => {
    if (!targetFile) return;
    setLoading(true);
    setError(null);
    setSelectedNodeId(null);
    try {
      const res = await api.runImpact(repoId, {
        targetFile,
        targetSymbol: targetSymbol || undefined,
        changeKind,
        maxDepth,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (targetFile) {
      void runAnalysis();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoId, initialTargetFile, initialTargetSymbol]);

  const handleExportMd = async () => {
    if (!targetFile) return;
    const md = await api.exportImpactMarkdown(repoId, {
      targetFile,
      targetSymbol: targetSymbol || undefined,
      changeKind,
      maxDepth,
    });
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `codelens-impact-${targetFile.split('/').pop()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const cytoNodes: CytoNodeInput[] = useMemo(() => {
    if (!result) return [];
    return result.graph.nodes.map((n) => ({
      id: n.id,
      label: n.role === 'target' ? `TARGET: ${n.label}` : `${n.label} (H${n.hopDistance})`,
      color:
        n.role === 'target'
          ? '#0284c7'
          : n.role === 'test'
            ? '#059669'
            : n.riskLevel === 'critical' || n.riskLevel === 'high'
              ? '#e11d48'
              : '#d97706',
      borderColor: n.role === 'target' ? '#0f172a' : '#334155',
      size: n.role === 'target' ? 48 : Math.max(30, Math.min(44, 26 + n.impactScore * 0.16)),
      shape: n.role === 'target' ? 'diamond' : 'round-rectangle',
    }));
  }, [result]);

  const cytoEdges: CytoEdgeInput[] = useMemo(() => {
    if (!result) return [];
    return result.graph.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      label: `${e.edgeType}:L${e.line}`,
      color: e.edgeType === 'calls' ? '#0284c7' : '#64748b',
      dashed: e.edgeType === 'imports',
    }));
  }, [result]);

  const displayedNodes = useMemo(() => {
    if (!result) return [];
    if (!selectedNodeId || selectedNodeId === result.targetFile) return result.impactedNodes;
    return result.impactedNodes.filter((n) => n.filePath === selectedNodeId);
  }, [result, selectedNodeId]);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex-1 min-w-[220px]">
            <label className="block text-[11px] font-display-mono font-bold uppercase tracking-wider text-slate-500 mb-1">
              Target File
            </label>
            <select
              value={targetFile}
              onChange={(e) => {
                setTargetFile(e.target.value);
                setTargetSymbol('');
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-sky-500 focus:outline-none"
            >
              {files.map((f) => (
                <option key={f.id} value={f.path}>
                  {f.path} (fan-in: {f.fan_in})
                </option>
              ))}
            </select>
          </div>

          <div className="w-56">
            <label className="block text-[11px] font-display-mono font-bold uppercase tracking-wider text-slate-500 mb-1">
              Target Symbol (Optional)
            </label>
            <select
              value={targetSymbol}
              onChange={(e) => setTargetSymbol(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-sky-500 focus:outline-none"
            >
              <option value="">All symbols / whole file</option>
              {symbolsInFile.map((s) => (
                <option key={s.id} value={s.qualified_name}>
                  {s.qualified_name} ({s.kind})
                </option>
              ))}
            </select>
          </div>

          <div className="w-48">
            <label className="block text-[11px] font-display-mono font-bold uppercase tracking-wider text-slate-500 mb-1">
              Change Type
            </label>
            <select
              value={changeKind}
              onChange={(e) => setChangeKind(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-sky-500 focus:outline-none"
            >
              <option value="signature_change">Signature change</option>
              <option value="behavioral_change">Behavioral change</option>
              <option value="deprecation_or_removal">Deprecation / removal</option>
              <option value="return_type_change">Return type change</option>
              <option value="rename">Rename symbol</option>
            </select>
          </div>

          <div className="w-28">
            <label className="block text-[11px] font-display-mono font-bold uppercase tracking-wider text-slate-500 mb-1">
              Max Hops
            </label>
            <select
              value={maxDepth}
              onChange={(e) => setMaxDepth(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-sky-500 focus:outline-none"
            >
              {[1, 2, 3, 4, 5, 6].map((d) => (
                <option key={d} value={d}>
                  {d} {d === 1 ? 'hop' : 'hops'}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={runAnalysis}
            disabled={loading || !targetFile}
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs font-display-mono font-bold uppercase text-white hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
          >
            <Zap className="h-4 w-4" />
            {loading ? 'Analyzing...' : 'Analyze Impact'}
          </button>

          {result && (
            <button
              onClick={handleExportMd}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-display-mono font-bold uppercase text-slate-700 hover:border-sky-500 hover:text-sky-700 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Export .md
            </button>
          )}
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
            {error}
          </div>
        )}
      </div>

      {result && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="font-display-mono text-[11px] uppercase text-slate-500">
                Overall Risk
              </div>
              <div
                className={`mt-1 text-2xl font-extrabold uppercase ${
                  result.summary.overallRiskLevel === 'critical' ||
                  result.summary.overallRiskLevel === 'high'
                    ? 'text-rose-600'
                    : result.summary.overallRiskLevel === 'medium'
                      ? 'text-amber-600'
                      : 'text-emerald-600'
                }`}
              >
                {result.summary.overallRiskLevel} ({result.summary.overallRiskScore}/100)
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="font-display-mono text-[11px] uppercase text-slate-500">
                Blast Radius
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {result.summary.totalImpactedFiles} files
              </div>
              <div className="text-xs text-slate-500 font-mono">
                {result.summary.directDependents} direct · {result.summary.transitiveDependents}{' '}
                transitive
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="font-display-mono text-[11px] uppercase text-slate-500">
                Impacted Tests
              </div>
              <div className="mt-1 text-2xl font-extrabold text-emerald-600">
                {result.summary.impactedTestFiles}
              </div>
              <div className="text-xs text-slate-500 font-mono">
                {result.summary.impactedTestFiles > 0
                  ? 'Regression tests in graph'
                  : 'No direct test dependents'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="font-display-mono text-[11px] uppercase text-slate-500">
                High / Critical Nodes
              </div>
              <div className="mt-1 text-2xl font-extrabold text-rose-600">
                {result.summary.criticalRiskCount + result.summary.highRiskCount}
              </div>
              <div className="text-xs text-slate-500 font-mono">
                Mode: {result.explanationMode}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4">
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-2 text-xs font-display-mono font-bold uppercase text-sky-900">
                <ShieldAlert className="h-4 w-4 text-sky-600" />
                Evidence-Grounded Blast-Radius Explanation
              </div>
              <span className="rounded-full bg-white border border-sky-200 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700">
                {result.explanationMode}
              </span>
            </div>
            <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
              {result.explanation}
            </p>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-display-mono text-xs font-bold uppercase tracking-wider text-slate-700">
                  Interactive Blast-Radius Graph
                </h3>
                {selectedNodeId && (
                  <button
                    onClick={() => setSelectedNodeId(null)}
                    className="text-xs font-mono text-sky-600 hover:underline cursor-pointer"
                  >
                    Show all ({result.impactedNodes.length})
                  </button>
                )}
              </div>
              <CytoscapeGraph
                nodes={cytoNodes}
                edges={cytoEdges}
                layoutName="breadthfirst"
                heightClass="h-[460px]"
                onSelectNode={(id) => setSelectedNodeId(id)}
              />
              <div className="mt-3 flex flex-wrap gap-4 text-[11px] text-slate-600 font-mono">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-sky-600 inline-block" /> Target
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-rose-600 inline-block" /> High/Critical
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-amber-600 inline-block" /> Medium
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600 inline-block" /> Test File
                </span>
              </div>
            </div>

            <div className="lg:col-span-6 space-y-3 max-h-[540px] overflow-y-auto pr-1">
              {displayedNodes.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
                  No downstream dependents detected for this target.
                </div>
              ) : (
                displayedNodes.map((node) => (
                  <div
                    key={node.filePath}
                    className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        onClick={() =>
                          onOpenFile(
                            node.filePath,
                            node.citations[0]?.startLine,
                            node.citations[0]?.endLine
                          )
                        }
                        className="font-mono text-xs font-bold text-slate-900 hover:text-sky-600 flex items-center gap-1.5 cursor-pointer text-left"
                      >
                        <FileCode2 className="h-4 w-4 text-sky-600 shrink-0" />
                        {node.filePath}
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                          hop {node.hopDistance}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                            node.riskLevel === 'critical' || node.riskLevel === 'high'
                              ? 'bg-rose-100 text-rose-700'
                              : node.riskLevel === 'medium'
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {node.riskLevel} · {node.impactScore}
                        </span>
                      </div>
                    </div>

                    <div className="text-xs text-slate-600">{node.reason}</div>

                    <div className="flex flex-wrap items-center gap-1 font-mono text-[11px] text-slate-700 bg-slate-50 rounded-md px-2.5 py-1.5 border border-slate-100">
                      {node.shortestPath.map((seg, idx) => (
                        <span key={seg} className="inline-flex items-center gap-1">
                          {idx > 0 && <ArrowRight className="h-3 w-3 text-slate-400" />}
                          <span className={idx === node.shortestPath.length - 1 ? 'font-bold text-sky-700' : ''}>
                            {seg}
                          </span>
                        </span>
                      ))}
                    </div>

                    {node.citations.map((cit, i) => (
                      <div
                        key={i}
                        className="rounded-lg border border-slate-200 bg-slate-950 text-slate-100 p-2.5 text-[11px] font-mono"
                      >
                        <div className="flex items-center justify-between text-slate-400 mb-1">
                          <span>
                            {cit.filePath}:{cit.startLine}-{cit.endLine}
                          </span>
                          <button
                            onClick={() => onOpenFile(cit.filePath, cit.startLine, cit.endLine)}
                            className="text-sky-400 hover:underline cursor-pointer"
                          >
                            Open in viewer
                          </button>
                        </div>
                        {cit.snippet && (
                          <pre className="whitespace-pre-wrap text-slate-200 leading-4">
                            {cit.snippet}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
