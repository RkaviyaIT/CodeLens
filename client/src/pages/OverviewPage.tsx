import { AlertTriangle, CheckCircle2, FileCode2, GitCommitHorizontal, Zap } from 'lucide-react';
import type { Finding, IndexedFile, Repository } from '../types';

interface Props {
  repository: Repository;
  files: IndexedFile[];
  findings: Finding[];
  onOpenFile: (filePath: string, startLine?: number, endLine?: number) => void;
  onJumpToImpact: (filePath: string) => void;
}

export function OverviewPage({
  repository,
  files,
  findings,
  onOpenFile,
  onJumpToImpact,
}: Props) {
  const m = repository.metrics;
  const s = repository.detectedStack;

  const topComplexFiles = [...files]
    .filter((f) => f.is_test === 0)
    .sort((a, b) => b.complexity - a.complexity)
    .slice(0, 8);

  const maxCC = Math.max(1, ...topComplexFiles.map((f) => f.complexity));

  const langEntries = Object.entries(m.languageBreakdown || {}).sort(
    (a, b) => b[1].loc - a[1].loc
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="font-display-mono text-[11px] uppercase tracking-wider text-slate-500">
            Indexed Files
          </div>
          <div className="mt-2 text-3xl font-extrabold text-slate-900">{m.totalFiles}</div>
          <div className="mt-1 text-xs text-slate-500 font-mono">
            {m.totalLoc.toLocaleString()} LOC · {m.testFilesCount} test files
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="font-display-mono text-[11px] uppercase tracking-wider text-slate-500">
            Symbols &amp; Edges
          </div>
          <div className="mt-2 text-3xl font-extrabold text-sky-600">
            {m.totalFunctions + m.totalClasses}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono">
            {m.totalFunctions} funcs · {m.totalClasses} classes · {m.totalEdges} edges
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="font-display-mono text-[11px] uppercase tracking-wider text-slate-500">
            Maintainability Index
          </div>
          <div
            className={`mt-2 text-3xl font-extrabold ${
              m.maintainabilityIndex >= 70
                ? 'text-emerald-600'
                : m.maintainabilityIndex >= 45
                  ? 'text-amber-600'
                  : 'text-rose-600'
            }`}
          >
            {m.maintainabilityIndex}
            <span className="text-base font-normal text-slate-400">/100</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono">
            Avg CC {m.avgComplexity} · Coupling {m.couplingScore}/100
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="font-display-mono text-[11px] uppercase tracking-wider text-slate-500">
            Architectural Risks
          </div>
          <div
            className={`mt-2 text-3xl font-extrabold ${
              m.circularDepsCount > 0 ? 'text-rose-600' : 'text-emerald-600'
            }`}
          >
            {m.circularDepsCount} cycles
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono">
            {m.unusedImportsCount} unused imports · {m.orphanFilesCount} orphan files
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <h3 className="font-display-mono text-xs font-bold uppercase tracking-wider text-slate-700">
            Detected Stack &amp; Architecture
          </h3>
          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-500">Architecture</span>
              <span className="font-semibold text-slate-900 text-right">
                {s.architecturePattern || 'Modular'}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-500">Languages</span>
              <span className="font-mono font-semibold text-sky-700">
                {(s.languages || []).join(', ') || '—'}
              </span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-500">Frameworks</span>
              <span className="font-mono font-semibold text-violet-700">
                {(s.frameworks || []).join(', ') || 'None detected'}
              </span>
            </div>
            <div className="pt-1">
              <div className="text-slate-500 mb-1.5">Entry Points</div>
              <div className="flex flex-wrap gap-1.5">
                {(s.entryPoints || []).length > 0 ? (
                  s.entryPoints.map((ep) => (
                    <button
                      key={ep}
                      onClick={() => onOpenFile(ep)}
                      className="rounded-md bg-slate-100 hover:bg-sky-50 border border-slate-200 px-2 py-1 font-mono text-[11px] text-slate-700 hover:text-sky-700 cursor-pointer"
                    >
                      {ep}
                    </button>
                  ))
                ) : (
                  <span className="text-slate-400">None detected</span>
                )}
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100">
            <div className="text-xs font-semibold text-slate-600 mb-2">Language Breakdown</div>
            <div className="space-y-1.5">
              {langEntries.map(([lang, info]) => (
                <div key={lang} className="flex items-center justify-between text-xs font-mono">
                  <span className="text-slate-700">{lang}</span>
                  <span className="text-slate-500">
                    {info.files} files · {info.loc} LOC
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-display-mono text-xs font-bold uppercase tracking-wider text-slate-700">
              Module Complexity &amp; Blast-Radius Hotspots
            </h3>
            <span className="text-xs text-slate-400 font-mono">Click file to inspect or analyze impact</span>
          </div>
          <div className="space-y-3">
            {topComplexFiles.map((f) => {
              const pct = Math.max(8, Math.round((f.complexity / maxCC) * 100));
              const barColor =
                f.complexity >= 20
                  ? 'bg-rose-500'
                  : f.complexity >= 10
                    ? 'bg-amber-500'
                    : 'bg-sky-500';
              return (
                <div key={f.id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <button
                      onClick={() => onOpenFile(f.path)}
                      className="font-mono font-semibold text-slate-800 hover:text-sky-600 flex items-center gap-1.5 cursor-pointer truncate"
                    >
                      <FileCode2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      {f.path}
                    </button>
                    <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] text-slate-500">
                      <span>fan-in {f.fan_in}</span>
                      <span className="font-bold text-slate-800">CC {f.complexity}</span>
                      <button
                        onClick={() => onJumpToImpact(f.path)}
                        className="inline-flex items-center gap-1 rounded bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 cursor-pointer"
                      >
                        <Zap className="h-3 w-3" />
                        Impact
                      </button>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <h3 className="font-display-mono text-xs font-bold uppercase tracking-wider text-slate-700 mb-4 flex items-center gap-2">
          <GitCommitHorizontal className="h-4 w-4 text-sky-600" />
          Top Computed Findings ({findings.length})
        </h3>
        {findings.length === 0 ? (
          <div className="flex items-center gap-2 text-sm text-emerald-700">
            <CheckCircle2 className="h-4 w-4" />
            No maintenance issues detected.
          </div>
        ) : (
          <div className="space-y-2.5">
            {findings.slice(0, 6).map((f) => (
              <div
                key={f.id}
                className="flex items-start justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className={`h-4 w-4 shrink-0 mt-0.5 ${
                      f.severity === 'critical' || f.severity === 'high'
                        ? 'text-rose-600'
                        : f.severity === 'medium'
                          ? 'text-amber-600'
                          : 'text-sky-600'
                    }`}
                  />
                  <div>
                    <div className="text-xs font-bold text-slate-900">{f.title}</div>
                    <div className="text-xs text-slate-600 mt-0.5">{f.description}</div>
                  </div>
                </div>
                {f.filePath && (
                  <button
                    onClick={() =>
                      onOpenFile(f.filePath!, f.startLine || undefined, f.endLine || undefined)
                    }
                    className="shrink-0 rounded border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] text-sky-700 hover:border-sky-400 cursor-pointer"
                  >
                    {f.filePath}
                    {f.startLine ? `:${f.startLine}` : ''}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
