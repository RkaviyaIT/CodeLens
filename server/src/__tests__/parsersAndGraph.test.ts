import { describe, expect, it } from 'vitest';
import { resolveRepositoryEdges } from '../analysis/dependencyResolver.js';
import { detectStronglyConnectedComponents } from '../analysis/graphAnalyzer.js';
import { parseSourceFile } from '../analysis/parsers/index.js';
import type { FileParseResult } from '../types.js';

describe('Multi-language AST Parsers & Graph Analysis', () => {
  it('parses TypeScript/JS symbols, complexity, calls, and unused imports', async () => {
    const code = `
import { usedFn, unusedFn } from './helper';
const { cfg } = require('./config');

/** Calculates risk score */
export function evaluateRisk(score: number, flag: boolean): string {
  if (score > 80 && flag) {
    return usedFn('high');
  } else if (score > 40) {
    return 'medium';
  }
  return cfg ? 'low' : 'none';
}
`;
    const parsed = await parseSourceFile('src/risk.ts', code, 'typescript');
    expect(parsed.parseMethod).toBe('typescript-ast');
    expect(parsed.imports).toHaveLength(2);
    expect(parsed.unusedImports.map((u) => u.symbolName)).toEqual(['unusedFn']);
    const fn = parsed.symbols.find((s) => s.name === 'evaluateRisk');
    expect(fn).toBeDefined();
    expect(fn!.isExported).toBe(true);
    expect(fn!.complexity).toBe(5); // 1 base + if + && + else-if + ternary
    expect(fn!.calls).toContain('usedFn');
    expect(fn!.docstring).toContain('Calculates risk score');
  });

  it('parses Python via Tree-sitter WASM with imports, classes, docstrings, and unused imports', async () => {
    const pyCode = `
import json
from utils.tax import compute_vat

class InvoiceEngine:
    """Handles invoice pricing."""
    def total(self, amount, vip):
        if amount <= 0:
            return 0
        if vip and amount > 100:
            return compute_vat(amount * 0.8)
        return compute_vat(amount)
`;
    const parsed = await parseSourceFile('billing/engine.py', pyCode, 'python');
    expect(parsed.parseMethod).toBe('tree-sitter-wasm');
    expect(parsed.unusedImports.map((u) => u.symbolName)).toEqual(['json']);
    const cls = parsed.symbols.find((s) => s.name === 'InvoiceEngine');
    const method = parsed.symbols.find((s) => s.qualifiedName === 'InvoiceEngine.total');
    expect(cls).toBeDefined();
    expect(method).toBeDefined();
    expect(method!.complexity).toBe(4);
    expect(method!.calls).toContain('compute_vat');
  });

  it('resolves cross-file edges and detects circular dependencies via Tarjan SCC', async () => {
    const files = new Map<string, string>([
      ['src/a.ts', `import { b } from './b'; export function a() { return b(); }`],
      ['src/b.ts', `import { a } from './a'; export function b() { return a(); }`],
      ['src/c.ts', `import { a } from './a'; export function c() { return a(); }`],
    ]);
    const parsedMap = new Map<string, FileParseResult>();
    for (const [fp, content] of files.entries()) {
      parsedMap.set(fp, await parseSourceFile(fp, content, 'typescript'));
    }
    const edges = resolveRepositoryEdges(parsedMap, files);
    const adj = new Map<string, Set<string>>();
    for (const fp of files.keys()) adj.set(fp, new Set());
    for (const e of edges) {
      if (!e.isExternal) adj.get(e.sourcePath)?.add(e.targetPath);
    }
    const sccs = detectStronglyConnectedComponents(Array.from(files.keys()), adj);
    expect(sccs).toHaveLength(1);
    expect(new Set(sccs[0])).toEqual(new Set(['src/a.ts', 'src/b.ts']));
  });
});
