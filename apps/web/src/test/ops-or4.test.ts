import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';

/**
 * OR4, web side [OPS §2.1; SAL §5; DECISIONS §44 Q12–Q14; OPS_REVIEW_PLAN §3.4]: one block «بيانات المبيعات» on the
 * request page with the visits asked (and «جُدول n من N»), the contract and the named materials — read-only, every label
 * in the Arabic file — and the contact card keeps only «تم التواصل مع العميل».
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
type Tree = Record<string, unknown>;
const at = (key: string): unknown =>
  key
    .split('.')
    .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Tree)[k] : undefined), ar as unknown);

describe('OR4 — «بيانات المبيعات» on the Operations request page', () => {
  const block = read('../pages/ops/JobSalesFacts.tsx');
  it('every label the block uses is in the Arabic file', () => {
    const keys = [...block.matchAll(/t\('([a-zA-Z.]+)'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(10);
    for (const k of keys) expect(typeof at(k), k).toBe('string');
    expect(at('ops.salesFacts.title')).toBe('بيانات المبيعات');
  });
  it('the block sits on the request page, holds no input, and the counter left the contact card', () => {
    expect(read('../pages/ops/JobPage.tsx')).toContain('<JobSalesFacts job={j} />');
    expect(block).not.toMatch(/<(Input|Select|Textarea)\b/);
    expect(read('../pages/ops/JobContact.tsx')).not.toContain('visitPlan');
  });
});
