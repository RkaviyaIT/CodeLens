import type { FileParseResult } from '../../types.js';
import { parseWithTreeSitter } from './treeSitterParser.js';
import { parseTypeScriptOrJs } from './tsParser.js';

export async function parseSourceFile(
  relPath: string,
  content: string,
  language: string
): Promise<FileParseResult> {
  if (
    language === 'typescript' ||
    language === 'tsx' ||
    language === 'javascript' ||
    language === 'jsx'
  ) {
    return parseTypeScriptOrJs(relPath, content, language);
  }

  const tsResult = await parseWithTreeSitter(content, language);
  if (tsResult) {
    return tsResult;
  }

  const loc = content.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
  return {
    language,
    loc,
    complexity: 1,
    symbols: [],
    imports: [],
    exports: [],
    heritage: [],
    unusedImports: [],
    topLevelCalls: [],
    parseMethod: 'heuristic',
  };
}
