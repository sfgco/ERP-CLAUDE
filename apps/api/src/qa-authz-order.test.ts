import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from './test/helpers';
import { setSetting } from './core/settings/service';
import { SYSTEM_ACTOR } from './core/http/context';
import { User } from './core/auth/model';
import { OpsTeam } from './modules/ops/model';
import { FinDelegate } from './modules/finance/requests.model';
import { perRequest, rememberPerRequest } from './core/http/requestMemo';

/**
 * QA sweep 2026-12, findings API-2 and API-3 [CLAUDE.md golden rule 1; «Architecture»: routes parse, authorize, call
 * the service]: a write route checks who may call it before it reads the body or looks the record up. An account
 * that may not touch the resource is told 403 — never 400 «بيانات غير صالحة» (which shows the body's shape) and never
 * 404 — and an account that holds the right still gets the same 400 or 404 as before.
 */
const UNKNOWN = 'aaaaaaaaaaaaaaaaaaaaaaaa';
type Method = 'post' | 'put' | 'patch' | 'delete';
type Row = [Method, string];

/** API-2: every write fixed in this slice, sent with an empty body. */
const API2: Row[] = [
  // Operations [OPS §2.3, §5, §7; SUS §10]
  ['put', '/ops/settings/ops.cities'],
  ['post', '/ops/teams'],
  ['put', `/ops/teams/${UNKNOWN}`],
  ['post', '/ops/weights'],
  ['post', `/ops/weights/${UNKNOWN}/correct`],
  ['put', '/ops/materials'],
  ['post', '/ops/containers'],
  ['post', '/ops/containers/move'],
  ['post', '/ops/containers/receive'],
  ['post', '/ops/containers/import'],
  ['post', '/ops/containers/labels'],
  ['post', `/ops/containers/${UNKNOWN}/photos`],
  ['patch', `/ops/containers/${UNKNOWN}`],
  ['post', '/ops/vehicles'],
  ['post', '/ops/vehicles/bookings'],
  ['post', `/ops/vehicles/bookings/${UNKNOWN}/cancel`],
  ['patch', `/ops/vehicles/${UNKNOWN}`],
  ['post', `/ops/vehicles/${UNKNOWN}/status`],
  ['post', '/ops/reports/monthly/notes'],
  ['post', '/ops/reports/monthly/evidence'],
  ['post', '/ops/reports/monthly/app-counts'],
  // NUM2 [POL-ADM-001; DECISIONS §47 «NUM2: التشغيل»]: «إصدار نهائي», «إصدار معدّل» and «إلغاء» of the monthly report
  ['post', '/ops/reports/monthly/issue'],
  ['post', `/ops/reports/monthly/issued/${UNKNOWN}/amend`],
  ['post', `/ops/reports/monthly/issued/${UNKNOWN}/cancel`],
  // the intake's and the visits' desk steps, and moving a visit (the review of QA-d)
  ['patch', `/ops/requests/sales_request/${UNKNOWN}`],
  ['post', `/ops/requests/sales_request/${UNKNOWN}/actions`],
  ['post', `/ops/requests/sales_request/${UNKNOWN}/tasks`],
  ['patch', `/ops/requests/sales_request/${UNKNOWN}/tasks/${UNKNOWN}`],
  ['post', `/ops/requests/sales_request/${UNKNOWN}/contacted`],
  ['post', `/ops/requests/sales_request/${UNKNOWN}/visits`],
  ['post', `/ops/visits/${UNKNOWN}/move`],
  // Sales service requests [SAL §5, §6]
  ['patch', `/sales/requests/${UNKNOWN}`],
  ['post', `/sales/requests/${UNKNOWN}/transition`],
  ['post', `/sales/requests/${UNKNOWN}/stage-log/${UNKNOWN}/delay-reason`],
  ['post', `/sales/requests/${UNKNOWN}/inspections`],
  ['post', `/sales/requests/${UNKNOWN}/assessments`],
  ['post', `/sales/requests/${UNKNOWN}/tasks`],
  ['patch', `/sales/requests/${UNKNOWN}/tasks/${UNKNOWN}`],
  // Finance [FIN §3, §4, §6, §12, §14.9]
  ['put', '/finance/settings/finance.monthlyCutoffDay'],
  ['post', '/finance/cost-centres'],
  ['put', `/finance/cost-centres/${UNKNOWN}`],
  ['post', '/finance/delegates'],
  ['post', '/finance/statements'],
  ['post', `/finance/payments/${UNKNOWN}/reverse`],
  ['post', '/finance/ledger-exports'],
  ['post', '/finance/requests'],
  ['put', `/finance/cases/sales_request/${UNKNOWN}/figures`],
  ['post', `/finance/cases/sales_request/${UNKNOWN}/actions`],
  ['post', `/finance/cases/sales_request/${UNKNOWN}/payments`],
  ['post', `/finance/custodies/${UNKNOWN}/return`],
  // Procurement [PRC §3, §6, §8]
  ['put', '/procurement/settings/procurement.units'],
  ['post', '/procurement/targets'],
  ['put', `/procurement/suppliers/${UNKNOWN}/profile`],
  ['post', '/procurement/supplier-requests'],
  ['post', `/procurement/supplier-requests/${UNKNOWN}/decision`],
  ['post', `/procurement/invoices/${UNKNOWN}/answer`],
  ['post', '/procurement/requests'],
  ['patch', `/procurement/inbox/prc_request/${UNKNOWN}`],
  ['post', `/procurement/inbox/prc_request/${UNKNOWN}/actions`],
  // «قائمة أسعار الحاويات والتوصيل» [DECISIONS §51]
  ['post', '/procurement/prices/items'],
  ['patch', `/procurement/prices/items/${UNKNOWN}`],
  ['post', `/procurement/prices/items/${UNKNOWN}/status`],
  ['post', `/procurement/prices/items/${UNKNOWN}/prices`],
  ['post', '/procurement/prices/reviews'],
  ['post', '/procurement/prices/import/preview'],
  ['post', '/procurement/prices/import/apply'],
  // Marketing [MKT §4, §14]
  ['post', '/marketing/campaign-files'],
  ['post', `/marketing/campaign-files/${UNKNOWN}/versions`],
  ['post', '/marketing/team-files'],
  ['post', `/marketing/team-files/${UNKNOWN}/versions`],
  // Sustainability [SUS §6.2, §10, §13]
  ['post', '/sustainability/receipts'],
  ['post', `/sustainability/receipts/${UNKNOWN}/correct`],
  ['post', `/sustainability/initiatives/${UNKNOWN}/revenue`],
  ['post', `/sustainability/revenue/${UNKNOWN}/decision`],
  // Leads [CS §6.8; SAL §3] and the share policy [CS §6.6]
  ['post', '/crm/leads'],
  ['put', '/cs/share-policy'],
];

/** API-3: the writes that looked the record up first, sent with a key or an id that does not exist. */
const API3: Row[] = [
  ['put', '/finance/settings/finance.noSuchSetting'],
  ['post', `/procurement/invoices/${UNKNOWN}/send`],
  ['delete', `/procurement/invoices/${UNKNOWN}`],
];

const send = (token: string, [method, path]: Row) =>
  request(testApp())[method](`/api/v1${path}`).set(auth(token)).send({});

const idOf = async (email: string) => (await User.findOne({ email }).select('_id').lean())!._id;

async function account(
  email: string,
  roles: Parameters<typeof makeUser>[1],
  extra: Record<string, unknown> = {},
) {
  await makeUser(email, roles, extra);
  return loginAs(email);
}

/** Every row whose answer is not `status`, as «METHOD path → status» lines, so a failure names the routes. */
async function notAnswering(token: string, rows: Row[], status: number): Promise<string[]> {
  const wrong: string[] = [];
  for (const row of rows) {
    const res = await send(token, row);
    if (res.status !== status)
      wrong.push(`${row[0].toUpperCase()} ${row[1]} → ${res.status} ${JSON.stringify(res.body)}`);
  }
  return wrong;
}

describe('QA API-2, API-3 — a write checks the caller before the body and the record [CLAUDE.md golden rule 1]', () => {
  it('API-2: an account that may not touch the resource gets 403 for an empty body, never 400', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const plain = await account('qa-authz-plain@eayni.local', [{ role: 'employee' }]);
    expect(await notAnswering(plain, API2, 403)).toEqual([]);
  });

  it("a refused vehicle status keeps the service's words: «إيقاف» names the manager, any other status the generic refusal", async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const plain = await account('qa-authz-plain-v@eayni.local', [{ role: 'employee' }]);
    const status = (body: Record<string, unknown>) =>
      request(testApp()).post(`/api/v1/ops/vehicles/${UNKNOWN}/status`).set(auth(plain)).send(body);
    const stop = await status({ status: 'unavailable', reason: 'تعطل' });
    expect(stop.status).toBe(403);
    expect(stop.body.error.message).toBe('إيقاف المركبة لمدير التشغيل');
    const other = await status({ status: 'maintenance', reason: 'صيانة' });
    expect(other.status).toBe(403);
    expect(other.body.error.message).toBe('ليست لديك صلاحية لهذا الإجراء');
  });

  it("the gate's answer is reused once its request turns the memo on, never by a copy of the request or without it", async () => {
    let calls = 0;
    const count = async () => ++calls;
    const req = {};
    expect([await perRequest(req, 'k', count), await perRequest(req, 'k', count)]).toEqual([1, 2]);
    rememberPerRequest(req);
    expect([await perRequest(req, 'k', count), await perRequest(req, 'k', count)]).toEqual([3, 3]);
    expect(await perRequest(req, 'other', count)).toBe(4);
    expect(await perRequest({ ...req }, 'k', count)).toBe(5);
  });

  it('API-3: an account that may not touch the resource gets 403 for an unknown key or id, never 404', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const plain = await account('qa-authz-plain3@eayni.local', [{ role: 'employee' }]);
    expect(await notAnswering(plain, API3, 403)).toEqual([]);
  });

  it('an account that holds the right still gets the old 400 for an empty body, and 404 for an unknown record', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    const ops = await makeDepartment('ops', 'التشغيل');
    const sales = await makeDepartment('sales', 'المبيعات');
    const procurement = await makeDepartment('procurement', 'المشتريات');
    const marketing = await makeDepartment('marketing', 'التسويق');
    const cs = await makeDepartment('cs', 'خدمة العملاء');
    const manager = (departmentId: unknown) => [
      { role: 'employee' },
      { role: 'department_manager', departmentId: String(departmentId) },
    ];
    const t = {
      // «مدير التشغيل» by implication, and a department manager for Finance's delegates.
      opsManager: await account('qa-authz-opsmgr@eayni.local', manager(ops._id), { departmentId: ops._id }),
      // «الموظف الميداني» by membership: the movement gate lets field staff through.
      opsField: await account('qa-authz-field@eayni.local', [{ role: 'employee' }], {
        departmentId: ops._id,
      }),
      salesRep: await account('qa-authz-rep@eayni.local', [{ role: 'employee' }], {
        departmentId: sales._id,
      }),
      finance: await account('qa-authz-finmgr@eayni.local', [
        { role: 'employee' },
        { role: 'finance_manager' },
      ]),
      procurement: await account('qa-authz-prcmgr@eayni.local', manager(procurement._id), {
        departmentId: procurement._id,
      }),
      marketing: await account('qa-authz-mkt@eayni.local', [{ role: 'employee' }], {
        departmentId: marketing._id,
      }),
      cs: await account('qa-authz-cs@eayni.local', [{ role: 'employee' }], { departmentId: cs._id }),
      executive: await account('qa-authz-ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
      // Outside Operations but on one of its teams: the movement gate's widest door.
      teamMember: await account('qa-authz-team@eayni.local', [{ role: 'employee' }]),
      // A delegate of Marketing, not its manager: the statement gate's widest door.
      delegate: await account('qa-authz-delegate@eayni.local', [{ role: 'employee' }], {
        departmentId: marketing._id,
      }),
    };
    const teamMember = await idOf('qa-authz-team@eayni.local');
    await OpsTeam.create({ nameAr: 'فريق تجريبي', memberUserIds: [teamMember] });
    await FinDelegate.create({
      departmentId: marketing._id,
      userId: await idOf('qa-authz-delegate@eayni.local'),
      byUserId: await idOf('qa-authz-ceo@eayni.local'),
      from: new Date(),
    });
    const cases: [string, Row, number][] = [
      [t.opsManager, ['post', '/ops/containers'], 400],
      [t.opsManager, ['post', '/ops/teams'], 400],
      [t.opsManager, ['post', '/ops/reports/monthly/notes'], 400],
      [t.opsManager, ['post', '/ops/reports/monthly/issue'], 400],
      [t.opsManager, ['post', `/ops/reports/monthly/issued/${UNKNOWN}/amend`], 400],
      [t.opsManager, ['post', `/ops/reports/monthly/issued/${UNKNOWN}/cancel`], 400],
      [t.opsField, ['post', '/ops/containers/move'], 400],
      [t.salesRep, ['post', `/sales/requests/${UNKNOWN}/transition`], 400],
      [t.finance, ['post', '/finance/cost-centres'], 400],
      [t.finance, ['post', `/finance/payments/${UNKNOWN}/reverse`], 400],
      [t.opsManager, ['post', '/finance/delegates'], 400],
      [t.finance, ['put', '/finance/settings/finance.noSuchSetting'], 404],
      [t.procurement, ['post', '/procurement/targets'], 400],
      [t.procurement, ['post', `/procurement/invoices/${UNKNOWN}/send`], 404],
      [t.procurement, ['delete', `/procurement/invoices/${UNKNOWN}`], 404],
      [t.marketing, ['post', '/marketing/campaign-files'], 400],
      [t.marketing, ['post', '/marketing/team-files'], 400],
      [t.finance, ['post', `/sustainability/revenue/${UNKNOWN}/decision`], 400],
      [t.cs, ['post', '/crm/leads'], 400],
      [t.executive, ['put', '/cs/share-policy'], 400],
      [t.opsManager, ['post', `/ops/requests/sales_request/${UNKNOWN}/actions`], 400],
      [t.opsManager, ['post', `/ops/visits/${UNKNOWN}/move`], 400],
      [t.teamMember, ['post', '/ops/containers/move'], 400],
      [t.finance, ['post', `/finance/cases/sales_request/${UNKNOWN}/actions`], 400],
      [t.finance, ['post', `/finance/custodies/${UNKNOWN}/return`], 400],
      [t.delegate, ['post', '/finance/statements'], 400],
      [t.procurement, ['post', `/procurement/inbox/prc_request/${UNKNOWN}/actions`], 400],
      [t.procurement, ['post', '/procurement/prices/items'], 400],
      [t.procurement, ['post', `/procurement/prices/items/${UNKNOWN}/prices`], 400],
      [t.procurement, ['post', '/procurement/prices/import/apply'], 400],
      [t.opsManager, ['post', '/procurement/prices/reviews'], 400],
    ];
    const wrong: string[] = [];
    for (const [token, row, status] of cases) {
      const res = await send(token, row);
      if (res.status !== status)
        wrong.push(
          `${row[0].toUpperCase()} ${row[1]} → ${res.status} (expected ${status}) ${JSON.stringify(res.body)}`,
        );
    }
    expect(wrong).toEqual([]);
  });
});
