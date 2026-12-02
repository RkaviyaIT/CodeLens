import { useMemo, useState } from 'react';
import { FileCode2, ShieldAlert } from 'lucide-react';
import type { Finding, Repository } from '../types';

interface Props {
  repository: Repository;
  findings: Finding[];
  onOpenFile: (filePath: string, startLine?: number, endLine?: number) => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  all: 'All Findings',
  circular_dependency: 'Circular Deps',
  high_complexity: 'Complexity',
  high_coupling: 'Coupling',
  unused_import: 'Unused Imports',
  dead_function: 'Dead Functions',
  orphan_file: 'Orphan Files',
};

export function FindingsPage({ repository, findings, onOpenFile }: Props) {
  const [category, setCategory] = useState<string>('all');
  const [severity, setSeverity] = useState<string>('all');

  const filtered = useMemo(
    () =>
      findings.filter((f) => {
        if (category !== 'all' && f.category !== category) return false;
        if (severity !== 'all' && f.severity !== severity) return false;
        return true;
      }),
    [findings, category, severity]
  );

  const m = repository.metrics;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="font-display-mono text-[11px] uppercase text-slate-500">
            Circular Deps
          </div>
          <div className="mt-1 text-2xl font-extrabold text-rose-600">{m.circularDepsCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="font-display-mono text-[11px] uppercase text-slate-500">
            Unused Imports
          </div>
          <div className="mt-1 text-2xl font-extrabold text-amber-600">{m.unusedImportsCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="font-display-mono text-[11px] uppercase text-slate-500">
            Dead Function Candidates
          </div>
          <div className="mt-1 text-2xl font-extrabold text-sky-600">{m.deadFunctionsCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="font-display-mono text-[11px] uppercase text-slate-500">
            Orphan Files
          </div>
          <div className="mt-1 text-2xl font-extrabold text-violet-600">{m.orphanFilesCount}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setCategory(k)}
              className={`rounded-lg px-3 py-1.5 text-xs font-mono font-semibold cursor-pointer ${
                category === k
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-800"
        >
          <option value="all">All Severities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>

      <div className="space-y-3">
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No findings match the current filter.
          </div>
        ) : (
          filtered.map((f) => (
            <div
              key={f.id}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-2"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert
                    className={`h-4 w-4 shrink-0 ${
                      f.severity === 'critical' || f.severity === 'high'
                        ? 'text-rose-600'
                        : f.severity === 'medium'
                          ? 'text-amber-600'
                          : 'text-sky-600'
                    }`}
                  />
                  <span className="text-sm font-bold text-slate-900">{f.title}</span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase">
                  <span
                    className={`rounded px-2 py-0.5 ${
                      f.severity === 'critical' || f.severity === 'high'
                        ? 'bg-rose-100 text-rose-700'
                        : f.severity === 'medium'
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {f.severity}
                  </span>
                  <span className="rounded bg-sky-50 text-sky-700 px-2 py-0.5">
                    confidence: {f.confidence}
                  </span>
                </div>
              </div>
              <p className="text-xs text-slate-600">{f.description}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1">
                  <strong>Recommendation:</strong> {f.recommendation}
                </div>
                {f.filePath && (
                  <button
                    onClick={() =>
                      onOpenFile(f.filePath!, f.startLine || undefined, f.endLine || undefined)
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] text-sky-700 hover:border-sky-500 cursor-pointer"
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    {f.filePath}
                    {f.startLine ? `:${f.startLine}` : ''}
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
