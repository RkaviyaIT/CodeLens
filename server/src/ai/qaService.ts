import { tokenizeText } from '../analysis/chunker.js';
import { getDb } from '../db/database.js';
import type { DetectedStack, RepoMetrics, SourceCitation } from '../types.js';
import { callConfiguredLlm } from './llmClient.js';

export interface QaResponse {
  question: string;
  answer: string;
  mode: 'llm-grounded' | 'deterministic-grounded';
  modelUsed: string | null;
  citations: SourceCitation[];
  graphContext: Array<{ source: string; target: string; edgeType: string; line: number }>;
}

interface ChunkRow {
  id: number;
  file_path: string;
  symbol_name: string | null;
  start_line: number;
  end_line: number;
  content: string;
  tokens_json: string;
}

export async function answerRepositoryQuestion(
  repoId: string,
  question: string
): Promise<QaResponse> {
  const db = getDb();
  const repo = db
    .prepare('SELECT id, name, status, detected_stack, metrics_json FROM repositories WHERE id = ?')
    .get(repoId) as
    | {
        id: string;
        name: string;
        status: string;
        detected_stack: string;
        metrics_json: string;
      }
    | undefined;

  if (!repo) throw new Error('Repository not found');
  if (repo.status !== 'ready') throw new Error('Repository is not ready for Q&A');

  const stack = JSON.parse(repo.detected_stack || '{}') as DetectedStack;
  const metrics = JSON.parse(repo.metrics_json || '{}') as RepoMetrics;

  const chunks = db
    .prepare(
      'SELECT id, file_path, symbol_name, start_line, end_line, content, tokens_json FROM code_chunks WHERE repo_id = ?'
    )
    .all(repoId) as unknown as ChunkRow[];

  const files = db
    .prepare('SELECT path, language, loc, complexity, fan_in, fan_out, is_entry_point FROM files WHERE repo_id = ?')
    .all(repoId) as Array<{
      path: string;
      language: string;
      loc: number;
      complexity: number;
      fan_in: number;
      fan_out: number;
      is_entry_point: number;
    }>;
  const validFiles = new Set(files.map((f) => f.path));

  const edges = db
    .prepare(
      `SELECT source_path, target_path, edge_type, line, target_symbol
       FROM dependency_edges WHERE repo_id = ? AND is_external = 0`
    )
    .all(repoId) as Array<{
      source_path: string;
      target_path: string;
      edge_type: string;
      line: number;
      target_symbol: string | null;
    }>;

  const findings = db
    .prepare(
      `SELECT category, severity, title, description, file_path, start_line, end_line
       FROM findings WHERE repo_id = ? ORDER BY CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END LIMIT 25`
    )
    .all(repoId) as Array<{
      category: string;
      severity: string;
      title: string;
      description: string;
      file_path: string | null;
      start_line: number | null;
      end_line: number | null;
    }>;

  // BM25-inspired scoring over code chunks
  const queryTokens = tokenizeText(question);
  const docFreq = new Map<string, number>();
  const parsedTokens = chunks.map((c) => {
    const tf = JSON.parse(c.tokens_json || '{}') as Record<string, number>;
    for (const tok of Object.keys(tf)) {
      docFreq.set(tok, (docFreq.get(tok) || 0) + 1);
    }
    return tf;
  });

  const N = Math.max(1, chunks.length);
  const scoredChunks = chunks.map((c, idx) => {
    const tf = parsedTokens[idx];
    let score = 0;
    for (const qt of queryTokens) {
      const freq = tf[qt] || 0;
      if (freq > 0) {
        const df = docFreq.get(qt) || 1;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        score += idf * ((freq * 2.2) / (freq + 1.2));
      }
      if (c.file_path.toLowerCase().includes(qt)) score += 1.8;
      if (c.symbol_name && c.symbol_name.toLowerCase().includes(qt)) score += 2.5;
    }
    // Slight boost for entry points on architectural/overview questions
    const qLow = question.toLowerCase();
    if (
      (qLow.includes('architecture') || qLow.includes('overview') || qLow.includes('start') || qLow.includes('entry')) &&
      files.find((f) => f.path === c.file_path)?.is_entry_point
    ) {
      score += 1.5;
    }
    return { chunk: c, score };
  });

  scoredChunks.sort((a, b) => b.score - a.score);
  const topChunks = scoredChunks.filter((s) => s.score > 0).slice(0, 6);
  const selectedChunks =
    topChunks.length > 0 ? topChunks.map((s) => s.chunk) : chunks.slice(0, 4);

  const selectedFiles = new Set(selectedChunks.map((c) => c.file_path));
  const graphContext = edges
    .filter((e) => selectedFiles.has(e.source_path) || selectedFiles.has(e.target_path))
    .slice(0, 15)
    .map((e) => ({
      source: e.source_path,
      target: e.target_path,
      edgeType: e.edge_type,
      line: e.line,
    }));

  const citations: SourceCitation[] = selectedChunks.map((c) => ({
    filePath: c.file_path,
    startLine: c.start_line,
    endLine: c.end_line,
    symbolName: c.symbol_name || undefined,
    snippet: c.content
      .split(/\r?\n/)
      .slice(0, 14)
      .map((line, i) => `${c.start_line + i}: ${line}`)
      .join('\n'),
    reason: c.symbol_name
      ? `Matched symbol ${c.symbol_name} in ${c.file_path}`
      : `Matched code segment in ${c.file_path}`,
  }));

  // Build deterministic grounded answer directly from evidence
  const qLower = question.toLowerCase();
  const buildDeterministicAnswer = (): string => {
    const parts: string[] = [];

    if (qLower.includes('coupl') || qLower.includes('circular') || qLower.includes('cycle') || qLower.includes('risk') || qLower.includes('complex')) {
      const topCoupled = [...files]
        .sort((a, b) => b.fan_in + b.fan_out - (a.fan_in + a.fan_out))
        .slice(0, 4);
      const topComplex = [...files]
        .sort((a, b) => b.complexity - a.complexity)
        .slice(0, 4);
      const cycleFindings = findings.filter((f) => f.category === 'circular_dependency');

      parts.push(
        `Based on static analysis of **${repo.name}** (${metrics.totalFiles} files, Maintainability Index ${metrics.maintainabilityIndex}/100):`
      );
      if (cycleFindings.length > 0) {
        parts.push(
          `**Circular Dependencies (${cycleFindings.length}):**\n` +
            cycleFindings
              .map((f) => `- ${f.description}${f.file_path ? ` [${f.file_path}:${f.start_line || 1}-${f.end_line || 1}]` : ''}`)
              .join('\n')
        );
      } else {
        parts.push(`**Circular Dependencies:** None detected in internal module imports.`);
      }
      parts.push(
        `**Most Coupled Modules:**\n` +
          topCoupled
            .map((f) => `- \`${f.path}\` — fan-in ${f.fan_in}, fan-out ${f.fan_out}, complexity ${f.complexity} [${f.path}:1-${Math.max(1, f.loc)}]`)
            .join('\n')
      );
      parts.push(
        `**Highest Complexity Modules:**\n` +
          topComplex
            .map((f) => `- \`${f.path}\` — cyclomatic complexity ${f.complexity} (${f.loc} LOC) [${f.path}:1-${Math.max(1, f.loc)}]`)
            .join('\n')
      );
    } else if (qLower.includes('dead') || qLower.includes('unused') || qLower.includes('orphan')) {
      const deadFindings = findings.filter((f) =>
        ['unused_import', 'dead_function', 'orphan_file'].includes(f.category)
      );
      parts.push(
        `Detected **${metrics.unusedImportsCount}** unused imports, **${metrics.deadFunctionsCount}** potentially unreachable functions, and **${metrics.orphanFilesCount}** unreferenced modules:`
      );
      if (deadFindings.length > 0) {
        parts.push(
          deadFindings
            .slice(0, 8)
            .map(
              (f) =>
                `- **${f.title}**: ${f.description}${f.file_path ? ` [${f.file_path}:${f.start_line || 1}-${f.end_line || 1}]` : ''}`
            )
            .join('\n')
        );
      } else {
        parts.push('No dead code or unused import issues were flagged in this repository.');
      }
    } else if (qLower.includes('architecture') || qLower.includes('summar') || qLower.includes('overview') || qLower.includes('structure')) {
      parts.push(
        `**${repo.name}** uses **${stack.architecturePattern || 'Modular Architecture'}** (${(stack.languages || []).join(', ') || 'mixed languages'}${(stack.frameworks || []).length ? `; frameworks: ${stack.frameworks.join(', ')}` : ''}).`
      );
      if (stack.entryPoints?.length) {
        parts.push(
          `**Entry Points:** ${stack.entryPoints.map((e) => `\`${e}\` [${e}:1-1]`).join(', ')}.`
        );
      }
      if (graphContext.length > 0) {
        parts.push(
          `**Observed Dependency Flow:**\n` +
            graphContext
              .slice(0, 8)
              .map((e) => `- \`${e.source}\` ${e.edgeType} \`${e.target}\` [${e.source}:${e.line}-${e.line}]`)
              .join('\n')
        );
      }
    } else {
      parts.push(
        `Evidence retrieved from **${selectedChunks.length}** matching code sections in **${repo.name}**:`
      );
      for (const c of selectedChunks.slice(0, 4)) {
        const preview = c.content
          .split(/\r?\n/)
          .filter((l) => l.trim().length > 0)
          .slice(0, 4)
          .join(' | ')
          .slice(0, 220);
        parts.push(
          `- **${c.symbol_name || c.file_path}** [${c.file_path}:${c.start_line}-${c.end_line}]: \`${preview}\``
        );
      }
      if (graphContext.length > 0) {
        parts.push(
          `**Related Module Dependencies:**\n` +
            graphContext
              .slice(0, 5)
              .map((e) => `- \`${e.source}\` → \`${e.target}\` (${e.edgeType} at line ${e.line}) [${e.source}:${e.line}-${e.line}]`)
              .join('\n')
        );
      }
    }

    return parts.join('\n\n');
  };

  let answer = buildDeterministicAnswer();
  let mode: QaResponse['mode'] = 'deterministic-grounded';
  let modelUsed: string | null = null;

  try {
    const contextText = selectedChunks
      .map(
        (c) =>
          `### [${c.file_path}:${c.start_line}-${c.end_line}]${c.symbol_name ? ` (${c.symbol_name})` : ''}\n\`\`\`\n${c.content.slice(0, 1800)}\n\`\`\``
      )
      .join('\n\n');

    const edgeSummary = graphContext
      .map((e) => `- ${e.source} --(${e.edgeType}, line ${e.line})--> ${e.target}`)
      .join('\n');

    const findingSummary = findings
      .slice(0, 8)
      .map((f) => `- [${f.severity}] ${f.title} (${f.file_path || 'repo'}:${f.start_line || 1})`)
      .join('\n');

    const llmRes = await callConfiguredLlm([
      {
        role: 'system',
        content:
          'You are CodeLens, an evidence-grounded legacy code intelligence assistant. Answer the question strictly using ONLY the provided code snippets, dependency edges, and static analysis findings. Every factual claim MUST include an inline citation in the exact format [filePath:startLine-endLine]. If the provided evidence does not cover part of the question, state clearly what is missing rather than guessing.',
      },
      {
        role: 'user',
        content: `Repository: ${repo.name}
Stack: ${JSON.stringify(stack)}
Metrics: ${JSON.stringify(metrics)}

Dependency Edges:
${edgeSummary || 'None'}

Top Findings:
${findingSummary || 'None'}

Retrieved Code Evidence:
${contextText}

Question: ${question}`,
      },
    ]);

    if (llmRes) {
      // Strip any hallucinated [path:lines] citations not in validFiles
      const sanitized = llmRes.text.replace(/\[([^:\]]+):(\d+)(?:-(\d+))?\]/g, (full, fp) => {
        return validFiles.has(fp.trim()) ? full : `(unverified ref: ${fp})`;
      });
      answer = sanitized;
      mode = 'llm-grounded';
      modelUsed = llmRes.model;
    }
  } catch {
    // Keep deterministic grounded answer on LLM error
    mode = 'deterministic-grounded';
    modelUsed = null;
  }

  db.prepare(
    `INSERT INTO qa_history (repo_id, question, answer, mode, citations_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(repoId, question, answer, mode, JSON.stringify(citations), new Date().toISOString());

  return {
    question,
    answer,
    mode,
    modelUsed,
    citations,
    graphContext,
  };
}
