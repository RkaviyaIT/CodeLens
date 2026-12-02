import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/database.js';
import {
  detectLanguage,
  normalizeRepoRelPath,
  shouldIgnoreRelPath,
} from '../security/validators.js';
import type { FileParseResult, JobStage } from '../types.js';
import { buildFileChunks } from '../analysis/chunker.js';
import { resolveRepositoryEdges } from '../analysis/dependencyResolver.js';
import { analyzeRepositoryGraph } from '../analysis/graphAnalyzer.js';
import { parseSourceFile } from '../analysis/parsers/index.js';

function collectWorkspaceFiles(dir: string, rootDir: string, out: string[] = []): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const rel = normalizeRepoRelPath(path.relative(rootDir, fullPath));
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (!shouldIgnoreRelPath(`${rel}/x`)) {
        collectWorkspaceFiles(fullPath, rootDir, out);
      }
    } else if (!shouldIgnoreRelPath(rel)) {
      out.push(rel);
    }
  }
  return out.sort();
}

export function createInitialStages(): JobStage[] {
  return [
    { name: 'ingest', label: 'Acquiring repository source', status: 'pending' },
    { name: 'scan', label: 'Scanning source files & languages', status: 'pending' },
    { name: 'parse', label: 'Parsing ASTs & extracting symbols', status: 'pending' },
    { name: 'resolve_graph', label: 'Resolving imports & building dependency graph', status: 'pending' },
    { name: 'analyze_metrics', label: 'Computing complexity, cycles & findings', status: 'pending' },
    { name: 'index_chunks', label: 'Indexing code chunks for grounded Q&A', status: 'pending' },
  ];
}

export function updateJobStage(
  jobId: string,
  stageName: string,
  status: JobStage['status'],
  progressPct: number,
  detail?: string,
  durationMs?: number
): void {
  const db = getDb();
  const row = db
    .prepare('SELECT stages_json FROM analysis_jobs WHERE id = ?')
    .get(jobId) as { stages_json: string } | undefined;
  if (!row) return;
  const stages = JSON.parse(row.stages_json) as JobStage[];
  for (const s of stages) {
    if (s.name === stageName) {
      s.status = status;
      if (detail !== undefined) s.detail = detail;
      if (durationMs !== undefined) s.durationMs = durationMs;
    }
  }
  db.prepare(
    `UPDATE analysis_jobs
     SET status = 'running', current_stage = ?, progress_pct = ?, stages_json = ?
     WHERE id = ?`
  ).run(stageName, progressPct, JSON.stringify(stages), jobId);
}

export async function runRepositoryAnalysisPipeline(
  repoId: string,
  jobId: string,
  workspacePath: string
): Promise<void> {
  const db = getDb();

  try {
    db.prepare(`UPDATE repositories SET status = 'processing', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      repoId
    );

    // Stage: scan
    const tScan = Date.now();
    updateJobStage(jobId, 'scan', 'running', 25);
    const relFiles = collectWorkspaceFiles(workspacePath, workspacePath);
    const filesContent = new Map<string, string>();
    for (const rel of relFiles) {
      const abs = path.join(workspacePath, rel);
      filesContent.set(rel, fs.readFileSync(abs, 'utf8'));
    }
    updateJobStage(
      jobId,
      'scan',
      'done',
      35,
      `Scanned ${relFiles.length} files`,
      Date.now() - tScan
    );

    // Stage: parse
    const tParse = Date.now();
    updateJobStage(jobId, 'parse', 'running', 40);
    const parsedFiles = new Map<string, FileParseResult>();
    for (const rel of relFiles) {
      const lang = detectLanguage(rel);
      const content = filesContent.get(rel)!;
      const parsed = await parseSourceFile(rel, content, lang);
      parsedFiles.set(rel, parsed);
    }
    updateJobStage(
      jobId,
      'parse',
      'done',
      60,
      `Parsed ${parsedFiles.size} files`,
      Date.now() - tParse
    );

    // Stage: resolve_graph
    const tGraph = Date.now();
    updateJobStage(jobId, 'resolve_graph', 'running', 65);
    const resolvedEdges = resolveRepositoryEdges(parsedFiles, filesContent);
    updateJobStage(
      jobId,
      'resolve_graph',
      'done',
      78,
      `Resolved ${resolvedEdges.length} dependency edges`,
      Date.now() - tGraph
    );

    // Stage: analyze_metrics
    const tMetrics = Date.now();
    updateJobStage(jobId, 'analyze_metrics', 'running', 82);
    const graphAnalysis = analyzeRepositoryGraph(parsedFiles, filesContent, resolvedEdges);
    updateJobStage(
      jobId,
      'analyze_metrics',
      'done',
      90,
      `${graphAnalysis.cycles.length} cycles, ${graphAnalysis.findings.length} findings`,
      Date.now() - tMetrics
    );

    // Stage: index_chunks + persist all artifacts in SQLite transaction
    const tIndex = Date.now();
    updateJobStage(jobId, 'index_chunks', 'running', 92);

    db.exec('BEGIN');
    try {
      // Clear any prior analysis rows for idempotency
      db.prepare('DELETE FROM files WHERE repo_id = ?').run(repoId);
      db.prepare('DELETE FROM findings WHERE repo_id = ?').run(repoId);

      const insertFile = db.prepare(`
        INSERT INTO files (
          repo_id, path, language, size_bytes, loc, complexity,
          fan_in, fan_out, instability, is_entry_point, is_test, content_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertSymbol = db.prepare(`
        INSERT INTO symbols (
          repo_id, file_id, file_path, name, qualified_name, kind,
          signature, docstring, start_line, end_line, complexity, is_exported, calls_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertEdge = db.prepare(`
        INSERT INTO dependency_edges (
          repo_id, source_file_id, target_file_id, source_path, target_path,
          source_symbol, target_symbol, edge_type, line, is_external
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertFinding = db.prepare(`
        INSERT INTO findings (
          repo_id, category, severity, confidence, title, description,
          file_path, start_line, end_line, evidence_json, recommendation
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertChunk = db.prepare(`
        INSERT INTO code_chunks (
          repo_id, file_id, file_path, symbol_name, start_line, end_line, content, tokens_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const fileIdByPath = new Map<string, number>();

      for (const rel of relFiles) {
        const content = filesContent.get(rel)!;
        const parsed = parsedFiles.get(rel)!;
        const stats = graphAnalysis.fileStats.get(rel)!;
        const hash = crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);

        const res = insertFile.run(
          repoId,
          rel,
          parsed.language,
          Buffer.byteLength(content, 'utf8'),
          parsed.loc,
          parsed.complexity,
          stats.fanIn,
          stats.fanOut,
          stats.instability,
          stats.isEntryPoint ? 1 : 0,
          stats.isTest ? 1 : 0,
          hash
        );
        const fileId = Number(res.lastInsertRowid);
        fileIdByPath.set(rel, fileId);

        for (const sym of parsed.symbols) {
          insertSymbol.run(
            repoId,
            fileId,
            rel,
            sym.name,
            sym.qualifiedName,
            sym.kind,
            sym.signature,
            sym.docstring,
            sym.startLine,
            sym.endLine,
            sym.complexity,
            sym.isExported ? 1 : 0,
            JSON.stringify(sym.calls)
          );
        }

        const chunks = buildFileChunks(rel, content, parsed.symbols);
        for (const ch of chunks) {
          insertChunk.run(
            repoId,
            fileId,
            ch.filePath,
            ch.symbolName,
            ch.startLine,
            ch.endLine,
            ch.content,
            JSON.stringify(ch.tokens)
          );
        }
      }

      for (const edge of resolvedEdges) {
        const srcId = fileIdByPath.get(edge.sourcePath);
        if (!srcId) continue;
        const tgtId = edge.isExternal ? null : fileIdByPath.get(edge.targetPath) ?? null;
        insertEdge.run(
          repoId,
          srcId,
          tgtId,
          edge.sourcePath,
          edge.targetPath,
          edge.sourceSymbol,
          edge.targetSymbol,
          edge.edgeType,
          edge.line,
          edge.isExternal ? 1 : 0
        );
      }

      for (const f of graphAnalysis.findings) {
        insertFinding.run(
          repoId,
          f.category,
          f.severity,
          f.confidence,
          f.title,
          f.description,
          f.filePath,
          f.startLine,
          f.endLine,
          JSON.stringify(f.evidence),
          f.recommendation
        );
      }

      db.prepare(
        `UPDATE repositories
         SET status = 'ready', detected_stack = ?, metrics_json = ?, error_message = NULL, updated_at = ?
         WHERE id = ?`
      ).run(
        JSON.stringify(graphAnalysis.stack),
        JSON.stringify(graphAnalysis.metrics),
        new Date().toISOString(),
        repoId
      );

      db.exec('COMMIT');
    } catch (txErr) {
      db.exec('ROLLBACK');
      throw txErr;
    }

    updateJobStage(
      jobId,
      'index_chunks',
      'done',
      100,
      'Indexed symbols & retrieval chunks',
      Date.now() - tIndex
    );
    db.prepare(
      `UPDATE analysis_jobs SET status = 'completed', progress_pct = 100, completed_at = ? WHERE id = ?`
    ).run(new Date().toISOString(), jobId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.prepare(
      `UPDATE repositories SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`
    ).run(msg, new Date().toISOString(), repoId);
    db.prepare(
      `UPDATE analysis_jobs SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?`
    ).run(msg, new Date().toISOString(), jobId);
    throw err;
  }
}
