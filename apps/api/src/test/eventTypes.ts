import ts from 'typescript';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The domain event types the API publishes, read from its source (QA ADM-2, owner 2026-12-24): every call of the outbox's
 * `publish()` and the value of its `type`, followed through what the file itself says — a string, a conditional, a
 * `??` default, a same-file map (`EVENT[action]`), a local variable, a `for … of` over a same-file helper's result, and a
 * parameter filled by the same file's own calls (`reqEvent('…')`, `{ event: '…' }`). A type built from a template
 * (`cs.transfer.${event}`) is kept as its fixed head (`cs.transfer.`). A call whose type cannot be followed this way is
 * returned in `unresolved`, so a new one is seen instead of slipping past.
 */
export interface PublishedTypes {
  literals: string[];
  templateHeads: string[];
  unresolved: string[];
}

const EVENT_TYPE = /^[a-z][a-z_]*(?:\.[a-z][a-z_]*)+$/;

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

/** The local name of `publish` imported from the outbox service, or null when the file does not import it. */
function publishName(sf: ts.SourceFile): string | null {
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    if (!/(^|\/)outbox\/service$/.test(st.moduleSpecifier.text)) continue;
    const named = st.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    for (const el of named.elements) if ((el.propertyName ?? el.name).text === 'publish') return el.name.text;
  }
  return null;
}

export function publishedEventTypes(apiSrc: string): PublishedTypes {
  const literals = new Set<string>();
  const heads = new Set<string>();
  const unresolved: string[] = [];
  for (const file of sourceFiles(apiSrc)) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes('publish')) continue;
    const probe = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const local = publishName(probe);
    if (!local) continue;
    // One program per file, nothing resolved beyond it: the checker only ties a name to its declaration in this file.
    const host = ts.createCompilerHost({ noLib: true, noResolve: true });
    const getSourceFile = host.getSourceFile;
    host.getSourceFile = (name, lang) => (name === file ? probe : getSourceFile.call(host, name, lang));
    const program = ts.createProgram([file], { noLib: true, noResolve: true, types: [] }, host);
    const checker = program.getTypeChecker();
    const sf = program.getSourceFile(file)!;
    const calls: ts.CallExpression[] = [];
    (function all(n: ts.Node) {
      if (ts.isCallExpression(n)) calls.push(n);
      ts.forEachChild(n, all);
    })(sf);
    const declOf = (id: ts.Identifier) => checker.getSymbolAtLocation(id)?.declarations?.[0];
    const callsOf = (fn: ts.SignatureDeclaration) => {
      const name =
        fn.name && ts.isIdentifier(fn.name)
          ? fn.name.text
          : ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)
            ? fn.parent.name.text
            : null;
      return name ? calls.filter((c) => ts.isIdentifier(c.expression) && c.expression.text === name) : [];
    };
    let seen = new Set<ts.Node>();
    /** True when the expression led to at least one type. */
    const gather = (e: ts.Node | undefined, prop?: string): boolean => {
      if (!e || seen.has(e)) return false;
      seen.add(e);
      if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) {
        if (!EVENT_TYPE.test(e.text)) return false;
        literals.add(e.text);
        return true;
      }
      if (ts.isTemplateExpression(e)) {
        heads.add(e.head.text);
        return true;
      }
      if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e))
        return gather(e.expression, prop);
      if (ts.isConditionalExpression(e))
        return [gather(e.whenTrue, prop), gather(e.whenFalse, prop)].some(Boolean);
      if (ts.isBinaryExpression(e)) return [gather(e.left, prop), gather(e.right, prop)].some(Boolean);
      if (ts.isElementAccessExpression(e)) return gather(e.expression);
      if (ts.isObjectLiteralExpression(e)) {
        if (prop) {
          const p = e.properties.find((x) => x.name && ts.isIdentifier(x.name) && x.name.text === prop);
          return (
            !!p &&
            (ts.isPropertyAssignment(p)
              ? gather(p.initializer)
              : ts.isShorthandPropertyAssignment(p)
                ? gather(p)
                : false)
          );
        }
        return e.properties
          .map((p) => (ts.isPropertyAssignment(p) ? gather(p.initializer) : false))
          .some(Boolean);
      }
      if (ts.isArrayLiteralExpression(e)) return e.elements.map((x) => gather(x, prop)).some(Boolean);
      if (ts.isPropertyAccessExpression(e)) return gather(e.expression, e.name.text);
      if (ts.isCallExpression(e) && ts.isIdentifier(e.expression)) {
        // A same-file helper that returns the types (`handoffEvents(…)`): every type its body names.
        const fn = declOf(e.expression);
        const body =
          fn &&
          (ts.isFunctionDeclaration(fn)
            ? fn.body
            : ts.isVariableDeclaration(fn) && fn.initializer && ts.isArrowFunction(fn.initializer)
              ? fn.initializer.body
              : undefined);
        if (!body) return false;
        let found = false;
        (function lits(n: ts.Node) {
          if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && EVENT_TYPE.test(n.text)) {
            literals.add(n.text);
            found = true;
          }
          ts.forEachChild(n, lits);
        })(body);
        return found;
      }
      if (ts.isIdentifier(e) || ts.isShorthandPropertyAssignment(e)) {
        // `{ type }`: the variable the shorthand names, not the property.
        const d = ts.isShorthandPropertyAssignment(e)
          ? checker.getShorthandAssignmentValueSymbol(e)?.declarations?.[0]
          : declOf(e);
        if (!d) return false;
        if (ts.isVariableDeclaration(d)) {
          if (d.initializer) return gather(d.initializer, prop);
          const loop = d.parent.parent;
          return ts.isForOfStatement(loop) ? gather(loop.expression, prop) : false;
        }
        if (ts.isParameter(d)) {
          // A parameter: what the same file passes for it.
          const fn = d.parent as ts.SignatureDeclaration;
          const index = fn.parameters.indexOf(d);
          return callsOf(fn)
            .map((c) => gather(c.arguments[index], prop))
            .some(Boolean);
        }
      }
      return false;
    };
    for (const call of calls) {
      if (!ts.isIdentifier(call.expression) || call.expression.text !== local) continue;
      let arg: ts.Expression | undefined = call.arguments[0];
      while (arg && (ts.isAsExpression(arg) || ts.isParenthesizedExpression(arg))) arg = arg.expression;
      const p =
        arg && ts.isObjectLiteralExpression(arg)
          ? arg.properties.find((x) => x.name && ts.isIdentifier(x.name) && x.name.text === 'type')
          : undefined;
      const expr =
        p &&
        (ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p : undefined);
      seen = new Set();
      if (!gather(expr))
        unresolved.push(
          `${relative(apiSrc, file)}:${sf.getLineAndCharacterOfPosition(call.getStart()).line + 1}`,
        );
    }
  }
  return { literals: [...literals].sort(), templateHeads: [...heads].sort(), unresolved };
}
