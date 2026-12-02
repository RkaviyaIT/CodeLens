import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { getDb, setDbForTesting } from '../db/database.js';
import { analyzeChangeImpact } from '../impact/impactAnalyzer.js';
import { ingestLocalDirectory } from '../ingestion/ingestService.js';
import { createInitialStages, runRepositoryAnalysisPipeline } from '../jobs/pipeline.js';

interface BenchmarkSpec {
  sampleId: string;
  expectedCycleMembers: string[][];
  expectedUnusedImports: Array<{ filePath: string; symbol: string }>;
  expectedOrphanFiles: string[];
  expectedDeadFunctions: Array<{ filePath: string; symbol: string }>;
  impactCase: {
    targetFile: string;
    targetSymbol: string;
    changeKind: 'signature_change';
    expectedDirectDependents: string[];
    expectedTransitiveDependents: string[];
    expectedTestDependents: string[];
  };
}

function scoreSet(predicted: Set<string>, expected: Set<string>) {
  let tp = 0;
  for (const p of predicted) {
    if (expected.has(p)) tp++;
  }
  const precision = predicted.size === 0 ? (expected.size === 0 ? 1 : 0) : tp / predicted.size;
  const recall = expected.size === 0 ? (predicted.size === 0 ? 1 : 0) : tp / expected.size;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    tp,
    predictedCount: predicted.size,
    expectedCount: expected.size,
    precision: Number(precision.toFixed(3)),
    recall: Number(recall.toFixed(3)),
    f1: Number(f1.toFixed(3)),
  };
}

async function main() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const gtPath = path.join(__dirname, 'groundTruth.json');
  const samplesRoot = path.resolve(__dirname, '../../../samples');
  const { benchmarks } = JSON.parse(fs.readFileSync(gtPath, 'utf8')) as {
    benchmarks: BenchmarkSpec[];
  };

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codelens-eval-'));
  config.dataDir = tmpDir;
  const db = getDb(':memory:');
  setDbForTesting(db);

  const report: Array<Record<string, unknown>> = [];

  try {
    for (const bench of benchmarks) {
      const repoId = crypto.randomUUID();
      const jobId = crypto.randomUUID();
      const now = new Date().toISOString();
      const sampleDir = path.join(samplesRoot, bench.sampleId);
      const ing = await ingestLocalDirectory(repoId, sampleDir);

      db.prepare(
        `INSERT INTO repositories (id, name, source_type, source_ref, workspace_path, status, created_at, updated_at)
         VALUES (?, ?, 'sample', ?, ?, 'queued', ?, ?)`
      ).run(repoId, bench.sampleId, `sample://${bench.sampleId}`, ing.workspacePath, now, now);

      db.prepare(
        `INSERT INTO analysis_jobs (id, repo_id, status, current_stage, progress_pct, stages_json, started_at)
         VALUES (?, ?, 'running', 'ingest', 20, ?, ?)`
      ).run(jobId, repoId, JSON.stringify(createInitialStages()), now);

      const t0 = Date.now();
      await runRepositoryAnalysisPipeline(repoId, jobId, ing.workspacePath);
      const analysisMs = Date.now() - t0;

      const findings = db
        .prepare('SELECT category, file_path, evidence_json FROM findings WHERE repo_id = ?')
        .all(repoId) as Array<{ category: string; file_path: string; evidence_json: string }>;

      // 1. Cycle score (unordered pair/set of files in cycles)
      const predCycleKeys = new Set(
        findings
          .filter((f) => f.category === 'circular_dependency')
          .map((f) => {
            const ev = JSON.parse(f.evidence_json) as { cycle: string[] };
            return Array.from(new Set(ev.cycle)).sort().join('|');
          })
      );
      const expCycleKeys = new Set(
        bench.expectedCycleMembers.map((c) => [...c].sort().join('|'))
      );
      const cycleScore = scoreSet(predCycleKeys, expCycleKeys);

      // 2. Unused imports score
      const predUnused = new Set(
        findings
          .filter((f) => f.category === 'unused_import')
          .map((f) => {
            const ev = JSON.parse(f.evidence_json) as { symbolName: string };
            return `${f.file_path}:${ev.symbolName}`;
          })
      );
      const expUnused = new Set(
        bench.expectedUnusedImports.map((u) => `${u.filePath}:${u.symbol}`)
      );
      const unusedScore = scoreSet(predUnused, expUnused);

      // 3. Orphan files score
      const predOrphans = new Set(
        findings.filter((f) => f.category === 'orphan_file').map((f) => f.file_path)
      );
      const expOrphans = new Set(bench.expectedOrphanFiles);
      const orphanScore = scoreSet(predOrphans, expOrphans);

      // 4. Impact blast-radius score
      const impact = await analyzeChangeImpact({
        repoId,
        targetFile: bench.impactCase.targetFile,
        targetSymbol: bench.impactCase.targetSymbol,
        changeKind: bench.impactCase.changeKind,
        maxDepth: 5,
      });

      const predAllImpacted = new Set(impact.impactedNodes.map((n) => n.filePath));
      const expAllImpacted = new Set([
        ...bench.impactCase.expectedDirectDependents,
        ...bench.impactCase.expectedTransitiveDependents,
      ]);
      const impactAllScore = scoreSet(predAllImpacted, expAllImpacted);

      const predDirect = new Set(
        impact.impactedNodes.filter((n) => n.hopDistance === 1).map((n) => n.filePath)
      );
      const impactDirectScore = scoreSet(
        predDirect,
        new Set(bench.impactCase.expectedDirectDependents)
      );

      const predTests = new Set(
        impact.impactedNodes.filter((n) => n.isTest).map((n) => n.filePath)
      );
      const impactTestScore = scoreSet(
        predTests,
        new Set(bench.impactCase.expectedTestDependents)
      );

      const citationCoverage =
        impact.impactedNodes.length > 0
          ? Number(
              (
                impact.impactedNodes.filter((n) => n.citations.length > 0).length /
                impact.impactedNodes.length
              ).toFixed(3)
            )
          : 1;

      report.push({
        sampleId: bench.sampleId,
        analysisMs,
        cycleDetection: cycleScore,
        unusedImports: unusedScore,
        orphanFiles: orphanScore,
        impactDirect: impactDirectScore,
        impactBlastRadius: impactAllScore,
        impactTests: impactTestScore,
        citationCoverage,
      });
    }

    console.log('=== CodeLens Reproducible Evaluation Report ===');
    console.log(JSON.stringify(report, null, 2));

    // Assert minimum evaluation thresholds so CI/eval fails if regressions occur
    for (const r of report) {
      const blast = r.impactBlastRadius as { f1: number };
      const cyc = r.cycleDetection as { f1: number };
      const cit = r.citationCoverage as number;
      if (blast.f1 < 0.9 || cyc.f1 < 0.9 || cit < 1.0) {
        throw new Error(`Evaluation threshold failed for ${String(r.sampleId)}`);
      }
    }
  } finally {
    setDbForTesting(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
