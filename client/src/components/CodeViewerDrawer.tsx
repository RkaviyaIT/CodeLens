import { useEffect, useRef, useState } from 'react';
import { X, Zap, FileCode2 } from 'lucide-react';
import { api } from '../api/client';
import type { IndexedFile, IndexedSymbol } from '../types';

interface Props {
  repoId: string;
  filePath: string | null;
  highlightStart?: number | null;
  highlightEnd?: number | null;
  onClose: () => void;
  onAnalyzeImpact: (filePath: string, symbolName?: string) => void;
}

export function CodeViewerDrawer({
  repoId,
  filePath,
  highlightStart,
  highlightEnd,
  onClose,
  onAnalyzeImpact,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<IndexedFile | null>(null);
  const [content, setContent] = useState('');
  const [symbols, setSymbols] = useState<IndexedSymbol[]>([]);
  const [activeRange, setActiveRange] = useState<[number, number] | null>(null);
  const lineRefs = useRef<Record<number, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!filePath) return;
    setActiveRange(
      highlightStart ? [highlightStart, highlightEnd || highlightStart] : null
    );
    setLoading(true);
    setError(null);
    api
      .getFileContent(repoId, filePath)
      .then((res) => {
        setFile(res.file);
        setContent(res.content);
        setSymbols(res.symbols);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => setLoading(false));
  }, [repoId, filePath, highlightStart, highlightEnd]);

  useEffect(() => {
    if (activeRange && !loading) {
      const el = lineRefs.current[activeRange[0]];
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeRange, loading]);

  if (!filePath) return null;

  const lines = content.split(/\r?\n/);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-4xl flex-col bg-white shadow-2xl border-l border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
          <div className="flex items-center gap-3 min-w-0">
            <FileCode2 className="h-5 w-5 text-sky-600 shrink-0" />
            <div className="min-w-0">
              <div className="font-mono text-sm font-semibold text-slate-900 truncate">
                {filePath}
              </div>
              {file && (
                <div className="text-xs text-slate-500 flex flex-wrap gap-3 mt-0.5 font-mono">
                  <span>{file.language}</span>
                  <span>{file.loc} LOC</span>
                  <span>complexity: {file.complexity}</span>
                  <span>fan-in: {file.fan_in}</span>
                  <span>fan-out: {file.fan_out}</span>
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                onClose();
                onAnalyzeImpact(filePath);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 cursor-pointer"
            >
              <Zap className="h-3.5 w-3.5" />
              Analyze Impact
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900 cursor-pointer"
              aria-label="Close code viewer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {loading && (
          <div className="p-8 text-sm text-slate-500">Loading source file...</div>
        )}
        {error && (
          <div className="m-6 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {error}
          </div>
        )}

        {!loading && !error && (
          <div className="flex flex-1 min-h-0">
            {symbols.length > 0 && (
              <div className="w-64 shrink-0 border-r border-slate-200 overflow-y-auto p-3 bg-slate-50/70">
                <div className="font-display-mono text-[11px] font-bold uppercase tracking-wider text-slate-500 px-2 mb-2">
                  Symbols ({symbols.length})
                </div>
                <div className="space-y-1">
                  {symbols.map((sym) => (
                    <div
                      key={sym.id}
                      className="group rounded-md border border-transparent hover:border-slate-200 hover:bg-white p-2 transition"
                    >
                      <button
                        onClick={() => setActiveRange([sym.start_line, sym.end_line])}
                        className="w-full text-left cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-xs font-semibold text-slate-800 truncate">
                            {sym.qualified_name}
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                            {sym.kind}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                          L{sym.start_line}-{sym.end_line} · CC {sym.complexity}
                        </div>
                      </button>
                      <button
                        onClick={() => {
                          onClose();
                          onAnalyzeImpact(filePath, sym.qualified_name);
                        }}
                        className="mt-1.5 hidden group-hover:inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 hover:text-sky-700 cursor-pointer"
                      >
                        <Zap className="h-3 w-3" />
                        Impact of {sym.name}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex-1 overflow-auto bg-slate-950 text-slate-100 font-mono text-xs leading-5 py-3">
              {lines.map((lineText, idx) => {
                const lineNum = idx + 1;
                const isHighlighted =
                  activeRange !== null &&
                  lineNum >= activeRange[0] &&
                  lineNum <= activeRange[1];
                return (
                  <div
                    key={lineNum}
                    ref={(el) => {
                      lineRefs.current[lineNum] = el;
                    }}
                    className={`flex px-4 ${
                      isHighlighted ? 'bg-amber-500/20 border-l-2 border-amber-400' : 'hover:bg-slate-900'
                    }`}
                  >
                    <span className="w-12 shrink-0 select-none text-right pr-4 text-slate-500">
                      {lineNum}
                    </span>
                    <pre className="whitespace-pre overflow-x-visible">{lineText || ' '}</pre>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
