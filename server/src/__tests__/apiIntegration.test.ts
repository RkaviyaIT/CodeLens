import fs from 'node:fs';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { config } from '../config.js';
import { getDb, setDbForTesting } from '../db/database.js';

interface TestResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  body: Record<string, unknown>;
}

async function invokeApp(
  app: express.Express,
  method: string,
  url: string,
  options?: {
    json?: unknown;
    rawBody?: Buffer;
    headers?: Record<string, string>;
  }
): Promise<TestResponse> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1', configurable: true });
    const req = new IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = {
      host: 'localhost',
      ...(options?.headers || {}),
    };

    let bodyBuf = Buffer.alloc(0);
    if (options?.json !== undefined) {
      bodyBuf = Buffer.from(JSON.stringify(options.json), 'utf8');
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(bodyBuf.length);
    } else if (options?.rawBody) {
      bodyBuf = options.rawBody;
      req.headers['content-length'] = String(bodyBuf.length);
    }

    const res = new ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((chunk: unknown, ...args: unknown[]) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      return (origWrite as (...a: unknown[]) => boolean)(chunk, ...args);
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...args: unknown[]) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const ret = (origEnd as (...a: unknown[]) => ServerResponse)(chunk, ...args);
      const text = Buffer.concat(chunks).toString('utf8');
      let parsedBody: Record<string, unknown> = {};
      try {
        parsedBody = JSON.parse(text) as Record<string, unknown>;
      } catch {
        // non-JSON response (e.g. text/markdown)
      }
      resolve({
        status: res.statusCode,
        headers: res.getHeaders() as Record<string, string | string[] | undefined>,
        text,
        body: parsedBody,
      });
      return ret;
    }) as typeof res.end;

    app(req, res, (err?: unknown) => {
      if (err) reject(err);
    });

    if (bodyBuf.length > 0) {
      req.push(bodyBuf);
    }
    req.push(null);
  });
}

describe('CodeLens End-to-End API Integration', () => {
  let tmpDir: string;
  let app: express.Express;
  let jsRepoId: string;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codelens-test-'));
    config.dataDir = tmpDir;
    const db = getDb(':memory:');
    setDbForTesting(db);
    app = createApp();
  });

  afterAll(() => {
    setDbForTesting(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('ingests legacy-orders-js sample and returns graph, cycles, findings, impact, Q&A, and docs', async () => {
    const ingestRes = await invokeApp(app, 'POST', '/api/repos/ingest/sample', {
      json: { sampleId: 'legacy-orders-js' },
    });
    expect(ingestRes.status).toBe(201);
    jsRepoId = String(ingestRes.body.repoId);
    expect(ingestRes.body.status).toBe('ready');

    // Graph & Circular Dependency
    const graphRes = await invokeApp(app, 'GET', `/api/repos/${jsRepoId}/graph`);
    expect(graphRes.status).toBe(200);
    const cycles = graphRes.body.cycles as string[][];
    expect(cycles.length).toBe(1);
    const cycleSet = new Set(cycles[0]);
    expect(cycleSet.has('src/services/authService.js')).toBe(true);
    expect(cycleSet.has('src/models/userModel.js')).toBe(true);

    // Findings
    const findingsRes = await invokeApp(app, 'GET', `/api/repos/${jsRepoId}/findings`);
    expect(findingsRes.status).toBe(200);
    const findings = findingsRes.body.findings as Array<{ category: string }>;
    const categories = new Set(findings.map((f) => f.category));
    expect(categories.has('circular_dependency')).toBe(true);
    expect(categories.has('unused_import')).toBe(true);
    expect(categories.has('orphan_file')).toBe(true);
    expect(categories.has('dead_function')).toBe(true);

    // Explainable Change-Impact Analysis on taxCalculator.js -> calculateTax
    const impactRes = await invokeApp(app, 'POST', `/api/repos/${jsRepoId}/impact`, {
      json: {
        targetFile: 'src/utils/taxCalculator.js',
        targetSymbol: 'calculateTax',
        changeKind: 'signature_change',
        maxDepth: 5,
      },
    });
    expect(impactRes.status).toBe(200);
    const impactedNodes = impactRes.body.impactedNodes as Array<{
      filePath: string;
      hopDistance: number;
      citations: Array<{ snippet: string }>;
    }>;
    const impactedPaths = impactedNodes.map((n) => n.filePath);
    expect(impactedPaths).toContain('src/services/paymentService.js');
    expect(impactedPaths).toContain('src/controllers/orderController.js');
    expect(impactedPaths).toContain('src/services/orderService.js');
    expect(impactedPaths).toContain('src/routes/orderRoutes.js');
    expect(impactedPaths).toContain('src/server.js');
    expect(impactedPaths).toContain('tests/payment.test.js');
    expect((impactRes.body.summary as { impactedTestFiles: number }).impactedTestFiles).toBe(1);

    const paymentNode = impactedNodes.find((n) => n.filePath === 'src/services/paymentService.js')!;
    expect(paymentNode.hopDistance).toBe(1);
    expect(paymentNode.citations.length).toBeGreaterThan(0);
    expect(paymentNode.citations[0].snippet).toContain('calculateTax');

    // Export Markdown impact report
    const exportRes = await invokeApp(app, 'POST', `/api/repos/${jsRepoId}/impact/export`, {
      json: {
        targetFile: 'src/utils/taxCalculator.js',
        targetSymbol: 'calculateTax',
        changeKind: 'signature_change',
      },
    });
    expect(exportRes.status).toBe(200);
    expect(exportRes.text).toContain('# Change-Impact Analysis Report');
    expect(exportRes.text).toContain('src/services/paymentService.js');

    // Evidence-Grounded Q&A
    const qaRes = await invokeApp(app, 'POST', `/api/repos/${jsRepoId}/qa`, {
      json: { question: 'Which modules have circular dependencies?' },
    });
    expect(qaRes.status).toBe(200);
    expect(qaRes.body.mode).toBe('deterministic-grounded');
    expect((qaRes.body.citations as unknown[]).length).toBeGreaterThan(0);
    expect(String(qaRes.body.answer)).toContain('authService.js');

    // Docs generation
    const docsRes = await invokeApp(app, 'GET', `/api/repos/${jsRepoId}/docs`);
    expect(docsRes.status).toBe(200);
    expect(String(docsRes.body.readme)).toContain('legacy-orders-js');
    expect(String(docsRes.body.mermaidDiagram)).toContain('flowchart TD');
    expect(String(docsRes.body.apiReference)).toContain('calculateTax');

    // File viewer traversal check
    const traversalRes = await invokeApp(
      app,
      'GET',
      `/api/repos/${jsRepoId}/file?path=../../package.json`
    );
    expect([403, 404]).toContain(traversalRes.status);
  });

  it('ingests a custom ZIP archive and completes asynchronous analysis', async () => {
    const zip = new AdmZip();
    zip.addFile(
      'demo/src/math.ts',
      Buffer.from('export function add(a: number, b: number) { return a + b; }\n')
    );
    zip.addFile(
      'demo/src/index.ts',
      Buffer.from("import { add } from './math';\nexport const sum = add(2, 3);\n")
    );
    const zipBuf = zip.toBuffer();

    const boundary = '----CodeLensTestBoundary7d9';
    const header = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="archive"; filename="demo.zip"\r\nContent-Type: application/zip\r\n\r\n`,
      'utf8'
    );
    const footer = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const multipartBody = Buffer.concat([header, zipBuf, footer]);

    const uploadRes = await invokeApp(app, 'POST', '/api/repos/ingest/zip', {
      rawBody: multipartBody,
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
    });
    expect(uploadRes.status).toBe(202);
    const repoId = String(uploadRes.body.repoId);
    const jobId = String(uploadRes.body.jobId);

    let status = 'running';
    for (let i = 0; i < 30; i++) {
      const jobRes = await invokeApp(app, 'GET', `/api/jobs/${jobId}`);
      status = String(jobRes.body.status);
      if (status === 'completed' || status === 'failed') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(status).toBe('completed');

    const impactRes = await invokeApp(app, 'POST', `/api/repos/${repoId}/impact`, {
      json: { targetFile: 'src/math.ts', targetSymbol: 'add' },
    });
    expect(impactRes.status).toBe(200);
    const nodes = impactRes.body.impactedNodes as Array<{ filePath: string }>;
    expect(nodes.map((n) => n.filePath)).toEqual(['src/index.ts']);
  });
});
