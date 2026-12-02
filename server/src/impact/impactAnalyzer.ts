import fs from 'node:fs';
import { callConfiguredLlm } from '../ai/llmClient.js';
import { getDb } from '../db/database.js';
import { assertPathInsideRoot } from '../security/validators.js';
import type { ImpactAnalysisResult, ImpactedNode, SourceCitation } from '../types.js';

export interface ImpactRequest {
  repoId: string;
  targetFile: string;
  targetSymbol?: string;
  changeKind?:
    | 'signature_change'
    | 'behavioral_change'
    | 'deprecation_or_removal'
    | 'return_type_change'
    | 'rename';
  maxDepth?: number;
}

interface DbFileRow {
  id: number;
  path: string;
  language: string;
  loc: number;
  complexity: number;
  fan_in: number;
  fan_out: number;
  is_test: number;
}

interface DbEdgeRow {
  source_path: string;
  target_path: string;
  source_symbol: string | null;
  target_symbol: string | null;
  edge_type: string;
  line: number;
  is_external: number;
}

interface DbSymbolRow {
  file_path: string;
  name: string;
  qualified_name: string;
  kind: string;
  start_line: number;
  end_line: number;
  calls_json: string;
}

export function readSourceSnippet(
  workspacePath: string,
  relPath: string,
  line: number,
  radius = 2
): { startLine: number; endLine: number; snippet: string } {
  try {
    const abs = assertPathInsideRoot(workspacePath, relPath);
    if (!fs.existsSync(abs)) {
      return { startLine: line, endLine: line, snippet: '' };
    }
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    const startLine = Math.max(1, line - radius);
    const endLine = Math.min(lines.length, line + radius);
    const snippet = lines
      .slice(startLine - 1, endLine)
      .map((l, idx) => `${startLine + idx}: ${l}`)
      .join('\n');
    return { startLine, endLine, snippet };
  } catch {
    return { startLine: line, endLine: line, snippet: '' };
  }
}

function classifyRisk(score: number): 'critical' | 'high' | 'medium' | 'low' {
  if (score >= 75) return 'critical';
  if (score >= 50) return 'high';
  if (score >= 25) return 'medium';
  return 'low';
}

export async function analyzeChangeImpact(req: ImpactRequest): Promise<ImpactAnalysisResult> {
  const db = getDb();
  const repo = db
    .prepare('SELECT id, name, workspace_path, status FROM repositories WHERE id = ?')
    .get(req.repoId) as
    | { id: string; name: string; workspace_path: string; status: string }
    | undefined;

  if (!repo) throw new Error('Repository not found');
  if (repo.status !== 'ready') throw new Error('Repository analysis is not complete yet');

  const files = db
    .prepare('SELECT id, path, language, loc, complexity, fan_in, fan_out, is_test FROM files WHERE repo_id = ?')
    .all(req.repoId) as unknown as DbFileRow[];
  const fileByPath = new Map(files.map((f) => [f.path, f]));

  const targetRow = fileByPath.get(req.targetFile);
  if (!targetRow) {
    throw new Error(`Target file "${req.targetFile}" not found in repository`);
  }

  const edges = db
    .prepare(
      `SELECT source_path, target_path, source_symbol, target_symbol, edge_type, line, is_external
       FROM dependency_edges WHERE repo_id = ? AND is_external = 0`
    )
    .all(req.repoId) as unknown as DbEdgeRow[];

  const symbols = db
    .prepare(
      `SELECT file_path, name, qualified_name, kind, start_line, end_line, calls_json
       FROM symbols WHERE repo_id = ?`
    )
    .all(req.repoId) as unknown as DbSymbolRow[];

  const cycleFindings = db
    .prepare(
      `SELECT evidence_json FROM findings WHERE repo_id = ? AND category = 'circular_dependency'`
    )
    .all(req.repoId) as Array<{ evidence_json: string }>;

  const filesInCycles = new Set<string>();
  for (const cf of cycleFindings) {
    try {
      const ev = JSON.parse(cf.evidence_json) as { cycle?: string[] };
      ev.cycle?.forEach((p) => filesInCycles.add(p));
    } catch {
      // ignore
    }
  }

  // Group edges by target_path for reverse-dependency traversal (who depends on X?)
  const reverseEdgesByTarget = new Map<string, DbEdgeRow[]>();
  for (const e of edges) {
    if (!fileByPath.has(e.source_path) || !fileByPath.has(e.target_path)) continue;
    const list = reverseEdgesByTarget.get(e.target_path) || [];
    list.push(e);
    reverseEdgesByTarget.set(e.target_path, list);
  }

  const symbolsByFile = new Map<string, DbSymbolRow[]>();
  for (const s of symbols) {
    const list = symbolsByFile.get(s.file_path) || [];
    list.push(s);
    symbolsByFile.set(s.file_path, list);
  }

  const changeKind = req.changeKind || 'behavioral_change';
  const maxDepth = Math.max(1, Math.min(8, req.maxDepth ?? 5));
  const targetShortSymbol = req.targetSymbol?.includes('.')
    ? req.targetSymbol.split('.').pop()
    : req.targetSymbol;

  interface QueueItem {
    filePath: string;
    hop: number;
    pathChain: string[];
    edgeChain: Array<{
      from: string;
      to: string;
      edgeType: string;
      line: number;
      targetSymbol?: string | null;
    }>;
  }

  const visitedHop = new Map<string, number>();
  visitedHop.set(req.targetFile, 0);
  const queue: QueueItem[] = [
    {
      filePath: req.targetFile,
      hop: 0,
      pathChain: [req.targetFile],
      edgeChain: [],
    },
  ];

  const impactedMap = new Map<
    string,
    {
      hop: number;
      pathChain: string[];
      edgeChain: QueueItem['edgeChain'];
      matchingEdges: DbEdgeRow[];
    }
  >();

  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr.hop >= maxDepth) continue;

    const incoming = reverseEdgesByTarget.get(curr.filePath) || [];
    // Group incoming edges by source_path so we choose the highest-signal edge (calls/extends > imports)
    const edgesBySource = new Map<string, DbEdgeRow[]>();
    for (const e of incoming) {
      if (e.source_path === req.targetFile) continue;
      const arr = edgesBySource.get(e.source_path) || [];
      arr.push(e);
      edgesBySource.set(e.source_path, arr);
    }

    for (const [depPath, depEdges] of edgesBySource.entries()) {
      // If hop === 0 and targetSymbol is specified, prefer edges that actually touch targetSymbol or wildcard
      if (curr.hop === 0 && targetShortSymbol) {
        const hasSymbolSpecificEdge = depEdges.some(
          (e) =>
            e.target_symbol === req.targetSymbol ||
            e.target_symbol === targetShortSymbol ||
            e.target_symbol === '*' ||
            e.target_symbol === null
        );
        // Also check if depPath imports multiple names and NONE match targetSymbol
        const onlyUnrelatedNamedImports =
          depEdges.every((e) => e.target_symbol && e.target_symbol !== '*' && e.target_symbol !== targetShortSymbol && e.target_symbol !== req.targetSymbol);
        if (!hasSymbolSpecificEdge && onlyUnrelatedNamedImports && changeKind !== 'behavioral_change') {
          continue;
        }
      }

      const nextHop = curr.hop + 1;
      const bestEdge =
        depEdges.find((e) => e.edge_type === 'calls') ||
        depEdges.find((e) => e.edge_type === 'extends' || e.edge_type === 'implements') ||
        depEdges[0];

      const prevBest = visitedHop.get(depPath);
      if (prevBest === undefined || nextHop < prevBest) {
        visitedHop.set(depPath, nextHop);
        const newPathChain = [depPath, ...curr.pathChain];
        const newEdgeChain = [
          {
            from: depPath,
            to: curr.filePath,
            edgeType: bestEdge.edge_type,
            line: bestEdge.line,
            targetSymbol: bestEdge.target_symbol,
          },
          ...curr.edgeChain,
        ];

        impactedMap.set(depPath, {
          hop: nextHop,
          pathChain: newPathChain,
          edgeChain: newEdgeChain,
          matchingEdges: depEdges,
        });

        queue.push({
          filePath: depPath,
          hop: nextHop,
          pathChain: newPathChain,
          edgeChain: newEdgeChain,
        });
      }
    }
  }

  const impactedNodes: ImpactedNode[] = [];
  const changeMultiplier =
    changeKind === 'deprecation_or_removal' || changeKind === 'signature_change'
      ? 1.15
      : changeKind === 'return_type_change'
        ? 1.1
        : 1.0;

  for (const [depPath, info] of impactedMap.entries()) {
    const fileRow = fileByPath.get(depPath)!;
    const isTest = fileRow.is_test === 1;
    const inCycle = filesInCycles.has(depPath);

    const directSymbolCall = info.matchingEdges.some(
      (e) =>
        e.edge_type === 'calls' &&
        (!targetShortSymbol ||
          e.target_symbol === targetShortSymbol ||
          e.target_symbol === req.targetSymbol)
    );

    // Impact score formula (transparent & deterministic)
    const hopBase = Math.max(12, 62 - (info.hop - 1) * 16);
    const complexityBonus = Math.min(18, Math.round(fileRow.complexity * 0.7));
    const fanInBonus = Math.min(12, fileRow.fan_in * 3);
    const symbolBonus = directSymbolCall ? 12 : 0;
    const cycleBonus = inCycle ? 10 : 0;
    const testAdjustment = isTest ? -15 : 0;

    const rawScore = Math.round(
      (hopBase + complexityBonus + fanInBonus + symbolBonus + cycleBonus + testAdjustment) *
        changeMultiplier
    );
    const impactScore = Math.max(5, Math.min(100, rawScore));
    const riskLevel = classifyRisk(impactScore);

    // Gather affected symbols inside depPath that call/reference the target
    const fileSymbols = symbolsByFile.get(depPath) || [];
    const affectedSymbols = fileSymbols
      .filter((s) => {
        if (info.matchingEdges.some((e) => e.source_symbol === s.qualified_name)) return true;
        if (targetShortSymbol) {
          try {
            const calls = JSON.parse(s.calls_json) as string[];
            return calls.some((c) => c === targetShortSymbol || c.endsWith(`.${targetShortSymbol}`));
          } catch {
            return false;
          }
        }
        return false;
      })
      .map((s) => ({
        name: s.qualified_name,
        kind: s.kind,
        startLine: s.start_line,
        endLine: s.end_line,
      }));

    // Build concrete source citations from the edge lines
    const citations: SourceCitation[] = [];
    const seenLines = new Set<number>();
    for (const e of info.matchingEdges.slice(0, 3)) {
      if (seenLines.has(e.line)) continue;
      seenLines.add(e.line);
      const snip = readSourceSnippet(repo.workspace_path, depPath, e.line, 2);
      citations.push({
        filePath: depPath,
        startLine: snip.startLine,
        endLine: snip.endLine,
        symbolName: e.source_symbol || undefined,
        snippet: snip.snippet,
        reason: `${e.edge_type} ${e.target_path}${e.target_symbol ? ` (${e.target_symbol})` : ''} at line ${e.line}`,
      });
    }

    const firstEdge = info.edgeChain[0];
    const reason =
      info.hop === 1
        ? `Directly ${firstEdge.edgeType} ${firstEdge.to}${firstEdge.targetSymbol ? ` (${firstEdge.targetSymbol})` : ''} at line ${firstEdge.line}.`
        : `Transitively depends on ${req.targetFile} in ${info.hop} hops via ${info.pathChain.join(' → ')}.`;

    impactedNodes.push({
      fileId: fileRow.id,
      filePath: depPath,
      language: fileRow.language,
      hopDistance: info.hop,
      impactScore,
      riskLevel,
      isTest,
      complexity: fileRow.complexity,
      fanIn: fileRow.fan_in,
      inCycle,
      shortestPath: info.pathChain,
      edgeChain: info.edgeChain,
      affectedSymbols,
      citations,
      reason,
    });
  }

  impactedNodes.sort((a, b) => b.impactScore - a.impactScore || a.hopDistance - b.hopDistance);

  const directDependents = impactedNodes.filter((n) => n.hopDistance === 1).length;
  const transitiveDependents = impactedNodes.filter((n) => n.hopDistance > 1).length;
  const impactedTestFiles = impactedNodes.filter((n) => n.isTest).length;
  const criticalRiskCount = impactedNodes.filter((n) => n.riskLevel === 'critical').length;
  const highRiskCount = impactedNodes.filter((n) => n.riskLevel === 'high').length;

  const overallRiskScore =
    impactedNodes.length === 0
      ? Math.min(35, targetRow.complexity * 2)
      : Math.min(
          100,
          Math.round(
            impactedNodes.slice(0, 5).reduce((s, n) => s + n.impactScore, 0) /
              Math.min(5, impactedNodes.length) +
              Math.min(20, impactedNodes.length * 2)
          )
        );
  const overallRiskLevel = classifyRisk(overallRiskScore);

  // Build Cytoscape subgraph
  const graphNodes: ImpactAnalysisResult['graph']['nodes'] = [
    {
      id: req.targetFile,
      label: req.targetFile.split('/').pop() || req.targetFile,
      role: 'target',
      hopDistance: 0,
      riskLevel: overallRiskLevel,
      impactScore: 100,
      complexity: targetRow.complexity,
    },
  ];
  const graphNodeSet = new Set([req.targetFile]);
  const graphEdges: ImpactAnalysisResult['graph']['edges'] = [];
  const edgeIdSet = new Set<string>();

  for (const n of impactedNodes) {
    if (!graphNodeSet.has(n.filePath)) {
      graphNodeSet.add(n.filePath);
      graphNodes.push({
        id: n.filePath,
        label: n.filePath.split('/').pop() || n.filePath,
        role: n.isTest ? 'test' : n.hopDistance === 1 ? 'direct' : 'transitive',
        hopDistance: n.hopDistance,
        riskLevel: n.riskLevel,
        impactScore: n.impactScore,
        complexity: n.complexity,
      });
    }
    for (const e of n.edgeChain) {
      const eid = `${e.from}->${e.to}:${e.edgeType}`;
      if (!edgeIdSet.has(eid)) {
        edgeIdSet.add(eid);
        graphEdges.push({
          id: eid,
          source: e.from,
          target: e.to,
          edgeType: e.edgeType,
          line: e.line,
        });
      }
    }
  }

  // Grounded explanation (LLM if configured, otherwise deterministic)
  const targetRef = req.targetSymbol ? `${req.targetFile} (${req.targetSymbol})` : req.targetFile;
  const deterministicExplanation =
    impactedNodes.length === 0
      ? `No internal reverse-dependency callers or importers were found targeting ${targetRef}. Risk is localized to ${req.targetFile} (complexity ${targetRow.complexity}). Note: verify dynamic imports or external API consumers if this module is a public entry point.`
      : `A ${changeKind.replace(/_/g, ' ')} to ${targetRef} affects ${impactedNodes.length} file(s) (${directDependents} direct, ${transitiveDependents} transitive, ${impactedTestFiles} test file(s)), with overall risk ${overallRiskLevel.toUpperCase()} (${overallRiskScore}/100). ` +
        `Highest-risk dependents: ${impactedNodes
          .slice(0, 4)
          .map(
            (n) =>
              `${n.filePath} (score ${n.impactScore}, hop ${n.hopDistance}, path: ${n.shortestPath.join(' -> ')})`
          )
          .join('; ')}.` +
        (impactedTestFiles > 0
          ? ` Relevant tests to re-run: ${impactedNodes
              .filter((n) => n.isTest)
              .map((n) => n.filePath)
              .join(', ')}.`
          : ' No test files were found in the reverse dependency blast radius — manual regression verification is recommended.');

  let explanation = deterministicExplanation;
  let explanationMode: 'llm-grounded' | 'deterministic-grounded' = 'deterministic-grounded';

  try {
    const evidenceLines = impactedNodes
      .slice(0, 10)
      .map(
        (n) =>
          `- ${n.filePath} [hop=${n.hopDistance}, score=${n.impactScore}, risk=${n.riskLevel}, path=${n.shortestPath.join(' -> ')}]: ${n.citations.map((c) => `[${c.filePath}:${c.startLine}-${c.endLine}] ${c.reason}`).join('; ')}`
      )
      .join('\n');

    const llmRes = await callConfiguredLlm([
      {
        role: 'system',
        content:
          'You are CodeLens Change-Impact Analyst. Summarize the blast radius and verification steps strictly from the provided dependency graph evidence. Cite files as [filePath:startLine-endLine]. Never invent files, symbols, or tests not present in the evidence.',
      },
      {
        role: 'user',
        content: `Target: ${targetRef}\nChange kind: ${changeKind}\nSummary: ${impactedNodes.length} impacted files (${directDependents} direct, ${transitiveDependents} transitive, ${impactedTestFiles} tests), overall risk ${overallRiskLevel} (${overallRiskScore}/100).\nEvidence:\n${evidenceLines || 'No dependents found.'}`,
      },
    ]);
    if (llmRes) {
      explanation = llmRes.text;
      explanationMode = 'llm-grounded';
    }
  } catch {
    // Fallback cleanly to deterministic grounded explanation
    explanation = deterministicExplanation;
    explanationMode = 'deterministic-grounded';
  }

  return {
    repoId: req.repoId,
    targetFile: req.targetFile,
    targetSymbol: req.targetSymbol,
    changeKind,
    maxDepth,
    summary: {
      totalImpactedFiles: impactedNodes.length,
      directDependents,
      transitiveDependents,
      impactedTestFiles,
      criticalRiskCount,
      highRiskCount,
      overallRiskScore,
      overallRiskLevel,
    },
    explanation,
    explanationMode,
    impactedNodes,
    graph: {
      nodes: graphNodes,
      edges: graphEdges,
    },
  };
}
