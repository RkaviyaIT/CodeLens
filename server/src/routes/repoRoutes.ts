import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import { isLlmConfigured } from '../ai/llmClient.js';
import { answerRepositoryQuestion } from '../ai/qaService.js';
import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { exportImpactMarkdown, generateRepositoryDocs } from '../docs/docGenerator.js';
import { analyzeChangeImpact } from '../impact/impactAnalyzer.js';
import {
  ingestGitRepo,
  ingestLocalDirectory,
  ingestZipBuffer,
} from '../ingestion/ingestService.js';
import {
  createInitialStages,
  runRepositoryAnalysisPipeline,
  updateJobStage,
} from '../jobs/pipeline.js';
import { assertPathInsideRoot } from '../security/validators.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxUploadBytes,
    files: 1,
  },
});

const heavyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please wait a moment.' },
});

function resolveSamplesRoot(): string {
  const candidates = [
    path.resolve(process.cwd(), '../samples'),
    path.resolve(process.cwd(), 'samples'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

const AVAILABLE_SAMPLES = [
  {
    id: 'legacy-orders-js',
    name: 'Legacy Orders Service (Node.js / Express)',
    description:
      'Multi-module Express order/payment backend with circular auth cycle, complex payment rules, unused imports, orphan module, and unit tests.',
    languages: ['JavaScript'],
  },
  {
    id: 'legacy-billing-py',
    name: 'Legacy Billing Engine (Python)',
    description:
      'Python invoice & ledger system with Tree-sitter AST parsing, circular model-service dependency, tier discount complexity, and pytest-style tests.',
    languages: ['Python'],
  },
];

function createRepoAndJobRecord(
  name: string,
  sourceType: 'zip' | 'git' | 'sample',
  sourceRef: string
): { repoId: string; jobId: string; workspacePath: string } {
  const db = getDb();
  const repoId = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  const workspacePath = path.join(config.dataDir, 'repos', repoId, 'workspace');
  const now = new Date().toISOString();
  const stages = createInitialStages();
  stages[0].status = 'running';

  db.prepare(
    `INSERT INTO repositories (id, name, source_type, source_ref, workspace_path, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`
  ).run(repoId, name, sourceType, sourceRef, workspacePath, now, now);

  db.prepare(
    `INSERT INTO analysis_jobs (id, repo_id, status, current_stage, progress_pct, stages_json, started_at)
     VALUES (?, ?, 'running', 'ingest', 10, ?, ?)`
  ).run(jobId, repoId, JSON.stringify(stages), now);

  return { repoId, jobId, workspacePath };
}

export function createApiRouter(): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      llmConfigured: isLlmConfigured(),
      llmModel: isLlmConfigured() ? config.llmModel : null,
      samples: AVAILABLE_SAMPLES,
    });
  });

  router.get('/repos', (_req, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, name, source_type, source_ref, status, detected_stack, metrics_json, error_message, created_at, updated_at
         FROM repositories ORDER BY created_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      repositories: rows.map((r) => ({
        id: r.id,
        name: r.name,
        sourceType: r.source_type,
        sourceRef: r.source_ref,
        status: r.status,
        detectedStack: JSON.parse(String(r.detected_stack || '{}')),
        metrics: JSON.parse(String(r.metrics_json || '{}')),
        errorMessage: r.error_message,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  });

  router.get('/repos/:id', (req, res) => {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, name, source_type, source_ref, status, detected_stack, metrics_json, error_message, created_at, updated_at
         FROM repositories WHERE id = ?`
      )
      .get(req.params.id) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Repository not found' });
      return;
    }

    const latestJob = db
      .prepare(
        `SELECT id, status, current_stage, progress_pct, stages_json, error_message, started_at, completed_at
         FROM analysis_jobs WHERE repo_id = ? ORDER BY started_at DESC LIMIT 1`
      )
      .get(req.params.id) as Record<string, unknown> | undefined;

    res.json({
      repository: {
        id: row.id,
        name: row.name,
        sourceType: row.source_type,
        sourceRef: row.source_ref,
        status: row.status,
        detectedStack: JSON.parse(String(row.detected_stack || '{}')),
        metrics: JSON.parse(String(row.metrics_json || '{}')),
        errorMessage: row.error_message,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
      latestJob: latestJob
        ? {
            id: latestJob.id,
            status: latestJob.status,
            currentStage: latestJob.current_stage,
            progressPct: latestJob.progress_pct,
            stages: JSON.parse(String(latestJob.stages_json || '[]')),
            errorMessage: latestJob.error_message,
            startedAt: latestJob.started_at,
            completedAt: latestJob.completed_at,
          }
        : null,
    });
  });

  router.delete('/repos/:id', (req, res) => {
    const db = getDb();
    const row = db
      .prepare('SELECT id, workspace_path FROM repositories WHERE id = ?')
      .get(req.params.id) as { id: string; workspace_path: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Repository not found' });
      return;
    }

    db.prepare('DELETE FROM repositories WHERE id = ?').run(req.params.id);
    const repoDir = path.dirname(row.workspace_path);
    if (fs.existsSync(repoDir)) {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
    res.json({ deleted: true, id: req.params.id });
  });

  router.post('/repos/ingest/zip', heavyLimiter, upload.single('archive'), async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Missing ZIP file in form field "archive"' });
      return;
    }
    const rawName =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : req.file.originalname.replace(/\.zip$/i, '') || 'uploaded-repo';

    const { repoId, jobId } = createRepoAndJobRecord(rawName, 'zip', req.file.originalname);

    try {
      const t0 = Date.now();
      const ing = await ingestZipBuffer(repoId, req.file.buffer);
      updateJobStage(
        jobId,
        'ingest',
        'done',
        20,
        `Extracted ${ing.fileCount} source files (${ing.skippedCount} skipped)`,
        Date.now() - t0
      );

      // Run analysis asynchronously
      void runRepositoryAnalysisPipeline(repoId, jobId, ing.workspacePath).catch(() => {
        // Error already persisted in DB by pipeline
      });

      res.status(202).json({ repoId, jobId, status: 'processing' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const db = getDb();
      db.prepare(`UPDATE repositories SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`).run(
        msg,
        new Date().toISOString(),
        repoId
      );
      db.prepare(`UPDATE analysis_jobs SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?`).run(
        msg,
        new Date().toISOString(),
        jobId
      );
      res.status(400).json({ error: msg, repoId, jobId });
    }
  });

  router.post('/repos/ingest/git', heavyLimiter, async (req, res) => {
    const schema = z.object({
      url: z.string().min(8).max(500),
      name: z.string().min(1).max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Git URL payload', details: parsed.error.flatten() });
      return;
    }

    const initialName = parsed.data.name || parsed.data.url.split('/').slice(-2).join('/').replace(/\.git$/i, '') || 'git-repo';
    const { repoId, jobId } = createRepoAndJobRecord(initialName, 'git', parsed.data.url);

    try {
      const t0 = Date.now();
      const ing = await ingestGitRepo(repoId, parsed.data.url);
      if (ing.repoName && !parsed.data.name) {
        getDb().prepare('UPDATE repositories SET name = ? WHERE id = ?').run(ing.repoName, repoId);
      }
      updateJobStage(
        jobId,
        'ingest',
        'done',
        20,
        `Cloned ${ing.fileCount} source files`,
        Date.now() - t0
      );

      void runRepositoryAnalysisPipeline(repoId, jobId, ing.workspacePath).catch(() => {});
      res.status(202).json({ repoId, jobId, status: 'processing' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const db = getDb();
      db.prepare(`UPDATE repositories SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`).run(
        msg,
        new Date().toISOString(),
        repoId
      );
      db.prepare(`UPDATE analysis_jobs SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?`).run(
        msg,
        new Date().toISOString(),
        jobId
      );
      res.status(400).json({ error: msg, repoId, jobId });
    }
  });

  router.post('/repos/ingest/sample', heavyLimiter, async (req, res) => {
    const schema = z.object({
      sampleId: z.enum(['legacy-orders-js', 'legacy-billing-py']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid sampleId' });
      return;
    }

    const sampleMeta = AVAILABLE_SAMPLES.find((s) => s.id === parsed.data.sampleId)!;
    const sampleDir = path.join(resolveSamplesRoot(), parsed.data.sampleId);
    const { repoId, jobId } = createRepoAndJobRecord(
      sampleMeta.id,
      'sample',
      `sample://${sampleMeta.id}`
    );

    try {
      const t0 = Date.now();
      const ing = await ingestLocalDirectory(repoId, sampleDir);
      updateJobStage(
        jobId,
        'ingest',
        'done',
        20,
        `Loaded ${ing.fileCount} sample files`,
        Date.now() - t0
      );

      await runRepositoryAnalysisPipeline(repoId, jobId, ing.workspacePath);
      res.status(201).json({ repoId, jobId, status: 'ready' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg, repoId, jobId });
    }
  });

  router.get('/jobs/:jobId', (req, res) => {
    const db = getDb();
    const job = db
      .prepare(
        `SELECT id, repo_id, status, current_stage, progress_pct, stages_json, error_message, started_at, completed_at
         FROM analysis_jobs WHERE id = ?`
      )
      .get(req.params.jobId) as Record<string, unknown> | undefined;

    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    res.json({
      id: job.id,
      repoId: job.repo_id,
      status: job.status,
      currentStage: job.current_stage,
      progressPct: job.progress_pct,
      stages: JSON.parse(String(job.stages_json || '[]')),
      errorMessage: job.error_message,
      startedAt: job.started_at,
      completedAt: job.completed_at,
    });
  });

  router.get('/repos/:id/files', (req, res) => {
    const db = getDb();
    const files = db
      .prepare(
        `SELECT id, path, language, size_bytes, loc, complexity, fan_in, fan_out, instability, is_entry_point, is_test
         FROM files WHERE repo_id = ? ORDER BY path`
      )
      .all(req.params.id);

    res.json({ files });
  });

  router.get('/repos/:id/file', (req, res) => {
    const filePath = typeof req.query.path === 'string' ? req.query.path : '';
    if (!filePath) {
      res.status(400).json({ error: 'Query parameter "path" is required' });
      return;
    }

    const db = getDb();
    const repo = db
      .prepare('SELECT workspace_path FROM repositories WHERE id = ?')
      .get(req.params.id) as { workspace_path: string } | undefined;
    if (!repo) {
      res.status(404).json({ error: 'Repository not found' });
      return;
    }

    const fileRow = db
      .prepare(
        `SELECT id, path, language, loc, complexity, fan_in, fan_out, instability, is_entry_point, is_test
         FROM files WHERE repo_id = ? AND path = ?`
      )
      .get(req.params.id, filePath);

    if (!fileRow) {
      res.status(404).json({ error: 'File not found in indexed repository' });
      return;
    }

    try {
      const absPath = assertPathInsideRoot(repo.workspace_path, filePath);
      const content = fs.readFileSync(absPath, 'utf8');
      const symbols = db
        .prepare(
          `SELECT id, name, qualified_name, kind, signature, docstring, start_line, end_line, complexity, is_exported
           FROM symbols WHERE repo_id = ? AND file_path = ? ORDER BY start_line`
        )
        .all(req.params.id, filePath);
      res.json({ file: fileRow, content, symbols });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Access denied' });
    }
  });

  router.get('/repos/:id/symbols', (req, res) => {
    const db = getDb();
    const fileFilter = typeof req.query.file === 'string' ? req.query.file : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    let rows = db
      .prepare(
        `SELECT id, file_path, name, qualified_name, kind, signature, docstring, start_line, end_line, complexity, is_exported
         FROM symbols WHERE repo_id = ? ${fileFilter ? 'AND file_path = ?' : ''} ORDER BY file_path, start_line`
      )
      .all(...(fileFilter ? [req.params.id, fileFilter] : [req.params.id])) as Array<
      Record<string, unknown>
    >;

    if (q) {
      rows = rows.filter(
        (r) =>
          String(r.name).toLowerCase().includes(q) ||
          String(r.qualified_name).toLowerCase().includes(q) ||
          String(r.file_path).toLowerCase().includes(q)
      );
    }

    res.json({ symbols: rows });
  });

  router.get('/repos/:id/graph', (req, res) => {
    const db = getDb();
    const files = db
      .prepare(
        `SELECT id, path, language, loc, complexity, fan_in, fan_out, instability, is_entry_point, is_test
         FROM files WHERE repo_id = ?`
      )
      .all(req.params.id) as Array<{
        id: number;
        path: string;
        language: string;
        loc: number;
        complexity: number;
        fan_in: number;
        fan_out: number;
        instability: number;
        is_entry_point: number;
        is_test: number;
      }>;

    const edges = db
      .prepare(
        `SELECT id, source_path, target_path, source_symbol, target_symbol, edge_type, line, is_external
         FROM dependency_edges WHERE repo_id = ? AND is_external = 0`
      )
      .all(req.params.id) as Array<{
        id: number;
        source_path: string;
        target_path: string;
        source_symbol: string | null;
        target_symbol: string | null;
        edge_type: string;
        line: number;
      }>;

    const cycleFindings = db
      .prepare(
        `SELECT evidence_json FROM findings WHERE repo_id = ? AND category = 'circular_dependency'`
      )
      .all(req.params.id) as Array<{ evidence_json: string }>;

    const cycles: string[][] = [];
    const filesInCycle = new Set<string>();
    for (const cf of cycleFindings) {
      try {
        const ev = JSON.parse(cf.evidence_json) as { cycle?: string[] };
        if (ev.cycle && ev.cycle.length > 0) {
          cycles.push(ev.cycle);
          ev.cycle.forEach((p) => filesInCycle.add(p));
        }
      } catch {
        // ignore
      }
    }

    const nodes = files.map((f) => ({
      id: f.path,
      label: f.path.split('/').pop() || f.path,
      fullPath: f.path,
      directory: f.path.includes('/') ? f.path.split('/').slice(0, -1).join('/') : '.',
      language: f.language,
      loc: f.loc,
      complexity: f.complexity,
      fanIn: f.fan_in,
      fanOut: f.fan_out,
      instability: f.instability,
      isEntryPoint: f.is_entry_point === 1,
      isTest: f.is_test === 1,
      inCycle: filesInCycle.has(f.path),
    }));

    res.json({ nodes, edges, cycles });
  });

  router.get('/repos/:id/findings', (req, res) => {
    const db = getDb();
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const severity = typeof req.query.severity === 'string' ? req.query.severity : '';

    let rows = db
      .prepare(
        `SELECT id, category, severity, confidence, title, description, file_path, start_line, end_line, evidence_json, recommendation
         FROM findings WHERE repo_id = ?
         ORDER BY CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 WHEN 'low' THEN 4 ELSE 5 END, id`
      )
      .all(req.params.id) as Array<Record<string, unknown>>;

    if (category) rows = rows.filter((r) => r.category === category);
    if (severity) rows = rows.filter((r) => r.severity === severity);

    res.json({
      findings: rows.map((r) => ({
        id: r.id,
        category: r.category,
        severity: r.severity,
        confidence: r.confidence,
        title: r.title,
        description: r.description,
        filePath: r.file_path,
        startLine: r.start_line,
        endLine: r.end_line,
        evidence: JSON.parse(String(r.evidence_json || '{}')),
        recommendation: r.recommendation,
      })),
    });
  });

  router.post('/repos/:id/impact', heavyLimiter, async (req, res) => {
    const schema = z.object({
      targetFile: z.string().min(1),
      targetSymbol: z.string().optional(),
      changeKind: z
        .enum([
          'signature_change',
          'behavioral_change',
          'deprecation_or_removal',
          'return_type_change',
          'rename',
        ])
        .optional(),
      maxDepth: z.number().int().min(1).max(8).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid impact request', details: parsed.error.flatten() });
      return;
    }

    try {
      const result = await analyzeChangeImpact({
        repoId: String(req.params.id),
        targetFile: parsed.data.targetFile,
        targetSymbol: parsed.data.targetSymbol || undefined,
        changeKind: parsed.data.changeKind,
        maxDepth: parsed.data.maxDepth,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: msg });
    }
  });

  router.post('/repos/:id/impact/export', async (req, res) => {
    const schema = z.object({
      targetFile: z.string().min(1),
      targetSymbol: z.string().optional(),
      changeKind: z
        .enum([
          'signature_change',
          'behavioral_change',
          'deprecation_or_removal',
          'return_type_change',
          'rename',
        ])
        .optional(),
      maxDepth: z.number().int().min(1).max(8).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid impact export request' });
      return;
    }
    try {
      const impact = await analyzeChangeImpact({
        repoId: String(req.params.id),
        targetFile: parsed.data.targetFile,
        targetSymbol: parsed.data.targetSymbol || undefined,
        changeKind: parsed.data.changeKind,
        maxDepth: parsed.data.maxDepth,
      });
      const md = exportImpactMarkdown(impact);
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="impact-report-${path.basename(parsed.data.targetFile)}.md"`
      );
      res.send(md);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/repos/:id/qa', heavyLimiter, async (req, res) => {
    const schema = z.object({
      question: z.string().min(2).max(1000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Question must be between 2 and 1000 characters' });
      return;
    }
    try {
      const result = await answerRepositoryQuestion(String(req.params.id), parsed.data.question);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/repos/:id/qa/history', (req, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, question, answer, mode, citations_json, created_at
         FROM qa_history WHERE repo_id = ? ORDER BY id DESC LIMIT 30`
      )
      .all(req.params.id) as Array<Record<string, unknown>>;

    res.json({
      history: rows.map((r) => ({
        id: r.id,
        question: r.question,
        answer: r.answer,
        mode: r.mode,
        citations: JSON.parse(String(r.citations_json || '[]')),
        createdAt: r.created_at,
      })),
    });
  });

  router.get('/repos/:id/docs', (req, res) => {
    try {
      const bundle = generateRepositoryDocs(String(req.params.id));
      res.json(bundle);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}
