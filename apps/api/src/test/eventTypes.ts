import ts from 'typescript';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/**
 * What the API publishes to the outbox, read from its source (QA ADM-2, owner 2026-12-24): every call of the outbox's
 * `publish()` and the values of its `type` (the event type) and `aggregateType` (the kind of record it is about), followed
 * through what the file itself says — a string, a conditional, a `??` default, a same-file map (`EVENT[action]`,
 * `RECORD[kind]`), a local variable, a `for … of` over a same-file helper's result, and a parameter filled by the same
 * file's own calls (`reqEvent('…')`, `{ event: '…' }`). A value built from a template (`cs.transfer.${event}`,
 * `marketing_${kind}`) is kept as its fixed head. Returned in `unresolved`, so a new one fails instead of slipping past:
 *  - a call whose `type` (or a present `aggregateType`) cannot be followed this way;
 *  - a map whose strings are partly values and partly not (`{ a: 'x.y', b: 'oops' }`) — one value is mistyped;
 *  - an exported helper whose parameter carries the value, imported by another file — its other calls are not read.
 */
export interface PublishedValues {
  literals: string[];
  templateHeads: string[];
  unresolved: string[];
}
export interface Published {
  types: PublishedValues;
  aggregateTypes: PublishedValues;
}

const FIELDS = [
  { name: 'type', pattern: /^[a-z][a-z_]*(?:\.[a-z][a-z_]*)+$/, required: true },
  { name: 'aggregateType', pattern: /^[a-z][a-z_]*$/, required: false },
] as const;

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

/** For each source file, the names other files import (or re-export) from it, with the importing files. */
function importIndex(files: string[]): Map<string, Map<string, string[]>> {
  const index = new Map<string, Map<string, string[]>>();
  const re = /(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"]/g;
  for (const importer of files) {
    for (const m of readFileSync(importer, 'utf8').matchAll(re)) {
      const base = resolve(dirname(importer), m[2]);
      const target = [`${base}.ts`, join(base, 'index.ts')].find((f) => files.includes(f));
      if (!target) continue;
      const names = index.get(target) ?? new Map<string, string[]>();
      for (const part of m[1].split(',')) {
        const name = part
          .trim()
          .replace(/^type\s+/, '')
          .split(/\s+as\s+/)[0]
          ?.trim();
        if (name) names.set(name, [...(names.get(name) ?? []), importer]);
      }
      index.set(target, names);
    }
  }
  return index;
}

/**
 * The string an exported `const` of another source file holds (`export const RECORD = 'fin_request'`), for a value the
 * file imports by name from a relative path; undefined when it is anything else.
 */
function importedString(
  files: string[],
  importer: string,
  specifier: string,
  name: string,
): string | undefined {
  const base = resolve(dirname(importer), specifier);
  const target = [`${base}.ts`, join(base, 'index.ts')].find((f) => files.includes(f));
  if (!target) return undefined;
  const sf = ts.createSourceFile(target, readFileSync(target, 'utf8'), ts.ScriptTarget.Latest, true);
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st) || !st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
      continue;
    for (const d of st.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || d.name.text !== name || !d.initializer) continue;
      let init: ts.Expression = d.initializer;
      while (ts.isAsExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
      return ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init) ? init.text : undefined;
    }
  }
  return undefined;
}

const isExported = (n: ts.Node) =>
  (ts.getCombinedModifierFlags(n as ts.Declaration) & ts.ModifierFlags.Export) !== 0;

export function publishedValues(apiSrc: string): Published {
  const files = sourceFiles(apiSrc);
  const imports = importIndex(files);
  const out = FIELDS.map(() => ({
    literals: new Set<string>(),
    heads: new Set<string>(),
    unresolved: [] as string[],
  }));
  for (const file of files) {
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
    const where = (n: ts.Node) =>
      `${relative(apiSrc, file)}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
    const calls: ts.CallExpression[] = [];
    (function all(n: ts.Node) {
      if (ts.isCallExpression(n)) calls.push(n);
      ts.forEachChild(n, all);
    })(sf);
    const declOf = (id: ts.Identifier) => checker.getSymbolAtLocation(id)?.declarations?.[0];
    const nameOf = (fn: ts.SignatureDeclaration) =>
      fn.name && ts.isIdentifier(fn.name)
        ? { name: fn.name.text, decl: fn as ts.Node }
        : ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)
          ? { name: fn.parent.name.text, decl: fn.parent as ts.Node }
          : null;
    const callsOf = (name: string) =>
      calls.filter((c) => ts.isIdentifier(c.expression) && c.expression.text === name);

    FIELDS.forEach((field, i) => {
      const { literals, heads, unresolved } = out[i];
      const isValue = (n: ts.Node): n is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
        ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
      let seen = new Set<ts.Node>();
      /** True when the expression led to at least one value. */
      const gather = (e: ts.Node | undefined, prop?: string): boolean => {
        if (!e || seen.has(e)) return false;
        seen.add(e);
        if (isValue(e)) {
          if (!field.pattern.test(e.text)) return false;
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
        if (ts.isObjectLiteralExpression(e) && prop) {
          const p = e.properties.find((x) => x.name && ts.isIdentifier(x.name) && x.name.text === prop);
          if (!p) return false;
          return ts.isPropertyAssignment(p)
            ? gather(p.initializer)
            : ts.isShorthandPropertyAssignment(p)
              ? gather(p)
              : false;
        }
        if (ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e)) {
          // A map of values: a string in it that is not a value is a mistyped one.
          const items = ts.isObjectLiteralExpression(e)
            ? e.properties.flatMap((p) => (ts.isPropertyAssignment(p) ? [p.initializer] : []))
            : [...e.elements];
          const strings = items.filter(isValue);
          const odd = strings.filter((s) => !field.pattern.test(s.text));
          if (odd.length && odd.length < strings.length)
            for (const s of odd)
              unresolved.push(`${where(s)} '${s.text}' is not a ${field.name} among the map's values`);
          return items.map((x) => gather(x)).some(Boolean);
        }
        if (ts.isPropertyAccessExpression(e)) return gather(e.expression, e.name.text);
        if (ts.isCallExpression(e) && ts.isIdentifier(e.expression)) {
          // A same-file helper that returns the values (`handoffEvents(…)`): every value its body names.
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
            if (isValue(n) && field.pattern.test(n.text)) {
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
          if (ts.isImportSpecifier(d)) {
            // A constant imported from another source file (`import { RECORD } from './requests.service'`).
            const spec = d.parent.parent.parent.moduleSpecifier;
            const value =
              ts.isStringLiteral(spec) && spec.text.startsWith('.')
                ? importedString(files, file, spec.text, (d.propertyName ?? d.name).text)
                : undefined;
            if (value === undefined || !field.pattern.test(value)) return false;
            literals.add(value);
            return true;
          }
          if (ts.isVariableDeclaration(d)) {
            if (d.initializer) return gather(d.initializer, prop);
            const loop = d.parent.parent;
            return ts.isForOfStatement(loop) ? gather(loop.expression, prop) : false;
          }
          if (ts.isParameter(d)) {
            // A parameter: what the same file passes for it — and nothing else may pass it.
            const fn = d.parent as ts.SignatureDeclaration;
            const named = nameOf(fn);
            if (!named) return false;
            if (isExported(named.decl)) {
              const others = (imports.get(file)?.get(named.name) ?? []).filter((f) => f !== file);
              if (others.length)
                unresolved.push(
                  `${where(d)} ${named.name}() carries the ${field.name} and is called from ${others.map((f) => relative(apiSrc, f)).join(', ')}`,
                );
            }
            const index = fn.parameters.indexOf(d);
            return callsOf(named.name)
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
            ? arg.properties.find((x) => x.name && ts.isIdentifier(x.name) && x.name.text === field.name)
            : undefined;
        if (!p && !field.required) continue;
        const expr =
          p &&
          (ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p : undefined);
        seen = new Set();
        if (!gather(expr)) unresolved.push(`${where(call)} ${field.name}`);
      }
    });
  }
  const done = (o: (typeof out)[number]): PublishedValues => ({
    literals: [...o.literals].sort(),
    templateHeads: [...o.heads].sort(),
    unresolved: o.unresolved,
  });
  return { types: done(out[0]), aggregateTypes: done(out[1]) };
}
