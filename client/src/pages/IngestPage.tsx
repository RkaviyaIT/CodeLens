import { useRef, useState } from 'react';
import {
  UploadCloud,
  GitBranch,
  Play,
  Trash2,
  CheckCircle2,
  Loader2,
  AlertCircle,
  FolderGit2,
} from 'lucide-react';
import { api } from '../api/client';
import type { AnalysisJob, Repository, SampleInfo } from '../types';

interface Props {
  repositories: Repository[];
  samples: SampleInfo[];
  activeRepoId: string | null;
  onSelectRepo: (repoId: string) => void;
  onRefreshRepos: () => Promise<void>;
  onAnalysisComplete: (repoId: string) => Promise<void>;
}

export function IngestPage({
  repositories,
  samples,
  activeRepoId,
  onSelectRepo,
  onRefreshRepos,
  onAnalysisComplete,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [gitUrl, setGitUrl] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<AnalysisJob | null>(null);

  const pollJobUntilDone = async (repoId: string, jobId: string) => {
    for (let i = 0; i < 120; i++) {
      const job = await api.getJob(jobId);
      setActiveJob(job);
      if (job.status === 'completed') {
        await onRefreshRepos();
        await onAnalysisComplete(repoId);
        return;
      }
      if (job.status === 'failed') {
        setError(job.errorMessage || 'Repository analysis failed');
        await onRefreshRepos();
        return;
      }
      await new Promise((r) => setTimeout(r, 450));
    }
    setError('Analysis timed out while polling job status');
  };

  const handleZipFile = async (file: File) => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.ingestZip(file);
      await pollJobUntilDone(res.repoId, res.jobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gitUrl.trim()) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.ingestGit(gitUrl.trim());
      await pollJobUntilDone(res.repoId, res.jobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSample = async (sampleId: 'legacy-orders-js' | 'legacy-billing-py') => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.ingestSample(sampleId);
      const job = await api.getJob(res.jobId);
      setActiveJob(job);
      await onRefreshRepos();
      await onAnalysisComplete(res.repoId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteRepo(id);
      await onRefreshRepos();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-xs">
        <div className="max-w-2xl mx-auto text-center">
          <div className="inline-flex items-center gap-2 rounded-full bg-sky-50 border border-sky-200 px-3 py-1 text-xs font-mono font-semibold text-sky-700 mb-4">
            AST Parsing · Dependency Graphs · Explainable Change-Impact
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
            Ingest a Legacy Repository
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Upload a <code className="font-mono text-sky-700">.zip</code> archive, clone a public
            Git repository, or load one of the built-in multi-file legacy codebases for reproducible
            AST, dependency, and change-impact analysis.
          </p>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void handleZipFile(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-8 text-center cursor-pointer transition ${
              dragOver
                ? 'border-sky-500 bg-sky-50'
                : 'border-slate-300 bg-slate-50/70 hover:border-sky-500 hover:bg-sky-50/40'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleZipFile(f);
                e.target.value = '';
              }}
            />
            <UploadCloud className="h-10 w-10 text-sky-600 mb-3" />
            <div className="text-sm font-bold text-slate-900">Drop a .zip archive or click to upload</div>
            <div className="text-xs text-slate-500 mt-1">
              Zip-slip &amp; symlink protected · ignores node_modules, .git, dist, binaries
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/60 p-6">
            <form onSubmit={handleGitSubmit} className="space-y-3">
              <label className="block text-xs font-display-mono font-bold uppercase tracking-wider text-slate-600">
                Clone Public Git Repository
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <GitBranch className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="url"
                    value={gitUrl}
                    onChange={(e) => setGitUrl(e.target.value)}
                    placeholder="https://github.com/owner/repository"
                    className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs font-mono text-slate-900 focus:border-sky-500 focus:outline-none"
                    disabled={submitting}
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting || !gitUrl.trim()}
                  className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-display-mono font-bold uppercase text-white hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
                >
                  Clone
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                SSRF-guarded shallow clone (<code className="font-mono">--depth 1</code>, public
                http/https only).
              </p>
            </form>

            <div className="mt-5 pt-4 border-t border-slate-200">
              <div className="text-xs font-display-mono font-bold uppercase tracking-wider text-slate-600 mb-2">
                Quick Sample Codebases
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {samples.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    disabled={submitting}
                    onClick={() => handleSample(s.id)}
                    className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 text-left hover:border-sky-500 hover:shadow-xs disabled:opacity-50 cursor-pointer transition"
                  >
                    <Play className="h-4 w-4 text-sky-600 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">{s.id}</div>
                      <div className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">
                        {s.languages.join(', ')} · {s.name}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {error && (
          <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
            <div>{error}</div>
          </div>
        )}

        {activeJob && (
          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                {activeJob.status === 'completed' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : activeJob.status === 'failed' ? (
                  <AlertCircle className="h-4 w-4 text-rose-600" />
                ) : (
                  <Loader2 className="h-4 w-4 text-sky-600 animate-spin" />
                )}
                <span>
                  Analysis Pipeline ({activeJob.progressPct}%)
                </span>
              </div>
              <span className="font-mono text-xs text-slate-500">{activeJob.currentStage}</span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden mb-4">
              <div
                className="h-full bg-gradient-to-r from-sky-500 to-violet-600 transition-all duration-300"
                style={{ width: `${activeJob.progressPct}%` }}
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {activeJob.stages.map((st) => (
                <div
                  key={st.name}
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    st.status === 'done'
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                      : st.status === 'running'
                        ? 'border-sky-300 bg-sky-50 text-sky-900'
                        : 'border-slate-200 bg-white text-slate-500'
                  }`}
                >
                  <div className="font-semibold flex items-center justify-between">
                    <span>{st.label}</span>
                    {st.durationMs !== undefined && (
                      <span className="font-mono text-[10px] opacity-75">{st.durationMs}ms</span>
                    )}
                  </div>
                  {st.detail && <div className="font-mono text-[11px] mt-0.5 opacity-80">{st.detail}</div>}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display-mono text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-2">
            <FolderGit2 className="h-4 w-4 text-sky-600" />
            Indexed Repositories ({repositories.length})
          </h2>
        </div>

        {repositories.length === 0 ? (
          <p className="text-sm text-slate-500">
            No repositories indexed yet. Load a sample codebase or upload a ZIP archive above.
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {repositories.map((repo) => {
              const isSelected = repo.id === activeRepoId;
              return (
                <div
                  key={repo.id}
                  className={`flex items-center justify-between rounded-xl border p-4 transition ${
                    isSelected
                      ? 'border-sky-500 bg-sky-50/50'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="min-w-0 pr-3">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-slate-900 truncate">{repo.name}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          repo.status === 'ready'
                            ? 'bg-emerald-100 text-emerald-700'
                            : repo.status === 'failed'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        {repo.status}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-xs text-slate-500">
                      {repo.metrics?.totalFiles || 0} files · {repo.metrics?.totalLoc || 0} LOC ·{' '}
                      {(repo.detectedStack?.languages || []).join(', ') || repo.sourceType}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => onSelectRepo(repo.id)}
                      disabled={repo.status !== 'ready'}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                    >
                      Open
                    </button>
                    <button
                      onClick={() => handleDelete(repo.id)}
                      className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-rose-300 hover:text-rose-600 cursor-pointer"
                      aria-label={`Delete ${repo.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
