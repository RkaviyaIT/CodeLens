# CodeLens — AI-Powered Legacy Code Intelligence Platform

CodeLens is an end-to-end repository intelligence platform for analyzing legacy codebases. Its core differentiator is **explainable change-impact analysis** grounded in actual AST-extracted repository dependencies, symbol call sites, and verifiable source line citations.

## Architecture

- **Frontend (`client/`)**: React 18, TypeScript, Vite, Tailwind CSS v4, Lucide icons, and **Cytoscape.js** for interactive dependency and blast-radius graphs.
- **Backend (`server/`)**: Node.js, Express, TypeScript, and built-in **SQLite** (`node:sqlite` with WAL mode and foreign-key constraints).
- **Parsing & Static Analysis (`server/src/analysis/`)**:
  - **TypeScript Compiler AST** (`typescript`) for `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs` (ES modules + CommonJS `require`, re-exports, `tsconfig.json` path aliases, JSDoc, McCabe cyclomatic complexity, call extraction, unused imports).
  - **Tree-sitter WASM** (`web-tree-sitter` + `tree-sitter-wasms`) for Python, Java, Go, Ruby, Rust, C, C++, C#, and PHP.
  - **Graph Analyzer**: Tarjan's Strongly Connected Components (SCC) for circular dependency detection, fan-in/fan-out/instability coupling metrics, maintainability scoring, unused imports, orphan module detection, and dead-function candidate detection.
- **Explainable Change-Impact Engine (`server/src/impact/impactAnalyzer.ts`)**:
  - BFS reverse-dependency & call-graph traversal from a target file or symbol (`signature_change`, `behavioral_change`, `deprecation_or_removal`, `return_type_change`, `rename`).
  - Computes shortest dependency paths, hop distance, transparent risk scores, impacted test files, and exact `[filePath:startLine-endLine]` source snippets.
- **Evidence-Grounded Q&A (`server/src/ai/qaService.ts`)**:
  - Hybrid BM25 + symbol + graph-neighborhood retrieval over indexed `code_chunks` and SQLite dependency/finding tables.
  - Supports any OpenAI-compatible LLM (`LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`) and automatically falls back to deterministic evidence-grounded synthesis when no LLM key is configured, validating citations against indexed files.
- **Documentation & Report Export (`server/src/docs/docGenerator.ts`)**:
  - Generates `README.md`, Architecture Overview with a Mermaid `flowchart TD` dependency diagram, API/Symbol Reference, Developer Onboarding Guide, and downloadable Markdown Change-Impact Reports.

## Security Controls

- **ZIP Ingestion (`server/src/ingestion/ingestService.ts`)**: Zip-slip path traversal rejection (`..`, absolute/drive paths), symlink entry rejection, upload size cap (`MAX_UPLOAD_MB`), uncompressed zip-bomb cap (`MAX_UNCOMPRESSED_MB`), file count limit (`MAX_FILES_PER_REPO`), per-file size limit (`MAX_FILE_BYTES`), and binary/vendor/build filtering.
- **Git Clone (`server/src/security/validators.ts`)**: Allows `https://` / `http://` only (blocks `file://`, `ext::`, `ssh`, embedded credentials), blocks localhost/private IPs and DNS-rebinding SSRF via `dns.lookup`, disables symlinks (`-c core.symlinks=false`), disables `file://` transport (`-c protocol.file.allow=never`), clones with `--depth 1`, and strips `.git` immediately after clone.
- **API Hardening (`server/src/app.ts`, `server/src/routes/repoRoutes.ts`)**: `helmet`, configurable CORS, `express-rate-limit` on ingestion/impact/Q&A endpoints, Zod request validation, and `assertPathInsideRoot` containment checks on `/api/repos/:id/file`.

## Quick Start

### 1. Install dependencies
```bash
npm install
npm --prefix server install
npm --prefix client install
```

### 2. Configure environment (optional)
Copy `.env.example` to `.env` if you want to configure an optional OpenAI-compatible LLM:
```bash
cp .env.example .env
```
If `LLM_API_KEY` is left empty, CodeLens operates in **deterministic-grounded** mode using AST, dependency graph, and BM25 evidence retrieval with zero external API calls.

### 3. Run in development
```bash
npm run dev
```
- Frontend: `http://localhost:5173` (proxies `/api` to `http://localhost:4000`)
- Backend: `http://localhost:4000`

### 4. Build & run in production
```bash
npm run build
NODE_ENV=production npm start
```

## API Endpoints

- `GET /api/health` — Server status, LLM configuration status, and built-in sample repos
- `GET /api/repos` — List indexed repositories
- `GET /api/repos/:id` — Repository metadata and latest job status
- `DELETE /api/repos/:id` — Delete repository records and workspace
- `POST /api/repos/ingest/zip` — Upload `.zip` archive (`archive` field)
- `POST /api/repos/ingest/git` — Clone public Git repository (`{ url, name? }`)
- `POST /api/repos/ingest/sample` — Load sample codebase (`legacy-orders-js` or `legacy-billing-py`)
- `GET /api/jobs/:jobId` — Poll asynchronous ingestion/analysis stage progress
- `GET /api/repos/:id/files` — List indexed files and metrics
- `GET /api/repos/:id/file?path=...` — Read file source & AST symbols safely
- `GET /api/repos/:id/symbols?file=...&q=...` — Query extracted AST symbols
- `GET /api/repos/:id/graph` — Dependency graph nodes, edges, and Tarjan SCC cycles
- `GET /api/repos/:id/findings` — Filterable maintenance and dead-code findings
- `POST /api/repos/:id/impact` — Run explainable change-impact blast-radius analysis
- `POST /api/repos/:id/impact/export` — Download Markdown change-impact report
- `POST /api/repos/:id/qa` — Ask evidence-grounded questions about the codebase
- `GET /api/repos/:id/docs` — Retrieve generated README, Architecture, API Reference, and Onboarding docs

## Automated Tests & Reproducible Evaluation

Run all unit, security, and API integration tests:
```bash
npm test
```

Run the reproducible evaluation benchmark against the ground-truth fixtures (`samples/legacy-orders-js` and `samples/legacy-billing-py` vs `server/src/eval/groundTruth.json`):
```bash
npm run eval
```
