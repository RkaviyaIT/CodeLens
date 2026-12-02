import type {
  AnalysisJob,
  DocsBundle,
  Finding,
  GraphEdge,
  GraphNode,
  ImpactAnalysisResult,
  IndexedFile,
  IndexedSymbol,
  QaResponse,
  Repository,
  SampleInfo,
} from '../types';

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getHealth: () =>
    apiJson<{
      status: string;
      llmConfigured: boolean;
      llmModel: string | null;
      samples: SampleInfo[];
    }>('/api/health'),

  listRepos: () => apiJson<{ repositories: Repository[] }>('/api/repos'),

  getRepo: (id: string) =>
    apiJson<{ repository: Repository; latestJob: AnalysisJob | null }>(`/api/repos/${id}`),

  deleteRepo: (id: string) =>
    apiJson<{ deleted: boolean }>(`/api/repos/${id}`, { method: 'DELETE' }),

  ingestZip: async (file: File, name?: string) => {
    const form = new FormData();
    form.append('archive', file);
    if (name) form.append('name', name);
    return apiJson<{ repoId: string; jobId: string; status: string }>('/api/repos/ingest/zip', {
      method: 'POST',
      body: form,
    });
  },

  ingestGit: (url: string, name?: string) =>
    apiJson<{ repoId: string; jobId: string; status: string }>('/api/repos/ingest/git', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, name }),
    }),

  ingestSample: (sampleId: 'legacy-orders-js' | 'legacy-billing-py') =>
    apiJson<{ repoId: string; jobId: string; status: string }>('/api/repos/ingest/sample', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sampleId }),
    }),

  getJob: (jobId: string) => apiJson<AnalysisJob>(`/api/jobs/${jobId}`),

  getFiles: (repoId: string) => apiJson<{ files: IndexedFile[] }>(`/api/repos/${repoId}/files`),

  getFileContent: (repoId: string, filePath: string) =>
    apiJson<{ file: IndexedFile; content: string; symbols: IndexedSymbol[] }>(
      `/api/repos/${repoId}/file?path=${encodeURIComponent(filePath)}`
    ),

  getSymbols: (repoId: string, file?: string, q?: string) => {
    const params = new URLSearchParams();
    if (file) params.set('file', file);
    if (q) params.set('q', q);
    return apiJson<{ symbols: IndexedSymbol[] }>(`/api/repos/${repoId}/symbols?${params.toString()}`);
  },

  getGraph: (repoId: string) =>
    apiJson<{ nodes: GraphNode[]; edges: GraphEdge[]; cycles: string[][] }>(
      `/api/repos/${repoId}/graph`
    ),

  getFindings: (repoId: string, category?: string, severity?: string) => {
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (severity) params.set('severity', severity);
    return apiJson<{ findings: Finding[] }>(`/api/repos/${repoId}/findings?${params.toString()}`);
  },

  runImpact: (
    repoId: string,
    payload: {
      targetFile: string;
      targetSymbol?: string;
      changeKind?: string;
      maxDepth?: number;
    }
  ) =>
    apiJson<ImpactAnalysisResult>(`/api/repos/${repoId}/impact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  exportImpactMarkdown: async (
    repoId: string,
    payload: {
      targetFile: string;
      targetSymbol?: string;
      changeKind?: string;
      maxDepth?: number;
    }
  ) => {
    const res = await fetch(`/api/repos/${repoId}/impact/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('Failed to export impact report');
    return res.text();
  },

  askQuestion: (repoId: string, question: string) =>
    apiJson<QaResponse>(`/api/repos/${repoId}/qa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    }),

  getQaHistory: (repoId: string) =>
    apiJson<{
      history: Array<{
        id: number;
        question: string;
        answer: string;
        mode: 'llm-grounded' | 'deterministic-grounded';
        citations: QaResponse['citations'];
        createdAt: string;
      }>;
    }>(`/api/repos/${repoId}/qa/history`),

  getDocs: (repoId: string) => apiJson<DocsBundle>(`/api/repos/${repoId}/docs`),
};
