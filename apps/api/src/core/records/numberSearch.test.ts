import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { DOC_NUMBER_NOT_SEARCHABLE, DOC_NUMBER_RECORDS, NUMBER_PREFIXES } from '@eayni/shared';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { opsApi, opsSetup, rentalAtOps } from '../../test/opsFixtures';
import { conversation } from '../../test/csFixtures';
import { legalSetup, sendLegal } from '../../test/legalFixtures';
import { AuditLog } from '../audit/model';
import { hasRecordAccess, registerRecordAccess } from '../access/registry';
import type { AuthedRequest } from '../http/context';
import { User } from '../auth/model';
import { findByNumber, hasNumberLookup, registerNumberLookup } from './numberSearch';

/**
 * I1 — the search by document number [DECISIONS §45 Q15–Q19; INSIGHTS_PLAN §3.1, §4]:
 *  - one answer for «مو موجود» and «ما عندك صلاحية» (`200 { number, results: [] }`, deep-equal);
 *  - each result behind its own module's access check, fail closed on a type without one;
 *  - a number carried by a Sales request and its Operations file, searched by the rep, a colleague and Operations;
 *  - `LEG-` for Legal's circle only, never the executive or the system admin (DECISIONS §33 d, §38.2);
 *  - the normalization the box accepts, a number without its year, the audit entry and the rate limit;
 *  - the guard: every issued prefix is searchable with a lookup and a check, or listed as not searchable with a reason.
 */
const search = (token: string, n: string) => request(testApp()).get('/api/v1/records/by-number').query({ n }).set(auth(token));
const empty = (body: { number: string | null; results: unknown[] }) => ({ ...body, number: 'X' });

describe('I1 — a number carried by a Sales request and its Operations file [INSIGHTS_PLAN §4.2]', () => {
  it('the rep opens the request; a colleague gets the empty answer; Operations opens its file first', async () => {
    const fx = await opsSetup();
    const nawaf = await makeUser('nawaf@eayni.local', [{ role: 'employee' }], { departmentId: fx.dept.sales._id });
    const tNawaf = await loginAs(nawaf.email);
    const r = await rentalAtOps(fx);
    // Operations' file exists once Operations has read its intake.
    expect((await opsApi(fx.t.khalid).get('/ops/requests')).status).toBe(200);

    const mine = await search(fx.t.sami, r.number);
    expect(mine.status).toBe(200);
    expect(mine.body).toEqual({ number: r.number, results: [expect.objectContaining({ type: 'sales_request', id: r.id, departmentCode: 'sales' })] });

    // The colleague's answer is the answer for a number that does not exist (Q19).
    const forbidden = await search(tNawaf, r.number);
    const missing = await search(tNawaf, `${r.number.slice(0, 9)}99999`);
    expect(forbidden.status).toBe(200);
    expect(missing.status).toBe(200);
    expect(forbidden.body.results).toEqual([]);
    expect(empty(forbidden.body)).toEqual(empty(missing.body));
    expect(Object.keys(forbidden.body).sort()).toEqual(Object.keys(missing.body).sort());

    const ops = await search(fx.t.khalid, r.number);
    expect(ops.status).toBe(200);
    expect(ops.body.results[0]).toMatchObject({ type: 'ops_job', departmentCode: 'ops', linkId: r.id, sub: 'sales_request' });

    // An unrelated employee (HR) sees nothing.
    expect((await search(fx.t.omar, r.number)).body.results).toEqual([]);
  });

  it('accepts lower case, Arabic-Indic digits, RTL marks and a number without its year (Q16, Q17)', async () => {
    const fx = await opsSetup();
    const r = await rentalAtOps(fx);
    const [prefix, year, seq] = r.number.split('-');
    const arabic = (s: string) => s.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
    for (const typed of [r.number.toLowerCase(), `${prefix} ${arabic(year)} ${arabic(String(Number(seq)))}`, `\u200F${r.number}\u200E`]) {
      const res = await search(fx.t.sami, typed);
      expect(res.body, typed).toEqual({ number: r.number, results: [expect.objectContaining({ type: 'sales_request', id: r.id })] });
    }
    const noYear = await search(fx.t.sami, `${prefix}-${Number(seq)}`);
    expect(noYear.body.number).toBe(`${prefix}-${seq}`);
    expect(noYear.body.results).toEqual([expect.objectContaining({ type: 'sales_request', id: r.id })]);
  });

  it('answers text that is not a number before any lookup, and writes one audit entry per search', async () => {
    const fx = await opsSetup();
    const r = await rentalAtOps(fx);
    for (const typed of ['شركة الخليج', '2026-00012', 'hello']) {
      const res = await search(fx.t.sami, typed);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ number: null, results: [] });
    }
    await search(fx.t.sami, r.number);
    const logs = await AuditLog.find({ action: 'search', resource: 'records.number', actorUserId: String(fx.u.sami._id) }).lean();
    expect(logs).toHaveLength(4);
    const hit = logs.find((l) => (l.meta as { number?: string })?.number === r.number);
    expect(hit?.meta).toEqual({ number: r.number, results: 1 });
    // Never a record's content, never the text typed when it is not a number.
    expect(JSON.stringify(logs)).not.toContain('شركة الخليج');
  });

  it('is for signed-in staff only', async () => {
    expect((await request(testApp()).get('/api/v1/records/by-number').query({ n: 'CSR-2026-00001' })).status).toBe(401);
    expect((await request(testApp()).get('/api/portal/records/by-number').query({ n: 'CSR-2026-00001' })).status).not.toBe(200);
  });

  it('limits a user to 60 searches a minute (Q19)', async () => {
    const u = await makeUser('limit@eayni.local');
    const t = await loginAs(u.email);
    for (let i = 0; i < 60; i++) expect((await search(t, `CSR-2026-${i + 1}`)).status).toBe(200);
    const over = await search(t, 'CSR-2026-61');
    expect(over.status).toBe(429);
    expect(over.body.error.message).toBe('محاولات كثيرة، حاول بعد قليل');
  });
});

describe('I1 — Customer Service and Legal behind their own checks', () => {
  it('a conversation opens for Customer Service, not for another department (CS §6.6)', async () => {
    const fx = await opsSetup();
    const c = await opsApi(fx.t.arwa).post('/cs/conversations', conversation());
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const found = await search(fx.t.muneera, c.body.number);
    expect(found.body.results).toEqual([expect.objectContaining({ type: 'cs_conversation', id: c.body._id, departmentCode: 'cs' })]);
    expect((await search(fx.t.omar, c.body.number)).body).toEqual({ number: c.body.number, results: [] });
  });

  it('`LEG-` opens for Legal and the sender, never for the executive or the system admin [DECISIONS §33 d]', async () => {
    const fx = await legalSetup();
    const sent = await sendLegal(fx.t.ziad);
    expect((await search(fx.t.layan, sent.number)).body.results).toEqual([expect.objectContaining({ type: 'legal_request', id: sent._id, departmentCode: 'legal' })]);
    expect((await search(fx.t.ziad, sent.number)).body.results).toHaveLength(1);
    const missing = `LEG-${sent.number.split('-')[1]}-99999`;
    for (const who of ['ceo', 'admin', 'reem'] as const) {
      const res = await search(fx.t[who], sent.number);
      expect(res.status, who).toBe(200);
      expect(empty(res.body), who).toEqual(empty((await search(fx.t[who], missing)).body));
      expect(res.body.results, who).toEqual([]);
    }
  });
});

describe('I1 — fail closed', () => {
  it('a type with a lookup but no access check is never returned; with a check it is', async () => {
    const u = await makeUser('closed@eayni.local');
    const req = { auth: { user: await User.findById(u._id), roleCodes: ['employee'] } } as unknown as AuthedRequest;
    registerNumberLookup('i1_unchecked', 'it', async (n) => [{ id: '0123456789abcdef01234567', label: n }]);
    expect(hasRecordAccess('i1_unchecked')).toBe(false);
    expect(await findByNumber(req, ['ZZZ-2026-00001'], ['i1_unchecked'])).toEqual([]);
    registerNumberLookup('i1_checked', 'it', async (n) => [{ id: '0123456789abcdef01234567', label: n }]);
    registerRecordAccess('i1_checked', async () => true);
    expect(await findByNumber(req, ['ZZZ-2026-00001'], ['i1_checked'])).toEqual([
      { type: 'i1_checked', id: '0123456789abcdef01234567', label: 'ZZZ-2026-00001', departmentCode: 'it' },
    ]);
    // A check that throws leaves the record out.
    registerNumberLookup('i1_throws', 'it', async (n) => [{ id: 'x', label: n }]);
    registerRecordAccess('i1_throws', async () => {
      throw new Error('boom');
    });
    expect(await findByNumber(req, ['ZZZ-2026-00001'], ['i1_throws'])).toEqual([]);
  });
});

/** Every literal `nextNumber('kind'` in the API source (seed scripts included). */
function issuedKinds(): string[] {
  const src = fileURLToPath(new URL('../..', import.meta.url));
  const kinds = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.ts') && !p.endsWith('.test.ts'))
        for (const m of readFileSync(p, 'utf8').matchAll(/nextNumber\(\s*'([A-Za-z]+)'/g)) kinds.add(m[1]);
    }
  };
  walk(src);
  return [...kinds];
}

describe('I1 — the guard (INSIGHTS_PLAN §3.1 Tests)', () => {
  it('every prefix issued by nextNumber is searchable, or not searchable with a reason', () => {
    testApp(); // registers every module
    const kinds = issuedKinds();
    expect(kinds.length).toBeGreaterThan(40);
    for (const kind of kinds) {
      const prefix = (NUMBER_PREFIXES as Record<string, string>)[kind];
      expect(prefix, `nextNumber('${kind}') has no declared prefix`).toBeTruthy();
      expect(prefix in DOC_NUMBER_RECORDS || !!DOC_NUMBER_NOT_SEARCHABLE[prefix], prefix).toBe(true);
    }
  });

  it('every searchable type has a number lookup and a record-access check registered by its module', () => {
    testApp();
    for (const [prefix, types] of Object.entries(DOC_NUMBER_RECORDS))
      for (const type of types) {
        expect(hasNumberLookup(type), `${prefix} → ${type}: no lookup`).toBe(true);
        expect(hasRecordAccess(type), `${prefix} → ${type}: no access check`).toBe(true);
      }
  });
});
