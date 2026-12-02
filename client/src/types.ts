export interface RepoMetrics {
  totalFiles: number;
  totalLoc: number;
  totalFunctions: number;
  totalClasses: number;
  totalEdges: number;
  circularDepsCount: number;
  unusedImportsCount: number;
  deadFunctionsCount: number;
  orphanFilesCount: number;
  avgComplexity: number;
  maxComplexity: number;
  highComplexityFiles: number;
  maintainabilityIndex: number;
  couplingScore: number;
  languageBreakdown: Record<string, { files: number; loc: number }>;
  testFilesCount: number;
}

export interface DetectedStack {
  languages: string[];
  frameworks: string[];
  packageManagers: string[];
  architecturePattern: string;
  entryPoints: string[];
}

export interface Repository {
  id: string;
  name: string;
  sourceType: 'zip' | 'git' | 'sample';
  sourceRef: string;
  status: 'queued' | 'processing' | 'ready' | 'failed';
  detectedStack: DetectedStack;
  metrics: RepoMetrics;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JobStage {
  name: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  durationMs?: number;
  detail?: string;
}

export interface AnalysisJob {
  id: string;
  repoId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  currentStage: string;
  progressPct: number;
  stages: JobStage[];
  errorMessage?: string | null;
  startedAt: string;
  completedAt?: string | null;
}

export interface IndexedFile {
  id: number;
  path: string;
  language: string;
  size_bytes: number;
  loc: number;
  complexity: number;
  fan_in: number;
  fan_out: number;
  instability: number;
  is_entry_point: number;
  is_test: number;
}

export interface IndexedSymbol {
  id: number;
  file_path: string;
  name: string;
  qualified_name: string;
  kind: string;
  signature: string;
  docstring: string;
  start_line: number;
  end_line: number;
  complexity: number;
  is_exported: number;
}

export interface GraphNode {
  id: string;
  label: string;
  fullPath: string;
  directory: string;
  language: string;
  loc: number;
  complexity: number;
  fanIn: number;
  fanOut: number;
  instability: number;
  isEntryPoint: boolean;
  isTest: boolean;
  inCycle: boolean;
}

export interface GraphEdge {
  id: number;
  source_path: string;
  target_path: string;
  source_symbol: string | null;
  target_symbol: string | null;
  edge_type: string;
  line: number;
}

export interface Finding {
  id: number;
  category:
    | 'circular_dependency'
    | 'high_complexity'
    | 'high_coupling'
    | 'unused_import'
    | 'dead_function'
    | 'orphan_file';
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  confidence: 'high' | 'medium' | 'low';
  title: string;
  description: string;
  filePath: string | null;
  startLine: number | null;
  endLine: number | null;
  evidence: Record<string, unknown>;
  recommendation: string;
}

export interface SourceCitation {
  filePath: string;
  startLine: number;
  endLine: number;
  symbolName?: string;
  snippet: string;
  reason: string;
}

export interface ImpactedNode {
  fileId: number;
  filePath: string;
  language: string;
  hopDistance: number;
  impactScore: number;
  riskLevel: 'critical' | 'high' | 'medium' | 'low';
  isTest: boolean;
  complexity: number;
  fanIn: number;
  inCycle: boolean;
  shortestPath: string[];
  edgeChain: Array<{
    from: string;
    to: string;
    edgeType: string;
    line: number;
    targetSymbol?: string | null;
  }>;
  affectedSymbols: Array<{
    name: string;
    kind: string;
    startLine: number;
    endLine: number;
  }>;
  citations: SourceCitation[];
  reason: string;
}

export interface ImpactAnalysisResult {
  repoId: string;
  targetFile: string;
  targetSymbol?: string;
  changeKind: string;
  maxDepth: number;
  summary: {
    totalImpactedFiles: number;
    directDependents: number;
    transitiveDependents: number;
    impactedTestFiles: number;
    criticalRiskCount: number;
    highRiskCount: number;
    overallRiskScore: number;
    overallRiskLevel: 'critical' | 'high' | 'medium' | 'low';
  };
  explanation: string;
  explanationMode: 'llm-grounded' | 'deterministic-grounded';
  impactedNodes: ImpactedNode[];
  graph: {
    nodes: Array<{
      id: string;
      label: string;
      role: 'target' | 'direct' | 'transitive' | 'test';
      hopDistance: number;
      riskLevel: string;
      impactScore: number;
      complexity: number;
    }>;
    edges: Array<{
      id: string;
      source: string;
      target: string;
      edgeType: string;
      line: number;
    }>;
  };
}

export interface QaResponse {
  question: string;
  answer: string;
  mode: 'llm-grounded' | 'deterministic-grounded';
  modelUsed: string | null;
  citations: SourceCitation[];
  graphContext: Array<{ source: string; target: string; edgeType: string; line: number }>;
}

export interface DocsBundle {
  readme: string;
  architecture: string;
  mermaidDiagram: string;
  apiReference: string;
  onboarding: string;
}

export interface SampleInfo {
  id: 'legacy-orders-js' | 'legacy-billing-py';
  name: string;
  description: string;
  languages: string[];
}
