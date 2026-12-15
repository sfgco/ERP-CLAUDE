import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { WORKFLOW_ACTOR_AR, WORKFLOW_FIELD_AR } from '@eayni/shared';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../test/helpers';
import { baselineDefinitions } from '../bootstrap';
import { setSetting } from './settings/service';
import { SYSTEM_ACTOR } from './http/context';
import { plainIp } from './http/origin';
import { SalesRequest } from '../modules/sales/requests.model';
import { AuditLog } from './audit/model';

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

  it('every response of the distribution, web and /api, carries the security headers; the CSP is Report-Only [ERP-018]', () => {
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
    // Not enforced yet: blob: documents inherit the policy and the Governance print runs inline script (DECISIONS §41.7).
    expect(sec.ContentSecurityPolicy).toBeUndefined();
    const csp = cfg.CustomHeadersConfig.Items.find(
      (h) => h.Header === 'Content-Security-Policy-Report-Only',
    )!;
    expect(csp.Override).toBe(true);
    const directives = Object.fromEntries(
      csp.Value.split(';').map((d) => {
        const [name, ...values] = d.trim().split(/\s+/);
        return [name, values];
      }),
    );
    expect(directives['default-src']).toEqual(["'self'"]);
    expect(directives['script-src']).toEqual(["'self'"]);
    expect(directives['object-src']).toEqual(["'none'"]);
    expect(directives['base-uri']).toEqual(["'self'"]);
    expect(directives['frame-ancestors']).toBeUndefined(); // ignored in Report-Only; X-Frame-Options does it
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
