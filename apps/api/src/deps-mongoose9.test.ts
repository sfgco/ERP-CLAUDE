import express from 'express';
import mongoose, { Schema, Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { withTransaction } from './db';
import { asyncHandler } from './core/http/async';
import { errorHandler } from './core/http/errors';
import { setSetting } from './core/settings/service';
import { SYSTEM_ACTOR } from './core/http/context';
import { Department } from './core/org/model';
import { nextNumber } from './core/numbering/service';
import { MeetingMinutesEvent } from './core/calendar/minutes.model';
import { attachInvoiceToOrder } from './modules/sales/orders.service';
import { SalesOrder } from './modules/sales/quotes.model';
import { SusIssuedReport } from './modules/sustainability/model';
import { auth, loginAs, makeUser, testApp } from './test/helpers';

/**
 * mongoose 9 with the MongoDB driver 7 (`infra-deps-mongoose9`, DECISIONS §48): what the API answers when MongoDB or
 * mongoose refuses something stays what it was on mongoose 8 — the status, `code`, the Arabic message and its
 * `details` — and the few run-time behaviours the upgrade touches (an update pipeline, a transaction retried on a
 * write conflict, the append-only hooks that called `next()`, the JSON of a created record) do the same thing.
 * Pinned on mongoose 8 before the upgrade.
 */
type Answer = { status: number; body: { error?: { code: string; message: string; details?: unknown } } };
const pinned = (r: Answer) => ({ status: r.status, ...r.body.error });

async function hrManager(): Promise<string> {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  await makeUser('pin.hrm@eayni.local', [{ role: 'hr_manager' }]);
  return loginAs('pin.hrm@eayni.local');
}

describe('mongoose 9 — what MongoDB refuses answers the same, through the real routes [DECISIONS §48]', () => {
  it('a duplicate key: 409 «القيمة مستخدمة مسبقًا» with the key that clashed', async () => {
    const t = await hrManager();
    const post = (body: object) => request(testApp()).post('/api/v1/org/departments').set(auth(t)).send(body);
    expect((await post({ code: 'pin_sales', nameAr: 'المبيعات' })).status).toBe(201);
    expect(pinned(await post({ code: 'pin_sales', nameAr: 'مكرر' }))).toEqual({
      status: 409,
      code: 'duplicate',
      message: 'القيمة مستخدمة مسبقًا',
      details: { code: 'pin_sales' },
    });
    expect(await Department.countDocuments({ code: 'pin_sales' })).toBe(1);
  });

  it('an id that is not an ObjectId: 400 «معرّف غير صالح»; a valid id with no record: 404 «السجل غير موجود»', async () => {
    const t = await hrManager();
    const app = request(testApp());
    const castError = { status: 400, code: 'bad_request', message: 'معرّف غير صالح' };
    expect(pinned(await app.get('/api/v1/org/departments/not-an-id').set(auth(t)))).toEqual(castError);
    expect(
      pinned(await app.patch('/api/v1/org/departments/12345').set(auth(t)).send({ nameAr: 'سجل' })),
    ).toEqual(castError);
    expect(pinned(await app.delete('/api/v1/org/departments/zzz').set(auth(t)))).toEqual(castError);
    // In a list filter on an ObjectId path the cast fails the same way…
    expect(pinned(await app.get('/api/v1/org/units?departmentId=not-an-id').set(auth(t)))).toEqual(castError);
    // …and a path the schema does not have is dropped from the filter (`strictQuery`), not refused.
    await Department.create({ code: 'pin_hr', nameAr: 'الموارد البشرية' });
    const all = await app.get('/api/v1/org/departments?departmentId=not-an-id').set(auth(t));
    expect(all.status).toBe(200);
    expect(all.body.items.map((d: { code: string }) => d.code)).toEqual(['pin_hr']);

    const missing = String(new Types.ObjectId());
    const notFound = { status: 404, code: 'not_found', message: 'السجل غير موجود' };
    expect(pinned(await app.get(`/api/v1/org/departments/${missing}`).set(auth(t)))).toEqual(notFound);
    expect(
      pinned(await app.patch(`/api/v1/org/departments/${missing}`).set(auth(t)).send({ nameAr: 'سجل' })),
    ).toEqual(notFound);
  });

  it('a created record and an updated one answer the same JSON: `_id` as text, `__v`, the dates, no `id`', async () => {
    const t = await hrManager();
    const app = request(testApp());
    const created = await app
      .post('/api/v1/org/departments')
      .set(auth(t))
      .send({ code: 'pin_ops', nameAr: 'التشغيل' });
    expect(created.status).toBe(201);
    expect(Object.keys(created.body).sort()).toEqual([
      '__v',
      '_id',
      'active',
      'code',
      'createdAt',
      'nameAr',
      'updatedAt',
    ]);
    expect(created.body).toMatchObject({ code: 'pin_ops', nameAr: 'التشغيل', active: true, __v: 0 });
    expect(created.body._id).toMatch(/^[0-9a-f]{24}$/);
    expect(created.body.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    // The edit answers the record as it is after the change (`findByIdAndUpdate`, the document after the update).
    const edited = await app
      .patch(`/api/v1/org/departments/${created.body._id}`)
      .set(auth(t))
      .send({ nameAr: 'إدارة التشغيل' });
    expect(edited.status).toBe(200);
    expect(Object.keys(edited.body).sort()).toEqual([
      '__v',
      '_id',
      'active',
      'code',
      'createdAt',
      'nameAr',
      'updatedAt',
    ]);
    expect(edited.body).toMatchObject({ _id: created.body._id, nameAr: 'إدارة التشغيل', code: 'pin_ops' });
    expect(edited.body.createdAt).toBe(created.body.createdAt);
  });
});

/** A collection of this test's own, for the transaction retry. */
const Probe = mongoose.model(
  'DepsPinProbe',
  new Schema({ key: { type: String, required: true, unique: true }, seq: { type: Number, required: true } }),
);

/** The real `errorHandler` around what mongoose and the driver throw, without a session. */
const bare = express()
  .get(
    '/validation',
    asyncHandler(async () => {
      await Department.create({});
    }),
  )
  .get(
    '/bulk-duplicate',
    asyncHandler(async () => {
      await Department.insertMany([
        { code: 'pin-bulk', nameAr: 'أ' },
        { code: 'pin-bulk', nameAr: 'ب' },
      ]);
    }),
  )
  .get(
    '/find-by-id',
    asyncHandler(async (_req, res) => {
      res.json(await Department.findById('nope'));
    }),
  )
  .use(errorHandler);

describe('mongoose 9 — the error handler reads what mongoose 8 threw the same way [DECISIONS §48]', () => {
  it('a schema validation error and a duplicate inside insertMany stay the generic 500; a bad id stays 400', async () => {
    const internal = { status: 500, code: 'internal', message: 'حدث خطأ غير متوقع' };
    expect(pinned(await request(bare).get('/validation'))).toEqual(internal);
    expect(pinned(await request(bare).get('/bulk-duplicate'))).toEqual(internal);
    expect(await Department.countDocuments({ code: 'pin-bulk' })).toBe(1); // ordered: the first row is kept
    expect(pinned(await request(bare).get('/find-by-id'))).toEqual({
      status: 400,
      code: 'bad_request',
      message: 'معرّف غير صالح',
    });
  });

  it('the duplicate key error itself: its name, code and keyValue, as the handler reads them', async () => {
    await Department.create({ code: 'pin-dup', nameAr: 'أ' });
    const err = (await Department.create({ code: 'pin-dup', nameAr: 'ب' }).catch((e: unknown) => e)) as {
      name: string;
      code: number;
      keyValue: unknown;
      keyPattern: unknown;
    };
    expect({ name: err.name, code: err.code, keyValue: err.keyValue, keyPattern: err.keyPattern }).toEqual({
      name: 'MongoServerError',
      code: 11000,
      keyValue: { code: 'pin-dup' },
      keyPattern: { code: 1 },
    });
  });
});

describe('mongoose 9 — the run-time behaviours the upgrade touches [DECISIONS §48]', () => {
  it('the one update pipeline (an invoice attached to a sales order) adds, refuses over the total, and moves the state', async () => {
    const order = await SalesOrder.create({
      number: 'SO-PIN-00001',
      quoteId: new Types.ObjectId(),
      customerId: new Types.ObjectId(),
      ownerUserId: new Types.ObjectId(),
      departmentId: new Types.ObjectId(),
      subtotalHalalas: 87_000,
      vatTotalHalalas: 13_050,
      totalHalalas: 100_050,
    });
    const id = String(order._id);
    const inv1 = String(new Types.ObjectId());
    const inv2 = String(new Types.ObjectId());
    const read = async () => {
      const o = (await SalesOrder.findById(id).lean())!;
      return { state: o.state, invoicedHalalas: o.invoicedHalalas, invoiceIds: o.invoiceIds.map(String) };
    };

    expect(await attachInvoiceToOrder(id, inv1, 60_000)).toBe(true);
    expect(await read()).toEqual({
      state: 'partially_invoiced',
      invoicedHalalas: 60_000,
      invoiceIds: [inv1],
    });
    expect(await attachInvoiceToOrder(id, inv2, 40_051)).toBe(false); // one halala over the total
    expect(await read()).toEqual({
      state: 'partially_invoiced',
      invoicedHalalas: 60_000,
      invoiceIds: [inv1],
    });
    expect(await withTransaction((session) => attachInvoiceToOrder(id, inv2, 40_050, session))).toBe(true);
    expect(await read()).toEqual({ state: 'invoiced', invoicedHalalas: 100_050, invoiceIds: [inv1, inv2] });
    expect(await attachInvoiceToOrder(id, String(new Types.ObjectId()), 1)).toBe(false); // invoiced: closed to more
  });

  it('a transaction that meets a write conflict is run again and both writers land; a throw rolls back', async () => {
    await Probe.createCollection();
    await Probe.create({ key: 'k', seq: 0 });
    let runs = 0;
    const bump = () =>
      withTransaction(async (session) => {
        runs += 1;
        const d = (await Probe.findOne({ key: 'k' })
          .session(session ?? null)
          .lean())!;
        await new Promise((r) => setTimeout(r, 60));
        await Probe.updateOne({ key: 'k' }, { $set: { seq: d.seq + 1 } }, { session });
        return d.seq + 1;
      });
    const results = await Promise.all([bump(), bump()]);
    expect([...results].sort()).toEqual([1, 2]);
    expect((await Probe.findOne({ key: 'k' }).lean())!.seq).toBe(2);
    expect(runs).toBeGreaterThanOrEqual(3); // the loser of the conflict ran again

    const boom = new Error('لا يكتمل');
    await expect(
      withTransaction(async (session) => {
        await Probe.updateOne({ key: 'k' }, { $set: { seq: 99 } }, { session });
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect((await Probe.findOne({ key: 'k' }).lean())!.seq).toBe(2);
  });

  it('the atomic counter gives consecutive numbers, even at the same moment', async () => {
    const now = new Date('2026-06-01T09:00:00Z');
    const numbers = await Promise.all(Array.from({ length: 5 }, () => nextNumber('pinx', undefined, now)));
    expect([...numbers].sort()).toEqual([
      'PINX-2026-00001',
      'PINX-2026-00002',
      'PINX-2026-00003',
      'PINX-2026-00004',
      'PINX-2026-00005',
    ]);
  });

  it('an issued report copy (pre hooks that called next()): what is refused, word for word, and what still passes', async () => {
    const row = await SusIssuedReport.create({
      kind: 'monthly',
      period: '2026-05',
      version: 1,
      code: 'RPT-PIN-001',
      state: 'issued',
      snapshot: { totals: [] },
      departmentId: new Types.ObjectId(),
      issuedByUserId: new Types.ObjectId(),
      issuedAt: new Date('2026-06-01T09:00:00Z'),
    });
    const W = 'النسخ الصادرة من التقارير';
    await expect(
      SusIssuedReport.updateOne({ _id: row._id }, { $set: { period: '2026-06' } }),
    ).rejects.toThrow(`${W}: لا يُعدَّل period بعد الإصدار`);
    await expect(SusIssuedReport.replaceOne({ _id: row._id }, { kind: 'annual' })).rejects.toThrow(
      `${W}: لا يُستبدل السجل ولا تُتجاوز حمايته`,
    );
    await expect(
      SusIssuedReport.bulkWrite([
        { updateOne: { filter: { _id: row._id }, update: { $set: { state: 'cancelled' } } } },
      ]),
    ).rejects.toThrow(`${W}: لا تُكتب السجلات دفعة واحدة`);
    await expect(SusIssuedReport.deleteOne({ _id: row._id })).rejects.toThrow(
      `${W}: لا يُحذف شيء من هذا السجل`,
    );
    await expect(row.deleteOne()).rejects.toThrow(`${W}: لا يُحذف شيء من هذا السجل`);

    // Its state and the marks of a cancellation are written, by an update and by a save.
    const ok = await SusIssuedReport.updateOne({ _id: row._id }, { $set: { cancelReason: 'خطأ في الفترة' } });
    expect(ok.modifiedCount).toBe(1);
    const doc = (await SusIssuedReport.findById(row._id))!;
    doc.state = 'cancelled';
    doc.cancelledAt = new Date('2026-06-02T09:00:00Z');
    await doc.save();
    expect((await SusIssuedReport.findById(row._id).lean())!).toMatchObject({
      state: 'cancelled',
      cancelReason: 'خطأ في الفترة',
    });
  });

  it('a minutes log row (a pre save hook that called next()): inserted, then never changed', async () => {
    const ev = await MeetingMinutesEvent.create({
      minutesId: new Types.ObjectId(),
      type: 'created',
      note: 'أول',
    });
    const NEVER = 'سجل المحضر: سجل لا يُعدَّل ولا يُحذف بعد إدراجه';
    ev.note = 'معدّل';
    await expect(ev.save()).rejects.toThrow(NEVER);
    await expect(MeetingMinutesEvent.updateOne({ _id: ev._id }, { $set: { note: 'x' } })).rejects.toThrow(
      NEVER,
    );
    await expect(MeetingMinutesEvent.deleteMany({})).rejects.toThrow(NEVER);
    expect((await MeetingMinutesEvent.findById(ev._id).lean())!.note).toBe('أول');
  });
});
