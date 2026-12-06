import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const prc = (JSON.parse(src('locales/ar/common.json')) as { prc: unknown }).prc;
const strings = (o: unknown, path = 'prc'): [string, string][] =>
  typeof o === 'string' ? [[path, o]] : o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => strings(v, `${path}.${k}`)) : [];

/**
 * The owner's walk 2026-12-06, point 3: «إجمالي قيمة طلبات الشراء» showed 13,915.00 with no currency while the invoices
 * card said «ريال». Every Procurement amount card shows «ر.س» (`common.currency`) the same way.
 */
describe('Procurement amounts show «ر.س» [PRC §7; owner point 3]', () => {
  it('the dashboard value card and the invoices hint carry the currency', () => {
    const page = src('pages/procurement/DashboardPages.tsx');
    expect(page).toContain("k === 'value' ? <Sar halalas={d.cards.value.value} />");
    expect(page).toMatch(/invoicesHint', \{ amount: sar\([^)]*\), currency: t\('common\.currency'\) \}/);
    const ui = src('pages/procurement/_ui.tsx');
    expect(ui).toMatch(/export function Sar[\s\S]*?\{t\('common\.currency'\)\}/);
  });

  it('the invoicing card shows every amount with the currency', () => {
    const page = src('pages/procurement/InvoicesPages.tsx');
    for (const k of ['orderedHalalas', 'acceptedHalalas', 'invoicedHalalas']) expect(page).toContain(`<Sar halalas={x.match.${k}} />`);
  });

  it('no Procurement copy spells the currency «ريال»: one word, «ر.س»', () => {
    expect(strings(prc).filter(([, v]) => /ريال/.test(v))).toEqual([]);
  });
});
