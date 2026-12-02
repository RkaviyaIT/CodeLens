import ts from 'typescript';
import type {
  FileParseResult,
  ParsedHeritage,
  ParsedImport,
  ParsedSymbol,
  UnusedImportCandidate,
} from '../../types.js';

function getLineSpan(sf: ts.SourceFile, node: ts.Node): { startLine: number; endLine: number } {
  const start = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const end = sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  return { startLine: start, endLine: end };
}

function getJsDocText(sf: ts.SourceFile, node: ts.Node): string {
  const jsDocs = (node as { jsDoc?: ts.JSDoc[] }).jsDoc;
  if (!jsDocs || jsDocs.length === 0) return '';
  return jsDocs
    .map((d) => {
      if (typeof d.comment === 'string') return d.comment;
      if (Array.isArray(d.comment)) {
        return d.comment.map((c) => c.text || '').join('');
      }
      return '';
    })
    .filter(Boolean)
    .join('\n')
    .trim();
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return Boolean(mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function computeCyclomaticComplexity(node: ts.Node): number {
  let complexity = 1;
  const visit = (n: ts.Node) => {
    switch (n.kind) {
      case ts.SyntaxKind.IfStatement:
      case ts.SyntaxKind.ForStatement:
      case ts.SyntaxKind.ForInStatement:
      case ts.SyntaxKind.ForOfStatement:
      case ts.SyntaxKind.WhileStatement:
      case ts.SyntaxKind.DoStatement:
      case ts.SyntaxKind.CatchClause:
      case ts.SyntaxKind.ConditionalExpression:
        complexity++;
        break;
      case ts.SyntaxKind.CaseClause:
        complexity++;
        break;
      case ts.SyntaxKind.BinaryExpression: {
        const bin = n as ts.BinaryExpression;
        if (
          bin.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
          bin.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
          bin.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
        ) {
          complexity++;
        }
        break;
      }
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
  return complexity;
}

function collectCalls(node: ts.Node, sf: ts.SourceFile): string[] {
  const calls = new Set<string>();
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const expr = n.expression;
      if (ts.isIdentifier(expr)) {
        calls.add(expr.text);
      } else if (ts.isPropertyAccessExpression(expr)) {
        calls.add(expr.name.text);
        if (ts.isIdentifier(expr.expression)) {
          calls.add(`${expr.expression.text}.${expr.name.text}`);
        }
      }
    } else if (ts.isNewExpression(n)) {
      if (ts.isIdentifier(n.expression)) {
        calls.add(n.expression.text);
      }
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
  void sf;
  return Array.from(calls);
}

function buildSignature(name: string, params: ts.NodeArray<ts.ParameterDeclaration>, sf: ts.SourceFile, retType?: ts.TypeNode): string {
  const pText = params.map((p) => p.getText(sf)).join(', ');
  const rText = retType ? `: ${retType.getText(sf)}` : '';
  return `${name}(${pText})${rText}`;
}

export function parseTypeScriptOrJs(relPath: string, content: string, language: string): FileParseResult {
  const scriptKind =
    language === 'tsx'
      ? ts.ScriptKind.TSX
      : language === 'jsx'
        ? ts.ScriptKind.JSX
        : language === 'typescript'
          ? ts.ScriptKind.TS
          : ts.ScriptKind.JS;

  const sf = ts.createSourceFile(relPath, content, ts.ScriptTarget.Latest, true, scriptKind);
  const loc = content.split(/\r?\n/).filter((l) => l.trim().length > 0).length;

  const symbols: ParsedSymbol[] = [];
  const imports: ParsedImport[] = [];
  const exportsSet = new Set<string>();
  const heritage: ParsedHeritage[] = [];
  const importedBindings: Array<{ localName: string; specifier: string; line: number }> = [];
  const usedIdentifiers = new Set<string>();
  const topLevelCalls = new Set<string>();

  // Track CJS module.exports / exports.foo
  const cjsExportNames = new Set<string>();

  const visitTopLevel = (node: ts.Node) => {
    // Imports
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const specifier = node.moduleSpecifier.text;
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const clause = node.importClause;
      const importedNames: string[] = [];
      let defaultImport: string | undefined;
      let namespaceImport: string | undefined;
      const isTypeOnly = Boolean(clause?.isTypeOnly);

      if (clause?.name) {
        defaultImport = clause.name.text;
        importedNames.push('default');
        if (!isTypeOnly) {
          importedBindings.push({ localName: clause.name.text, specifier, line });
        }
      }
      if (clause?.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) {
          namespaceImport = clause.namedBindings.name.text;
          importedNames.push('*');
          if (!isTypeOnly) {
            importedBindings.push({ localName: clause.namedBindings.name.text, specifier, line });
          }
        } else if (ts.isNamedImports(clause.namedBindings)) {
          for (const spec of clause.namedBindings.elements) {
            const origName = spec.propertyName ? spec.propertyName.text : spec.name.text;
            importedNames.push(origName);
            if (!isTypeOnly && !spec.isTypeOnly) {
              importedBindings.push({ localName: spec.name.text, specifier, line });
            }
          }
        }
      }

      imports.push({
        specifier,
        importedNames,
        defaultImport,
        namespaceImport,
        isTypeOnly,
        line,
        rawText: node.getText(sf),
      });
      return;
    }

    // Re-exports: export { a } from './b'
    if (ts.isExportDeclaration(node)) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const importedNames: string[] = [];
        if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          for (const el of node.exportClause.elements) {
            const name = el.name.text;
            exportsSet.add(name);
            importedNames.push(el.propertyName ? el.propertyName.text : name);
          }
        } else {
          importedNames.push('*');
        }
        imports.push({
          specifier: node.moduleSpecifier.text,
          importedNames,
          isTypeOnly: Boolean(node.isTypeOnly),
          line,
          rawText: node.getText(sf),
        });
      } else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          exportsSet.add(el.name.text);
        }
      }
      return;
    }

    if (ts.isExportAssignment(node)) {
      exportsSet.add('default');
      if (ts.isIdentifier(node.expression)) {
        exportsSet.add(node.expression.text);
      }
    }

    // Function declarations
    if (ts.isFunctionDeclaration(node) && node.name) {
      const name = node.name.text;
      const exported = hasExportModifier(node);
      if (exported) exportsSet.add(name);
      const span = getLineSpan(sf, node);
      symbols.push({
        name,
        qualifiedName: name,
        kind: 'function',
        signature: buildSignature(name, node.parameters, sf, node.type),
        docstring: getJsDocText(sf, node),
        startLine: span.startLine,
        endLine: span.endLine,
        complexity: computeCyclomaticComplexity(node),
        isExported: exported,
        calls: collectCalls(node, sf),
      });
    }

    // Class declarations
    if (ts.isClassDeclaration(node) && node.name) {
      const className = node.name.text;
      const exported = hasExportModifier(node);
      if (exported) exportsSet.add(className);
      const span = getLineSpan(sf, node);

      if (node.heritageClauses) {
        for (const hc of node.heritageClauses) {
          const kind = hc.token === ts.SyntaxKind.ImplementsKeyword ? 'implements' : 'extends';
          for (const t of hc.types) {
            const targetName = t.expression.getText(sf);
            heritage.push({
              sourceSymbol: className,
              targetName,
              kind,
              line: sf.getLineAndCharacterOfPosition(t.getStart(sf)).line + 1,
            });
          }
        }
      }

      let classComplexity = 1;
      const classCalls = new Set<string>();

      for (const member of node.members) {
        if (ts.isMethodDeclaration(member) && member.name) {
          const methodName = member.name.getText(sf);
          const mSpan = getLineSpan(sf, member);
          const mComp = computeCyclomaticComplexity(member);
          const mCalls = collectCalls(member, sf);
          mCalls.forEach((c) => classCalls.add(c));
          classComplexity += Math.max(0, mComp - 1);

          symbols.push({
            name: methodName,
            qualifiedName: `${className}.${methodName}`,
            kind: 'method',
            signature: buildSignature(`${className}.${methodName}`, member.parameters, sf, member.type),
            docstring: getJsDocText(sf, member),
            startLine: mSpan.startLine,
            endLine: mSpan.endLine,
            complexity: mComp,
            isExported: exported,
            calls: mCalls,
          });
        } else if (ts.isConstructorDeclaration(member)) {
          const mSpan = getLineSpan(sf, member);
          const mComp = computeCyclomaticComplexity(member);
          const mCalls = collectCalls(member, sf);
          mCalls.forEach((c) => classCalls.add(c));
          classComplexity += Math.max(0, mComp - 1);
          symbols.push({
            name: 'constructor',
            qualifiedName: `${className}.constructor`,
            kind: 'method',
            signature: buildSignature(`${className}.constructor`, member.parameters, sf),
            docstring: getJsDocText(sf, member),
            startLine: mSpan.startLine,
            endLine: mSpan.endLine,
            complexity: mComp,
            isExported: exported,
            calls: mCalls,
          });
        }
      }

      symbols.push({
        name: className,
        qualifiedName: className,
        kind: 'class',
        signature: `class ${className}`,
        docstring: getJsDocText(sf, node),
        startLine: span.startLine,
        endLine: span.endLine,
        complexity: classComplexity,
        isExported: exported,
        calls: Array.from(classCalls),
      });
    }

    // Interfaces & Type aliases
    if (ts.isInterfaceDeclaration(node)) {
      const exported = hasExportModifier(node);
      if (exported) exportsSet.add(node.name.text);
      const span = getLineSpan(sf, node);
      symbols.push({
        name: node.name.text,
        qualifiedName: node.name.text,
        kind: 'interface',
        signature: `interface ${node.name.text}`,
        docstring: getJsDocText(sf, node),
        startLine: span.startLine,
        endLine: span.endLine,
        complexity: 1,
        isExported: exported,
        calls: [],
      });
    }

    if (ts.isTypeAliasDeclaration(node)) {
      const exported = hasExportModifier(node);
      if (exported) exportsSet.add(node.name.text);
      const span = getLineSpan(sf, node);
      symbols.push({
        name: node.name.text,
        qualifiedName: node.name.text,
        kind: 'type',
        signature: `type ${node.name.text}`,
        docstring: getJsDocText(sf, node),
        startLine: span.startLine,
        endLine: span.endLine,
        complexity: 1,
        isExported: exported,
        calls: [],
      });
    }

    // Variable statements: arrow functions + CommonJS require()
    if (ts.isVariableStatement(node)) {
      const exported = hasExportModifier(node);
      for (const decl of node.declarationList.declarations) {
        const line = sf.getLineAndCharacterOfPosition(decl.getStart(sf)).line + 1;
        // CJS require: const x = require('./y') or const { a, b } = require('./y')
        if (
          decl.initializer &&
          ts.isCallExpression(decl.initializer) &&
          ts.isIdentifier(decl.initializer.expression) &&
          decl.initializer.expression.text === 'require' &&
          decl.initializer.arguments.length >= 1 &&
          ts.isStringLiteral(decl.initializer.arguments[0])
        ) {
          const specifier = decl.initializer.arguments[0].text;
          const importedNames: string[] = [];
          let defaultImport: string | undefined;
          if (ts.isIdentifier(decl.name)) {
            defaultImport = decl.name.text;
            importedNames.push('*');
            importedBindings.push({ localName: decl.name.text, specifier, line });
          } else if (ts.isObjectBindingPattern(decl.name)) {
            for (const el of decl.name.elements) {
              if (ts.isIdentifier(el.name)) {
                const orig = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
                importedNames.push(orig);
                importedBindings.push({ localName: el.name.text, specifier, line });
              }
            }
          }
          imports.push({
            specifier,
            importedNames,
            defaultImport,
            isTypeOnly: false,
            line,
            rawText: node.getText(sf),
          });
          continue;
        }

        // Arrow / function expression assigned to const
        if (
          ts.isIdentifier(decl.name) &&
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
        ) {
          const fnName = decl.name.text;
          if (exported) exportsSet.add(fnName);
          const span = getLineSpan(sf, node);
          symbols.push({
            name: fnName,
            qualifiedName: fnName,
            kind: 'function',
            signature: buildSignature(fnName, decl.initializer.parameters, sf, decl.initializer.type),
            docstring: getJsDocText(sf, node),
            startLine: span.startLine,
            endLine: span.endLine,
            complexity: computeCyclomaticComplexity(decl.initializer),
            isExported: exported,
            calls: collectCalls(decl.initializer, sf),
          });
        } else if (ts.isIdentifier(decl.name) && exported) {
          exportsSet.add(decl.name.text);
        }
      }
    }

    ts.forEachChild(node, visitTopLevel);
  };

  ts.forEachChild(sf, visitTopLevel);

  // Second pass: collect all identifier usages outside import declarations + CJS exports + dynamic imports
  const visitUsage = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node)) {
      return;
    }
    if (ts.isCallExpression(node)) {
      // Dynamic import('./foo') or bare require('./foo')
      if (
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
        node.arguments.length >= 1 &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        const spec = node.arguments[0].text;
        const already = imports.some((i) => i.specifier === spec);
        if (!already) {
          imports.push({
            specifier: spec,
            importedNames: ['*'],
            isTypeOnly: false,
            line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
            rawText: node.getText(sf),
          });
        }
      }
      if (ts.isIdentifier(node.expression)) {
        topLevelCalls.add(node.expression.text);
      } else if (ts.isPropertyAccessExpression(node.expression)) {
        topLevelCalls.add(node.expression.name.text);
      }
    }

    // Detect CJS exports.foo = ... or module.exports = { ... }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      if (ts.isPropertyAccessExpression(node.left)) {
        const leftText = node.left.getText(sf);
        if (leftText === 'module.exports') {
          cjsExportNames.add('default');
          if (ts.isObjectLiteralExpression(node.right)) {
            for (const prop of node.right.properties) {
              if (ts.isShorthandPropertyAssignment(prop)) {
                cjsExportNames.add(prop.name.text);
              } else if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name)) {
                cjsExportNames.add(prop.name.text);
              }
            }
          } else if (ts.isIdentifier(node.right)) {
            cjsExportNames.add(node.right.text);
          }
        } else if (leftText.startsWith('exports.') || leftText.startsWith('module.exports.')) {
          cjsExportNames.add(node.left.name.text);
        }
      }
    }

    if (ts.isIdentifier(node)) {
      // Skip the local variable binding name of `const x = require(...)`
      const parent = node.parent;
      const isRequireBinding =
        parent &&
        ((ts.isVariableDeclaration(parent) &&
          parent.name === node &&
          parent.initializer &&
          ts.isCallExpression(parent.initializer) &&
          ts.isIdentifier(parent.initializer.expression) &&
          parent.initializer.expression.text === 'require') ||
          (ts.isBindingElement(parent) &&
            parent.name === node &&
            parent.parent &&
            ts.isObjectBindingPattern(parent.parent) &&
            ts.isVariableDeclaration(parent.parent.parent) &&
            parent.parent.parent.initializer &&
            ts.isCallExpression(parent.parent.parent.initializer) &&
            ts.isIdentifier(parent.parent.parent.initializer.expression) &&
            parent.parent.parent.initializer.expression.text === 'require'));
      if (!isRequireBinding) {
        usedIdentifiers.add(node.text);
      }
    }
    ts.forEachChild(node, visitUsage);
  };
  ts.forEachChild(sf, visitUsage);

  // Apply CJS export markers to symbols
  for (const name of cjsExportNames) {
    exportsSet.add(name);
  }
  for (const sym of symbols) {
    if (cjsExportNames.has(sym.name) || exportsSet.has(sym.name)) {
      sym.isExported = true;
    }
  }

  // Unused imports (ignoring side-effect imports and JSX React pragma)
  const unusedImports: UnusedImportCandidate[] = [];
  for (const binding of importedBindings) {
    if (binding.localName === 'React' && (language === 'tsx' || language === 'jsx')) continue;
    if (!usedIdentifiers.has(binding.localName)) {
      unusedImports.push({
        specifier: binding.specifier,
        symbolName: binding.localName,
        line: binding.line,
      });
    }
  }

  // File complexity: aggregate of symbol complexities or whole-file complexity
  const fileComplexity =
    symbols.length > 0
      ? Math.max(1, symbols.reduce((sum, s) => sum + (s.kind === 'method' ? 0 : Math.max(0, s.complexity - 1)), 1))
      : computeCyclomaticComplexity(sf);

  return {
    language,
    loc,
    complexity: fileComplexity,
    symbols,
    imports,
    exports: Array.from(exportsSet),
    heritage,
    unusedImports,
    topLevelCalls: Array.from(topLevelCalls),
    parseMethod: 'typescript-ast',
  };
}
