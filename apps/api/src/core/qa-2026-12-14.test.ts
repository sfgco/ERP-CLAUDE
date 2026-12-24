import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { SALES_REQUEST_STATE_AR, WORKFLOW_ACTOR_AR, WORKFLOW_FIELD_AR } from '@eayni/shared';
import { activateAccount, auth, loginAs, makeDepartment, makeUser, testApp } from '../test/helpers';
import { applyBaseline, baselineDefinitions } from '../bootstrap';
import { setSetting } from './settings/service';
import { SYSTEM_ACTOR } from './http/context';
import { plainIp } from './http/origin';
import { SalesRequest } from '../modules/sales/requests.model';
import { AuditLog } from './audit/model';
import { Types } from 'mongoose';
import { OpsJob } from '../modules/ops/model';
import { FinCase } from '../modules/finance/cases.model';
import { Employee } from '../modules/hr/model';
import { Offboarding } from '../modules/hr/offboarding.model';
import type { FieldsOf } from '../db';

/** The QA findings of 2026-12-14 that the API answers for; the web side is in apps/web/src/test/qa-2026-12-14.test.ts. */
const app = () => testApp();

async function as(email: string, roles: Parameters<typeof makeUser>[1]) {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  await makeUser(email, roles);
  return loginAs(email);
}

describe('QA 2026-12-14 — workflow definitions read in Arabic [ERP-026]', () => {
  it('every actor token and required field of every default workflow has an Arabic label', () => {
    const defs = baselineDefinitions();
    const roles = new Set(defs.roles.map((r) => r.code));
    const missing: string[] = [];
    for (const w of defs.workflows) {
      for (const t of w.transitions) {
        for (const a of t.allow)
          if (!roles.has(a) && !WORKFLOW_ACTOR_AR[a]) missing.push(`${w.type}.${t.code} allow ${a}`);
        for (const f of t.requiredFields ?? [])
          if (!WORKFLOW_FIELD_AR[f]) missing.push(`${w.type}.${t.code} field ${f}`);
      }
      for (const a of w.reopen?.allow ?? [])
        if (!roles.has(a) && !WORKFLOW_ACTOR_AR[a]) missing.push(`${w.type} reopen ${a}`);
    }
    expect(missing).toEqual([]);
  });

  it('GET /workflows labels who may act and what is required, with role names from the roles collection', async () => {
    const token = await as('wf-admin@eayni.local', [{ role: 'system_admin' }]);
    const res = await request(app()).get('/api/v1/workflows').set(auth(token));
    expect(res.status).toBe(200);
    const arabic = /[؀-ۿ]/;
    for (const w of res.body.items) {
      for (const t of w.transitions) {
        expect(t.allowAr.length).toBeGreaterThan(0);
        for (const a of t.allowAr) expect(a, `${w.type}.${t.code}`).toMatch(arabic);
        expect(t.requiredFieldsAr).toHaveLength(t.requiredFields.length);
        for (const f of t.requiredFieldsAr) expect(f, `${w.type}.${t.code}`).toMatch(arabic);
      }
    }
    const ticket = res.body.items.find((w: { type: string }) => w.type === 'ticket');
    const one = await request(app()).get('/api/v1/workflows/ticket').set(auth(token));
    expect(one.body.transitions).toEqual(ticket.transitions);
  });
});

describe('QA 2026-12-14 — sessions keep the plain client address [ERP-027]', () => {
  it('an IPv4 client over a dual-stack socket is stored as plain IPv4; IPv6 stays as it is', async () => {
    expect(plainIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(plainIp('::FFFF:203.0.113.7')).toBe('203.0.113.7');
    expect(plainIp('2001:db8::1')).toBe('2001:db8::1');
    expect(plainIp('::1')).toBe('::1');
    expect(plainIp(undefined)).toBeUndefined();

    const token = await as('ip-check@eayni.local', [{ role: 'employee' }]);
    const res = await request(app()).get('/api/v1/auth/sessions').set(auth(token));
    expect(res.status).toBe(200);
    for (const s of res.body.items) expect(s.ip ?? '').not.toMatch(/^::ffff:/i);
  });
});

describe('QA 2026-12-14 — a sales request state is one the workflow labels [ERP-012]', () => {
  it('the model refuses a state with no Arabic label, such as the old `closed`', async () => {
    const doc = new SalesRequest({ state: 'closed' });
    const err = doc.validateSync(['state']);
    expect(err?.errors.state?.kind).toBe('enum');
    expect(new SalesRequest({ state: 'closed_success' }).validateSync(['state'])).toBeUndefined();
  });
});

describe('QA 2026-12-14 — pages ask only what the role may read [ERP-008, ERP-009, ERP-022]', () => {
  const get = (token: string, path: string) => request(app()).get(`/api/v1${path}`).set(auth(token));

  it('GET /roles: the admin reads the definitions, HR reads the names only, others are refused [ERP-008]', async () => {
    const admin = await as('qa-admin@eayni.local', [{ role: 'system_admin' }]);
    const full = await get(admin, '/roles');
    expect(full.status).toBe(200);
    expect(
      full.body.items.find((r: { code: string }) => r.code === 'hr_officer').grants.length,
    ).toBeGreaterThan(0);
    for (const role of ['hr_officer', 'hr_manager']) {
      const token = await as(`qa-${role}@eayni.local`, [{ role: 'employee' }, { role }]);
      const res = await get(token, '/roles');
      expect(res.status, role).toBe(200);
      const hr = res.body.items.find((r: { code: string }) => r.code === 'hr_officer');
      expect(hr).toMatchObject({
        code: 'hr_officer',
        nameAr: 'مسؤول الموارد البشرية',
        departmentScoped: false,
      });
      for (const r of res.body.items)
        expect(Object.keys(r).sort(), role).toEqual(['_id', 'code', 'departmentScoped', 'nameAr']);
    }
    for (const role of ['employee', 'finance_staff', 'it_staff']) {
      const token = await as(`qa-no-roles-${role}@eayni.local`, [
        { role: 'employee' },
        ...(role === 'employee' ? [] : [{ role }]),
      ]);
      expect((await get(token, '/roles')).status, role).toBe(403);
    }
  });

  it('Finance reads the quote and contract registers but not the customer list the create dialogs use [ERP-009]', async () => {
    for (const role of ['finance_staff', 'finance_manager']) {
      const token = await as(`qa-${role}-sales@eayni.local`, [{ role: 'employee' }, { role }]);
      expect((await get(token, '/sales/quotes')).status, `${role} quotes`).toBe(200);
      expect((await get(token, '/sales/contracts')).status, `${role} contracts`).toBe(200);
      expect((await get(token, '/crm/customers?limit=20')).status, `${role} customers`).toBe(403);
    }
    const rep = await as('qa-rep@eayni.local', [{ role: 'employee' }, { role: 'sales_rep' }]);
    expect((await get(rep, '/crm/customers?limit=20')).status).toBe(200);
  });

  it('the export resources are for those who may export: IT staff are refused, the IT manager gets the IT reports [ERP-022]', async () => {
    // Membership of `it` implies «موظف التقنية»; its department manager is «مدير التقنية» (DECISIONS §32).
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const it = await makeDepartment('it', 'التقنية');
    await makeUser('qa-it-staff@eayni.local', [{ role: 'employee' }], { departmentId: it._id });
    await makeUser(
      'qa-it-manager@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(it._id) }],
      { departmentId: it._id },
    );
    const staff = await loginAs('qa-it-staff@eayni.local');
    expect((await get(staff, '/it/kpi')).status).toBe(200); // the reports page's figures stay readable
    expect((await get(staff, '/export/resources')).status).toBe(403);
    const manager = await loginAs('qa-it-manager@eayni.local');
    const res = await get(manager, '/export/resources');
    expect(res.status).toBe(200);
    expect(res.body.items.some((r: { resource: string }) => r.resource.startsWith('it.report.'))).toBe(true);
  });
});

// CloudFormation short tags are opaque here: keep their payload so the structure can be asserted.
const CFN = yaml.DEFAULT_SCHEMA.extend(
  ['Ref', 'GetAtt', 'Sub', 'Select', 'Split', 'Join'].flatMap((tag) =>
    (['scalar', 'sequence', 'mapping'] as const).map(
      (kind) => new yaml.Type(`!${tag}`, { kind, construct: (data) => ({ [`Fn::${tag}`]: data }) }),
    ),
  ),
);
const root = fileURLToPath(new URL('../../../../', import.meta.url));

describe('QA 2026-12-14 — staging hosting [ERP-018, ERP-032]', () => {
  type Policy = {
    SecurityHeadersConfig: Record<string, Record<string, unknown>>;
    CustomHeadersConfig: { Items: { Header: string; Value: string; Override: boolean }[] };
  };
  const resources = () =>
    (
      yaml.load(readFileSync(root + 'serverless.yml', 'utf8'), { schema: CFN }) as {
        resources: { Resources: Record<string, { Type: string; Properties: Record<string, unknown> }> };
      }
    ).resources.Resources;

  it('every response of the distribution, web and /api, carries the security headers; the CSP is enforced on staging and Report-Only on every other stage [ERP-018; DECISIONS §48]', () => {
    const r = resources();
    const policy = r.WebSecurityHeadersPolicy;
    expect(policy.Type).toBe('AWS::CloudFront::ResponseHeadersPolicy');
    const cfg = (policy.Properties as { ResponseHeadersPolicyConfig: Policy }).ResponseHeadersPolicyConfig;
    const sec = cfg.SecurityHeadersConfig;
    expect(sec.StrictTransportSecurity.AccessControlMaxAgeSec).toBeGreaterThanOrEqual(31536000);
    expect(sec.StrictTransportSecurity.Override).toBe(true);
    expect(sec.ContentTypeOptions.Override).toBe(true);
    expect(sec.FrameOptions).toMatchObject({ FrameOption: 'DENY', Override: true });
    expect(sec.ReferrerPolicy).toMatchObject({
      ReferrerPolicy: 'strict-origin-when-cross-origin',
      Override: true,
    });
    // Enforced on the stages of custom.cspEnforcedByStage through CloudFront's own CSP security header, Report-Only as a
    // custom header on every other stage (DECISIONS §48 «CSP»; was Report-Only everywhere, DECISIONS §41.7): the
    // blob: print document's inline script is allowed by its hash now.
    const sls = yaml.load(readFileSync(root + 'serverless.yml', 'utf8'), { schema: CFN }) as {
      custom: { cspEnforcedByStage: Record<string, string>; cspEnforced: string; csp: string };
      resources: { Conditions: Record<string, unknown> };
    };
    const custom = sls.custom;
    expect(custom.cspEnforcedByStage).toEqual({ staging: 'true' });
    expect(custom.cspEnforced).toBe("${self:custom.cspEnforcedByStage.${self:provider.stage}, 'false'}");
    expect(sls.resources.Conditions.EnforceCsp).toEqual({
      'Fn::Equals': ['${self:custom.cspEnforced}', 'true'],
    });
    const noValue = { Ref: 'AWS::NoValue' };
    expect(sec.ContentSecurityPolicy).toEqual({
      'Fn::If': ['EnforceCsp', { ContentSecurityPolicy: '${self:custom.csp}', Override: false }, noValue],
    });
    // Override false: a response with its own policy (the API's templates) keeps it.
    expect(cfg.CustomHeadersConfig).toEqual({
      'Fn::If': [
        'EnforceCsp',
        noValue,
        {
          Items: [
            { Header: 'Content-Security-Policy-Report-Only', Override: false, Value: '${self:custom.csp}' },
          ],
        },
      ],
    });
    const directives = Object.fromEntries(
      custom.csp.split(';').map((d) => {
        const [name, ...values] = d.trim().split(/\s+/);
        return [name, values];
      }),
    );
    expect(directives['default-src']).toEqual(["'self'"]);
    expect(directives['script-src'][0]).toBe("'self'");
    expect(
      directives['script-src'].slice(1).every((v: string) => /^'sha256-[A-Za-z0-9+/]+=*'$/.test(v)),
    ).toBe(true);
    expect(directives['object-src']).toEqual(["'none'"]);
    expect(directives['base-uri']).toEqual(["'self'"]);
    expect(directives['frame-ancestors']).toEqual(["'none'"]); // enforced stages; Report-Only ignores it (X-Frame-Options)
    const dist = (
      r.WebDistribution.Properties as {
        DistributionConfig: {
          DefaultCacheBehavior: { ResponseHeadersPolicyId: unknown };
          CacheBehaviors: { PathPattern: string; ResponseHeadersPolicyId: unknown }[];
        };
      }
    ).DistributionConfig;
    const ref = { 'Fn::Ref': 'WebSecurityHeadersPolicy' };
    expect(dist.DefaultCacheBehavior.ResponseHeadersPolicyId).toEqual(ref);
    for (const b of dist.CacheBehaviors) expect(b.ResponseHeadersPolicyId, b.PathPattern).toEqual(ref);
  });

  it('the web deploy writes a disallow-all robots.txt on every stage but prod, uncached and outside assets/ [ERP-032]', () => {
    const deploy = readFileSync(root + 'scripts/deploy-web.sh', 'utf8');
    const block = deploy.slice(
      deploy.indexOf('if [ "${STAGE}" != "prod" ]'),
      deploy.indexOf('fi', deploy.indexOf('robots.txt')),
    );
    expect(block).toContain("printf 'User-agent: *\\nDisallow: /\\n'");
    expect(block).toContain('"s3://${BUCKET}/robots.txt"');
    expect(block).toMatch(/--cache-control 'no-cache'/);
    expect(deploy).toMatch(/create-invalidation[^\n]*'\/robots\.txt'/);
  });
});

describe('QA 2026-12-14 — the audit screen narrows its reading, the log keeps every view [ERP-017]', () => {
  const actorUserId = 'qa-audit-actor';
  async function seed() {
    await AuditLog.create([
      { actorUserId, action: 'view', resource: 'hr.employee', sensitive: true },
      { actorUserId, action: 'update', resource: 'hr.employee', changedFields: ['phone'] },
      { actorUserId, action: 'view', resource: 'finance.request', sensitive: true },
      { actorUserId, action: 'approve', resource: 'finance.request' },
      { actorUserId, action: 'create', resource: 'fin.payment' },
      { actorUserId, action: 'create', resource: 'hrx.other' },
      { actorUserId, action: 'login', resource: 'auth' },
    ]);
  }
  const read = (token: string, query: string) =>
    request(app()).get(`/api/v1/audit?actorUserId=${actorUserId}&limit=200${query}`).set(auth(token));
  const shape = (body: { items: { action: string; resource: string }[] }) =>
    body.items.map((i) => `${i.action} ${i.resource}`).sort();

  it('with no filter every entry is listed, views included; excludeAction=view hides them; action=view shows only them', async () => {
    const token = await as('audit-admin@eayni.local', [{ role: 'system_admin' }]);
    await seed();
    const all = await read(token, '');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(7);
    const noViews = await read(token, '&excludeAction=view');
    expect(noViews.body.total).toBe(5);
    expect(shape(noViews.body).some((x) => x.startsWith('view '))).toBe(false);
    const views = await read(token, '&action=view');
    expect(shape(views.body)).toEqual(['view finance.request', 'view hr.employee']);
    // action wins over excludeAction when both are sent
    expect((await read(token, '&action=view&excludeAction=view')).body.total).toBe(2);
  });

  it("module filters by the resource code's first segment, several at once, and never by a longer word", async () => {
    const token = await as('audit-admin2@eayni.local', [{ role: 'system_admin' }]);
    await seed();
    const hrFin = await read(token, '&module=hr,finance');
    expect(shape(hrFin.body)).toEqual([
      'approve finance.request',
      'update hr.employee',
      'view finance.request',
      'view hr.employee',
    ]);
    const fin = await read(token, '&module=fin,finance&excludeAction=view');
    expect(shape(fin.body)).toEqual(['approve finance.request', 'create fin.payment']);
    expect(shape((await read(token, '&module=auth')).body)).toEqual(['login auth']);
  });

  it('an unknown action or a module outside lowercase words is refused; a reader without the grant is refused', async () => {
    const token = await as('audit-admin3@eayni.local', [{ role: 'system_admin' }]);
    expect((await read(token, '&action=peek')).status).toBe(400);
    expect((await read(token, '&excludeAction=peek')).status).toBe(400);
    expect((await read(token, `&module=${encodeURIComponent('hr|.*')}`)).status).toBe(400);
    expect((await read(token, '&module=HR')).status).toBe(400);
    const employee = await as('audit-employee@eayni.local', [{ role: 'employee' }]);
    expect((await read(employee, '')).status).toBe(403);
  });
});

describe('QA 2026-12-14 — rows a deployed stage holds from before the fixes are repaired in place by the baseline [ERP-005, ERP-011, ERP-012]', () => {
  const oid = () => new Types.ObjectId();
  async function oldRows() {
    // A sales request as the old seed left it: valid when written, `closed` since — written past the model, as staging has it.
    const sr = await SalesRequest.create({
      number: 'SRT-2026-90001',
      type: 'sortingContract',
      workflowType: 'sortingContract',
      customerId: oid(),
      title: 'old seeded request',
      ownerUserId: oid(),
      departmentId: oid(),
      state: 'closed_success',
      stateEnteredAt: new Date(),
    });
    await SalesRequest.collection.updateOne({ _id: sr._id }, { $set: { state: 'closed' } });
    const job = (
      state: FieldsOf<typeof OpsJob>['state'],
      sourceType: FieldsOf<typeof OpsJob>['sourceType'],
    ) => ({
      sourceType,
      sourceId: sr._id,
      number: sr.number,
      departmentCode: 'sales',
      referredAt: new Date(),
      state,
      phase: 'completed' as const,
    });
    const opsSales = await OpsJob.create(job('closed', 'sales_request'));
    const opsOther = await OpsJob.create(job('closed', 'sus_initiative'));
    const fin = (sourceType: FieldsOf<typeof FinCase>['sourceType'], extra: Record<string, unknown>) =>
      FinCase.create({
        sourceType,
        sourceId: String(oid()),
        number: `N-${String(oid())}`,
        kind: 'approval_only',
        finState: 'under_review',
        receivedAt: new Date(),
        ...extra,
      });
    const medium = await fin('prc_request', { priority: 'medium' });
    const low = await fin('prc_request', { priority: 'low' });
    const urgent = await fin('prc_request', { priority: 'urgent' });
    const otherMedium = await fin('fin_request', { priority: 'medium' });
    const finSales = await fin('sales_request', { state: 'closed', stateAr: '' });
    // Settlements HR sent to Finance before the settlement kept its own copy of the account to pay (ERP-005).
    const employeeId = oid();
    await Employee.collection.insertOne({
      _id: employeeId,
      fullNameAr: 'موظف سابق',
      bank: { bankName: 'الراجحي', ibanEnc: 'x', ibanLast4: '7519' },
    });
    const eos = async (number: string, settlement: Record<string, unknown>) =>
      (
        await Offboarding.collection.insertOne({
          number,
          employeeId,
          state: 'approved',
          deletedAt: null,
          settlement,
        })
      ).insertedId;
    const eosAtFinance = await eos('EOS-2026-90001', { state: 'at_finance', netHalalas: 100 });
    const eosPaid = await eos('EOS-2026-90002', { state: 'paid', netHalalas: 100 });
    const eosComputed = await eos('EOS-2026-90003', { state: 'computed', netHalalas: 100 });
    const eosCopied = await eos('EOS-2026-90004', {
      state: 'at_finance',
      netHalalas: 100,
      bankName: 'الأهلي',
      bankLast4: '1111',
    });
    return {
      sr,
      opsSales,
      opsOther,
      medium,
      low,
      urgent,
      otherMedium,
      finSales,
      eosAtFinance,
      eosPaid,
      eosComputed,
      eosCopied,
    };
  }

  it('an old `closed` request fails to save before the repair and saves after it; Finance and Operations copies follow', async () => {
    const r = await oldRows();
    const before = (await SalesRequest.findById(r.sr._id))!;
    before.title = 'edited before the repair';
    await expect(before.save()).rejects.toThrow(/state/);

    const first = await applyBaseline();
    expect(first.repaired).toEqual({
      salesStates: 1,
      // DECISIONS §52 أ: no quote among these old rows, so nothing to raise to the executive.
      discountLevels: 0,
      opsMirrorStates: 1,
      settlementBanks: 2,
      financeMirrorStates: 1,
      financePriorities: 2,
    });

    const after = (await SalesRequest.findById(r.sr._id))!;
    expect(after.state).toBe('closed_success');
    after.title = 'edited after the repair';
    await expect(after.save()).resolves.toBeTruthy();

    const ops = await OpsJob.findById(r.opsSales._id).lean();
    expect(ops).toMatchObject({ state: 'closed_success', stateAr: SALES_REQUEST_STATE_AR.closed_success });
    // Another source's `closed` is its own state, not a retired sales state: untouched.
    expect((await OpsJob.findById(r.opsOther._id).lean())!.state).toBe('closed');
    const pri = async (id: unknown) => (await FinCase.findById(id).lean())!.priority;
    expect([await pri(r.medium._id), await pri(r.low._id), await pri(r.urgent._id)]).toEqual([
      'normal',
      'normal',
      'urgent',
    ]);
    // Only Procurement's codes are mapped; a department request's own value is Finance's and stays.
    expect(await pri(r.otherMedium._id)).toBe('medium');
    expect(await FinCase.findById(r.finSales._id).lean()).toMatchObject({
      state: 'closed_success',
      stateAr: SALES_REQUEST_STATE_AR.closed_success,
    });

    // A settlement at Finance or paid gets the account from the file; one HR has not sent, or one already copied, keeps its own.
    const bankOf = async (id: unknown) => (await Offboarding.findById(id).lean())!.settlement;
    expect(await bankOf(r.eosAtFinance)).toMatchObject({ bankName: 'الراجحي', bankLast4: '7519' });
    expect(await bankOf(r.eosPaid)).toMatchObject({ bankName: 'الراجحي', bankLast4: '7519' });
    expect((await bankOf(r.eosComputed))!.bankLast4).toBeUndefined();
    expect(await bankOf(r.eosCopied)).toMatchObject({ bankName: 'الأهلي', bankLast4: '1111' });

    // Each repaired row has one system audit entry naming the finding.
    const repairs = ['ERP-005', 'ERP-011', 'ERP-012'];
    const audits = await AuditLog.find({ 'meta.repair': { $in: repairs } }).lean();
    expect(audits).toHaveLength(7);
    for (const a of audits) expect(a).toMatchObject({ system: true, action: 'update' });

    // Idempotent: the next deploy's baseline finds nothing and writes nothing.
    const second = await applyBaseline();
    expect(second.repaired).toEqual({
      salesStates: 0,
      discountLevels: 0,
      opsMirrorStates: 0,
      settlementBanks: 0,
      financeMirrorStates: 0,
      financePriorities: 0,
    });
    expect(await AuditLog.countDocuments({ 'meta.repair': { $in: repairs } })).toBe(7);
  });
});

describe('QA 2026-12-14 — Finance reads no identity, salary, allowances or bank from the employee file [ERP-005]', () => {
  const api = (token: string) => ({
    get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
    post: (path: string, body: object) => request(app()).post(`/api/v1${path}`).set(auth(token)).send(body),
  });
  // Owner, 2026-12-15 (DECISIONS §41.2): the field rules of finance_staff and finance_manager, enforced by the server.
  const HIDDEN = ['identity', 'bank', 'basicSalaryHalalas', 'allowances', 'religion', 'birthDate'];
  const ALLOWED = ['fullNameAr', 'employeeNumber', 'departmentId', 'status', 'workEmail'];

  async function setup() {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const ops = await makeDepartment('ops', 'التشغيل');
    const hr = await as('qa5-hr@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
    const soon = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const created = await api(hr).post('/hr/employees', {
      firstNameAr: 'عمر',
      lastNameAr: 'الدوسري',
      gender: 'male',
      nationality: 'سعودي',
      religion: 'مسلم',
      birthDate: '1990-05-01',
      workEmail: 'qa5-emp@eayni.local',
      identity: { type: 'national_id', number: '1030000001', expiryDate: soon },
      hireDate: '2024-01-10',
      departmentId: String(ops._id),
      basicSalaryHalalas: 900_000,
      allowances: [{ type: 'سكن', amountHalalas: 200_000 }],
      bank: { bankName: 'الراجحي', iban: 'SA0380000000608010167519' },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await activateAccount('qa5-emp@eayni.local', created.body.temporaryPassword);
    return {
      employeeId: created.body._id as string,
      hr,
      finance: {
        finance_staff: await as('qa5-fs@eayni.local', [{ role: 'employee' }, { role: 'finance_staff' }]),
        finance_manager: await as('qa5-fm@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }]),
      },
      hrAndFinance: await as('qa5-hrfs@eayni.local', [
        { role: 'employee' },
        { role: 'hr_officer' },
        { role: 'finance_staff' },
      ]),
      deptMgr: await as('qa5-dm@eayni.local', [
        { role: 'employee' },
        { role: 'department_manager', departmentId: String(ops._id) },
      ]),
    };
  }

  it('the employee file shows Finance the directory fields only; HR, HR with Finance, and the department manager are unchanged', async () => {
    const { employeeId, hr, finance, hrAndFinance, deptMgr } = await setup();
    for (const [role, token] of Object.entries(finance)) {
      const res = await api(token).get(`/hr/employees/${employeeId}`);
      expect(res.status, role).toBe(200);
      for (const k of ALLOWED) expect(res.body[k], `${role} ${k}`).toBeDefined();
      for (const k of HIDDEN) expect(res.body[k], `${role} ${k}`).toBeUndefined();
      // Nothing masked is left either: no bank name, masked IBAN, identity type or masked number.
      const body = JSON.stringify(res.body);
      for (const s of ['الراجحي', '••••', 'national_id']) expect(body, `${role} ${s}`).not.toContain(s);
      // The job history follows the same rules.
      const hist = await api(token).get(`/hr/employees/${employeeId}/history`);
      expect(hist.status, role).toBe(200);
      for (const e of hist.body.items)
        for (const side of [e.from, e.to])
          for (const k of HIDDEN) expect(side?.[k], `${role} history ${k}`).toBeUndefined();
    }
    // A role that reveals a field wins over Finance's rule: HR with Finance sees what HR sees.
    for (const token of [hr, hrAndFinance]) {
      const res = await api(token).get(`/hr/employees/${employeeId}`);
      expect(res.body.identity).toMatchObject({ type: 'national_id', number: '1030000001' });
      expect(res.body.bank).toMatchObject({ bankName: 'الراجحي', iban: 'SA0380000000608010167519' });
      expect(res.body.basicSalaryHalalas).toBe(900_000);
      expect(res.body.allowances).toHaveLength(1);
    }
    // The department manager keeps the masked identity and bank, and no pay (go-live review E1).
    const dm = await api(deptMgr).get(`/hr/employees/${employeeId}`);
    expect(dm.body.identity).toMatchObject({ type: 'national_id', numberMasked: '••••••0001' });
    expect(dm.body.identity.number).toBeUndefined();
    expect(dm.body.bank).toEqual({ bankName: 'الراجحي', ibanMasked: 'SA••••••••••••••••••7519' });
    expect(dm.body.basicSalaryHalalas).toBeUndefined();
  });

  it('the employees export offers Finance no identity, salary, religion or birth date column, and refuses one asked for', async () => {
    const { finance } = await setup();
    const resources = async (token: string) =>
      (await api(token).get('/export/resources')).body.items as {
        resource: string;
        fields: { key: string }[];
      }[];
    // finance_staff has no export right on employees; finance_manager has, without the hidden columns.
    expect((await resources(finance.finance_staff)).find((r) => r.resource === 'employees')).toBeUndefined();
    const keys = (await resources(finance.finance_manager))
      .find((r) => r.resource === 'employees')!
      .fields.map((f) => f.key);
    expect(keys).toEqual(
      expect.arrayContaining(['employeeNumber', 'fullNameAr', 'departmentName', 'status']),
    );
    for (const k of [
      'identityType',
      'identityExpiry',
      'identity.number',
      'basicSalaryHalalas',
      'birthDate',
      'religion',
    ])
      expect(keys, k).not.toContain(k);
    for (const k of ['identityType', 'basicSalaryHalalas']) {
      const refused = await api(finance.finance_manager).post('/export', {
        resource: 'employees',
        fields: ['fullNameAr', k],
      });
      expect(refused.status, k).toBe(400);
    }
    const ok = await api(finance.finance_manager).post('/export', {
      resource: 'employees',
      fields: ['employeeNumber', 'fullNameAr'],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.total).toBeGreaterThanOrEqual(1);
  });

  it('the HR dashboard shows Finance no identity expiry, in its card, its list or its export; HR still sees them', async () => {
    const { hr, finance } = await setup();
    const hrDash = await api(hr).get('/hr/dashboard/hr');
    expect(hrDash.body.expiring.identities.d30).toBeGreaterThanOrEqual(1);
    expect(
      (await api(hr).get('/hr/dashboard/expiring?kind=identities')).body.items.length,
    ).toBeGreaterThanOrEqual(1);
    for (const [role, token] of Object.entries(finance)) {
      const dash = await api(token).get('/hr/dashboard/hr');
      expect(dash.status, role).toBe(200);
      expect(dash.body.expiring.identities, role).toBeUndefined();
      expect(dash.body.expiring.contracts, role).toBeDefined();
      const list = await api(token).get('/hr/dashboard/expiring?kind=identities');
      expect(list.status, role).toBe(200);
      expect(list.body.items, role).toEqual([]);
      const expired = await api(token).get('/hr/dashboard/expiring?kind=expired');
      expect(
        expired.body.items.filter((r: { kind: string }) => r.kind === 'identities'),
        role,
      ).toEqual([]);
    }
    const rows = await api(finance.finance_manager).post('/export', {
      resource: 'hr.documents_expiring',
      fields: ['kindAr', 'fullNameAr'],
      filters: { kind: 'identities' },
    });
    expect(rows.status).toBe(200);
    expect(rows.body.total).toBe(0);
  });
});
