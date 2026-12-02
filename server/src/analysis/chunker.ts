import type { ParsedSymbol } from '../types.js';

export interface CodeChunkRecord {
  filePath: string;
  symbolName: string | null;
  startLine: number;
  endLine: number;
  content: string;
  tokens: Record<string, number>;
}

export function tokenizeText(text: string): string[] {
  // Split camelCase, snake_case, and words
  const expanded = text.replace(/([a-z])([A-Z])/g, '$1 $2');
  return expanded
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2 && t.length <= 64);
}

export function computeTermFreq(text: string): Record<string, number> {
  const tf: Record<string, number> = {};
  for (const tok of tokenizeText(text)) {
    tf[tok] = (tf[tok] || 0) + 1;
  }
  return tf;
}

export function buildFileChunks(
  filePath: string,
  content: string,
  symbols: ParsedSymbol[]
): CodeChunkRecord[] {
  const lines = content.split(/\r?\n/);
  const chunks: CodeChunkRecord[] = [];
  const coveredLines = new Set<number>();

  // 1. Symbol-aligned chunks for functions/classes
  for (const sym of symbols) {
    if (sym.kind === 'method') continue; // covered by class or separate if large
    const start = Math.max(1, sym.startLine);
    const end = Math.min(lines.length, sym.endLine);
    const slice = lines.slice(start - 1, Math.min(end, start + 119));
    if (slice.length === 0) continue;

    for (let l = start; l <= end; l++) coveredLines.add(l);
    const chunkText = slice.join('\n');
    chunks.push({
      filePath,
      symbolName: sym.qualifiedName,
      startLine: start,
      endLine: start + slice.length - 1,
      content: chunkText,
      tokens: computeTermFreq(`${filePath} ${sym.qualifiedName} ${sym.signature} ${chunkText}`),
    });
  }

  // 2. Fallback / module-level chunks for remaining code or non-symbol files
  if (chunks.length === 0 || coveredLines.size < lines.length * 0.5) {
    const windowSize = 60;
    const step = 45;
    for (let i = 0; i < lines.length; i += step) {
      const slice = lines.slice(i, i + windowSize);
      if (slice.length === 0) break;
      const startLine = i + 1;
      const endLine = i + slice.length;
      const chunkText = slice.join('\n');
      if (chunkText.trim().length > 0) {
        chunks.push({
          filePath,
          symbolName: null,
          startLine,
          endLine,
          content: chunkText,
          tokens: computeTermFreq(`${filePath} ${chunkText}`),
        });
      }
      if (i + windowSize >= lines.length) break;
    }
  }

  return chunks;
}
