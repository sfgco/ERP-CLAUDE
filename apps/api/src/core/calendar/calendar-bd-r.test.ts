import { describe, expect, it } from 'vitest';
import { DEFAULT_CALENDAR_SHARED_RULES } from '@eayni/shared';
import { loginAs, makeDepartment, makeUser } from '../../test/helpers';
import { prcApi as api, prcSetup, sentRequest } from '../../test/prcFixtures';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { Department } from '../org/model';
import { registerSharedCalendarSource } from './sharedRules';

/**
 * BD-r (b) — «التقويم المشترك» for every department [MKT §9; EP §13; DECISIONS §35 BD-r (b); §40 Q23, Q24]. The
 * reviewer's note: «يعرض أحداث كل الأقسام اللي يحق للقارئ يقراها، ومعه فلتر «القسم» باسم القسم. والتقويم الداخلي لكل قسم
 * يبقى مثل ما هو». The filter is the server's: it only narrows what each reader already reads, never widens it. Names and
 * records are invented.
 */
const DAY = 86_400_000;
const at = (days: number) => ({
  startAt: new Date(Date.now() + days * DAY).toISOString(),
  endAt: new Date(Date.now() + days * DAY + 3_600_000).toISOString(),
});
const range = () =>
  `from=${new Date(Date.now() - DAY).toISOString()}&to=${new Date(Date.now() + 30 * DAY).toISOString()}`;

async function setup() {
  const fx = await prcSetup();
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const noura = await makeUser('noura@eayni.local', [{ role: 'employee' }], { departmentId: hr._id });
  // An MKT §9 occasion of Marketing with Sales taking part.
  const occasion = await api(fx.t.lama).post('/calendar/events', {
    title: 'معرض البيئة التجريبي',
    type: 'event',
    shared: true,
    eventKind: 'معرض',
    responsibleDepartmentId: String(fx.dept.marketing._id),
    participatingDepartmentIds: [String(fx.dept.sales._id)],
    ...at(3),
  });
  expect(occasion.status, JSON.stringify(occasion.body)).toBe(201);
  // A Sales meeting on a purchase request: the rules add Sales and Procurement.
  const purchase = await sentRequest(fx.t.sultan, {
    typeCode: 'services',
    items: [{ description: 'مورد نقل حاويات لعميل تجريبي', quantity: 1, unit: 'خدمة' }],
    salesServiceType: 'containerSale',
  });
  const byRule = await api(fx.t.sultan).post('/calendar/events', {
    title: 'اجتماع تنسيق التوريد',
    link: { type: 'prc_request', id: purchase.number },
    ...at(4),
  });
  expect(byRule.status, JSON.stringify(byRule.body)).toBe(201);
  expect(byRule.body.sharedRuleKeys).toEqual(['sales_purchase_request']);
  // A plain meeting of the Sales manager: «التقويم» only, never «التقويم المشترك».
  const plain = await api(fx.t.sultan).post('/calendar/events', { title: 'اجتماع داخلي', ...at(5) });
  expect(plain.status).toBe(201);
  return {
    ...fx,
    hr,
    noura: await loginAs(noura.email),
    ev: {
      occasion: occasion.body._id as string,
      byRule: byRule.body._id as string,
      plain: plain.body._id as string,
    },
  };
}

const sharedIds = async (token: string, departmentId?: unknown) => {
  const r = await api(token).get(
    `/calendar/events?${range()}&shared=true${departmentId ? `&departmentId=${String(departmentId)}` : ''}`,
  );
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return (r.body.items as { _id: string }[]).map((e) => String(e._id));
};

describe('BD-r (b) — «القسم» in «التقويم المشترك»', () => {
  it('the executive reads every department’s shared events and narrows them by department, on the server', async () => {
    const fx = await setup();
    const { occasion, byRule, plain } = fx.ev;
    const all = await sharedIds(fx.t.ceo);
    expect(all).toEqual(expect.arrayContaining([occasion, byRule]));
    expect(all).not.toContain(plain);
    // MKT §9's occasion is its responsible and participating departments'; the rule's event the departments it added.
    expect(await sharedIds(fx.t.ceo, fx.dept.marketing._id)).toEqual([occasion]);
    expect(await sharedIds(fx.t.ceo, fx.dept.procurement._id)).toEqual([byRule]);
    expect((await sharedIds(fx.t.ceo, fx.dept.sales._id)).sort()).toEqual([occasion, byRule].sort());
    expect(await sharedIds(fx.t.ceo, fx.dept.ops._id)).toEqual([]);
    expect(await sharedIds(fx.t.ceo, fx.hr._id)).toEqual([]);
  });

  it('the filter never widens what a reader reads: each department’s members still see only their own shared events', async () => {
    const fx = await setup();
    const { occasion, byRule } = fx.ev;
    // Procurement reads the rule's event, not Marketing's occasion — not even with «المبيعات» chosen.
    expect(await sharedIds(fx.t.talal)).toEqual([byRule]);
    expect(await sharedIds(fx.t.talal, fx.dept.sales._id)).toEqual([byRule]);
    expect(await sharedIds(fx.t.talal, fx.dept.marketing._id)).toEqual([]);
    // Marketing reads its occasion, not Sales' purchase-request meeting.
    expect(await sharedIds(fx.t.lama, fx.dept.marketing._id)).toEqual([occasion]);
    expect(await sharedIds(fx.t.lama, fx.dept.procurement._id)).toEqual([]);
    // The Sales manager reads both, one by each filter.
    expect(await sharedIds(fx.t.sultan, fx.dept.marketing._id)).toEqual([occasion]);
    expect(await sharedIds(fx.t.sultan, fx.dept.procurement._id)).toEqual([byRule]);
    // HR reads neither, whatever it chooses.
    for (const d of [undefined, fx.dept.marketing._id, fx.dept.sales._id])
      expect(await sharedIds(fx.noura, d)).toEqual([]);
  });

  it('a department that is not in the org structure, or a malformed one, is refused with an Arabic message', async () => {
    const fx = await setup();
    const bad = await api(fx.t.ceo).get(`/calendar/events?${range()}&shared=true&departmentId=abc`);
    expect(bad.status).toBe(400);
    const missing = await api(fx.t.ceo).get(
      `/calendar/events?${range()}&shared=true&departmentId=${'0'.repeat(24)}`,
    );
    expect(missing.status).toBe(400);
    expect(missing.body.error.message).toBe('القسم غير موجود في الهيكل التنظيمي');
    expect(missing.body.error.details).toEqual([{ path: 'departmentId', message: 'اختر قسمًا من القائمة' }]);
    // A deleted department is not in the structure either.
    await Department.updateOne({ _id: fx.hr._id }, { $set: { deletedAt: new Date() } });
    expect(
      (await api(fx.t.ceo).get(`/calendar/events?${range()}&shared=true&departmentId=${fx.hr._id}`)).status,
    ).toBe(400);
  });

  it('each department’s own calendar («التقويم») keeps its filter: the event’s department calendars only', async () => {
    const fx = await setup();
    const own = async (departmentId: unknown) => {
      const r = await api(fx.t.ceo).get(
        `/calendar/events?${range()}&include=none&departmentId=${String(departmentId)}`,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return (r.body.items as { _id: string }[]).map((e) => String(e._id));
    };
    // The rule's event is in no department calendar; the occasion is in Marketing's and Sales'.
    expect(await own(fx.dept.procurement._id)).not.toContain(fx.ev.byRule);
    expect(await own(fx.dept.marketing._id)).toContain(fx.ev.occasion);
    // An unknown department there answers an empty list, as before (no 400 as in «التقويم المشترك»). The modules' own
    // items are left out (`include=none`): these fixtures have no Sustainability department, whose source refuses that.
    expect(await own('0'.repeat(24))).toEqual([]);
  });

  it('a module’s items are kept by the filter only for the departments the module names on them', async () => {
    const fx = await setup();
    const startAt = new Date(Date.now() + 2 * DAY);
    const item = (id: string, departmentIds?: string[]) => ({
      _id: id,
      title: 'زيارة تجريبية',
      type: 'visit',
      status: 'scheduled',
      startAt,
      endAt: new Date(startAt.getTime() + 3_600_000),
      allDay: false,
      readOnly: true as const,
      ...(departmentIds ? { departmentIds } : {}),
    });
    registerSharedCalendarSource('bdr_probe', async (req) =>
      req.auth.user.email === 'talal@eayni.local'
        ? [item('probe-tagged', [String(fx.dept.procurement._id)]), item('probe-untagged')]
        : [],
    );
    await setSetting(
      'calendar.sharedRules',
      [
        ...DEFAULT_CALENDAR_SHARED_RULES,
        { key: 'bdr_probe', labelAr: 'قاعدة تجريبية', source: 'bdr_probe', departmentCodes: ['procurement'] },
      ],
      SYSTEM_ACTOR,
    );
    expect(await sharedIds(fx.t.talal)).toEqual(expect.arrayContaining(['probe-tagged', 'probe-untagged']));
    const procurement = await sharedIds(fx.t.talal, fx.dept.procurement._id);
    expect(procurement).toContain('probe-tagged');
    expect(procurement).not.toContain('probe-untagged');
    const sales = await sharedIds(fx.t.talal, fx.dept.sales._id);
    expect(sales).not.toContain('probe-tagged');
    expect(sales).not.toContain('probe-untagged');
  });

  it('the meta lists every department of the org structure by its Arabic name, for any reader; who reads the calendar is unchanged', async () => {
    const fx = await setup();
    const expected = (await Department.find({ deletedAt: null }).select('nameAr').lean())
      .map((d) => d.nameAr)
      .sort((a, b) => a.localeCompare(b, 'ar'));
    for (const token of [fx.t.ceo, fx.t.talal, fx.noura]) {
      const meta = (await api(token).get('/calendar/shared/meta')).body;
      expect(meta.filterDepartments.map((d: { nameAr: string }) => d.nameAr)).toEqual(expected);
      expect(meta.filterDepartments.every((d: { _id: string }) => /^[0-9a-f]{24}$/.test(d._id))).toBe(true);
    }
    expect((await api(fx.noura).get('/calendar/shared/meta')).body).toMatchObject({
      member: false,
      reader: false,
    });
    expect((await api(fx.t.talal).get('/calendar/shared/meta')).body).toMatchObject({ reader: true });
  });
});
