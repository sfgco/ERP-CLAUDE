import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_IT_CONTRACT_SERVICES } from '@eayni/shared';
import { Types } from 'mongoose';
import { AuditLog } from '../../core/audit/model';
import { ensureCodingRegistry, getCode, liveCodeOf } from '../../core/coding';
import { CodingClassification, DocumentCode } from '../../core/coding/model';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Counter } from '../../core/numbering/model';
import { Branch, Site } from '../../core/org/model';
import { Party } from '../../core/parties/model';
import { setSetting } from '../../core/settings/service';
import { upload } from '../../test/financeFixtures';
import { day, itApi as api, itSetup, type ItFx } from '../../test/itFixtures';
import { issueContractCode } from './coding';
import { ItContract } from './infra.model';

/**
 * NUM2 — IT's vendor contracts take the policy's codes [POL-ADM-001; IT §7.4; DECISIONS §32 Q17–Q18, §47 «NUM2:
 * التقنية»]. An IT contract has no draft, so it takes its `CTR-*` code when it is recorded, in the IT manager's chosen
 * classification or its service's default (maintenance CTR-MNT, transport CTR-TRN, anything else CTR-SUP); a renewal is
 * a new contract with a new code; the record number `ITC-…` stays the internal reference. Every vendor, amount and
 * name here is invented (public repo rule).
 */
const YEAR = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(
  new Date(),
);
type Ref = { _id: string; number: string; code: string | null };
type Contract = Ref & {
  codeClassification: string | null;
  codeClassificationAr: string;
  state: string;
  stateAr: string;
  partyId: string;
  valueHalalas: number;
  previous: Ref | null;
  renewedBy: Ref | null;
};

async function supplier(name = 'شركة استضافة تجريبية') {
  return String((await Party.create({ legalNameAr: name, normalizedName: name, roles: ['supplier'] }))._id);
}
async function place() {
  const branch = await Branch.create({ code: `B${Math.floor(Math.random() * 1e6)}`, nameAr: 'فرع تجريبي' });
  const site = await Site.create({ branchId: branch._id, nameAr: 'موقع تجريبي' });
  return { branchId: String(branch._id), siteId: String(site._id) };
}
const body = (partyId: string, extra: Record<string, unknown> = {}) => ({
  partyId,
  serviceCode: 'hosting',
  titleAr: 'استضافة الموقع الإلكتروني',
  contact: { name: 'مسؤول حسابات تجريبي', jobTitle: 'مدير حساب' },
  valueHalalas: 1_200_000,
  startDate: day(-100),
  endDate: day(265),
  responseTimeText: 'خلال أربع ساعات عمل',
  responseHours: 4,
  ...extra,
});
async function contract(fx: ItFx, extra: Record<string, unknown> = {}, partyId?: string) {
  const res = await api(fx.t.faisal).post('/it/contracts', body(partyId ?? (await supplier()), extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Contract;
}
const itCodes = () => DocumentCode.countDocuments({ documentType: 'it.contract' });

describe('NUM2 IT — a vendor contract takes its code when it is recorded [POL-ADM-001; IT §7.4; DECISIONS §47]', () => {
  it('the default by the service, or the IT manager’s choice; the record number stays as the internal reference; the register names IT', async () => {
    const fx = await itSetup();
    const hosting = await contract(fx, {}, await supplier('مزود استضافة تجريبي'));
    expect(hosting).toMatchObject({
      code: `CTR-SUP-${YEAR}-001`,
      codeClassification: 'CTR-SUP',
      codeClassificationAr: 'توريد',
      stateAr: 'ساري',
    });
    expect(hosting.number).toMatch(/^ITC-\d{4}-00001$/);
    expect(await liveCodeOf('it.contract', hosting._id)).toMatchObject({
      code: `CTR-SUP-${YEAR}-001`,
      state: 'approved',
      departmentId: String(fx.dept.it._id),
      link: `/it/contracts/${hosting._id}`,
      title: 'استضافة الموقع الإلكتروني — مزود استضافة تجريبي',
    });
    // The core audits the issue; the contract's own audit names its code.
    expect(await AuditLog.countDocuments({ resource: 'coding.code', resourceId: hosting.code })).toBe(1);
    expect(
      await AuditLog.findOne({ resource: 'it.contracts', action: 'create', resourceId: hosting._id }).lean(),
    ).toMatchObject({
      after: { number: hosting.number, code: hosting.code, codeClassification: 'CTR-SUP' },
    });

    const maintenance = await contract(fx, { serviceCode: 'maintenance', titleAr: 'صيانة الطابعات' });
    expect(maintenance.code).toBe(`CTR-MNT-${YEAR}-001`);
    // A transport service the IT manager adds to the list → CTR-TRN.
    await setSetting(
      'it.contracts.services',
      [...DEFAULT_IT_CONTRACT_SERVICES, { code: 'transport', labelAr: 'نقل الأجهزة', active: true }],
      SYSTEM_ACTOR,
    );
    const transport = await contract(fx, { serviceCode: 'transport', titleAr: 'نقل أجهزة الفروع' });
    expect(transport.code).toBe(`CTR-TRN-${YEAR}-001`);
    // The IT manager's choice wins over the default (any case); the next contract of a series takes the next serial.
    const chosen = await contract(fx, { codeClassification: 'ctr-srv' });
    expect(chosen).toMatchObject({
      codeClassification: 'CTR-SRV',
      codeClassificationAr: 'خدمات',
      code: `CTR-SRV-${YEAR}-001`,
    });
    expect((await contract(fx, { serviceCode: 'internet', titleAr: 'خط إنترنت الفرع' })).code).toBe(
      `CTR-SUP-${YEAR}-002`,
    );

    // Every reader sees the code; the form's meta lists the registry's CTR-* and each service's default.
    const meta = await api(fx.t.mohammed).get('/it/contracts/meta');
    expect(meta.status).toBe(200);
    expect(meta.body.classifications).toHaveLength(11);
    expect(meta.body.classifications.every((c: { code: string }) => c.code.startsWith('CTR-'))).toBe(true);
    expect(meta.body.defaultClassifications).toEqual({
      hosting: 'CTR-SUP',
      development: 'CTR-SUP',
      maintenance: 'CTR-MNT',
      internet: 'CTR-SUP',
      transport: 'CTR-TRN',
    });
    expect((await api(fx.t.ceo).get(`/it/contracts/${maintenance._id}`)).body.code).toBe(maintenance.code);
    // The list finds a contract by its code as by its record number; the report carries the code.
    const found = await api(fx.t.mohammed).get(`/it/contracts?q=${encodeURIComponent(maintenance.code!)}`);
    expect(found.body.items.map((c: Contract) => c._id)).toEqual([maintenance._id]);
    expect(
      (await api(fx.t.mohammed).get(`/it/contracts?q=${maintenance.number}`)).body.items.map(
        (c: Contract) => c._id,
      ),
    ).toEqual([maintenance._id]);
    const report = await api(fx.t.faisal).post('/export', {
      resource: 'it.report.contracts',
      fields: ['code', 'number'],
      filters: {},
      format: 'preview',
      limit: 500,
    });
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    expect(report.body.rows).toContainEqual([maintenance.code, maintenance.number]);
  });

  it('who records a contract stays the same — only the IT manager; a refused caller spends no number', async () => {
    const fx = await itSetup();
    const partyId = await supplier();
    for (const who of ['mohammed', 'ceo', 'khalid', 'admin', 'shahad', 'omar'] as const) {
      const r = await api(fx.t[who]).post('/it/contracts', body(partyId, { codeClassification: 'CTR-SUP' }));
      expect(r.status, who).toBe(403);
    }
    expect(await itCodes()).toBe(0);
    const c = await contract(fx, {}, partyId);
    expect(c.code).toBe(`CTR-SUP-${YEAR}-001`);
    for (const who of ['mohammed', 'ceo', 'khalid', 'admin'] as const) {
      expect(
        (
          await api(fx.t[who]).post(`/it/contracts/${c._id}/renew`, {
            startDate: day(266),
            endDate: day(600),
            valueHalalas: 1,
          })
        ).status,
        who,
      ).toBe(403);
      expect(
        (await api(fx.t[who]).patch(`/it/contracts/${c._id}`, { codeClassification: 'CTR-MNT' })).status,
        who,
      ).toBe(403);
    }
    expect(await itCodes()).toBe(1);
    expect(await getCode(c.code!)).toMatchObject({ state: 'approved', classification: 'CTR-SUP' });
  });

  it('a classification is a known, active CTR of the registry; a typed code is refused; a refusal writes nothing and spends no serial', async () => {
    const fx = await itSetup();
    const partyId = await supplier();
    for (const bad of ['CTR-ZZZ', 'QTN-GEN', 'CTR-SUP-2026-001']) {
      const r = await api(fx.t.faisal).post('/it/contracts', body(partyId, { codeClassification: bad }));
      expect(r.status, bad).toBe(400);
      expect(
        r.body.error.details.map((d: { path: string }) => d.path),
        bad,
      ).toContain('codeClassification');
    }
    // The system is the only source of numbers: a code typed in the form is refused, never stored.
    expect(
      (await api(fx.t.faisal).post('/it/contracts', body(partyId, { code: 'CTR-SUP-2026-777' }))).status,
    ).toBe(400);
    // A classification stopped in «الترميز» takes no new contract — as the default or as a choice.
    await ensureCodingRegistry();
    await CodingClassification.updateOne({ code: 'CTR-MNT' }, { $set: { active: false } });
    for (const extra of [{ serviceCode: 'maintenance' }, { codeClassification: 'CTR-MNT' }]) {
      const stopped = await api(fx.t.faisal).post('/it/contracts', body(partyId, extra));
      expect(stopped.status, JSON.stringify(extra)).toBe(400);
      expect(stopped.body.error.message).toContain('موقوف');
    }
    expect(await ItContract.countDocuments()).toBe(0);
    expect(await itCodes()).toBe(0);
    // The form sees it stopped and chooses another; neither the record number nor the series lost a number.
    const meta = await api(fx.t.faisal).get('/it/contracts/meta');
    expect(meta.body.classifications.find((c: { code: string }) => c.code === 'CTR-MNT')).toMatchObject({
      active: false,
      nameAr: 'صيانة',
    });
    const other = await contract(fx, { serviceCode: 'maintenance', codeClassification: 'CTR-SRV' }, partyId);
    expect(other.code).toBe(`CTR-SRV-${YEAR}-001`);
    expect(other.number).toMatch(/-00001$/);
  });

  it('a second issue for the same contract returns its code and issues nothing; another classification is refused (C4)', async () => {
    const fx = await itSetup();
    const c = await contract(fx);
    const doc = {
      id: c._id,
      classification: 'CTR-SUP',
      titleAr: 'استضافة الموقع الإلكتروني',
      partyName: 'شركة استضافة تجريبية',
      departmentId: String(fx.dept.it._id),
    };
    expect(await issueContractCode(doc, SYSTEM_ACTOR)).toBe(c.code);
    expect(await DocumentCode.countDocuments({ documentType: 'it.contract', documentId: c._id })).toBe(1);
    await expect(
      issueContractCode({ ...doc, classification: 'CTR-MNT' }, SYSTEM_ACTOR),
    ).rejects.toMatchObject({ status: 409 });
    expect(await itCodes()).toBe(1);
    expect((await contract(fx)).code).toBe(`CTR-SUP-${YEAR}-002`);
  });
});

describe('NUM2 IT — after the recording [POL-ADM-001 controls 3–6; IT §7.4; DECISIONS §32 Q18, §47]', () => {
  it('the classification is fixed once recorded; an edit of the terms keeps the code; a contract recorded before NUM2 takes none', async () => {
    const fx = await itSetup();
    const c = await contract(fx);
    const change = await api(fx.t.faisal).patch(`/it/contracts/${c._id}`, { codeClassification: 'CTR-MNT' });
    expect(change.status).toBe(409);
    expect(change.body.error.message).toContain(c.code);
    // The same classification (any case) is no change.
    expect(
      (
        await api(fx.t.faisal).patch(`/it/contracts/${c._id}`, {
          codeClassification: 'ctr-sup',
          notes: 'ملاحظة تجريبية',
        })
      ).status,
    ).toBe(200);
    // Control 6: a coded contract keeps its terms — a substantive change is a renewal with a new code (409).
    for (const change of [
      { valueHalalas: 1_250_000 },
      { endDate: day(300) },
      { startDate: day(-90) },
      { serviceCode: 'maintenance' },
      { titleAr: 'وصف آخر للعقد' },
      { responseTimeText: 'خلال يوم عمل' },
      { responseHours: 8 },
      { locations: [await place()] },
    ]) {
      const refused = await api(fx.t.faisal).patch(`/it/contracts/${c._id}`, change);
      expect(refused.status, JSON.stringify(change)).toBe(409);
      expect(refused.body.error.message).toContain('جدّده بعقد جديد');
      expect(refused.body.error.details.map((d: { path: string }) => d.path)).toEqual(Object.keys(change));
    }
    // The same terms sent again are no change; notes, files and the contact snapshot stay open.
    const kept = await api(fx.t.faisal).patch(`/it/contracts/${c._id}`, {
      valueHalalas: 1_200_000,
      endDate: day(265),
      responseHours: 4,
      locations: [],
      notes: 'أُرفق محضر التسليم',
      attachmentIds: [await upload(fx.t.faisal)],
      contact: { name: 'مسؤول حسابات آخر', phone: '0500000099' },
    });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    expect(kept.body).toMatchObject({
      code: c.code,
      codeClassification: 'CTR-SUP',
      valueHalalas: 1_200_000,
      notes: 'أُرفق محضر التسليم',
      contact: { name: 'مسؤول حسابات آخر' },
    });
    expect(kept.body.attachmentIds).toHaveLength(1);
    expect(await getCode(c.code!)).toMatchObject({ state: 'approved' });
    // A code typed on an edit is refused, never stored.
    expect(
      (await api(fx.t.faisal).patch(`/it/contracts/${c._id}`, { code: 'CTR-SUP-2026-500' })).status,
    ).toBe(400);
    expect(await itCodes()).toBe(1);

    // A contract recorded before NUM2: no code, none by an edit, no classification; it shows its record number.
    const legacy = await ItContract.create({
      number: 'ITC-2025-00099',
      partyId: c.partyId,
      serviceCode: 'hosting',
      titleAr: 'عقد سُجّل قبل سياسة الترميز',
      contact: { name: 'مسؤول تجريبي' },
      valueHalalas: 100_000,
      startDate: day(-30),
      endDate: day(200),
    });
    const id = String(legacy._id);
    expect((await api(fx.t.faisal).get(`/it/contracts/${id}`)).body).toMatchObject({
      number: 'ITC-2025-00099',
      code: null,
      codeClassification: null,
    });
    expect(
      (await api(fx.t.faisal).patch(`/it/contracts/${id}`, { codeClassification: 'CTR-SUP' })).status,
    ).toBe(409);
    expect((await api(fx.t.faisal).patch(`/it/contracts/${id}`, { notes: 'ملاحظة' })).body.code).toBeNull();
    // Its terms still change as before NUM2: it has no official code to keep.
    const legacyEdit = await api(fx.t.faisal).patch(`/it/contracts/${id}`, { valueHalalas: 120_000 });
    expect(legacyEdit.status, JSON.stringify(legacyEdit.body)).toBe(200);
    expect(legacyEdit.body).toMatchObject({ valueHalalas: 120_000, code: null });
    expect(await liveCodeOf('it.contract', id)).toBeNull();
    // Its renewal is a new contract recorded now: it takes its service's default.
    const renewed = await api(fx.t.faisal).post(`/it/contracts/${id}/renew`, {
      startDate: day(201),
      endDate: day(560),
      valueHalalas: 110_000,
    });
    expect(renewed.status, JSON.stringify(renewed.body)).toBe(201);
    expect(renewed.body).toMatchObject({
      code: `CTR-SUP-${YEAR}-002`,
      previous: { _id: id, number: 'ITC-2025-00099', code: null },
    });
  });

  it('a renewal is a new contract with a new code; the renewed and the expired keep theirs «معتمد»; a stopped classification waits for another', async () => {
    const fx = await itSetup();
    const old = await contract(fx, {
      serviceCode: 'maintenance',
      titleAr: 'صيانة الطابعات',
      endDate: day(5),
    });
    expect(old.code).toBe(`CTR-MNT-${YEAR}-001`);
    const renewed = await api(fx.t.faisal).post(`/it/contracts/${old._id}/renew`, {
      startDate: day(6),
      endDate: day(371),
      valueHalalas: 1_300_000,
    });
    expect(renewed.status, JSON.stringify(renewed.body)).toBe(201);
    expect(renewed.body).toMatchObject({
      code: `CTR-MNT-${YEAR}-002`,
      codeClassification: 'CTR-MNT',
      previous: { _id: old._id, code: old.code },
    });
    expect(renewed.body.number).not.toBe(old.number);
    expect(await getCode(old.code!)).toMatchObject({ state: 'approved' });
    expect((await api(fx.t.faisal).get(`/it/contracts/${old._id}`)).body).toMatchObject({
      code: old.code,
      renewedBy: { _id: renewed.body._id, code: renewed.body.code },
    });
    expect(
      await AuditLog.findOne({
        resource: 'it.contracts',
        action: 'create',
        resourceId: renewed.body._id,
      }).lean(),
    ).toMatchObject({
      after: { code: renewed.body.code, renews: old.number, renewsCode: old.code },
    });

    // The IT manager may give the renewal another classification.
    const b = await contract(fx);
    const other = await api(fx.t.faisal).post(`/it/contracts/${b._id}/renew`, {
      startDate: day(266),
      endDate: day(600),
      valueHalalas: 1_000_000,
      codeClassification: 'CTR-SRV',
    });
    expect(other.body.code).toBe(`CTR-SRV-${YEAR}-001`);
    expect(await getCode(b.code!)).toMatchObject({ state: 'approved', classification: 'CTR-SUP' });

    // The previous contract's classification stopped: the renewal is refused, nothing written, until another is chosen.
    const d = await contract(fx);
    expect(d.code).toBe(`CTR-SUP-${YEAR}-002`);
    await CodingClassification.updateOne({ code: 'CTR-SUP' }, { $set: { active: false } });
    const refused = await api(fx.t.faisal).post(`/it/contracts/${d._id}/renew`, {
      startDate: day(266),
      endDate: day(600),
      valueHalalas: 1_000_000,
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('موقوف');
    expect(await ItContract.countDocuments({ previousContractId: d._id })).toBe(0);
    const ok = await api(fx.t.faisal).post(`/it/contracts/${d._id}/renew`, {
      startDate: day(266),
      endDate: day(600),
      valueHalalas: 1_000_000,
      codeClassification: 'CTR-MNT',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.code).toBe(`CTR-MNT-${YEAR}-003`);
    // A stopped series keeps its numbers.
    expect(await getCode(d.code!)).toMatchObject({ state: 'approved' });

    // A contract recorded after its end is an agreed contract: it takes its code, and keeps it «معتمد» as «منتهي».
    await CodingClassification.updateOne({ code: 'CTR-SUP' }, { $set: { active: true } });
    const past = await contract(fx, { startDate: day(-400), endDate: day(-1) });
    expect(past).toMatchObject({ stateAr: 'منتهي', code: `CTR-SUP-${YEAR}-003` });
    expect(await getCode(past.code!)).toMatchObject({ state: 'approved' });
    // No IT action cancels or amends a contract's code.
    expect(
      await DocumentCode.countDocuments({ documentType: 'it.contract', state: { $ne: 'approved' } }),
    ).toBe(0);
  });

  it('a Finance request links to the contract by its official code as by its record number (FIN §11 «التقنية»)', async () => {
    const fx = await itSetup();
    const p = await supplier('مزود إنترنت تجريبي');
    const c = await contract(fx, { serviceCode: 'internet', titleAr: 'خط إنترنت الفرع' }, p);
    const request = async (id: string) =>
      api(fx.t.faisal).post('/finance/requests', {
        typeCode: 'supplier_invoice',
        supplier: { partyId: p },
        supplierInvoiceNumber: `INV-IT-${Math.floor(Math.random() * 1e6)}`,
        invoiceDate: day(-2),
        dueDate: day(20),
        description: 'فاتورة خط الإنترنت لشهر تجريبي',
        netHalalas: 100_000,
        vatRateBp: 1500,
        vatHalalas: 15_000,
        totalHalalas: 115_000,
        attachments: [{ attachmentId: await upload(fx.t.faisal), kind: 'invoice' }],
        priority: 'normal',
        projectRef: { type: 'it_contract', id },
      });
    for (const id of [c.code!, c.code!.toLowerCase(), c.number]) {
      const made = await request(id);
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      expect(made.body.projectRef).toMatchObject({ type: 'it_contract', id: c._id });
    }
  });
});

describe('NUM2 IT — the code commits with its contract, or not at all [POL-ADM-001 controls 1–3; DECISIONS §47 C3]', () => {
  it('a refused file rolls the recording back: no contract, no code, no record number — the next one takes 001', async () => {
    const fx = await itSetup();
    const partyId = await supplier();
    // A file another user uploaded is not the IT manager's to attach.
    const notMine = await upload(fx.t.mohammed);
    const refused = await api(fx.t.faisal).post('/it/contracts', body(partyId, { attachmentIds: [notMine] }));
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(await ItContract.countDocuments()).toBe(0);
    expect(await itCodes()).toBe(0);
    const c = await contract(fx, {}, partyId);
    expect(c.code).toBe(`CTR-SUP-${YEAR}-001`);
    expect(c.number).toMatch(/^ITC-\d{4}-00001$/);
    // The same on a renewal: the old contract stays unrenewed, the series and the record numbers lose nothing.
    const renewRefused = await api(fx.t.faisal).post(`/it/contracts/${c._id}/renew`, {
      startDate: day(266),
      endDate: day(600),
      valueHalalas: 1_000_000,
      attachmentIds: [notMine],
    });
    expect(renewRefused.status, JSON.stringify(renewRefused.body)).toBe(400);
    expect(await ItContract.countDocuments({ previousContractId: c._id })).toBe(0);
    expect(await itCodes()).toBe(1);
    const renewed = await api(fx.t.faisal).post(`/it/contracts/${c._id}/renew`, {
      startDate: day(266),
      endDate: day(600),
      valueHalalas: 1_000_000,
    });
    expect(renewed.status, JSON.stringify(renewed.body)).toBe(201);
    expect(renewed.body.code).toBe(`CTR-SUP-${YEAR}-002`);
    expect(renewed.body.number).toMatch(/^ITC-\d{4}-00002$/);
  });

  it('a failure after the code was issued rolls the code back with the contract', async () => {
    const fx = await itSetup();
    const partyId = await supplier();
    // The write that stores the code on the contract fails once — after issueCode ran in the same transaction.
    const spy = vi
      .spyOn(ItContract, 'updateOne')
      .mockRejectedValueOnce(new Error('عطل تجريبي بعد إصدار الرمز'));
    try {
      const failed = await api(fx.t.faisal).post('/it/contracts', body(partyId));
      expect(failed.status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(await ItContract.countDocuments()).toBe(0);
    expect(await itCodes()).toBe(0);
    expect(await AuditLog.countDocuments({ resource: 'coding.code' })).toBe(0);
    expect(await Counter.countDocuments({ key: { $regex: '^CODE:CTR-SUP:' }, seq: { $gt: 0 } })).toBe(0);
    const c = await contract(fx, {}, partyId);
    expect(c).toMatchObject({ code: `CTR-SUP-${YEAR}-001` });
    expect(c.number).toMatch(/^ITC-\d{4}-00001$/);
  });

  it('two renewals of one contract at once: one commits with its code, the other is refused «جُدِّد من قبل» and spends none', async () => {
    const fx = await itSetup();
    await ItContract.init(); // the renewal's partial unique index
    const c = await contract(fx);
    const renew = () =>
      api(fx.t.faisal).post(`/it/contracts/${c._id}/renew`, {
        startDate: day(266),
        endDate: day(600),
        valueHalalas: 1_000_000,
      });
    const both = await Promise.all([renew(), renew()]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    const lost = both.find((r) => r.status === 409)!;
    expect(lost.body.error.message).toContain('من قبل');
    expect(await ItContract.countDocuments({ previousContractId: c._id })).toBe(1);
    expect(await itCodes()).toBe(2);
    const won = both.find((r) => r.status === 201)!;
    expect(won.body.code).toBe(`CTR-SUP-${YEAR}-002`);
    // No gap in the series: the next contract takes 003.
    expect((await contract(fx)).code).toBe(`CTR-SUP-${YEAR}-003`);
    // The store itself refuses a second renewal row of the same contract.
    const again = ItContract.create({
      number: 'ITC-2026-09999',
      partyId: c.partyId,
      serviceCode: 'hosting',
      titleAr: 'تجديد ثانٍ تجريبي',
      contact: { name: 'مسؤول تجريبي' },
      valueHalalas: 1,
      startDate: day(300),
      endDate: day(700),
      previousContractId: new Types.ObjectId(c._id),
    });
    await expect(again).rejects.toMatchObject({ code: 11000 });
  });
});
