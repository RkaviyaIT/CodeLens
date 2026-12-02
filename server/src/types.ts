export type RepoSourceType = 'zip' | 'git' | 'sample';
export type RepoStatus = 'queued' | 'processing' | 'ready' | 'failed';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface JobStage {
  name: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  durationMs?: number;
  detail?: string;
}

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

export interface ParsedSymbol {
  name: string;
  qualifiedName: string;
  kind: 'function' | 'class' | 'method' | 'interface' | 'type' | 'variable' | 'module';
  signature: string;
  docstring: string;
  startLine: number;
  endLine: number;
  complexity: number;
  isExported: boolean;
  calls: string[];
}

export interface ParsedImport {
  specifier: string;
  importedNames: string[];
  defaultImport?: string;
  namespaceImport?: string;
  isTypeOnly: boolean;
  line: number;
  rawText: string;
}

export interface ParsedHeritage {
  sourceSymbol: string;
  targetName: string;
  kind: 'extends' | 'implements';
  line: number;
}

export interface UnusedImportCandidate {
  specifier: string;
  symbolName: string;
  line: number;
}

export interface FileParseResult {
  language: string;
  loc: number;
  complexity: number;
  symbols: ParsedSymbol[];
  imports: ParsedImport[];
  exports: string[];
  heritage: ParsedHeritage[];
  unusedImports: UnusedImportCandidate[];
  topLevelCalls: string[];
  parseMethod: 'typescript-ast' | 'tree-sitter-wasm' | 'heuristic';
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
