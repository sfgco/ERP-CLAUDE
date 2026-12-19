import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOC_NUMBER_RECORDS } from '@eayni/shared';
import ar from '../locales/ar/common.json';
import { numberResultLink, type NumberResult } from '../lib/links';

/**
 * I1 — the search by document number, web side [DECISIONS §45 Q15–Q19; INSIGHTS_PLAN §3.1, §4]: every searchable record
 * type opens on a page the router serves, with its Arabic name; a department file opens on its source's key; the field
 * is left-to-right with capitals, and the box sits in the shell's top bar.
 */
const webSrc = fileURLToPath(new URL('..', import.meta.url));
const repo = join(webSrc, '..', '..', '..');
const read = (p: string) => readFileSync(join(repo, p), 'utf8');
const routerSrc = read('apps/web/src/router.tsx');
const routes = [...routerSrc.matchAll(/path:\s*'([^']+)'/g)].map((m) => m[1]);
const served = (path: string) =>
  routes.some((r) => new RegExp(`^${r.replace(/:[^/]+/g, '[^/]+')}$`).test(path.split('?')[0]));
const ID = '0123456789abcdef01234567';
const result = (type: string, extra: Partial<NumberResult> = {}): NumberResult => ({
  type,
  id: ID,
  label: 'X',
  departmentCode: 'sales',
  ...extra,
});
const search = (ar as { search: { types: Record<string, string>; departments: Record<string, string> } }).search;

/** Department files open on their source's key; the other types open on their own id. */
const SUB: Record<string, string> = { ops_job: 'sales_request', prc_case: 'sales_request', fin_case: 'sales_request' };

describe('I1 — every searchable type opens on a served page, named in Arabic', () => {
  const types = [...new Set(Object.values(DOC_NUMBER_RECORDS).flat())];
  it.each(types)('%s', (type) => {
    const to = numberResultLink(result(type, SUB[type] ? { sub: SUB[type], linkId: ID } : {}));
    expect(to, type).toBeTruthy();
    expect(served(to!), `${type} → ${to}`).toBe(true);
    expect(search.types[type], type).toBeTruthy();
  });
});

describe('I1 — the page a result opens', () => {
  it('a department file opens on its source (INSIGHTS_PLAN §4.2)', () => {
    expect(numberResultLink(result('ops_job', { id: 'job', linkId: 'src', sub: 'sales_request' }))).toBe('/ops/requests/sales_request/src');
    expect(numberResultLink(result('prc_case', { id: 'c', linkId: 'src', sub: 'mkt_ticket' }))).toBe('/procurement/requests/mkt_ticket/src');
    expect(numberResultLink(result('fin_case', { id: 'c', linkId: 'src', sub: 'hr_advance' }))).toBe('/finance/review/hr_advance/src');
    expect(numberResultLink(result('ops_job', { id: 'job' }))).toBeUndefined();
  });
  it("the caller's own view: one's own HR request, a notice one received", () => {
    expect(numberResultLink(result('hr_request', { sub: 'mine' }))).toBe(`/me/requests/${ID}`);
    expect(numberResultLink(result('hr_request'))).toBe(`/hr/requests/${ID}`);
    expect(numberResultLink(result('gov_notice', { sub: 'mine' }))).toBe(`/governance/my-notices/${ID}`);
    expect(numberResultLink(result('gov_notice'))).toBe(`/governance/notices/${ID}`);
  });
  it('I2: another department’s view and the record a number opens through', () => {
    expect(numberResultLink(result('hr_payroll_run', { sub: 'finance' }))).toBe(`/finance/payroll/${ID}`);
    expect(numberResultLink(result('hr_payroll_run'))).toBe(`/hr/payroll/${ID}`);
    expect(numberResultLink(result('bd_notice', { sub: 'mine' }))).toBe(`/bd/my-notices/${ID}`);
    expect(numberResultLink(result('profile_change', { sub: 'mine' }))).toBe('/me/profile/data');
    expect(numberResultLink(result('profile_change'))).toBe('/hr/profile-changes');
    expect(numberResultLink(result('hr_contract', { id: 'contract', linkId: 'employee' }))).toBe('/hr/employees/employee');
    expect(numberResultLink(result('sustainability_agreement', { id: 'a', linkId: 'p' }))).toBe('/sustainability/partnerships/p');
    for (const path of [`/finance/payroll/${ID}`, `/bd/my-notices/${ID}`, '/me/profile/data']) expect(served(path), path).toBe(true);
  });
  it('an unknown type has no page', () => {
    expect(numberResultLink(result('unknown_type'))).toBeUndefined();
  });
});

/** Every `registerNumberLookup('type', 'department', …)` in the API, read from the source. */
function registrations(): { type: string; department: string; file: string }[] {
  const out: { type: string; department: string; file: string }[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.ts') && !p.endsWith('.test.ts'))
        for (const m of readFileSync(p, 'utf8').matchAll(/registerNumberLookup\(\s*(?:'([a-z_]+)'|[\w.]+)\s*,\s*'([a-z_]+)'/g))
          out.push({ type: m[1] ?? '', department: m[2], file: p });
    }
  };
  walk(join(repo, 'apps/api/src'));
  return out;
}

describe('I1 — the departments the results carry are named', () => {
  it('every department a lookup registers under has an Arabic name in the chooser', () => {
    const regs = registrations();
    expect(regs.length).toBeGreaterThan(30);
    for (const r of regs) expect(search.departments[r.department], `${r.department} (${r.file})`).toBeTruthy();
  });
  it('a ticket carries its target department, and every department code of the platform is named', () => {
    for (const code of ['hr', 'it', 'ops', 'sales', 'marketing', 'sustainability', 'cs', 'procurement', 'finance', 'legal', 'governance', 'business_development'])
      expect(search.departments[code], code).toBeTruthy();
  });
});

describe('I1 — the box in the top bar and the chooser route', () => {
  const box = read('apps/web/src/shared/layout/HeaderSearch.tsx');
  it('the field is left-to-right with capitals, as numbers are inside the RTL page', () => {
    expect(box).toContain('dir="ltr"');
    expect(box).toContain('autoCapitalize="characters"');
    expect(box).toContain('inputMode="text"');
  });
  it('sits in the shell, and the chooser is served', () => {
    expect(read('apps/web/src/shared/layout/AppShell.tsx')).toContain('<HeaderSearch />');
    expect(served('/search')).toBe(true);
  });
  it('the empty answer and the prefix hint are the owner-approved words', () => {
    expect(search).toMatchObject({
      notFound: 'لا توجد نتيجة لهذا الرقم',
      needsPrefix: 'اكتب رقم المستند مع بادئته، مثل CSR-2026-00012',
    });
  });
});
