import { isCodeLanguage, isTestFilePath } from '../security/validators.js';
import type { DetectedStack, FileParseResult, RepoMetrics } from '../types.js';
import type { ResolvedEdge } from './dependencyResolver.js';

export interface ComputedFinding {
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

export interface FileGraphStats {
  fanIn: number;
  fanOut: number;
  instability: number;
  isEntryPoint: boolean;
  isTest: boolean;
  inCycle: boolean;
}

export interface GraphAnalysisOutput {
  fileStats: Map<string, FileGraphStats>;
  cycles: string[][];
  findings: ComputedFinding[];
  metrics: RepoMetrics;
  stack: DetectedStack;
}

/**
 * Tarjan's Strongly Connected Components algorithm on directed internal file dependencies.
 */
export function detectStronglyConnectedComponents(
  nodes: string[],
  adj: Map<string, Set<string>>
): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];

  const strongConnect = (v: string) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    const neighbors = adj.get(v) || new Set<string>();
    for (const w of neighbors) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component: string[] = [];
      while (true) {
        const w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
        if (w === v) break;
      }
      if (component.length > 1) {
        sccs.push(component.reverse());
      } else if (component.length === 1 && adj.get(v)?.has(v)) {
        sccs.push(component);
      }
    }
  };

  for (const node of nodes) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }

  return sccs;
}

function orderCyclePath(scc: string[], adj: Map<string, Set<string>>): string[] {
  if (scc.length <= 1) return [...scc, scc[0]];
  const sccSet = new Set(scc);
  const start = scc[0];
  // BFS to find shortest non-trivial cycle starting and ending at `start`
  const queue: string[][] = [];
  for (const next of adj.get(start) || []) {
    if (sccSet.has(next)) {
      queue.push([start, next]);
    }
  }
  const visited = new Set<string>();
  while (queue.length > 0) {
    const path = queue.shift()!;
    const last = path[path.length - 1];
    if (last === start && path.length > 1) {
      return path;
    }
    if (visited.has(last) || path.length > scc.length + 1) continue;
    visited.add(last);
    for (const next of adj.get(last) || []) {
      if (next === start || (sccSet.has(next) && !path.includes(next))) {
        queue.push([...path, next]);
      }
    }
  }
  return [...scc, scc[0]];
}

export function detectTechStack(
  parsedFiles: Map<string, FileParseResult>,
  filesContent: Map<string, string>,
  entryPoints: string[]
): DetectedStack {
  const langCounts = new Map<string, number>();
  for (const [, p] of parsedFiles.entries()) {
    if (isCodeLanguage(p.language)) {
      langCounts.set(p.language, (langCounts.get(p.language) || 0) + 1);
    }
  }
  const languages = Array.from(langCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([l]) => l);

  const frameworks = new Set<string>();
  const packageManagers = new Set<string>();

  const pkgJsonRaw = filesContent.get('package.json');
  if (pkgJsonRaw) {
    packageManagers.add('npm');
    try {
      const pkg = JSON.parse(pkgJsonRaw) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (allDeps.express) frameworks.add('Express');
      if (allDeps.fastify) frameworks.add('Fastify');
      if (allDeps.koa) frameworks.add('Koa');
      if (allDeps['@nestjs/core']) frameworks.add('NestJS');
      if (allDeps.react) frameworks.add('React');
      if (allDeps.next) frameworks.add('Next.js');
      if (allDeps.vue) frameworks.add('Vue');
      if (allDeps.mongoose || allDeps.sequelize || allDeps.prisma || allDeps.typeorm) {
        frameworks.add('ORM/Database Layer');
      }
    } catch {
      // ignore malformed package.json
    }
  }

  const reqTxt = filesContent.get('requirements.txt') || filesContent.get('pyproject.toml') || '';
  if (reqTxt) {
    packageManagers.add(filesContent.has('pyproject.toml') ? 'pip/pyproject' : 'pip');
    const low = reqTxt.toLowerCase();
    if (low.includes('fastapi')) frameworks.add('FastAPI');
    if (low.includes('flask')) frameworks.add('Flask');
    if (low.includes('django')) frameworks.add('Django');
    if (low.includes('sqlalchemy')) frameworks.add('SQLAlchemy');
  }

  if (filesContent.has('pom.xml')) {
    packageManagers.add('Maven');
    if (filesContent.get('pom.xml')!.includes('spring-boot')) frameworks.add('Spring Boot');
  }
  if (filesContent.has('go.mod')) packageManagers.add('Go Modules');

  // Architecture pattern heuristic from folder names
  const dirs = new Set(
    Array.from(parsedFiles.keys())
      .map((f) => f.toLowerCase().split('/'))
      .flat()
  );
  let architecturePattern = 'Modular Application';
  if (
    (dirs.has('controllers') || dirs.has('routes')) &&
    (dirs.has('services') || dirs.has('models'))
  ) {
    architecturePattern = 'Layered MVC + Service Architecture';
  } else if (dirs.has('domain') && (dirs.has('application') || dirs.has('infrastructure'))) {
    architecturePattern = 'Clean / Hexagonal Architecture';
  } else if (dirs.has('components') && (dirs.has('pages') || dirs.has('hooks'))) {
    architecturePattern = 'Component-Based Frontend Architecture';
  } else if (dirs.has('handlers') || dirs.has('middleware')) {
    architecturePattern = 'Middleware / Handler Pipeline';
  }

  return {
    languages,
    frameworks: Array.from(frameworks),
    packageManagers: Array.from(packageManagers),
    architecturePattern,
    entryPoints,
  };
}

export function analyzeRepositoryGraph(
  parsedFiles: Map<string, FileParseResult>,
  filesContent: Map<string, string>,
  edges: ResolvedEdge[]
): GraphAnalysisOutput {
  const allFilePaths = Array.from(parsedFiles.keys());
  const internalEdges = edges.filter((e) => !e.isExternal && parsedFiles.has(e.targetPath));

  // Build unique directed file adjacency graph
  const adj = new Map<string, Set<string>>();
  const revAdj = new Map<string, Set<string>>();
  for (const fp of allFilePaths) {
    adj.set(fp, new Set());
    revAdj.set(fp, new Set());
  }
  for (const e of internalEdges) {
    adj.get(e.sourcePath)?.add(e.targetPath);
    revAdj.get(e.targetPath)?.add(e.sourcePath);
  }

  // Entry point detection
  const pkgEntryTargets = new Set<string>();
  const pkgRaw = filesContent.get('package.json');
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw) as { main?: string; module?: string };
      if (pkg.main) pkgEntryTargets.add(pkg.main.replace(/^\.\//, ''));
      if (pkg.module) pkgEntryTargets.add(pkg.module.replace(/^\.\//, ''));
    } catch {
      // ignore
    }
  }

  const entryPoints: string[] = [];
  const fileStats = new Map<string, FileGraphStats>();

  const sccs = detectStronglyConnectedComponents(allFilePaths, adj);
  const cycles = sccs.map((scc) => orderCyclePath(scc, adj));
  const filesInCycle = new Set<string>();
  for (const scc of sccs) {
    for (const f of scc) filesInCycle.add(f);
  }

  for (const fp of allFilePaths) {
    const fanOut = adj.get(fp)?.size || 0;
    const fanIn = revAdj.get(fp)?.size || 0;
    const instability = fanIn + fanOut > 0 ? Number((fanOut / (fanIn + fanOut)).toFixed(2)) : 0;
    const isTest = isTestFilePath(fp);
    const base = fp.split('/').pop()?.toLowerCase() || '';
    const content = filesContent.get(fp) || '';
    const isEntry =
      isTest ||
      pkgEntryTargets.has(fp) ||
      /^(index|main|app|server|cli|manage|wsgi|asgi)\.[a-z0-9]+$/.test(base) ||
      /app\.listen\(|createServer\(|if\s+__name__\s*==\s*['"]__main__['"]/.test(content);

    if (isEntry && !isTest && isCodeLanguage(parsedFiles.get(fp)!.language)) {
      entryPoints.push(fp);
    }

    fileStats.set(fp, {
      fanIn,
      fanOut,
      instability,
      isEntryPoint: isEntry,
      isTest,
      inCycle: filesInCycle.has(fp),
    });
  }

  const findings: ComputedFinding[] = [];

  // 1. Circular Dependency Findings
  for (const cycle of cycles) {
    const chain = cycle.join(' → ');
    findings.push({
      category: 'circular_dependency',
      severity: cycle.length >= 4 ? 'critical' : 'high',
      confidence: 'high',
      title: `Circular dependency cycle (${cycle.length - 1} modules)`,
      description: `Detected a cyclic dependency chain: ${chain}. Cyclic imports increase coupling, complicate testing, and can cause undefined exports at module load time.`,
      filePath: cycle[0],
      startLine: 1,
      endLine: 1,
      evidence: { cycle },
      recommendation: `Extract shared types or interfaces into a dedicated lower-level module, or invert one dependency using callbacks/events.`,
    });
  }

  // 2. High Complexity Findings
  for (const [fp, parsed] of parsedFiles.entries()) {
    if (!isCodeLanguage(parsed.language)) continue;
    const stats = fileStats.get(fp)!;
    if (stats.isTest) continue;

    if (parsed.complexity >= 18) {
      findings.push({
        category: 'high_complexity',
        severity: parsed.complexity >= 30 ? 'critical' : 'high',
        confidence: 'high',
        title: `High module cyclomatic complexity (${parsed.complexity}) in ${fp}`,
        description: `${fp} has an aggregate cyclomatic complexity of ${parsed.complexity} across ${parsed.loc} lines of code, indicating dense branching logic that increases regression risk.`,
        filePath: fp,
        startLine: 1,
        endLine: Math.max(1, parsed.loc),
        evidence: { complexity: parsed.complexity, loc: parsed.loc },
        recommendation: `Decompose branching logic into smaller pure helper functions and add unit test coverage for edge cases.`,
      });
    } else {
      for (const sym of parsed.symbols) {
        if ((sym.kind === 'function' || sym.kind === 'method') && sym.complexity >= 10) {
          findings.push({
            category: 'high_complexity',
            severity: sym.complexity >= 18 ? 'high' : 'medium',
            confidence: 'high',
            title: `Complex ${sym.kind} ${sym.qualifiedName} (complexity ${sym.complexity})`,
            description: `${sym.qualifiedName} in ${fp}:${sym.startLine}-${sym.endLine} has cyclomatic complexity ${sym.complexity}.`,
            filePath: fp,
            startLine: sym.startLine,
            endLine: sym.endLine,
            evidence: { symbol: sym.qualifiedName, complexity: sym.complexity },
            recommendation: `Use early returns or extract sub-routines to reduce nesting in ${sym.qualifiedName}.`,
          });
        }
      }
    }
  }

  // 3. High Coupling Findings
  for (const [fp, stats] of fileStats.entries()) {
    const parsed = parsedFiles.get(fp)!;
    if (!isCodeLanguage(parsed.language) || stats.isTest) continue;
    const totalCoupling = stats.fanIn + stats.fanOut;
    if (totalCoupling >= 7 || stats.fanOut >= 5 || stats.fanIn >= 6) {
      findings.push({
        category: 'high_coupling',
        severity: totalCoupling >= 10 ? 'high' : 'medium',
        confidence: 'high',
        title: `High coupling on ${fp} (fan-in ${stats.fanIn}, fan-out ${stats.fanOut})`,
        description: `${fp} has ${stats.fanIn} incoming dependents and ${stats.fanOut} outgoing dependencies (instability=${stats.instability}). Changes here carry elevated ripple risk.`,
        filePath: fp,
        startLine: 1,
        endLine: 1,
        evidence: { fanIn: stats.fanIn, fanOut: stats.fanOut, instability: stats.instability },
        recommendation: `Split responsibilities or introduce stable facade interfaces to bound incoming and outgoing coupling.`,
      });
    }
  }

  // 4. Unused Imports
  let unusedImportsCount = 0;
  for (const [fp, parsed] of parsedFiles.entries()) {
    for (const u of parsed.unusedImports) {
      unusedImportsCount++;
      findings.push({
        category: 'unused_import',
        severity: 'low',
        confidence: 'high',
        title: `Unused import "${u.symbolName}" in ${fp}:${u.line}`,
        description: `Imported symbol "${u.symbolName}" from "${u.specifier}" has no detected references in ${fp}.`,
        filePath: fp,
        startLine: u.line,
        endLine: u.line,
        evidence: { specifier: u.specifier, symbolName: u.symbolName },
        recommendation: `Remove unused import "${u.symbolName}" to eliminate dead dependencies and simplify the module graph.`,
      });
    }
  }

  // 5. Orphan Files (no incoming internal edges, not entry point, not test, not barrel/config)
  let orphanFilesCount = 0;
  for (const [fp, stats] of fileStats.entries()) {
    const parsed = parsedFiles.get(fp)!;
    if (!isCodeLanguage(parsed.language)) continue;
    if (stats.isTest || stats.isEntryPoint) continue;
    if (stats.fanIn === 0) {
      orphanFilesCount++;
      findings.push({
        category: 'orphan_file',
        severity: 'medium',
        confidence: 'medium',
        title: `Unreferenced module ${fp}`,
        description: `No internal static imports or calls target ${fp}, and it was not identified as a standard entry point or test file.`,
        filePath: fp,
        startLine: 1,
        endLine: Math.max(1, parsed.loc),
        evidence: { fanIn: 0, fanOut: stats.fanOut },
        recommendation: `Verify whether ${fp} is loaded dynamically (e.g. plugin/CLI script); if not, archive or remove it.`,
      });
    }
  }

  // 6. Potentially Dead / Unreferenced Functions
  const allCalledNames = new Set<string>();
  const allImportedSymbols = new Set<string>();
  for (const [, parsed] of parsedFiles.entries()) {
    for (const c of parsed.topLevelCalls) {
      allCalledNames.add(c);
      if (c.includes('.')) allCalledNames.add(c.split('.').pop()!);
    }
    for (const s of parsed.symbols) {
      for (const c of s.calls) {
        allCalledNames.add(c);
        if (c.includes('.')) allCalledNames.add(c.split('.').pop()!);
      }
    }
    for (const imp of parsed.imports) {
      for (const nm of imp.importedNames) allImportedSymbols.add(nm);
    }
  }

  let deadFunctionsCount = 0;
  for (const [fp, parsed] of parsedFiles.entries()) {
    const stats = fileStats.get(fp)!;
    if (!isCodeLanguage(parsed.language) || stats.isTest) continue;
    const content = filesContent.get(fp) || '';

    for (const sym of parsed.symbols) {
      if (sym.kind !== 'function' && sym.kind !== 'method') continue;
      if (sym.name === 'constructor' || sym.name.startsWith('__')) continue;
      // Ignore likely HTTP route/CLI/lifecycle handlers if referenced as callback identifier
      const refRegex = new RegExp(`\\b${sym.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
      const rawOccurrences = (content.match(refRegex) || []).length;
      const cjsExportMatches = sym.isExported
        ? (content.match(new RegExp(`(?:module\\.exports[^;\\n]*\\b${sym.name}\\b|exports\\.${sym.name}\\b)`, 'g')) || []).length
        : 0;
      const effectiveOccurrences = Math.max(0, rawOccurrences - cjsExportMatches);
      const calledAnywhere = allCalledNames.has(sym.name) || allCalledNames.has(sym.qualifiedName);
      const importedAnywhere = allImportedSymbols.has(sym.name);

      if (!calledAnywhere && !importedAnywhere && effectiveOccurrences <= 1) {
        if (sym.isExported && stats.isEntryPoint) continue;
        deadFunctionsCount++;
        findings.push({
          category: 'dead_function',
          severity: sym.isExported ? 'low' : 'medium',
          confidence: sym.isExported ? 'low' : 'medium',
          title: `Potentially unreachable ${sym.kind} ${sym.qualifiedName}`,
          description: `${sym.qualifiedName} (${fp}:${sym.startLine}-${sym.endLine}) has no detected call sites across the indexed repository${sym.isExported ? ' (exported symbol; may be part of a public API)' : ''}.`,
          filePath: fp,
          startLine: sym.startLine,
          endLine: sym.endLine,
          evidence: { symbol: sym.qualifiedName, isExported: sym.isExported },
          recommendation: `Confirm no dynamic reflection or external callers invoke ${sym.qualifiedName} before removing it.`,
        });
      }
    }
  }

  // Aggregate repository metrics
  let totalFiles = 0;
  let totalLoc = 0;
  let totalFunctions = 0;
  let totalClasses = 0;
  let sumComplexity = 0;
  let maxComplexity = 0;
  let highComplexityFiles = 0;
  let codeFileCount = 0;
  let testFilesCount = 0;
  let sumCoupling = 0;
  const languageBreakdown: Record<string, { files: number; loc: number }> = {};

  for (const [fp, parsed] of parsedFiles.entries()) {
    totalFiles++;
    totalLoc += parsed.loc;
    const stats = fileStats.get(fp)!;
    if (stats.isTest) testFilesCount++;

    const langBucket = languageBreakdown[parsed.language] || { files: 0, loc: 0 };
    langBucket.files++;
    langBucket.loc += parsed.loc;
    languageBreakdown[parsed.language] = langBucket;

    for (const sym of parsed.symbols) {
      if (sym.kind === 'function' || sym.kind === 'method') totalFunctions++;
      if (sym.kind === 'class') totalClasses++;
    }

    if (isCodeLanguage(parsed.language)) {
      codeFileCount++;
      sumComplexity += parsed.complexity;
      if (parsed.complexity > maxComplexity) maxComplexity = parsed.complexity;
      if (parsed.complexity >= 15) highComplexityFiles++;
      sumCoupling += stats.fanIn + stats.fanOut;
    }
  }

  const avgComplexity = codeFileCount > 0 ? Number((sumComplexity / codeFileCount).toFixed(1)) : 1;
  const avgCoupling = codeFileCount > 0 ? sumCoupling / codeFileCount : 0;
  const couplingScore = Math.max(0, Math.min(100, Math.round(100 - avgCoupling * 8 - cycles.length * 10)));
  const avgLocPerCodeFile = codeFileCount > 0 ? totalLoc / codeFileCount : 0;
  const rawMi =
    100 -
    Math.min(45, avgComplexity * 1.9) -
    Math.min(25, avgLocPerCodeFile * 0.06) -
    Math.min(20, cycles.length * 6) -
    Math.min(10, orphanFilesCount * 1.5);
  const maintainabilityIndex = Math.max(5, Math.min(100, Math.round(rawMi)));

  const stack = detectTechStack(parsedFiles, filesContent, entryPoints);

  return {
    fileStats,
    cycles,
    findings,
    stack,
    metrics: {
      totalFiles,
      totalLoc,
      totalFunctions,
      totalClasses,
      totalEdges: internalEdges.length,
      circularDepsCount: cycles.length,
      unusedImportsCount,
      deadFunctionsCount,
      orphanFilesCount,
      avgComplexity,
      maxComplexity,
      highComplexityFiles,
      maintainabilityIndex,
      couplingScore,
      languageBreakdown,
      testFilesCount,
    },
  };
}
