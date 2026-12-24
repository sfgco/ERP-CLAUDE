import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { govTaskInputSchema, itAssetMoveSchema, objectIdSchema, prcOrderInputSchema } from '@eayni/shared';
import { errorHandler } from './core/http/errors';
import { validate } from './core/http/validate';
import { govApi as api, govSetup } from './test/govFixtures';

/**
 * zod 4 (`infra-deps-zod4`, DECISIONS §48): a refused request answers the same status, the same shape (`code`, the
 * headline `message`, `details[]` with each field's path, `detailsTotal` past 50) and the same Arabic words as on zod 3.
 * Pinned on zod 3 before the upgrade. zod's own English defaults (a field with no Arabic words of its own) are shown as
 * `<zod>`: zod 4 words them differently, and they never reach the headline, which then stays «بيانات غير صالحة».
 */
const AR = /[\u0600-\u06FF]/;
type Answer = {
  status: number;
  body: {
    error: {
      code: string;
      message: string;
      details?: { path: string; message: string }[];
      detailsTotal?: number;
    };
  };
};
const pinned = (r: Answer) => ({
  status: r.status,
  code: r.body.error.code,
  message: r.body.error.message,
  details: (r.body.error.details ?? []).map((d) => `${d.path}=${AR.test(d.message) ? d.message : '<zod>'}`),
  ...(r.body.error.detailsTotal !== undefined ? { detailsTotal: r.body.error.detailsTotal } : {}),
});

/** The real `validate()` and `errorHandler` around shared schemas, without a session. */
const bare = express()
  .use(express.json({ limit: '1mb' }))
  .post('/move', validate(itAssetMoveSchema), (_req, res) => void res.json({ ok: true }))
  .post('/order', validate(prcOrderInputSchema), (req, res) => void res.json(req.body))
  // A list with a minimum above one, as a form of two linked records would have it.
  .post(
    '/pair',
    validate(z.object({ ids: z.array(objectIdSchema).min(2, 'اختر سجلين على الأقل') })),
    (_req, res) => void res.json({ ok: true }),
  )
  .get(
    '/task',
    validate(govTaskInputSchema.pick({ priority: true }), 'query'),
    (req, res) => void res.json(req.query),
  )
  .use(errorHandler);

describe('zod 4 — the answer of a refused request, through the real routes [DECISIONS §48]', () => {
  it('a governance task: a required field left out, the wrong kind, too short, an unknown choice, a day the calendar has not', async () => {
    const fx = await govSetup();
    const post = (body: object) =>
      api(fx.t.ziad).post('/governance/tasks', body) as unknown as Promise<Answer>;

    expect(pinned(await post({}))).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'عنوان المهمة مطلوب',
      details: [
        'title=عنوان المهمة مطلوب',
        'departmentId=اختر الإدارة',
        'assigneeUserIds=اختر الموظف المسؤول',
        'details=تفاصيل المهمة مطلوبة',
        'priority=اختر الأولوية: عادي أو عاجل',
        'dueDate=تاريخ التسليم مطلوب',
      ],
    });

    const ok = {
      title: 'تحديث سجل العملاء',
      departmentId: String(fx.dept.sales._id),
      assigneeUserIds: [String(fx.u.reem._id)],
      details: 'مراجعة سجل العملاء وتحديث البيانات الناقصة',
      priority: 'normal',
      dueDate: '2099-12-31',
    };
    // The wrong kind of value.
    expect(pinned(await post({ ...ok, title: 12, assigneeUserIds: 'reem', priority: 2 }))).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'عنوان المهمة مطلوب',
      details: [
        'title=عنوان المهمة مطلوب',
        'assigneeUserIds=اختر الموظف المسؤول',
        'priority=اختر الأولوية: عادي أو عاجل',
      ],
    });
    // Too short, an unknown choice, a custom refine (a day the calendar does not have).
    expect(pinned(await post({ ...ok, title: 'ab', priority: 'urgent!', dueDate: '2027-02-29' }))).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'عنوان المهمة قصير: 3 أحرف على الأقل',
      details: [
        'title=عنوان المهمة قصير: 3 أحرف على الأقل',
        'priority=اختر الأولوية: عادي أو عاجل',
        'dueDate=التاريخ غير موجود في التقويم',
      ],
    });
    // An item of a list: the headline names its line.
    expect(pinned(await post({ ...ok, assigneeUserIds: [String(fx.u.reem._id), 'reem'] }))).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'موظف غير صالح (البند 2)',
      details: ['assigneeUserIds.1=موظف غير صالح'],
    });
    // Past 50 field messages: the first 50 and their count.
    const many = pinned(
      await post({
        ...ok,
        title: 'ab',
        assigneeUserIds: Array.from({ length: 50 }, (_, i) => `bad-${i}`),
        priority: 'x',
      }),
    );
    expect(many).toMatchObject({
      status: 400,
      code: 'validation_error',
      message: 'عنوان المهمة قصير: 3 أحرف على الأقل',
      detailsTotal: 52,
    });
    expect(many.details).toHaveLength(50);
    expect(many.details.slice(0, 2)).toEqual([
      'title=عنوان المهمة قصير: 3 أحرف على الأقل',
      'assigneeUserIds.0=موظف غير صالح',
    ]);
    // A list longer than its limit answers the limit. zod 3 then checked every item too (61 messages here); zod 4.6.6
    // stops at the limit — the fix of GHSA-mrhx-c7xc-m3w5 — with the same headline.
    expect(
      pinned(await post({ ...ok, assigneeUserIds: Array.from({ length: 60 }, (_, i) => `bad-${i}`) })),
    ).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'الموظفون المسؤولون لا يتجاوزون 50',
      details: ['assigneeUserIds=الموظفون المسؤولون لا يتجاوزون 50'],
    });
    // A value of the wrong kind answers its kind once, as on zod 3 (zod 4 alone would add its length after it).
    expect(pinned(await post({ ...ok, title: [], assigneeUserIds: 'r'.repeat(60) }))).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'عنوان المهمة مطلوب',
      details: ['title=عنوان المهمة مطلوب', 'assigneeUserIds=اختر الموظف المسؤول'],
    });
    // And the valid task still goes through.
    expect((await api(fx.t.ziad).post('/governance/tasks', ok)).status).toBe(201);
  });

  it('a query: a required day left out; zod’s own English never becomes the headline', async () => {
    const fx = await govSetup();
    expect(pinned((await api(fx.t.reem).get('/calendar/events')) as unknown as Answer)).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'التاريخ مطلوب',
      details: ['from=التاريخ مطلوب', 'to=التاريخ مطلوب'],
    });
    const event = (await api(fx.t.reem).post('/calendar/events', {
      startAt: '2026-12-24T10:00:00+03:00',
      endAt: '2026-12-24T11:00:00+03:00',
    })) as unknown as Answer;
    expect(pinned(event)).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'بيانات غير صالحة',
      details: ['title=<zod>'],
    });
  });
});

describe('zod 4 — the answer of a refused request, through validate() and errorHandler [DECISIONS §48]', () => {
  it('a discriminated union, a number typed as text, a refine on a line, an unknown key of a strict object', async () => {
    const which = 'اختر الحركة: تسليم أو استرداد أو نقل أو تغيير الحالة أو استبعاد';
    expect(pinned((await request(bare).post('/move').send({ kind: 'lend' })) as unknown as Answer)).toEqual({
      status: 400,
      code: 'validation_error',
      message: which,
      details: [`kind=${which}`],
    });
    expect(
      pinned(
        (await request(bare)
          .post('/move')
          .send({ kind: 'status', status: 'x', reason: 'ab', extra: 1 })) as unknown as Answer,
      ),
    ).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'الحالة: يعمل، يحتاج صيانة، تالف',
      details: ['status=الحالة: يعمل، يحتاج صيانة، تالف', 'reason=اذكر السبب', '=<zod>'],
    });
    const line = {
      description: 'ورق مقوى',
      quantity: 1.5,
      unit: 'حبة',
      unitPriceHalalas: 'مئة',
      registryType: 'حاوية',
    };
    const order = {
      lines: [line],
      vatRatePercent: '15',
      expectedDeliveryDate: '2026-12-31',
      deliveryPlace: 'المستودع',
    };
    expect(pinned((await request(bare).post('/order').send(order)) as unknown as Answer)).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'المبلغ رقم (البند 1)',
      details: ['lines.0.unitPriceHalalas=المبلغ رقم', 'vatRatePercent=نسبة الضريبة رقم'],
    });
    expect(
      pinned(
        (await request(bare)
          .post('/order')
          .send({
            ...order,
            lines: [{ ...line, unitPriceHalalas: 100 }],
            vatRatePercent: 15,
          })) as unknown as Answer,
      ),
    ).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'عدد الحاويات عدد صحيح (البند 1)',
      details: ['lines.0.quantity=عدد الحاويات عدد صحيح'],
    });
    // The parsed body replaces the raw one: the default VAT rate is filled in.
    const accepted = await request(bare)
      .post('/order')
      .send({
        ...order,
        lines: [{ ...line, unitPriceHalalas: 100, quantity: 2 }],
        vatRatePercent: undefined,
      });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toMatchObject({
      vatRatePercent: 15,
      lines: [{ quantity: 2, unitPriceHalalas: 100 }],
    });
    expect(pinned((await request(bare).get('/task?priority=later')) as unknown as Answer)).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'اختر الأولوية: عادي أو عاجل',
      details: ['priority=اختر الأولوية: عادي أو عاجل'],
    });
  });

  it('a list too short with a bad item: the size first, then the item, as zod 3 listed them', async () => {
    expect(
      pinned(
        (await request(bare)
          .post('/pair')
          .send({ ids: ['x'] })) as unknown as Answer,
      ),
    ).toEqual({
      status: 400,
      code: 'validation_error',
      message: 'اختر سجلين على الأقل',
      details: ['ids=اختر سجلين على الأقل', 'ids.0=معرّف غير صالح'],
    });
  });
});
