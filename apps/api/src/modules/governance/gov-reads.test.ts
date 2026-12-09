import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Governance reads other departments only through the read functions they export (owner 2026-12-09; CLAUDE.md
 * «Architecture»: no cross-module model imports). Business Development reuses this hub, so the rule is checked on the
 * source: no Governance file (tests aside) imports another module's model, collection or query internals.
 */
const dir = fileURLToPath(new URL('.', import.meta.url));
const sources = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
const imports = (file: string) => [...readFileSync(`${dir}/${file}`, 'utf8').matchAll(/from '(\.\.\/[^']+)'/g)].map((m) => m[1]);
/** Another module's internals: its models, its `*.model` files and its raw query helpers. */
const INTERNAL = /^\.\.\/(?!\.\.\/)[a-z-]+\/(?:.*\/)?(?:model|[a-zA-Z]+\.model|[a-zA-Z]+\.queries)$/;

describe('GOV — reads through the owning modules [owner 2026-12-09; CLAUDE.md «Architecture»]', () => {
  it('no Governance source imports another module\'s models', () => {
    expect(sources.length).toBeGreaterThan(5);
    const offenders = sources.flatMap((f) => imports(f).filter((p) => INTERNAL.test(p)).map((p) => `${f} → ${p}`));
    expect(offenders).toEqual([]);
  });

  it('no Governance source reaches a collection by name', () => {
    const raw = sources.filter((f) => /\.collection\(|mongoose\.model\(|connection\.db/.test(readFileSync(`${dir}/${f}`, 'utf8')));
    expect(raw).toEqual([]);
  });

  it('another department is read through its `reads.ts` or an exported service function, nothing else', () => {
    const outside = sources.flatMap((f) => imports(f).filter((p) => /^\.\.\/(?!\.\.\/)/.test(p)).map((p) => ({ f, p })));
    expect(outside.length).toBeGreaterThan(0);
    expect(outside.filter(({ p }) => !/\/(reads|[a-zA-Z]+\.service|service)$/.test(p)).map(({ f, p }) => `${f} → ${p}`)).toEqual([]);
  });

  it('the one target store (core/targets) reads the modules\' old rows through their own readers, never their models', () => {
    const core = fileURLToPath(new URL('../../core/targets/', import.meta.url));
    const files = readdirSync(core).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    const offenders = files.flatMap((f) =>
      [...readFileSync(`${core}/${f}`, 'utf8').matchAll(/from '(\.\.\/\.\.\/modules\/[^']+)'/g)].map((m) => m[1]).filter((p) => /\/(?:model|[a-zA-Z]+\.model|[a-zA-Z]+\.queries)$/.test(p)).map((p) => `${f} → ${p}`),
    );
    expect(files.length).toBeGreaterThan(2);
    expect(offenders).toEqual([]);
  });
});

