import { useCallback, useEffect, useState } from 'react';
import {
  UploadCloud,
  LayoutDashboard,
  Zap,
  Network,
  MessageSquareText,
  ShieldAlert,
  FileText,
  Cpu,
} from 'lucide-react';
import { api } from './api/client';
import { CodeViewerDrawer } from './components/CodeViewerDrawer';
import { DocsPage } from './pages/DocsPage';
import { FindingsPage } from './pages/FindingsPage';
import { GraphPage } from './pages/GraphPage';
import { ImpactPage } from './pages/ImpactPage';
import { IngestPage } from './pages/IngestPage';
import { OverviewPage } from './pages/OverviewPage';
import { QaPage } from './pages/QaPage';
import type {
  Finding,
  GraphEdge,
  GraphNode,
  IndexedFile,
  Repository,
  SampleInfo,
} from './types';

type PageKey = 'ingest' | 'overview' | 'impact' | 'graph' | 'qa' | 'findings' | 'docs';

const NAV_ITEMS: Array<{ key: PageKey; label: string; icon: React.ComponentType<{ className?: string }>; requiresRepo?: boolean }> = [
  { key: 'ingest', label: 'Ingest Repo', icon: UploadCloud },
  { key: 'overview', label: 'Overview', icon: LayoutDashboard, requiresRepo: true },
  { key: 'impact', label: 'Change Impact', icon: Zap, requiresRepo: true },
  { key: 'graph', label: 'Dependency Graph', icon: Network, requiresRepo: true },
  { key: 'qa', label: 'Grounded AI Q&A', icon: MessageSquareText, requiresRepo: true },
  { key: 'findings', label: 'Findings & Dead Code', icon: ShieldAlert, requiresRepo: true },
  { key: 'docs', label: 'Docs & Export', icon: FileText, requiresRepo: true },
];

export function App() {
  const [page, setPage] = useState<PageKey>('ingest');
  const [llmConfigured, setLlmConfigured] = useState(false);
  const [llmModel, setLlmModel] = useState<string | null>(null);
  const [samples, setSamples] = useState<SampleInfo[]>([]);
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null);

  const [files, setFiles] = useState<IndexedFile[]>([]);
  const [graphNodes, setGraphNodes] = useState<GraphNode[]>([]);
  const [graphEdges, setGraphEdges] = useState<GraphEdge[]>([]);
  const [cycles, setCycles] = useState<string[][]>([]);
  const [findings, setFindings] = useState<Finding[]>([]);

  const [viewerState, setViewerState] = useState<{
    filePath: string | null;
    startLine?: number | null;
    endLine?: number | null;
  }>({ filePath: null });

  const [impactTarget, setImpactTarget] = useState<{
    file: string | null;
    symbol: string | null;
  }>({ file: null, symbol: null });

  const refreshRepos = useCallback(async () => {
    const res = await api.listRepos();
    setRepositories(res.repositories);
    setActiveRepoId((prev) => {
      if (prev && res.repositories.some((r) => r.id === prev && r.status === 'ready')) {
        return prev;
      }
      const firstReady = res.repositories.find((r) => r.status === 'ready');
      return firstReady ? firstReady.id : null;
    });
  }, []);

  const loadRepoArtifacts = useCallback(async (repoId: string) => {
    const [filesRes, graphRes, findingsRes] = await Promise.all([
      api.getFiles(repoId),
      api.getGraph(repoId),
      api.getFindings(repoId),
    ]);
    setFiles(filesRes.files);
    setGraphNodes(graphRes.nodes);
    setGraphEdges(graphRes.edges);
    setCycles(graphRes.cycles);
    setFindings(findingsRes.findings);
  }, []);

  useEffect(() => {
    api
      .getHealth()
      .then((h) => {
        setLlmConfigured(h.llmConfigured);
        setLlmModel(h.llmModel);
        setSamples(h.samples);
      })
      .catch(() => {});
    void refreshRepos();
  }, [refreshRepos]);

  useEffect(() => {
    if (activeRepoId) {
      void loadRepoArtifacts(activeRepoId);
    }
  }, [activeRepoId, loadRepoArtifacts]);

  const activeRepo = repositories.find((r) => r.id === activeRepoId) || null;

  const openFile = (filePath: string, startLine?: number, endLine?: number) => {
    setViewerState({ filePath, startLine: startLine ?? null, endLine: endLine ?? null });
  };

  const jumpToImpact = (filePath: string, symbolName?: string) => {
    setImpactTarget({ file: filePath, symbol: symbolName || null });
    setPage('impact');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      <aside className="fixed inset-y-0 left-0 w-60 bg-white border-r border-slate-200 flex flex-col z-30">
        <div className="px-5 py-5 border-b border-slate-200">
          <div className="font-display-mono text-lg font-bold text-sky-600 tracking-tight">
            CodeLens
          </div>
          <div className="font-display-mono text-[10px] uppercase tracking-widest text-slate-400 mt-0.5">
            Legacy Code Intelligence
          </div>
        </div>

        <nav className="flex-1 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const disabled = Boolean(item.requiresRepo && !activeRepo);
            const active = page === item.key;
            return (
              <button
                key={item.key}
                disabled={disabled}
                onClick={() => setPage(item.key)}
                className={`w-full flex items-center gap-3 px-5 py-2.5 text-xs font-semibold border-l-3 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  active
                    ? 'border-sky-600 bg-sky-50 text-sky-700'
                    : 'border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2.5">
          {activeRepo ? (
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3">
              <div className="font-mono text-xs font-bold text-sky-900 truncate">
                {activeRepo.name}
              </div>
              <div className="font-mono text-[10px] text-slate-600 mt-0.5">
                {activeRepo.metrics.totalFiles} files · {(activeRepo.detectedStack.languages || []).join(', ')}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-500">
              No active repository selected
            </div>
          )}

          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 px-1">
            <Cpu className="h-3.5 w-3.5 text-sky-600 shrink-0" />
            <span className="truncate">
              {llmConfigured ? `LLM: ${llmModel}` : 'Deterministic Grounded'}
            </span>
          </div>
        </div>
      </aside>

      <div className="flex-1 ml-60 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white/90 backdrop-blur-md border-b border-slate-200 px-8 py-3.5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-bold text-slate-900">
              {NAV_ITEMS.find((n) => n.key === page)?.label}
            </h2>
            {activeRepo && page !== 'ingest' && (
              <span className="rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 font-mono text-[11px] text-slate-700">
                {activeRepo.name}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {repositories.filter((r) => r.status === 'ready').length > 1 && (
              <select
                value={activeRepoId || ''}
                onChange={(e) => setActiveRepoId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-800"
              >
                {repositories
                  .filter((r) => r.status === 'ready')
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </select>
            )}
            <button
              onClick={() => setPage('ingest')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-display-mono font-bold uppercase text-slate-700 hover:border-sky-500 cursor-pointer"
            >
              + New Repo
            </button>
          </div>
        </header>

        <main className="flex-1 p-8 max-w-7xl w-full mx-auto">
          {page === 'ingest' && (
            <IngestPage
              repositories={repositories}
              samples={samples}
              activeRepoId={activeRepoId}
              onSelectRepo={(id) => {
                setActiveRepoId(id);
                setImpactTarget({ file: null, symbol: null });
                setPage('overview');
              }}
              onRefreshRepos={refreshRepos}
              onAnalysisComplete={async (id) => {
                setActiveRepoId(id);
                await loadRepoArtifacts(id);
                setImpactTarget({ file: null, symbol: null });
                setPage('overview');
              }}
            />
          )}

          {page === 'overview' && activeRepo && (
            <OverviewPage
              repository={activeRepo}
              files={files}
              findings={findings}
              onOpenFile={openFile}
              onJumpToImpact={(fp) => jumpToImpact(fp)}
            />
          )}

          {page === 'impact' && activeRepo && (
            <ImpactPage
              repoId={activeRepo.id}
              files={files}
              initialTargetFile={impactTarget.file}
              initialTargetSymbol={impactTarget.symbol}
              onOpenFile={openFile}
            />
          )}

          {page === 'graph' && activeRepo && (
            <GraphPage
              nodes={graphNodes}
              edges={graphEdges}
              cycles={cycles}
              onOpenFile={openFile}
              onJumpToImpact={(fp) => jumpToImpact(fp)}
            />
          )}

          {page === 'qa' && activeRepo && (
            <QaPage
              repository={activeRepo}
              llmConfigured={llmConfigured}
              llmModel={llmModel}
              onOpenFile={openFile}
            />
          )}

          {page === 'findings' && activeRepo && (
            <FindingsPage
              repository={activeRepo}
              findings={findings}
              onOpenFile={openFile}
            />
          )}

          {page === 'docs' && activeRepo && (
            <DocsPage repoId={activeRepo.id} repoName={activeRepo.name} />
          )}
        </main>
      </div>

      {activeRepo && (
        <CodeViewerDrawer
          repoId={activeRepo.id}
          filePath={viewerState.filePath}
          highlightStart={viewerState.startLine}
          highlightEnd={viewerState.endLine}
          onClose={() => setViewerState({ filePath: null })}
          onAnalyzeImpact={(fp, sym) => jumpToImpact(fp, sym)}
        />
      )}
    </div>
  );
}

export default App;
