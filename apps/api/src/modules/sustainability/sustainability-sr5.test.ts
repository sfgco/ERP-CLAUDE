import request from 'supertest';
import ExcelJS from 'exceljs';
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { normalizeArabic, SUS_MONTHLY_ROW_AR, SUS_MONTHLY_ROWS } from '@eayni/shared';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setup } from '../../test/salesFixtures';
import { Party } from '../../core/parties/model';
import { AuditLog } from '../../core/audit/model';
import { CalendarEvent } from '../../core/calendar/model';
import { riyadhPeriod } from '../../core/kpi/service';
import { WeightReceipt } from '../ops/weights/model';
import { SusAgreement, SusEntity, SusInitiative, SusPartnership, SusReportNote } from './model';
import type { FieldsOf } from '../../db';

/**
 * SR5 — «التقرير الشهري» and the annual report's Excel [SUS §4, §11, §14; DECISIONS §43 Q10–Q17]: six rows in the
 * template's order, computed live; each weight counted once; the targets empty; the manager's notes as append-only
 * versions; the Excel in the page's layout, without the impact. Every entity, number and weight here is invented.
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) =>
    request(app())
      .post(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
});
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const previousMonth = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, '0')}`;
};

async function world() {
  const ctx = await setup();
  const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const dana = await makeUser(
    'dana@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sus._id) }],
    { departmentId: sus._id },
  );
  const noura = await makeUser('noura@eayni.local', [{ role: 'employee' }], { departmentId: sus._id });
  const entity = async (name: string, sector: string) => {
    const party = await Party.create({
      legalNameAr: name,
      normalizedName: normalizeArabic(name),
      roles: ['customer'],
    });
    return SusEntity.create({ partyId: party._id, sector, region: 'الرياض' });
  };
  const association = await entity('جمعية حي تجريبية ٥', 'جمعية أهلية');
  const company = await entity('شركة تجريبية ٥', 'قطاع خاص');
  const period = riyadhPeriod();
  const lastMonth = previousMonth(period);
  const initiative = (number: string, closedAt: Date) =>
    SusInitiative.create({
      number,
      departmentId: sus._id,
      entityId: association._id,
      contact: { name: 'منسق', mobile: '0500000000' },
      region: 'الرياض',
      requesterUserId: noura._id,
      nameAr: `مبادرة ${number}`,
      visitDate: today(),
      state: 'done',
      stateEnteredAt: closedAt,
      closedAt,
      holder: 'sustainability',
    });
  const a = await initiative('INI-2026-95001', new Date());
  await initiative('INI-2026-95002', new Date());
  const old = await initiative('INI-2026-95003', new Date(`${lastMonth}-10T10:00:00+03:00`));
  let n = 0;
  const receipt = (
    sourceType: FieldsOf<typeof WeightReceipt>['sourceType'],
    lines: [string, number][],
    extra: Record<string, unknown> = {},
  ) =>
    WeightReceipt.create({
      number: `WGT-2026-95${String(++n).padStart(3, '0')}`,
      receivedOn: today(),
      period,
      sourceType,
      lines: lines.map(([materialCode, weightKg]) => ({ materialCode, weightKg })),
      totalKg: lines.reduce((s, [, kg]) => s + kg, 0),
      byUserId: noura._id,
      ...extra,
    });
  // An initiative's receipts this month and last month; a destruction request of the association; an entity's drop-off
  // of the company; a Sales customer's receipt, which is not Sustainability's.
  await receipt(
    'initiative',
    [
      ['clothes', 100],
      ['paper', 50],
    ],
    { sourceId: a._id, sourceNumber: a.number, entityId: association._id },
  );
  await receipt('initiative', [['clothes', 70]], {
    sourceId: old._id,
    sourceNumber: old.number,
    entityId: association._id,
    receivedOn: `${lastMonth}-10`,
    period: lastMonth,
  });
  await receipt('destruction', [['clothes', 30]], {
    sourceId: new Types.ObjectId(),
    entityId: association._id,
  });
  await receipt('entity', [['paper', 20]], { entityId: company._id });
  await receipt('sales_request', [['paper', 500]], { customerId: new Types.ObjectId() });
  // One agreement signed this month in two versions (one number), and the shared calendar's event Sustainability holds.
  const partnership = await SusPartnership.create({
    number: 'PRT-2026-95001',
    departmentId: sus._id,
    entityId: company._id,
    titleAr: 'شراكة تجريبية',
    state: 'active',
    ownerUserId: dana._id,
    requesterUserId: dana._id,
  });
  for (const version of [1, 2])
    await SusAgreement.create({
      number: 'MOU-2026-95001',
      partnershipId: partnership._id,
      kind: 'mou',
      title: 'مذكرة تفاهم تجريبية',
      version,
      fileAttachmentId: new Types.ObjectId(),
      state: 'active',
      stateEnteredAt: new Date(),
      authorUserId: dana._id,
      signedAt: new Date(),
    });
  await CalendarEvent.create({
    number: 'EVT-2026-95001',
    title: 'فعالية توعوية تجريبية',
    type: 'event',
    startAt: new Date(),
    endAt: new Date(Date.now() + 3600_000),
    ownerId: dana._id,
    responsibleDepartmentId: sus._id,
  });
  return { ctx, period, dana: await loginAs(dana.email), noura: await loginAs(noura.email) };
}

describe('SR5 — «التقرير الشهري» [SUS §11; DECISIONS §43 Q10–Q17]', () => {
  it("six rows in the template's order; each weight once; the targets empty; no impact row", async () => {
    const { period, dana, noura, ctx } = await world();
    const res = await as(dana).get(`/sustainability/reports/monthly?period=${period}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.rows.map((r: { key: string }) => r.key)).toEqual([...SUS_MONTHLY_ROWS]);
    expect(res.body.rows.map((r: { labelAr: string }) => r.labelAr)).toEqual(
      SUS_MONTHLY_ROWS.map((k) => SUS_MONTHLY_ROW_AR[k]),
    );
    expect(JSON.stringify(res.body)).not.toContain('الأثر');
    expect(res.body).toMatchObject({
      period,
      year: Number(period.slice(0, 4)),
      month: Number(period.slice(5)),
      canWriteNotes: true,
      canExport: true,
    });
    expect(res.body.responsible).toEqual(['dana']);
    const row = (k: string) => res.body.rows.find((r: { key: string }) => r.key === k);
    // «التوعية والمبادرات»: the two initiatives completed this month; their weights by the list's materials.
    expect(row('awareness')).toMatchObject({
      actual: 2,
      target: null,
      achievementBp: null,
      materials: [
        { materialCode: 'clothes', kg: 100 },
        { materialCode: 'paper', kg: 50 },
      ],
    });
    expect(
      row('awareness')
        .evidenceLinks.map((e: { link: string }) => e.link)
        .sort(),
    ).toHaveLength(2);
    // The associations' and the other entities' weights by the entity's sector; the Sales customer's receipt is not here.
    expect(row('associations')).toMatchObject({
      actual: 30,
      unit: 'kg',
      materials: [
        { materialCode: 'clothes', kg: 30 },
        { materialCode: 'paper', kg: 0 },
      ],
    });
    expect(row('others')).toMatchObject({
      actual: 20,
      unit: 'kg',
      materials: [
        { materialCode: 'clothes', kg: 0 },
        { materialCode: 'paper', kg: 20 },
      ],
    });
    // One agreement number signed this month, in two versions: one partnership. One event against the year's target.
    expect(row('partnerships')).toMatchObject({ actual: 1, target: null, targetPeriod: 'month' });
    expect(row('events')).toMatchObject({
      actual: 1,
      actualYearToDate: 1,
      target: null,
      targetPeriod: 'year',
    });
    expect(row('revenue')).toMatchObject({ unit: 'halalas', actual: 0, revenueHalalas: 0 });
    // The department reads it; the executive too; the staff member and the executive write no note.
    const staff = await as(noura).get(`/sustainability/reports/monthly?period=${period}`);
    expect(staff.status).toBe(200);
    expect(staff.body).toMatchObject({ canWriteNotes: false, canExport: false });
    const ceo = await as(ctx.t.ceo).get(`/sustainability/reports/monthly?period=${period}`);
    expect(ceo.status).toBe(200);
    expect(ceo.body.canWriteNotes).toBe(false);
    // Outside the department: refused.
    expect((await as(ctx.t.reem).get(`/sustainability/reports/monthly?period=${period}`)).status).toBe(403);
    expect((await as(dana).get('/sustainability/reports/monthly?period=2026-13')).status).toBe(400);
  });

  it('the three counts are KPIs of the one store, their targets set by the manager and empty until then', async () => {
    const { period, dana, noura } = await world();
    const set = (token: string, kpiCode: string, p: string) =>
      as(token).post('/sustainability/targets', { kpiCode, period: p, value: 4 });
    expect((await set(noura, 'sus.awareness_initiatives', period)).status).toBe(403);
    expect((await set(dana, 'sus.awareness_initiatives', period)).status).toBe(201);
    expect((await set(dana, 'sus.community_events', period.slice(0, 4))).status).toBe(201);
    const res = await as(dana).get(`/sustainability/reports/monthly?period=${period}`);
    const row = (k: string) => res.body.rows.find((r: { key: string }) => r.key === k);
    expect(row('awareness')).toMatchObject({ target: 4, actual: 2, achievementBp: 5000 });
    expect(row('events')).toMatchObject({ target: 4, achievementBp: 2500 });
    expect(row('partnerships')).toMatchObject({ target: null, achievementBp: null });
  });

  it('notes and the typed reference: the manager only, as append-only versions', async () => {
    const { period, dana, noura, ctx } = await world();
    const note = (token: string, text: string, kind = 'note') =>
      as(token).post('/sustainability/reports/monthly/notes', { period, rowKey: 'awareness', kind, text });
    expect((await note(noura, 'ملاحظة')).status).toBe(403);
    expect((await note(ctx.t.ceo, 'ملاحظة')).status).toBe(403);
    expect((await note(dana, 'تأخر استلام مبادرتين')).status).toBe(201);
    expect((await note(dana, 'تأخر استلام مبادرتين')).status).toBe(400);
    expect((await note(dana, 'تأخر الاستلام ثم أُنجز')).status).toBe(201);
    expect((await note(dana, 'محضر الاستلام في ملف المبادرة', 'evidence')).status).toBe(201);
    expect(
      (
        await as(dana).post('/sustainability/reports/monthly/notes', {
          period,
          rowKey: 'impact',
          kind: 'note',
          text: 'x',
        })
      ).status,
    ).toBe(400);
    const res = await as(noura).get(`/sustainability/reports/monthly?period=${period}`);
    const awareness = res.body.rows.find((r: { key: string }) => r.key === 'awareness');
    expect(awareness.note.current).toMatchObject({
      text: 'تأخر الاستلام ثم أُنجز',
      version: 2,
      byName: 'dana',
    });
    expect(awareness.note.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect(awareness.evidence.current.text).toBe('محضر الاستلام في ملف المبادرة');
    expect(await SusReportNote.countDocuments({ period })).toBe(3);
    expect(
      await AuditLog.countDocuments({
        resource: 'sustainability.reports',
        action: { $in: ['create', 'update'] },
      }),
    ).toBe(3);
  });

  it("the Excel of the month and of the year: the page's layout, without the impact; the manager and the executive", async () => {
    const { period, dana, noura, ctx } = await world();
    const read = async (buf: Buffer) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as unknown as ArrayBuffer);
      const ws = wb.worksheets[0];
      const cells: string[] = [];
      ws.eachRow((r) => r.eachCell((c) => cells.push(String(c.value ?? ''))));
      return { ws, cells };
    };
    const binary = (r: request.Test) =>
      r.buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect((await as(noura).get(`/sustainability/reports/monthly/xlsx?period=${period}`)).status).toBe(403);
    const file = await binary(
      request(app()).get(`/api/v1/sustainability/reports/monthly/xlsx?period=${period}`).set(auth(dana)),
    );
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('spreadsheetml');
    const { cells } = await read(file.body as Buffer);
    for (const label of [
      'السنة',
      'الشهر',
      'الفترة',
      'المسؤول',
      'البند',
      'المستهدف الشهري',
      'المحقق الفعلي',
      'نسبة الإنجاز',
      'تفاصيل المواد',
      'نوع المادة',
      'موقع الشاهد',
      'ملاحظات',
      'الإجمالي',
      ...Object.values(SUS_MONTHLY_ROW_AR),
    ])
      expect(cells, label).toContain(label);
    expect(cells.some((c) => c.includes('الأثر'))).toBe(false);
    expect(
      await AuditLog.exists({
        resource: 'sustainability.reports',
        action: 'export',
        resourceId: `monthly:${period}`,
      }),
    ).toBeTruthy();
    // The annual report: its sections without «الأثر البيئي»; the executive exports it too.
    const year = period.slice(0, 4);
    expect((await as(noura).get(`/sustainability/annual-report/${year}/xlsx`)).status).toBe(403);
    const annual = await binary(
      request(app()).get(`/api/v1/sustainability/annual-report/${year}/xlsx`).set(auth(ctx.t.ceo)),
    );
    expect(annual.status).toBe(200);
    const y = await read(annual.body as Buffer);
    for (const label of ['الكميات حسب نوع المادة', 'المبادرات', 'الشراكات والمنح'])
      expect(y.cells, label).toContain(label);
    expect(y.cells.some((c) => c.includes('الأثر') || c.includes('CO₂e'))).toBe(false);
  });
});
