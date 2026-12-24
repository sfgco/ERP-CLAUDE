import { describe, expect, it } from 'vitest';
import { DEFAULT_CALENDAR_SHARED_RULES, SETTING_DEFINITIONS, calendarSharedRulesSchema } from '@eayni/shared';
import { loginAs, makeDepartment, makeUser } from '../../test/helpers';
import {
  prcApi as api,
  prcSetup,
  sentRequest,
  ticketAtProcurement,
  upload,
  type PrcFx,
} from '../../test/prcFixtures';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { Notification } from '../notifications/model';
import { AuditLog } from '../audit/model';
import { runEventReminders } from './jobs';
import { CalendarEvent } from './model';
import { applySharedRules, registerSharedCalendarSource } from './sharedRules';

/**
 * EP7 — «التقويم» and «التقويم المشترك» [EP §13; MKT §9; SAL §6, §6.3, §9; PRC §2; DECISIONS §40 Q22–Q24]. The owner's
 * note: «تحسين خط العنوان (خاص بالاجتماعات الداخلية لفريق المبيعات)» and «قسم المبيعات مع (المشتريات + التسويق …) أو
 * (مشتريات فقط …) (التشغيل في حال تم توقيع عقد …)». Every rule is checked with a user it lets in and one it keeps out;
 * the server decides, and a department the rules add sees an event only while the linked record's module lets the
 * viewer read that record. Names, numbers and records are invented.
 */

const DAY = 86_400_000;
const at = (days: number, hours = 1) => ({
  startAt: new Date(Date.now() + days * DAY).toISOString(),
  endAt: new Date(Date.now() + days * DAY + hours * 3_600_000).toISOString(),
});
const range = () =>
  `from=${new Date(Date.now() - DAY).toISOString()}&to=${new Date(Date.now() + 30 * DAY).toISOString()}`;
const ids = (r: { body: { items: { _id: string }[] } }) => r.body.items.map((e) => String(e._id));
const list = async (token: string, shared = false) => {
  const r = await api(token).get(`/calendar/events?${range()}${shared ? '&shared=true' : ''}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return ids(r);
};
const sorted = (xs: unknown[]) => xs.map(String).sort();

/** The Procurement fixtures, plus a second Sales rep (fahad) and an HR outsider (noura). */
async function setup() {
  const fx = await prcSetup();
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const fahad = await makeUser('fahad@eayni.local', [{ role: 'employee' }], {
    departmentId: fx.dept.sales._id,
  });
  const noura = await makeUser('noura@eayni.local', [{ role: 'employee' }], { departmentId: hr._id });
  return {
    ...fx,
    hr,
    u: { ...fx.u, fahad, noura },
    t: { ...fx.t, fahad: await loginAs(fahad.email), noura: await loginAs(noura.email) },
  };
}
type Fx = Awaited<ReturnType<typeof setup>>;

const CONTAINERS = {
  count: 30,
  containerType: 'حاوية 1100 لتر',
  visitCount: 1,
  materialCodes: ['none'],
  requestedDeliveryDate: '2027-06-30T09:00:00+03:00',
};
async function customerOf(fx: Fx | PrcFx, phone: string) {
  const c = await api(fx.t.reem).post('/crm/customers', {
    nameAr: `شركة تجريبية ${phone.slice(-2)}`,
    source: 'field_visits',
    phone,
    region: 'الرياض',
    city: 'الرياض',
  });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  return c.body._id as string;
}
/** A container sale of the rep, still with Sales («جديد»); `toProcurement` moves it to Procurement. */
async function containerSale(fx: Fx) {
  const made = await api(fx.t.reem).post('/sales/requests', {
    type: 'containerSale',
    customerId: await customerOf(fx, '0500000191'),
    details: CONTAINERS,
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return { id: made.body._id as string, number: made.body.number as string };
}
async function toProcurement(fx: Fx, id: string) {
  for (const transition of ['start_quote', 'send_quote', 'customer_approve', 'send_to_procurement']) {
    const res = await api(fx.t.reem).post(`/sales/requests/${id}/transition`, { transition });
    expect(res.status, `${transition} ${JSON.stringify(res.body)}`).toBe(200);
  }
}
const event = (extra: Record<string, unknown> = {}) => ({ title: 'اجتماع تنسيق', ...at(3), ...extra });

describe('EP7 — the setting', () => {
  it('«calendar.sharedRules»: the three rules of the note, provisional; a rule names a link type or a source, never both', () => {
    expect(SETTING_DEFINITIONS['calendar.sharedRules']).toMatchObject({
      provisional: true,
      group: 'general',
    });
    expect(SETTING_DEFINITIONS['calendar.sharedRules'].default).toEqual(DEFAULT_CALENDAR_SHARED_RULES);
    const departmentsOf = (key: string) =>
      DEFAULT_CALENDAR_SHARED_RULES.find((r) => r.key === key)?.departmentCodes;
    expect(departmentsOf('sales_marketing_purchase_request')).toEqual(['sales', 'procurement', 'marketing']);
    expect(departmentsOf('sales_marketing_procurement_ticket')).toEqual([
      'sales',
      'procurement',
      'marketing',
    ]);
    expect(departmentsOf('sales_request_procurement')).toEqual(['sales', 'procurement']);
    expect(departmentsOf('sales_purchase_request')).toEqual(['sales', 'procurement']);
    expect(departmentsOf('sales_contract_operations')).toEqual(['sales', 'ops']);
    const rule = { key: 'x_rule', labelAr: 'قاعدة', departmentCodes: ['sales'] };
    expect(calendarSharedRulesSchema.safeParse([{ ...rule, linkType: 'sales_request' }]).success).toBe(true);
    expect(calendarSharedRulesSchema.safeParse([{ ...rule, source: 'ops_visits' }]).success).toBe(true);
    expect(calendarSharedRulesSchema.safeParse([rule]).success).toBe(false);
    expect(
      calendarSharedRulesSchema.safeParse([{ ...rule, linkType: 'sales_request', source: 'ops_visits' }])
        .success,
    ).toBe(false);
    expect(
      calendarSharedRulesSchema.safeParse([
        { ...rule, linkType: 'a' },
        { ...rule, linkType: 'b' },
      ]).success,
    ).toBe(false);
    expect(
      calendarSharedRulesSchema.safeParse([{ ...rule, linkType: 'a', departmentCodes: [] }]).success,
    ).toBe(false);
  });
});

describe('EP7 — «اجتماع داخلي للقسم» and the title line [DECISIONS §40 Q22]', () => {
  it('every member of the department sees it and is invited without being named; another department never; members read, the organizer edits', async () => {
    const fx = await setup();
    const made = await api(fx.t.reem).post(
      '/calendar/events',
      event({ title: 'اجتماع فريق المبيعات الأسبوعي', departmentMeeting: true, location: 'قاعة الاجتماعات' }),
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ departmentMeeting: true, ruleDepartmentIds: [] });
    expect(sorted(made.body.departmentIds)).toEqual([String(fx.dept.sales._id)]);
    const id = made.body._id as string;
    expect(await AuditLog.exists({ resource: 'calendar', resourceId: id, action: 'create' })).toBeTruthy();
    // Invited: the department's members, not the organizer, not another department.
    for (const u of [fx.u.fahad, fx.u.sultan])
      expect(await Notification.exists({ userId: u._id, type: 'meeting.created' })).toBeTruthy();
    for (const u of [fx.u.reem, fx.u.talal, fx.u.noura])
      expect(await Notification.exists({ userId: u._id, type: 'meeting.created' })).toBeFalsy();
    // Allowed: a member who was not named reads it, with the organizer's name for the title line.
    expect(await list(fx.t.fahad)).toContain(id);
    const one = await api(fx.t.fahad).get(`/calendar/events/${id}`);
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({
      viewAs: 'department',
      readOnly: true,
      ownerNameAr: 'reem',
      departmentMeeting: true,
    });
    const row = (await api(fx.t.fahad).get(`/calendar/events?${range()}`)).body.items.find(
      (e: { _id: string }) => e._id === id,
    );
    expect(row).toMatchObject({
      ownerNameAr: 'reem',
      readOnly: true,
      viewAs: 'department',
      location: 'قاعة الاجتماعات',
    });
    // Refused: another department's member, in the list and by id.
    expect(await list(fx.t.talal)).not.toContain(id);
    expect((await api(fx.t.talal).get(`/calendar/events/${id}`)).status).toBe(404);
    // A member reads it and changes nothing; the organizer reschedules it and every member is told.
    expect((await api(fx.t.fahad).patch(`/calendar/events/${id}`, { status: 'done' })).status).toBe(403);
    expect((await api(fx.t.reem).get(`/calendar/events/${id}`)).body).toMatchObject({
      viewAs: 'edit',
      readOnly: false,
    });
    const moved = await api(fx.t.reem).patch(`/calendar/events/${id}`, at(4));
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await Notification.exists({ userId: fx.u.fahad._id, titleAr: 'أُعيدت جدولة موعد' })).toBeTruthy();
    expect(
      (
        await api(fx.t.reem).patch(`/calendar/events/${id}`, {
          departmentIds: [String(fx.dept.procurement._id)],
        })
      ).status,
    ).toBe(400);
    // The reminder reaches every member of the department.
    await CalendarEvent.updateOne(
      { _id: id },
      { $set: { startAt: new Date(Date.now() + 30 * 60_000), endAt: new Date(Date.now() + 90 * 60_000) } },
    );
    expect(await runEventReminders()).toBe(1);
    expect(await Notification.exists({ userId: fx.u.fahad._id, type: 'meeting.reminder' })).toBeTruthy();
    expect(await Notification.exists({ userId: fx.u.talal._id, type: 'meeting.reminder' })).toBeFalsy();
  });

  it('a department meeting is a meeting, of the organizer’s own department or one in his scope, and never an MKT §9 occasion', async () => {
    const fx = await setup();
    expect(
      (await api(fx.t.reem).post('/calendar/events', event({ type: 'visit', departmentMeeting: true })))
        .status,
    ).toBe(400);
    expect(
      (
        await api(fx.t.talal).post(
          '/calendar/events',
          event({ departmentMeeting: true, departmentIds: [String(fx.dept.sales._id)] }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await api(fx.t.reem).post(
          '/calendar/events',
          event({
            departmentMeeting: true,
            departmentIds: [String(fx.dept.sales._id), String(fx.dept.ops._id)],
          }),
        )
      ).status,
    ).toBe(400);
    expect((await api(fx.t.ceo).post('/calendar/events', event({ departmentMeeting: true }))).status).toBe(
      400,
    ); // no department
    expect(
      (
        await api(fx.t.reem).post(
          '/calendar/events',
          event({ departmentMeeting: true, shared: true, eventKind: 'معرض' }),
        )
      ).status,
    ).toBe(400);
    // A plain meeting stays seen by its organizer and participants only.
    const plain = await api(fx.t.reem).post(
      '/calendar/events',
      event({ participantIds: [String(fx.u.noura._id)] }),
    );
    expect(plain.status).toBe(201);
    expect(await list(fx.t.noura)).toContain(plain.body._id);
    expect(await list(fx.t.fahad)).not.toContain(plain.body._id);
  });
});

describe('EP7 — «التقويم المشترك» by the linked request [DECISIONS §40 Q23]', () => {
  it('a Sales request whose route passes through Procurement: Procurement sees the event once it may read the request; a rep who may not read it, Marketing and HR never', async () => {
    const fx = await setup();
    const sale = await containerSale(fx);
    const made = await api(fx.t.reem).post(
      '/calendar/events',
      event({ link: { type: 'sales_request', id: sale.number } }),
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    // CAL-ops (DECISIONS §44 Q45 (a)): the container sale's route also passes Operations — the fourth rule adds it.
    expect(made.body.sharedRuleKeys).toEqual(['sales_request_procurement', 'sales_request_operations']);
    expect(sorted(made.body.ruleDepartmentIds)).toEqual(
      sorted([fx.dept.sales._id, fx.dept.procurement._id, fx.dept.ops._id]),
    );
    const id = made.body._id as string;
    // While Sales holds the request, Procurement may not read it: the event is not shown to Procurement.
    expect(await list(fx.t.talal, true)).not.toContain(id);
    expect((await api(fx.t.talal).get(`/calendar/events/${id}`)).status).toBe(404);
    await toProcurement(fx, sale.id);
    // Allowed: Procurement reads the request now — the event shows in «التقويم المشترك» and «التقويم», read only.
    expect(await list(fx.t.talal, true)).toContain(id);
    expect(await list(fx.t.talal)).toContain(id);
    expect((await api(fx.t.talal).get(`/calendar/events/${id}`)).body).toMatchObject({
      viewAs: 'rule',
      readOnly: true,
    });
    expect((await api(fx.t.talal).patch(`/calendar/events/${id}`, { status: 'done' })).status).toBe(403);
    // The Sales manager reads the department's requests; another rep does not read reem's request.
    expect(await list(fx.t.sultan, true)).toContain(id);
    expect(await list(fx.t.fahad, true)).not.toContain(id);
    expect((await api(fx.t.fahad).get(`/calendar/events/${id}`)).status).toBe(404);
    // Departments the rule does not name never see it.
    for (const token of [fx.t.lama, fx.t.noura]) expect(await list(token, true)).not.toContain(id);
    // A service whose route has no Procurement or Operations stage shares nothing (CAL-ops adds the Operations rule).
    const scrap = await api(fx.t.reem).post('/sales/requests', {
      type: 'assetReturn',
      customerId: await customerOf(fx, '0500000192'),
      details: { tenderSource: 'منصة اعتماد', assetType: 'أثاث' },
    });
    expect(scrap.status, JSON.stringify(scrap.body)).toBe(201);
    const none = await api(fx.t.reem).post(
      '/calendar/events',
      event({ link: { type: 'sales_request', id: scrap.body.number } }),
    );
    expect(none.status).toBe(201);
    expect(none.body).toMatchObject({ ruleDepartmentIds: [], sharedRuleKeys: [] });
    expect(await list(fx.t.reem, true)).not.toContain(none.body._id);
  });

  it('a purchase request: Sales + Procurement; with «يحتاج مشاركة قسم التسويق» Marketing is added and still sees it only if Procurement lets it read the request; another department’s request shares nothing', async () => {
    const fx = await setup();
    const purchase = await sentRequest(fx.t.sultan, {
      typeCode: 'services',
      items: [{ description: 'مورد نقل حاويات لعميل تجريبي', quantity: 1, unit: 'خدمة' }],
      salesServiceType: 'containerSale',
    });
    const plain = await api(fx.t.sultan).post(
      '/calendar/events',
      event({ link: { type: 'prc_request', id: purchase.number } }),
    );
    expect(plain.status, JSON.stringify(plain.body)).toBe(201);
    expect(plain.body.sharedRuleKeys).toEqual(['sales_purchase_request']);
    expect(sorted(plain.body.ruleDepartmentIds)).toEqual(
      sorted([fx.dept.sales._id, fx.dept.procurement._id]),
    );
    // Allowed: Procurement reads sent purchase requests. Refused: a Sales rep (a department's requests are its
    // manager's), and Marketing, which the rule does not name.
    expect(await list(fx.t.talal, true)).toContain(plain.body._id);
    expect(await list(fx.t.reem, true)).not.toContain(plain.body._id);
    expect(await list(fx.t.lama, true)).not.toContain(plain.body._id);
    const withMarketing = await api(fx.t.sultan).post(
      '/calendar/events',
      event({
        title: 'معرض البيئة',
        type: 'event',
        needsMarketing: true,
        location: 'مركز المعارض',
        organizer: 'جهة تجريبية',
        link: { type: 'prc_request', id: purchase.number },
      }),
    );
    expect(withMarketing.status, JSON.stringify(withMarketing.body)).toBe(201);
    expect(sorted(withMarketing.body.sharedRuleKeys)).toEqual([
      'sales_marketing_purchase_request',
      'sales_purchase_request',
    ]);
    expect(sorted(withMarketing.body.ruleDepartmentIds)).toEqual(
      sorted([fx.dept.sales._id, fx.dept.procurement._id, fx.dept.marketing._id]),
    );
    expect(await list(fx.t.salem, true)).toContain(withMarketing.body._id);
    // Marketing is named, but Procurement does not let a Marketing member read Sales' purchase request.
    for (const token of [fx.t.lama, fx.t.hind])
      expect(await list(token, true)).not.toContain(withMarketing.body._id);
    // An Operations manager's own purchase request: the rules start from Sales, so nothing is shared.
    const opsPurchase = await sentRequest(fx.t.khalid);
    const opsEvent = await api(fx.t.khalid).post(
      '/calendar/events',
      event({ link: { type: 'prc_request', id: opsPurchase.number } }),
    );
    expect(opsEvent.status).toBe(201);
    expect(opsEvent.body).toMatchObject({ ruleDepartmentIds: [], sharedRuleKeys: [] });
    expect(await list(fx.t.talal, true)).not.toContain(opsEvent.body._id);
  });

  it('a Marketing procurement ticket: a Sales event that needs Marketing adds Sales, Procurement and Marketing; without Marketing, or from another department, nothing', async () => {
    const fx = await setup();
    const ticket = await ticketAtProcurement(fx);
    const link = { type: 'marketing_ticket', id: ticket.id };
    const sales = await applySharedRules({
      link,
      needsMarketing: true,
      organizerDepartmentId: fx.dept.sales._id,
    });
    expect(sales.sharedRuleKeys).toEqual(['sales_marketing_procurement_ticket']);
    expect(sorted(sales.ruleDepartmentIds)).toEqual(
      sorted([fx.dept.sales._id, fx.dept.procurement._id, fx.dept.marketing._id]),
    );
    expect(
      await applySharedRules({ link, needsMarketing: false, organizerDepartmentId: fx.dept.sales._id }),
    ).toEqual({ ruleDepartmentIds: [], sharedRuleKeys: [] });
    expect(
      await applySharedRules({ link, needsMarketing: true, organizerDepartmentId: fx.dept.marketing._id }),
    ).toEqual({ ruleDepartmentIds: [], sharedRuleKeys: [] });
    // Linking needs the organizer to read the ticket: a Sales rep who may not gets the same 400 as a missing one.
    expect(
      (
        await api(fx.t.reem).post(
          '/calendar/events',
          event({ link: { type: 'marketing_ticket', id: ticket.number } }),
        )
      ).status,
    ).toBe(400);
  });

  it('a signed contract whose service Operations carries out: Sales + Operations; the Operations desk sees it, field staff do not; an unsigned contract shares nothing', async () => {
    const fx = await setup();
    const customerId = await customerOf(fx, '0500000193');
    const newRental = () =>
      api(fx.t.reem).post('/sales/requests', {
        type: 'containerRental',
        customerId,
        details: {
          containerCount: 2,
          deliveryZone: 'inside_eastern',
          region: 'الرياض',
          address: 'حي تجريبي — موقع العمل',
          rentalDurationDays: 30,
          visitCount: 1,
          materialCodes: ['none'],
        },
      });
    const rental = await newRental();
    expect(rental.status, JSON.stringify(rental.body)).toBe(201);
    expect(
      (
        await api(fx.t.reem).post(`/sales/requests/${rental.body._id}/transition`, {
          transition: 'send_to_operations',
        })
      ).status,
    ).toBe(200);
    const signedFile = await upload(fx.t.reem, 'signed-contract.pdf');
    const signed = await api(fx.t.reem).post('/sales/contracts', {
      customerId,
      requestId: rental.body._id,
      startDate: '2026-01-01',
      endDate: '2027-12-31',
      signedFileAttachmentId: signedFile,
    });
    expect(signed.status, JSON.stringify(signed.body)).toBe(201);
    const made = await api(fx.t.reem).post(
      '/calendar/events',
      event({ title: 'اجتماع بدء التنفيذ', link: { type: 'sales_contract', id: signed.body.number } }),
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.sharedRuleKeys).toEqual(['sales_contract_operations']);
    expect(sorted(made.body.ruleDepartmentIds)).toEqual(sorted([fx.dept.sales._id, fx.dept.ops._id]));
    // Allowed: the Operations manager reads the rental the contract came from. Refused: a field member, who does not.
    expect(await list(fx.t.khalid, true)).toContain(made.body._id);
    expect((await api(fx.t.khalid).get(`/calendar/events/${made.body._id}`)).body).toMatchObject({
      viewAs: 'rule',
      readOnly: true,
    });
    expect(await list(fx.t.omar, true)).not.toContain(made.body._id);
    expect(await list(fx.t.talal, true)).not.toContain(made.body._id);
    // A contract without its signed file is not signed: nothing is shared.
    const second = await newRental();
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const unsigned = await api(fx.t.reem).post('/sales/contracts', {
      customerId,
      requestId: second.body._id,
      startDate: '2026-01-01',
      endDate: '2027-12-31',
    });
    expect(unsigned.status, JSON.stringify(unsigned.body)).toBe(201);
    const draft = await api(fx.t.reem).post(
      '/calendar/events',
      event({ link: { type: 'sales_contract', id: unsigned.body.number } }),
    );
    expect(draft.body).toMatchObject({ ruleDepartmentIds: [], sharedRuleKeys: [] });
    expect(await list(fx.t.khalid, true)).not.toContain(draft.body._id);
  });

  it('the rules apply again when the organizer changes the link; removing it removes the departments; a participant cannot change it', async () => {
    const fx = await setup();
    const sale = await containerSale(fx);
    await toProcurement(fx, sale.id);
    const made = await api(fx.t.reem).post(
      '/calendar/events',
      event({ participantIds: [String(fx.u.noura._id)] }),
    );
    expect(made.body).toMatchObject({ ruleDepartmentIds: [], sharedRuleKeys: [] });
    const id = made.body._id as string;
    expect(await list(fx.t.talal, true)).not.toContain(id);
    expect(
      (
        await api(fx.t.noura).patch(`/calendar/events/${id}`, {
          link: { type: 'sales_request', id: sale.number },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(fx.t.reem).patch(`/calendar/events/${id}`, {
          link: { type: 'sales_request', id: 'CSR-2026-99999' },
        })
      ).status,
    ).toBe(400);
    const linked = await api(fx.t.reem).patch(`/calendar/events/${id}`, {
      link: { type: 'sales_request', id: sale.number },
    });
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    expect(linked.body.link).toMatchObject({ type: 'sales_request', id: sale.id });
    expect(linked.body.sharedRuleKeys).toEqual(['sales_request_procurement', 'sales_request_operations']);
    expect(await list(fx.t.talal, true)).toContain(id);
    expect(await AuditLog.exists({ resource: 'calendar', resourceId: id, action: 'update' })).toBeTruthy();
    const unlinked = await api(fx.t.reem).patch(`/calendar/events/${id}`, { link: null });
    expect(unlinked.status, JSON.stringify(unlinked.body)).toBe(200);
    expect(unlinked.body).toMatchObject({ ruleDepartmentIds: [], sharedRuleKeys: [] });
    expect(await list(fx.t.talal, true)).not.toContain(id);
  });

  it('MKT §9’s own occasions stay as they are: a shared event takes no rule, and the rules add nothing when the setting is emptied', async () => {
    const fx = await setup();
    const sale = await containerSale(fx);
    await toProcurement(fx, sale.id);
    const occasion = await api(fx.t.reem).post(
      '/calendar/events',
      event({
        title: 'معرض البيئة',
        type: 'event',
        shared: true,
        eventKind: 'معرض',
        link: { type: 'sales_request', id: sale.number },
      }),
    );
    expect(occasion.status, JSON.stringify(occasion.body)).toBe(201);
    expect(occasion.body).toMatchObject({ shared: true, ruleDepartmentIds: [], sharedRuleKeys: [] });
    expect(await list(fx.t.talal, true)).not.toContain(occasion.body._id);
    expect(await list(fx.t.lama, true)).toContain(occasion.body._id);
    await setSetting('calendar.sharedRules', [], SYSTEM_ACTOR);
    const made = await api(fx.t.reem).post(
      '/calendar/events',
      event({ link: { type: 'sales_request', id: sale.number } }),
    );
    expect(made.body).toMatchObject({ ruleDepartmentIds: [], sharedRuleKeys: [] });
    expect(await list(fx.t.talal, true)).not.toContain(made.body._id);
  });
});

describe('EP7 — the seam for a module’s own items, and the menu entry [DECISIONS §40 Q24]', () => {
  it('a `source` rule: a module hands «التقويم المشترك» its items, asked only for the departments the rule names; the module decides each viewer’s items', async () => {
    const fx = await setup();
    const startAt = new Date(Date.now() + 2 * DAY);
    registerSharedCalendarSource('ep7_probe', async (req) =>
      req.auth.user.email === 'talal@eayni.local'
        ? [
            {
              _id: 'probe-1',
              title: 'زيارة تجريبية',
              type: 'visit',
              status: 'scheduled',
              startAt,
              endAt: new Date(startAt.getTime() + 3_600_000),
              allDay: false,
              readOnly: true as const,
            },
          ]
        : [],
    );
    await setSetting(
      'calendar.sharedRules',
      [
        ...DEFAULT_CALENDAR_SHARED_RULES,
        {
          key: 'probe_source',
          labelAr: 'قاعدة تجريبية',
          source: 'ep7_probe',
          departmentCodes: ['procurement'],
        },
      ],
      SYSTEM_ACTOR,
    );
    expect(await list(fx.t.talal, true)).toContain('probe-1');
    expect(await list(fx.t.talal)).not.toContain('probe-1'); // the shared calendar only
    expect(await list(fx.t.salem, true)).not.toContain('probe-1'); // the module returns nothing for him
    expect(await list(fx.t.lama, true)).not.toContain('probe-1'); // a department the rule does not name
  });

  it('«التقويم المشترك» shows to MKT §9’s members, to a department a rule names, and to whoever organizes or takes part in a shared event', async () => {
    const fx = await setup();
    const meta = async (token: string) => (await api(token).get('/calendar/shared/meta')).body;
    expect(await meta(fx.t.lama)).toMatchObject({ member: true, reader: true });
    expect(await meta(fx.t.talal)).toMatchObject({ member: false, reader: true });
    // Operations shares MKT §9's calendar since the owner's note (DECISIONS §52 هـ).
    expect(await meta(fx.t.omar)).toMatchObject({ member: true, reader: true });
    expect((await meta(fx.t.talal)).ruleDepartments.map((d: { code: string }) => d.code).sort()).toEqual([
      'marketing',
      'ops',
      'procurement',
      'sales',
    ]);
    expect(await meta(fx.t.noura)).toMatchObject({ member: false, reader: false });
    const sale = await containerSale(fx);
    const made = await api(fx.t.reem).post(
      '/calendar/events',
      event({ link: { type: 'sales_request', id: sale.number }, participantIds: [String(fx.u.noura._id)] }),
    );
    expect(made.status).toBe(201);
    expect(await meta(fx.t.noura)).toMatchObject({ member: false, reader: true });
    expect(await list(fx.t.noura, true)).toContain(made.body._id); // a participant sees it as before
  });
});
