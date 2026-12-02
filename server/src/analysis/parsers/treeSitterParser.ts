import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import Parser from 'web-tree-sitter';
import type {
  FileParseResult,
  ParsedHeritage,
  ParsedImport,
  ParsedSymbol,
  UnusedImportCandidate,
} from '../../types.js';

const require = createRequire(import.meta.url);

let parserInitialized = false;
const languageCache = new Map<string, Parser.Language>();

const LANG_WASM_MAP: Record<string, string> = {
  python: 'tree-sitter-python.wasm',
  java: 'tree-sitter-java.wasm',
  go: 'tree-sitter-go.wasm',
  ruby: 'tree-sitter-ruby.wasm',
  rust: 'tree-sitter-rust.wasm',
  c: 'tree-sitter-c.wasm',
  cpp: 'tree-sitter-cpp.wasm',
  csharp: 'tree-sitter-c_sharp.wasm',
  php: 'tree-sitter-php.wasm',
};

function resolveWasmDir(): string {
  const pkgPath = require.resolve('tree-sitter-wasms/package.json');
  return path.join(path.dirname(pkgPath), 'out');
}

async function getLanguage(lang: string): Promise<Parser.Language | null> {
  const wasmFile = LANG_WASM_MAP[lang];
  if (!wasmFile) return null;

  if (!parserInitialized) {
    await Parser.init();
    parserInitialized = true;
  }

  const cached = languageCache.get(lang);
  if (cached) return cached;

  const wasmPath = path.join(resolveWasmDir(), wasmFile);
  if (!fs.existsSync(wasmPath)) return null;

  const loaded = await Parser.Language.load(wasmPath);
  languageCache.set(lang, loaded);
  return loaded;
}

const BRANCH_NODE_TYPES = new Set([
  'if_statement',
  'elif_clause',
  'for_statement',
  'for_in_statement',
  'enhanced_for_statement',
  'while_statement',
  'do_statement',
  'except_clause',
  'catch_clause',
  'case_clause',
  'switch_case',
  'conditional_expression',
  'ternary_expression',
  'boolean_operator',
]);

function computeNodeComplexity(node: Parser.SyntaxNode): number {
  let count = 1;
  const walk = (n: Parser.SyntaxNode) => {
    if (BRANCH_NODE_TYPES.has(n.type)) {
      if (n.type === 'boolean_operator') {
        const op = n.childForFieldName('operator')?.text || n.text;
        if (op.includes('and') || op.includes('or') || op.includes('&&') || op.includes('||')) {
          count++;
        }
      } else {
        count++;
      }
    }
    for (let i = 0; i < n.namedChildCount; i++) {
      const child = n.namedChild(i);
      if (child) walk(child);
    }
  };
  walk(node);
  return count;
}

function collectTreeCalls(node: Parser.SyntaxNode): string[] {
  const calls = new Set<string>();
  const walk = (n: Parser.SyntaxNode) => {
    if (n.type === 'call' || n.type === 'call_expression' || n.type === 'method_invocation') {
      const fnNode = n.childForFieldName('function') || n.childForFieldName('name');
      if (fnNode) {
        const txt = fnNode.text.trim();
        const dotIdx = txt.lastIndexOf('.');
        if (dotIdx >= 0) {
          calls.add(txt.slice(dotIdx + 1));
          calls.add(txt);
        } else {
          calls.add(txt);
        }
      }
    }
    for (let i = 0; i < n.namedChildCount; i++) {
      const child = n.namedChild(i);
      if (child) walk(child);
    }
  };
  walk(node);
  return Array.from(calls);
}

function extractPythonDocstring(bodyNode: Parser.SyntaxNode | null): string {
  if (!bodyNode || bodyNode.namedChildCount === 0) return '';
  const first = bodyNode.namedChild(0);
  if (!first) return '';
  if (first.type === 'expression_statement' && first.namedChildCount > 0) {
    const inner = first.namedChild(0);
    if (inner?.type === 'string') {
      return inner.text.replace(/^['"]{1,3}|['"]{1,3}$/g, '').trim();
    }
  }
  return '';
}

function parsePythonTree(tree: Parser.Tree, content: string): FileParseResult {
  const root = tree.rootNode;
  const loc = content.split(/\r?\n/).filter((l) => l.trim().length > 0).length;

  const symbols: ParsedSymbol[] = [];
  const imports: ParsedImport[] = [];
  const exportsSet = new Set<string>();
  const heritage: ParsedHeritage[] = [];
  const importedBindings: Array<{ localName: string; specifier: string; line: number }> = [];
  const usedIdentifiers = new Set<string>();
  const topLevelCalls = new Set<string>();

  const processFunction = (fnNode: Parser.SyntaxNode, className?: string) => {
    const nameNode = fnNode.childForFieldName('name');
    if (!nameNode) return;
    const name = nameNode.text;
    const paramsNode = fnNode.childForFieldName('parameters');
    const bodyNode = fnNode.childForFieldName('body');
    const startLine = fnNode.startPosition.row + 1;
    const endLine = fnNode.endPosition.row + 1;
    const isPrivate = name.startsWith('_') && !name.startsWith('__');

    if (!className && !isPrivate) {
      exportsSet.add(name);
    }

    const qualifiedName = className ? `${className}.${name}` : name;
    symbols.push({
      name,
      qualifiedName,
      kind: className ? 'method' : 'function',
      signature: `${qualifiedName}${paramsNode ? paramsNode.text : '()'}`,
      docstring: extractPythonDocstring(bodyNode),
      startLine,
      endLine,
      complexity: computeNodeComplexity(fnNode),
      isExported: !isPrivate,
      calls: collectTreeCalls(fnNode),
    });
  };

  const processClass = (clsNode: Parser.SyntaxNode) => {
    const nameNode = clsNode.childForFieldName('name');
    if (!nameNode) return;
    const className = nameNode.text;
    const bodyNode = clsNode.childForFieldName('body');
    const superNode = clsNode.childForFieldName('superclasses');
    const startLine = clsNode.startPosition.row + 1;
    const endLine = clsNode.endPosition.row + 1;
    const isPrivate = className.startsWith('_');
    if (!isPrivate) exportsSet.add(className);

    if (superNode) {
      for (let i = 0; i < superNode.namedChildCount; i++) {
        const base = superNode.namedChild(i);
        if (base) {
          heritage.push({
            sourceSymbol: className,
            targetName: base.text.trim(),
            kind: 'extends',
            line: base.startPosition.row + 1,
          });
        }
      }
    }

    let classComplexity = 1;
    const classCalls = new Set<string>();
    if (bodyNode) {
      for (let i = 0; i < bodyNode.namedChildCount; i++) {
        let member = bodyNode.namedChild(i);
        if (!member) continue;
        if (member.type === 'decorated_definition') {
          const inner = member.childForFieldName('definition');
          if (inner) member = inner;
        }
        if (member.type === 'function_definition') {
          processFunction(member, className);
          classComplexity += Math.max(0, computeNodeComplexity(member) - 1);
          collectTreeCalls(member).forEach((c) => classCalls.add(c));
        }
      }
    }

    symbols.push({
      name: className,
      qualifiedName: className,
      kind: 'class',
      signature: `class ${className}${superNode ? superNode.text : ''}`,
      docstring: extractPythonDocstring(bodyNode),
      startLine,
      endLine,
      complexity: classComplexity,
      isExported: !isPrivate,
      calls: Array.from(classCalls),
    });
  };

  for (let i = 0; i < root.namedChildCount; i++) {
    let node = root.namedChild(i);
    if (!node) continue;

    if (node.type === 'decorated_definition') {
      const defNode = node.childForFieldName('definition');
      if (defNode) node = defNode;
    }

    if (node.type === 'import_statement') {
      const line = node.startPosition.row + 1;
      for (let j = 0; j < node.namedChildCount; j++) {
        const nameChild = node.namedChild(j);
        if (!nameChild) continue;
        if (nameChild.type === 'aliased_import') {
          const orig = nameChild.childForFieldName('name')?.text || '';
          const alias = nameChild.childForFieldName('alias')?.text || orig.split('.')[0];
          imports.push({
            specifier: orig,
            importedNames: ['*'],
            defaultImport: alias,
            isTypeOnly: false,
            line,
            rawText: node.text,
          });
          importedBindings.push({ localName: alias, specifier: orig, line });
        } else {
          const modName = nameChild.text.trim();
          const localName = modName.split('.')[0];
          imports.push({
            specifier: modName,
            importedNames: ['*'],
            defaultImport: localName,
            isTypeOnly: false,
            line,
            rawText: node.text,
          });
          importedBindings.push({ localName, specifier: modName, line });
        }
      }
      continue;
    }

    if (node.type === 'import_from_statement') {
      const line = node.startPosition.row + 1;
      const modNode = node.childForFieldName('module_name');
      const specifier = modNode ? modNode.text.trim() : '';
      const importedNames: string[] = [];

      // Collect imported names after 'import'
      let afterImportKeyword = false;
      for (let c = 0; c < node.childCount; c++) {
        const ch = node.child(c);
        if (!ch) continue;
        if (ch.text === 'import') {
          afterImportKeyword = true;
          continue;
        }
        if (!afterImportKeyword) continue;
        if (ch.type === 'dotted_name' || ch.type === 'identifier') {
          const nm = ch.text.trim();
          importedNames.push(nm);
          importedBindings.push({ localName: nm, specifier, line });
        } else if (ch.type === 'aliased_import') {
          const orig = ch.childForFieldName('name')?.text || '';
          const alias = ch.childForFieldName('alias')?.text || orig;
          importedNames.push(orig);
          importedBindings.push({ localName: alias, specifier, line });
        } else if (ch.type === 'wildcard_import') {
          importedNames.push('*');
        }
      }

      if (specifier || importedNames.length > 0) {
        imports.push({
          specifier: specifier || '.',
          importedNames,
          isTypeOnly: false,
          line,
          rawText: node.text,
        });
      }
      continue;
    }

    if (node.type === 'function_definition') {
      processFunction(node);
    } else if (node.type === 'class_definition') {
      processClass(node);
    } else {
      collectTreeCalls(node).forEach((c) => topLevelCalls.add(c));
    }
  }

  // Walk non-import nodes for identifier usage
  const walkIdentifiers = (n: Parser.SyntaxNode) => {
    if (n.type === 'import_statement' || n.type === 'import_from_statement') return;
    if (n.type === 'identifier') {
      usedIdentifiers.add(n.text);
    }
    for (let i = 0; i < n.namedChildCount; i++) {
      const ch = n.namedChild(i);
      if (ch) walkIdentifiers(ch);
    }
  };
  walkIdentifiers(root);

  const unusedImports: UnusedImportCandidate[] = [];
  for (const b of importedBindings) {
    if (!usedIdentifiers.has(b.localName)) {
      unusedImports.push({
        specifier: b.specifier,
        symbolName: b.localName,
        line: b.line,
      });
    }
  }

  const fileComplexity =
    symbols.length > 0
      ? Math.max(1, symbols.reduce((sum, s) => sum + (s.kind === 'method' ? 0 : Math.max(0, s.complexity - 1)), 1))
      : computeNodeComplexity(root);

  return {
    language: 'python',
    loc,
    complexity: fileComplexity,
    symbols,
    imports,
    exports: Array.from(exportsSet),
    heritage,
    unusedImports,
    topLevelCalls: Array.from(topLevelCalls),
    parseMethod: 'tree-sitter-wasm',
  };
}

function parseGenericTree(tree: Parser.Tree, content: string, language: string): FileParseResult {
  const root = tree.rootNode;
  const loc = content.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
  const symbols: ParsedSymbol[] = [];
  const imports: ParsedImport[] = [];
  const exportsSet = new Set<string>();
  const heritage: ParsedHeritage[] = [];
  const topLevelCalls = new Set<string>();

  const walk = (n: Parser.SyntaxNode, currentClass?: string) => {
    if (n.type === 'import_declaration' || n.type === 'import_spec' || n.type === 'use_declaration') {
      const raw = n.text.trim();
      const cleaned = raw
        .replace(/^import\s+/, '')
        .replace(/;$/, '')
        .replace(/^["']|["']$/g, '')
        .trim();
      if (cleaned) {
        imports.push({
          specifier: cleaned,
          importedNames: [cleaned.split(/[./:]/).pop() || cleaned],
          isTypeOnly: false,
          line: n.startPosition.row + 1,
          rawText: raw,
        });
      }
      return;
    }

    if (
      n.type === 'class_declaration' ||
      n.type === 'interface_declaration' ||
      n.type === 'struct_item'
    ) {
      const nameNode = n.childForFieldName('name');
      const className = nameNode?.text || 'Anonymous';
      const kind = n.type === 'interface_declaration' ? 'interface' : 'class';
      exportsSet.add(className);
      symbols.push({
        name: className,
        qualifiedName: className,
        kind,
        signature: `${kind} ${className}`,
        docstring: '',
        startLine: n.startPosition.row + 1,
        endLine: n.endPosition.row + 1,
        complexity: computeNodeComplexity(n),
        isExported: true,
        calls: collectTreeCalls(n),
      });
      for (let i = 0; i < n.namedChildCount; i++) {
        const ch = n.namedChild(i);
        if (ch) walk(ch, className);
      }
      return;
    }

    if (
      n.type === 'function_declaration' ||
      n.type === 'method_declaration' ||
      n.type === 'function_item' ||
      n.type === 'method'
    ) {
      const nameNode = n.childForFieldName('name');
      if (nameNode) {
        const fnName = nameNode.text;
        const qName = currentClass ? `${currentClass}.${fnName}` : fnName;
        exportsSet.add(fnName);
        symbols.push({
          name: fnName,
          qualifiedName: qName,
          kind: currentClass || n.type === 'method_declaration' ? 'method' : 'function',
          signature: qName + (n.childForFieldName('parameters')?.text || '()'),
          docstring: '',
          startLine: n.startPosition.row + 1,
          endLine: n.endPosition.row + 1,
          complexity: computeNodeComplexity(n),
          isExported: true,
          calls: collectTreeCalls(n),
        });
      }
      return;
    }

    for (let i = 0; i < n.namedChildCount; i++) {
      const ch = n.namedChild(i);
      if (ch) walk(ch, currentClass);
    }
  };

  walk(root);
  collectTreeCalls(root).forEach((c) => topLevelCalls.add(c));

  return {
    language,
    loc,
    complexity: Math.max(1, computeNodeComplexity(root)),
    symbols,
    imports,
    exports: Array.from(exportsSet),
    heritage,
    unusedImports: [],
    topLevelCalls: Array.from(topLevelCalls),
    parseMethod: 'tree-sitter-wasm',
  };
}

export async function parseWithTreeSitter(
  content: string,
  language: string
): Promise<FileParseResult | null> {
  const langObj = await getLanguage(language);
  if (!langObj) return null;

  const parser = new Parser();
  parser.setLanguage(langObj);
  const tree = parser.parse(content);
  try {
    if (language === 'python') {
      return parsePythonTree(tree, content);
    }
    return parseGenericTree(tree, content, language);
  } finally {
    tree.delete();
    parser.delete();
  }
}
