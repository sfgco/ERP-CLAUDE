import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ar from '../locales/ar/common.json';
import { CUSTOMER_CODE_KINDS, codeNote } from '../pages/sales/CustomerCodes';
import { STATE_TONE } from '../pages/coding/_data';

/**
 * «مستندات العميل» on the customer file [POL-ADM-001; DECISIONS §47, §52 ح]: the official codes of the customer's
 * quotes, contracts and cooperation certificates with their state. The rows are the API's; the page only names them.
 */
const web = join(__dirname, '..');
const repo = join(web, '..', '..', '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
const docs = ar.sales.customers.docs as unknown as Record<string, unknown>;

describe('§52 ح — «مستندات العميل»', () => {
  it('names every kind the API returns, and every state of «سجل الترميز» has its tone', () => {
    const api = readFileSync(join(repo, 'apps/api/src/modules/sales/coding.ts'), 'utf8');
    const apiKinds = api.match(/CUSTOMER_CODE_KINDS = \[([^\]]+)\]/)![1]!.match(/'[a-z]+'/g)!;
    expect(apiKinds.map((k) => k.slice(1, -1))).toEqual([...CUSTOMER_CODE_KINDS]);
    const kinds = docs.codeKinds as Record<string, string>;
    for (const k of CUSTOMER_CODE_KINDS) expect(kinds[k], k).toMatch(/\p{Script=Arabic}/u);
    expect(Object.keys(STATE_TONE).sort()).toEqual(['approved', 'cancelled', 'superseded']);
    for (const key of [
      'codes',
      'codesEmpty',
      'codesHint',
      'recordNumber',
      'issuedOn',
      'codeAmendedBy',
      'codeAmends',
      'codeCancelReason',
    ])
      expect(docs[key], key).toMatch(/\p{Script=Arabic}/u);
  });

  it('notes what replaced a code, what it amends, or why it was cancelled', () => {
    const base = { amendsCode: null, amendedBy: null, cancelReason: '' };
    expect(codeNote({ ...base, state: 'approved' })).toBeNull();
    expect(codeNote({ ...base, state: 'superseded', amendedBy: 'QTN-GEN-2026-002' })).toEqual({
      key: 'codeAmendedBy',
      code: 'QTN-GEN-2026-002',
    });
    expect(codeNote({ ...base, state: 'cancelled', cancelReason: 'سبب تجريبي' })).toEqual({
      key: 'codeCancelReason',
      reason: 'سبب تجريبي',
    });
    // A new version that is itself live names the code it amends.
    expect(codeNote({ ...base, state: 'approved', amendsCode: 'QTN-GEN-2026-001' })).toEqual({
      key: 'codeAmends',
      code: 'QTN-GEN-2026-001',
    });
    for (const n of ['codeAmendedBy', 'codeAmends', 'codeCancelReason']) expect(docs[n], n).toBeTruthy();
  });

  it('sits at the top of «العقود والمستندات», each row opening its page, the code left to right', () => {
    const page = read('pages/sales/CustomerDocuments.tsx');
    expect(page).toContain('<CustomerCodesCard codes={d.codes ?? null} />');
    const card = read('pages/sales/CustomerCodes.tsx');
    expect(card).toContain('<Link to={c.link}');
    expect(card).toContain('TAP_BLOCK');
    expect(card).toMatch(/<bdi dir="ltr"/);
    // C19: no copy in the component itself.
    expect(card.replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')).not.toMatch(
      /\p{Script=Arabic}/u,
    );
  });
});
