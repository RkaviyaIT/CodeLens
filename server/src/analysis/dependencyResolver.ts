import path from 'node:path';
import type { FileParseResult } from '../types.js';

const JS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

export interface ResolvedEdge {
  sourcePath: string;
  targetPath: string;
  sourceSymbol: string | null;
  targetSymbol: string | null;
  edgeType: 'imports' | 'calls' | 'extends' | 'implements' | 'reexports';
  line: number;
  isExternal: boolean;
}

function normalizePosix(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

function resolveJsTsSpecifier(
  sourceFile: string,
  specifier: string,
  allFileSet: Set<string>,
  tsconfigPaths: Array<{ prefix: string; target: string }>
): string | null {
  let candidateBase: string | null = null;

  if (specifier.startsWith('.')) {
    const dir = path.posix.dirname(sourceFile);
    candidateBase = normalizePosix(path.posix.join(dir, specifier));
  } else {
    for (const alias of tsconfigPaths) {
      if (specifier.startsWith(alias.prefix)) {
        const rest = specifier.slice(alias.prefix.length);
        candidateBase = normalizePosix(path.posix.join(alias.target, rest));
        break;
      }
    }
  }

  if (!candidateBase) return null;

  if (allFileSet.has(candidateBase)) return candidateBase;

  // Handle TypeScript ESM convention: import './foo.js' -> './foo.ts' / './foo.tsx'
  const ext = path.posix.extname(candidateBase);
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    const stem = candidateBase.slice(0, -ext.length);
    for (const tryExt of JS_EXTS) {
      if (allFileSet.has(`${stem}${tryExt}`)) return `${stem}${tryExt}`;
    }
  }

  for (const tryExt of JS_EXTS) {
    if (allFileSet.has(`${candidateBase}${tryExt}`)) return `${candidateBase}${tryExt}`;
  }

  for (const tryExt of JS_EXTS) {
    const idx = `${candidateBase}/index${tryExt}`;
    if (allFileSet.has(idx)) return idx;
  }

  return null;
}

function resolvePythonSpecifier(
  sourceFile: string,
  specifier: string,
  allFileSet: Set<string>
): string | null {
  if (!specifier) return null;

  // Relative python import: .utils, ..models.user
  if (specifier.startsWith('.')) {
    const match = specifier.match(/^(\.+)(.*)$/);
    if (!match) return null;
    const dots = match[1].length;
    const rest = match[2].replace(/\./g, '/');
    let baseDir = path.posix.dirname(sourceFile);
    for (let i = 1; i < dots; i++) {
      baseDir = path.posix.dirname(baseDir);
    }
    const candidate = rest ? normalizePosix(path.posix.join(baseDir, rest)) : baseDir;
    if (allFileSet.has(`${candidate}.py`)) return `${candidate}.py`;
    if (allFileSet.has(`${candidate}/__init__.py`)) return `${candidate}/__init__.py`;
    return null;
  }

  // Absolute module path e.g. app.services.billing -> app/services/billing.py or src/app/services/billing.py
  const relMod = specifier.replace(/\./g, '/');
  const prefixes = ['', 'src/', 'app/'];
  for (const prefix of prefixes) {
    const p1 = `${prefix}${relMod}.py`;
    if (allFileSet.has(p1)) return p1;
    const p2 = `${prefix}${relMod}/__init__.py`;
    if (allFileSet.has(p2)) return p2;
  }

  // Also check relative to source directory if same package root
  const dir = path.posix.dirname(sourceFile);
  if (dir !== '.') {
    const sibling = `${dir}/${relMod}.py`;
    if (allFileSet.has(sibling)) return sibling;
  }

  return null;
}

function resolveGenericSpecifier(
  specifier: string,
  allFiles: string[]
): string | null {
  const cleaned = specifier.replace(/\./g, '/');
  const match = allFiles.find(
    (f) => f.endsWith(`${cleaned}.java`) || f.endsWith(`${cleaned}.go`) || f.includes(cleaned)
  );
  return match || null;
}

export function extractTsconfigPaths(
  filesContent: Map<string, string>
): Array<{ prefix: string; target: string }> {
  const raw = filesContent.get('tsconfig.json');
  if (!raw) return [];
  try {
    const stripped = raw.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    const parsed = JSON.parse(stripped) as {
      compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
    };
    const baseUrl = parsed.compilerOptions?.baseUrl || '.';
    const paths = parsed.compilerOptions?.paths || {};
    const result: Array<{ prefix: string; target: string }> = [];
    for (const [k, targets] of Object.entries(paths)) {
      if (!targets || targets.length === 0) continue;
      const prefix = k.replace(/\*$/, '');
      const target = normalizePosix(path.posix.join(baseUrl, targets[0].replace(/\*$/, '')));
      result.push({ prefix, target: target === '.' ? '' : target });
    }
    return result;
  } catch {
    return [];
  }
}

export function resolveRepositoryEdges(
  parsedFiles: Map<string, FileParseResult>,
  filesContent: Map<string, string>
): ResolvedEdge[] {
  const allFiles = Array.from(parsedFiles.keys());
  const allFileSet = new Set(allFiles);
  const tsconfigPaths = extractTsconfigPaths(filesContent);
  const edges: ResolvedEdge[] = [];

  // Map symbol name -> file paths that export it (for heritage & fallback resolution)
  const exportedSymbolOwners = new Map<string, string[]>();
  for (const [filePath, parsed] of parsedFiles.entries()) {
    for (const sym of parsed.symbols) {
      if (sym.isExported && (sym.kind === 'class' || sym.kind === 'function' || sym.kind === 'interface')) {
        const list = exportedSymbolOwners.get(sym.name) || [];
        list.push(filePath);
        exportedSymbolOwners.set(sym.name, list);
      }
    }
  }

  for (const [sourcePath, parsed] of parsedFiles.entries()) {
    const importedTargetByLocalOrOrig = new Map<string, { targetPath: string; targetSymbol: string }>();

    for (const imp of parsed.imports) {
      let resolvedTarget: string | null = null;
      if (
        parsed.language === 'typescript' ||
        parsed.language === 'tsx' ||
        parsed.language === 'javascript' ||
        parsed.language === 'jsx'
      ) {
        resolvedTarget = resolveJsTsSpecifier(sourcePath, imp.specifier, allFileSet, tsconfigPaths);
      } else if (parsed.language === 'python') {
        resolvedTarget = resolvePythonSpecifier(sourcePath, imp.specifier, allFileSet);
      } else {
        resolvedTarget = resolveGenericSpecifier(imp.specifier, allFiles);
      }

      if (resolvedTarget && resolvedTarget !== sourcePath) {
        const isReexport = imp.rawText.trimStart().startsWith('export ');
        edges.push({
          sourcePath,
          targetPath: resolvedTarget,
          sourceSymbol: null,
          targetSymbol: imp.importedNames.length === 1 ? imp.importedNames[0] : null,
          edgeType: isReexport ? 'reexports' : 'imports',
          line: imp.line,
          isExternal: false,
        });

        for (const name of imp.importedNames) {
          if (name !== '*' && name !== 'default') {
            importedTargetByLocalOrOrig.set(name, { targetPath: resolvedTarget, targetSymbol: name });
          }
        }
        if (imp.defaultImport) {
          importedTargetByLocalOrOrig.set(imp.defaultImport, {
            targetPath: resolvedTarget,
            targetSymbol: imp.defaultImport,
          });
        }
        if (imp.namespaceImport) {
          importedTargetByLocalOrOrig.set(imp.namespaceImport, {
            targetPath: resolvedTarget,
            targetSymbol: '*',
          });
        }
      } else if (!resolvedTarget) {
        edges.push({
          sourcePath,
          targetPath: imp.specifier,
          sourceSymbol: null,
          targetSymbol: imp.importedNames[0] || null,
          edgeType: 'imports',
          line: imp.line,
          isExternal: true,
        });
      }
    }

    // Also resolve Python `from pkg import submod` where `pkg/submod.py` is a module file
    if (parsed.language === 'python') {
      for (const imp of parsed.imports) {
        if (!imp.specifier.startsWith('.')) {
          for (const nm of imp.importedNames) {
            if (nm === '*') continue;
            const subTarget = resolvePythonSpecifier(sourcePath, `${imp.specifier}.${nm}`, allFileSet);
            if (subTarget && subTarget !== sourcePath) {
              edges.push({
                sourcePath,
                targetPath: subTarget,
                sourceSymbol: null,
                targetSymbol: nm,
                edgeType: 'imports',
                line: imp.line,
                isExternal: false,
              });
              importedTargetByLocalOrOrig.set(nm, { targetPath: subTarget, targetSymbol: '*' });
            }
          }
        }
      }
    }

    // Call edges from symbols inside sourcePath to imported symbols
    for (const sym of parsed.symbols) {
      for (const callName of sym.calls) {
        const directMatch = importedTargetByLocalOrOrig.get(callName);
        if (directMatch) {
          edges.push({
            sourcePath,
            targetPath: directMatch.targetPath,
            sourceSymbol: sym.qualifiedName,
            targetSymbol: directMatch.targetSymbol === '*' ? callName : directMatch.targetSymbol,
            edgeType: 'calls',
            line: sym.startLine,
            isExternal: false,
          });
          continue;
        }
        if (callName.includes('.')) {
          const [ns, member] = callName.split('.');
          const nsMatch = importedTargetByLocalOrOrig.get(ns);
          if (nsMatch) {
            edges.push({
              sourcePath,
              targetPath: nsMatch.targetPath,
              sourceSymbol: sym.qualifiedName,
              targetSymbol: member,
              edgeType: 'calls',
              line: sym.startLine,
              isExternal: false,
            });
          }
        }
      }
    }

    // Heritage edges (extends / implements)
    for (const h of parsed.heritage) {
      const impMatch = importedTargetByLocalOrOrig.get(h.targetName);
      const ownerCandidates = impMatch
        ? [impMatch.targetPath]
        : exportedSymbolOwners.get(h.targetName) || [];
      for (const targetFile of ownerCandidates) {
        if (targetFile !== sourcePath) {
          edges.push({
            sourcePath,
            targetPath: targetFile,
            sourceSymbol: h.sourceSymbol,
            targetSymbol: h.targetName,
            edgeType: h.kind,
            line: h.line,
            isExternal: false,
          });
        }
      }
    }
  }

  return edges;
}
