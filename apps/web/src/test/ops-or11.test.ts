import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';

/**
 * OR11, web side [OPS §2.1, §2.2; DECISIONS §44 Q40 (a), Q41 (a)]: a material sale's stage on the Operations request
 * page — the material, the responsible employee, the load, the weight that left and the delivery note — read-only, every
 * label in the Arabic file, and no price on it.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
type Tree = Record<string, unknown>;
const at = (key: string): unknown =>
  key
    .split('.')
    .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Tree)[k] : undefined), ar as unknown);

describe('OR11 — «بيع مواد» on the Operations request page', () => {
  const block = read('../pages/ops/JobMaterialSale.tsx');
  it('every label of the block is in the Arabic file', () => {
    const keys = [...block.matchAll(/t\('([a-zA-Z.]+)'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(6);
    for (const k of keys) expect(typeof at(k), k).toBe('string');
  });
  it('the block sits on the request page, shows no price and holds no input', () => {
    expect(read('../pages/ops/JobPage.tsx')).toContain('<JobMaterialSale job={j} />');
    expect(block).not.toMatch(/Halalas|<(Input|Select|Textarea)\b/);
  });
});
