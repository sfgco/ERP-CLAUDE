import { describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { Types } from 'mongoose';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { AuditLog } from '../../core/audit/model';
import { Attachment } from '../../core/files/model';
import { riyadhPeriod } from '../../core/kpi/service';
import { ensureCodingRegistry, getCode, liveCodeOf } from '../../core/coding';
import { DocumentCode } from '../../core/coding/model';
import { SusAgreement, SusCertificate, SusEntity, SusInitiative, SusIssuedReport } from './model';
import { runAgreementExpiryJob } from './partnerships.service';
import { certificatesForShare } from './share';

/**
 * NUM2 — Sustainability's documents take the policy's codes at their final approval [POL-ADM-001; SUS §2.2, §4, §6.2,
 * §11; DECISIONS §47 «NUM2: التنمية المستدامة والشراكات»]: an agreement (`CTR-*`) or an MoU (`MOU-*`) at the executive's
 * approval (a new version as «إصدار معدّل», a termination «ملغي»), the entity's certificate (`CRT-CMP`) at its issue, and
 * the monthly and annual reports (`RPT-MON`, `RPT-ANN`) at the manager's «إصدار نهائي» of a finished period. A draft has
 * none. Every name is invented (public repo rule).
 */
const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) =>
    request(app())
      .post(`/api/v1${path}`)
      .set(auth(token))
      .send(body ?? {}),
  patch: (path: string, body?: object) =>
    request(app())
      .patch(`/api/v1${path}`)
      .set(auth(token))
      .send(body ?? {}),
});
/** The Riyadh year of the series, read in each test (never once at import: a run across New Year would flake). */
const yearNow = () =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(new Date());
/** An Excel file from a route, as its cells. */
const binary = (r: request.Test) =>
  r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
async function cellsOf(token: string, path: string) {
  const file = await binary(request(app()).get(`/api/v1${path}`).set(auth(token)));
  expect(file.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.body as unknown as ArrayBuffer);
  const cells: string[] = [];
  wb.worksheets[0].eachRow((r) => r.eachCell((c) => cells.push(String(c.value ?? ''))));
  return cells;
}
/**
 * Stops (or restarts) a classification the way the app does: «الترميز»'s own route, by a registry editor (the
 * Governance manager by default — DECISIONS §47 C1), on the registry seeded at start.
 */
async function stop(fx: Fx, code: string, active = false) {
  const r = await api(fx.t.bassam).post(`/coding/registry/${code}/${active ? 'activate' : 'deactivate'}`, {});
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}
const shift = (days: number) =>
  new Date(Date.now() + 3 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
const previousMonth = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, '0')}`;
};

/**
 * Sustainability (manager reem, staff sara), an executive (ceo), Operations (staff turki), HR (omar), and the Governance
 * manager (bassam), who manages «سجل الترميز». The registry is seeded as at every start (the tests empty it between cases).
 */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  await ensureCodingRegistry();
  const gov = await makeDepartment('governance', 'الحوكمة والرقابة');
  const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const ops = await makeDepartment('ops', 'التشغيل');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const u = {
    reem: await makeUser(
      'reem@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sus._id) }],
      { departmentId: sus._id },
    ),
    sara: await makeUser('sara@eayni.local', [{ role: 'employee' }], { departmentId: sus._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    turki: await makeUser('turki@eayni.local', [{ role: 'employee' }, { role: 'ops_staff' }], {
      departmentId: ops._id,
    }),
    omar: await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
    bassam: await makeUser(
      'bassam@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(gov._id) }],
      { departmentId: gov._id },
    ),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const entity = (
    await api(t.sara).post('/sustainability/entities', {
      legalNameAr: 'جهة شريكة تجريبية',
      sector: 'غير ربحي',
      region: 'الرياض',
    })
  ).body._id as string;
  const partnership = (
    await api(t.reem).post('/sustainability/partnerships', {
      entityId: entity,
      titleAr: 'شراكة توعية تجريبية',
      ownerUserId: String(u.sara._id),
    })
  ).body._id as string;
  return { sus, u, t, entity, partnership };
}
type Fx = Awaited<ReturnType<typeof setup>>;
const newDoc = async (fx: Fx, body: Record<string, unknown>, token = fx.t.sara) =>
  api(token).post(`/sustainability/partnerships/${fx.partnership}/agreements`, {
    fileAttachmentId: await upload(token, 'doc.pdf'),
    endDate: shift(365),
    ...body,
  });
const act = (token: string, id: string, b: Record<string, unknown>) =>
  api(token).post(`/sustainability/agreements/${id}/actions`, b);
const cardOf = (body: { agreements: { _id: string }[] }, id: string) =>
  body.agreements.find((a) => a._id === id) as Record<string, unknown>;
/** A finished initiative of the entity, with its weights (the certificate's source). */
async function doneInitiative(fx: Fx) {
  const made = await api(fx.t.sara).post('/sustainability/initiatives', {
    nameAr: 'مبادرة تجريبية',
    entityId: fx.entity,
    contact: { name: 'مسؤول تجريبي', mobile: '0500000001' },
    location: 'مقر الجهة',
    region: 'الرياض',
    materialCodes: ['clothes'],
    visitDate: shift(0),
  });
  const ini = made.body._id as string;
  await api(fx.t.turki).post(`/sustainability/initiatives/${ini}/actions`, {
    action: 'ops_schedule',
    scheduledAt: `${shift(0)}T07:00:00.000Z`,
  });
  const done = await api(fx.t.turki).post(`/sustainability/initiatives/${ini}/actions`, {
    action: 'ops_complete',
    receipt: {
      receivedAt: shift(0),
      lines: [{ materialCode: 'clothes', weightKg: 120 }],
      photoAttachmentIds: [await upload(fx.t.turki, 'p.jpg', 'image/jpeg')],
    },
  });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return ini;
}
async function approved(fx: Fx, id: string) {
  expect((await act(fx.t.reem, id, { action: 'submit' })).status).toBe(200);
  const r = await act(fx.t.ceo, id, { action: 'approve' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return cardOf(r.body, id);
}

describe('NUM2 Sustainability — agreements and MoUs [POL-ADM-001; SUS §2.2; DECISIONS §47]', () => {
  it('the classification: the author’s from CTR-* or MOU-*, else the default by kind; a draft has no code; never a number from the form', async () => {
    const fx = await setup();
    const meta = await api(fx.t.sara).get('/sustainability/partnerships/meta');
    expect(meta.body.codeClassifications.agreement.map((c: { code: string }) => c.code)).toContain('CTR-CSP');
    expect(meta.body.codeClassifications.mou.map((c: { code: string }) => c.code)).toEqual([
      'MOU-COO',
      'MOU-GEN',
    ]);
    const mou = await newDoc(fx, { kind: 'mou', title: 'مذكرة تفاهم للتوعية' });
    expect(mou.status, JSON.stringify(mou.body)).toBe(201);
    expect(mou.body).toMatchObject({
      state: 'draft',
      code: null,
      codeClassification: 'MOU-GEN',
      codeClassificationAr: 'تفاهم',
      codeState: null,
    });
    expect(mou.body.number).toMatch(/^MOU-\d{4}-\d{5}$/); // the record's number stays, as the internal reference
    expect(
      (await newDoc(fx, { kind: 'mou', title: 'مذكرة تعاون في الاستدامة' })).body.codeClassification,
    ).toBe('MOU-COO');
    expect(
      (await newDoc(fx, { kind: 'agreement', title: 'اتفاقية جمع الملابس' })).body.codeClassification,
    ).toBe('CTR-CSP');
    expect((await newDoc(fx, { kind: 'agreement', title: 'اتفاقية تعاون' })).body.codeClassification).toBe(
      'CTR-COO',
    );
    // The partnership's kind counts when the title says nothing.
    await setSetting('sustainability.partnershipKinds', ['تعاون مؤسسي'], SYSTEM_ACTOR);
    await api(fx.t.reem).patch(`/sustainability/partnerships/${fx.partnership}`, { kind: 'تعاون مؤسسي' });
    expect(
      (await newDoc(fx, { kind: 'agreement', title: 'اتفاقية جمع الورق' })).body.codeClassification,
    ).toBe('CTR-COO');
    // The author's choice, of the kind's type only; unknown, stopped, or a typed number are refused.
    expect(
      (await newDoc(fx, { kind: 'agreement', title: 'اتفاقية خدمات', codeClassification: 'ctr-srv' })).body
        .codeClassification,
    ).toBe('CTR-SRV');
    for (const bad of [
      { kind: 'agreement', codeClassification: 'MOU-GEN' },
      { kind: 'mou', codeClassification: 'CTR-CSP' },
      { kind: 'agreement', codeClassification: 'CTR-ZZZ' },
      { kind: 'agreement', codeClassification: 'CTR-CSP-2026-001' },
      { kind: 'agreement', code: 'CTR-CSP-2026-777' },
    ])
      expect((await newDoc(fx, { title: 'وثيقة', ...bad })).status, JSON.stringify(bad)).toBe(400);
    // A draft's classification changes until the code is out; the type is the kind's.
    const id = mou.body._id as string;
    const changed = await api(fx.t.sara).patch(`/sustainability/agreements/${id}`, {
      codeClassification: 'MOU-COO',
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body).toMatchObject({
      codeClassification: 'MOU-COO',
      codeClassificationAr: 'تعاون',
      code: null,
    });
    expect(
      (await api(fx.t.sara).patch(`/sustainability/agreements/${id}`, { codeClassification: 'CTR-CSP' }))
        .status,
    ).toBe(400);
    expect(
      (await api(fx.t.sara).patch(`/sustainability/agreements/${id}`, { code: 'MOU-GEN-2026-001' })).status,
    ).toBe(400);
    // A classification stopped in «الترميز» takes no new document.
    await stop(fx, 'MOU-COO');
    const stopped = await newDoc(fx, { kind: 'mou', title: 'مذكرة', codeClassification: 'MOU-COO' });
    expect(stopped.status).toBe(400);
    expect(stopped.body.error.message).toContain('موقوف');
    expect(await DocumentCode.countDocuments()).toBe(0);
  });

  it('the code is issued at the executive’s approval, in its transaction; sent, returned or refused, none', async () => {
    const YEAR = yearNow();
    const fx = await setup();
    const made = await newDoc(fx, { kind: 'mou', title: 'مذكرة تفاهم للتوعية' });
    const id = made.body._id as string;
    expect((await act(fx.t.reem, id, { action: 'submit' })).status).toBe(200);
    // No one else decides; a refused approval issues nothing.
    for (const token of [fx.t.reem, fx.t.sara, fx.t.omar])
      expect((await act(token, id, { action: 'approve' })).status).toBe(403);
    const returned = await act(fx.t.ceo, id, { action: 'return', reason: 'أضيفوا المدة' });
    expect(cardOf(returned.body, id)).toMatchObject({ state: 'returned', code: null });
    expect(await DocumentCode.countDocuments()).toBe(0);
    const card = await approved(fx, id);
    expect(card).toMatchObject({
      state: 'approved',
      code: `MOU-GEN-${YEAR}-001`,
      codeClassification: 'MOU-GEN',
      codeState: 'approved',
      codeStateAr: 'معتمد',
    });
    expect(await liveCodeOf('sustainability.agreement', id)).toMatchObject({
      code: `MOU-GEN-${YEAR}-001`,
      departmentId: String(fx.sus._id),
      link: `/sustainability/partnerships/${fx.partnership}`,
      typeAr: 'المذكرات',
    });
    expect(
      await AuditLog.countDocuments({ resource: 'coding.code', resourceId: `MOU-GEN-${YEAR}-001` }),
    ).toBe(1);
    expect(
      await AuditLog.exists({
        resource: 'sustainability.agreements',
        action: 'approve',
        'after.code': card.code,
      }),
    ).toBeTruthy();
    const page = (await api(fx.t.sara).get(`/sustainability/partnerships/${fx.partnership}`)).body;
    expect(
      page.log.some(
        (l: { type: string; note: string }) =>
          l.type === 'agreement_code_issued' && l.note.includes(String(card.code)),
      ),
    ).toBe(true);
    // The series runs per classification: the next MoU of understanding is 002, an agreement starts its own.
    const second = (await newDoc(fx, { kind: 'mou', title: 'مذكرة تفاهم ثانية' })).body._id as string;
    expect((await approved(fx, second)).code).toBe(`MOU-GEN-${YEAR}-002`);
    const agreement = (await newDoc(fx, { kind: 'agreement', title: 'اتفاقية تعاون لجمع الملابس' })).body
      ._id as string;
    expect((await approved(fx, agreement)).code).toBe(`CTR-COO-${YEAR}-001`);
    // An approved document is read-only: its classification cannot change.
    expect(
      (await api(fx.t.reem).patch(`/sustainability/agreements/${id}`, { codeClassification: 'MOU-COO' }))
        .status,
    ).toBe(400);
  });

  it('a new version is «إصدار معدّل» of the original’s code; a termination cancels the code; the end of the term keeps it', async () => {
    const YEAR = yearNow();
    const fx = await setup();
    const v1 = (await newDoc(fx, { kind: 'agreement', title: 'اتفاقية شراكة مجتمعية' })).body._id as string;
    const original = await approved(fx, v1);
    expect(original.code).toBe(`CTR-CSP-${YEAR}-001`);
    await act(fx.t.sara, v1, {
      action: 'sign',
      signedAttachmentId: await upload(fx.t.sara, 's.pdf'),
      startDate: shift(-30),
    });
    // The new version stays in the original's classification.
    const file = await upload(fx.t.sara, 'v2.pdf');
    const other = await api(fx.t.sara).post(`/sustainability/agreements/${v1}/revise`, {
      kind: 'agreement',
      title: 'اتفاقية — ملحق',
      fileAttachmentId: file,
      codeClassification: 'CTR-SRV',
    });
    expect(other.status).toBe(400);
    const v2 = await api(fx.t.sara).post(`/sustainability/agreements/${v1}/revise`, {
      kind: 'agreement',
      title: 'اتفاقية — ملحق',
      fileAttachmentId: file,
    });
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body).toMatchObject({ version: 2, code: null, codeClassification: 'CTR-CSP' });
    const v2id = v2.body._id as string;
    const amended = await approved(fx, v2id);
    expect(amended.code).toBe(`CTR-CSP-${YEAR}-002`);
    expect(await getCode(String(amended.code))).toMatchObject({
      amendsCode: `CTR-CSP-${YEAR}-001`,
      amendmentReason: 'إصدار جديد من الوثيقة (الإصدار 2)',
      documentId: v2id,
      state: 'approved',
    });
    expect(await getCode(`CTR-CSP-${YEAR}-001`)).toMatchObject({
      state: 'superseded',
      amendedBy: `CTR-CSP-${YEAR}-002`,
    });
    // The original is still signed until the new version is signed; its card says its code was replaced.
    const page = (await api(fx.t.sara).get(`/sustainability/partnerships/${fx.partnership}`)).body;
    expect(cardOf(page, v1)).toMatchObject({ state: 'signed', code: original.code, codeState: 'superseded' });
    await act(fx.t.reem, v2id, { action: 'sign', signedAttachmentId: await upload(fx.t.reem, 's2.pdf') });
    expect((await SusAgreement.findById(v1).lean())!.state).toBe('superseded');
    // Termination: the code stays, «ملغي» with the reason.
    const ended = await act(fx.t.reem, v2id, { action: 'terminate', reason: 'انسحاب الجهة من الشراكة' });
    expect(ended.status, JSON.stringify(ended.body)).toBe(200);
    expect(cardOf(ended.body, v2id)).toMatchObject({
      state: 'terminated',
      code: amended.code,
      codeState: 'cancelled',
      codeStateAr: 'ملغي',
    });
    expect(await getCode(String(amended.code))).toMatchObject({
      state: 'cancelled',
      cancelReason: 'انسحاب الجهة من الشراكة',
    });
    expect(await liveCodeOf('sustainability.agreement', v2id)).toBeNull();
    // The end of the term: the code stays «معتمد».
    const short = (await newDoc(fx, { kind: 'mou', title: 'مذكرة قصيرة', endDate: shift(-1) })).body
      ._id as string;
    await approved(fx, short);
    await act(fx.t.sara, short, {
      action: 'sign',
      signedAttachmentId: await upload(fx.t.sara, 's3.pdf'),
      startDate: shift(-60),
    });
    expect((await runAgreementExpiryJob()).expired).toBe(1);
    expect((await SusAgreement.findById(short).lean())!.state).toBe('expired');
    expect((await liveCodeOf('sustainability.agreement', short))?.state).toBe('approved');
  });

  it('a refused issue undoes the approval: a classification stopped after the sending leaves the document awaiting approval, with no code, log or audit', async () => {
    const YEAR = yearNow();
    const fx = await setup();
    const id = (await newDoc(fx, { kind: 'mou', title: 'مذكرة تفاهم للتوعية' })).body._id as string;
    expect((await act(fx.t.reem, id, { action: 'submit' })).status).toBe(200);
    await stop(fx, 'MOU-GEN');
    const refused = await act(fx.t.ceo, id, { action: 'approve' });
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(refused.body.error.message).toContain('موقوف');
    expect(await SusAgreement.findById(id).lean()).toMatchObject({ state: 'awaiting_approval' });
    expect((await SusAgreement.findById(id).lean())?.code).toBeUndefined();
    expect(await DocumentCode.countDocuments()).toBe(0);
    expect(await AuditLog.countDocuments({ resource: 'coding.code' })).toBe(0);
    expect(await AuditLog.exists({ resource: 'sustainability.agreements', action: 'approve' })).toBeFalsy();
    const page = (await api(fx.t.sara).get(`/sustainability/partnerships/${fx.partnership}`)).body;
    expect(
      page.log.filter((l: { type: string }) =>
        ['agreement_approve', 'agreement_code_issued'].includes(l.type),
      ),
    ).toEqual([]);
    // The classification active again, the same approval goes through with the series' first number.
    await stop(fx, 'MOU-GEN', true);
    const ok = await act(fx.t.ceo, id, { action: 'approve' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(cardOf(ok.body, id)).toMatchObject({ state: 'approved', code: `MOU-GEN-${YEAR}-001` });
  });

  it('a document approved before the policy keeps no code; its new version takes a new number at its approval', async () => {
    const YEAR = yearNow();
    const fx = await setup();
    const old = await SusAgreement.create({
      number: 'MOU-2026-90001',
      partnershipId: fx.partnership,
      kind: 'mou',
      title: 'مذكرة قديمة',
      version: 1,
      fileAttachmentId: new Types.ObjectId(),
      state: 'signed',
      stateEnteredAt: new Date(),
      authorUserId: fx.u.sara._id,
      signedAt: new Date(),
    });
    const page = (await api(fx.t.sara).get(`/sustainability/partnerships/${fx.partnership}`)).body;
    expect(cardOf(page, String(old._id))).toMatchObject({ code: null, codeState: null });
    const v2 = await api(fx.t.sara).post(`/sustainability/agreements/${old._id}/revise`, {
      kind: 'mou',
      title: 'مذكرة تعاون — إصدار جديد',
      fileAttachmentId: await upload(fx.t.sara, 'v2.pdf'),
      codeClassification: 'MOU-COO',
    });
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    const card = await approved(fx, v2.body._id);
    expect(card.code).toBe(`MOU-COO-${YEAR}-001`);
    expect((await getCode(String(card.code)))?.amendsCode).toBeNull();
    expect(await DocumentCode.countDocuments({ documentId: String(old._id) })).toBe(0);
  });
});

describe('NUM2 Sustainability — the entity’s certificate [POL-ADM-001; SUS §6.2; DECISIONS §47]', () => {
  it('takes CRT-CMP at its issue — the number printed on it and shared — the record’s CRT-… stays inside', async () => {
    const YEAR = yearNow();
    const fx = await setup();
    const ini = await doneInitiative(fx);
    for (const token of [fx.t.sara, fx.t.ceo, fx.t.omar])
      expect((await api(token).post('/sustainability/certificates', { initiativeId: ini })).status).toBe(403);
    expect(await DocumentCode.countDocuments()).toBe(0);
    const cert = await api(fx.t.reem).post('/sustainability/certificates', { initiativeId: ini });
    expect(cert.status, JSON.stringify(cert.body)).toBe(201);
    expect(cert.body.code).toBe(`CRT-CMP-${YEAR}-001`);
    expect(cert.body.number).toMatch(/^CRT-\d{4}-\d{5}$/);
    expect(await liveCodeOf('sustainability.certificate', cert.body._id)).toMatchObject({
      code: cert.body.code,
      departmentId: String(fx.sus._id),
      link: `/sustainability/initiatives/${ini}`,
      typeAr: 'الشهادات',
    });
    expect((await Attachment.findById(cert.body.attachmentId).lean())?.originalName).toBe(
      `${cert.body.code}.html`,
    );
    const page = (await api(fx.t.sara).get(`/sustainability/initiatives/${ini}`)).body;
    expect(page.certificate).toMatchObject({ code: cert.body.code, number: cert.body.number });
    expect(page.log.at(-1).note).toContain(cert.body.code);
    // «سجل الشهادات» and what Customer Service sees carry the official code.
    const register = await api(fx.t.reem).post('/export', {
      resource: 'sustainability.report.certificates',
      fields: ['code', 'number'],
      filters: {},
      format: 'preview',
      limit: 10,
    });
    expect(register.body.rows).toEqual([[cert.body.code, cert.body.number]]);
    const entity = await SusEntity.findById(fx.entity).lean();
    expect((await certificatesForShare(entity!.partyId)).map((c) => c.number)).toEqual([cert.body.code]);
    // One certificate per initiative: a second issue is refused and issues nothing.
    expect((await api(fx.t.reem).post('/sustainability/certificates', { initiativeId: ini })).status).toBe(
      409,
    );
    expect(await DocumentCode.countDocuments({ documentType: 'sustainability.certificate' })).toBe(1);
  });

  it('a stopped CRT-CMP issues no certificate: no record, no file row, no code; active again, the first number', async () => {
    const YEAR = yearNow();
    const fx = await setup();
    const ini = await doneInitiative(fx);
    await stop(fx, 'CRT-CMP');
    const refused = await api(fx.t.reem).post('/sustainability/certificates', { initiativeId: ini });
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(await SusCertificate.countDocuments()).toBe(0);
    expect(await Attachment.countDocuments({ ownerType: 'sustainability_certificate' })).toBe(0);
    expect(await DocumentCode.countDocuments()).toBe(0);
    await stop(fx, 'CRT-CMP', true);
    const cert = await api(fx.t.reem).post('/sustainability/certificates', { initiativeId: ini });
    expect(cert.status, JSON.stringify(cert.body)).toBe(201);
    expect(cert.body.code).toBe(`CRT-CMP-${YEAR}-001`);
  });
});

describe('NUM2 Sustainability — «إصدار نهائي» of the monthly and annual reports [POL-ADM-001; SUS §4, §11; DECISIONS §47]', () => {
  it('the manager issues a finished month: a snapshot with RPT-MON; a re-issue is «إصدار معدّل»; a cancellation keeps the code', async () => {
    const YEAR = yearNow();
    const fx = await setup();
    const month = riyadhPeriod();
    const last = previousMonth(month);
    const issue = (token: string, body: Record<string, unknown>) =>
      api(token).post('/sustainability/reports/issued', body);
    // Who issues: the department's manager only.
    for (const token of [fx.t.sara, fx.t.ceo, fx.t.omar])
      expect((await issue(token, { kind: 'monthly', period: last })).status).toBe(403);
    // A month that has not ended, a bad period, or a number typed in the request are refused.
    expect((await issue(fx.t.reem, { kind: 'monthly', period: month })).status).toBe(400);
    expect((await issue(fx.t.reem, { kind: 'monthly', period: '2026-13' })).status).toBe(400);
    expect((await issue(fx.t.reem, { kind: 'monthly', period: last, code: 'RPT-MON-2026-999' })).status).toBe(
      400,
    );
    const live0 = await api(fx.t.reem).get(`/sustainability/reports/monthly?period=${last}`);
    expect(live0.body).toMatchObject({
      canIssue: true,
      issuable: true,
      issued: { current: null, history: [] },
    });
    expect((await api(fx.t.sara).get(`/sustainability/reports/monthly?period=${last}`)).body).toMatchObject({
      canIssue: false,
    });
    expect((await api(fx.t.reem).get(`/sustainability/reports/monthly?period=${month}`)).body.issuable).toBe(
      false,
    );
    const first = await issue(fx.t.reem, { kind: 'monthly', period: last });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body).toMatchObject({
      kind: 'monthly',
      period: last,
      version: 1,
      code: `RPT-MON-${YEAR}-001`,
      state: 'issued',
      stateAr: 'صادر',
    });
    expect(await liveCodeOf('sustainability.monthlyReport', first.body._id)).toMatchObject({
      code: `RPT-MON-${YEAR}-001`,
      departmentId: String(fx.sus._id),
      link: `/sustainability/monthly-report?period=${last}&issued=${first.body._id}`,
      typeAr: 'التقارير',
    });
    // The issued figures never change: a record added afterwards moves the live report, not the issued copy.
    const before = (await api(fx.t.sara).get(`/sustainability/reports/issued/${first.body._id}`)).body;
    const awareness = (r: { rows: { key: string; actual: number }[] }) =>
      r.rows.find((x) => x.key === 'awareness')!.actual;
    await SusInitiative.create({
      number: 'INI-2026-97001',
      departmentId: fx.sus._id,
      entityId: fx.entity,
      contact: { name: 'منسق', mobile: '0500000000' },
      region: 'الرياض',
      requesterUserId: fx.u.sara._id,
      nameAr: 'مبادرة لاحقة',
      visitDate: `${last}-10`,
      state: 'done',
      stateEnteredAt: new Date(`${last}-10T10:00:00+03:00`),
      closedAt: new Date(`${last}-10T10:00:00+03:00`),
      holder: 'sustainability',
    });
    const live1 = (await api(fx.t.sara).get(`/sustainability/reports/monthly?period=${last}`)).body;
    expect(awareness(live1)).toBe(awareness(before.report) + 1);
    expect(live1.issued.current).toMatchObject({ code: `RPT-MON-${YEAR}-001` });
    const after = (await api(fx.t.sara).get(`/sustainability/reports/issued/${first.body._id}`)).body;
    expect(awareness(after.report)).toBe(awareness(before.report));
    // The live Excel names the issued copy; outside the department nobody reads a copy.
    expect(await cellsOf(fx.t.reem, `/sustainability/reports/monthly/xlsx?period=${last}`)).toContain(
      `أرقام حية محسوبة الآن، وليست النسخة الصادرة RPT-MON-${YEAR}-001`,
    );
    expect((await api(fx.t.omar).get(`/sustainability/reports/issued/${first.body._id}`)).status).toBe(403);
    // The copy itself is guarded at the model: never deleted, its figures and its code never rewritten.
    await expect(SusIssuedReport.deleteOne({ _id: first.body._id })).rejects.toThrow();
    await expect(
      SusIssuedReport.updateOne({ _id: first.body._id }, { $set: { snapshot: {} } }),
    ).rejects.toThrow();
    await expect(
      SusIssuedReport.updateOne({ _id: first.body._id }, { $set: { code: 'RPT-MON-2026-999' } }),
    ).rejects.toThrow();
    // A re-issue's reason has its limit.
    expect((await issue(fx.t.reem, { kind: 'monthly', period: last, reason: 'س'.repeat(501) })).status).toBe(
      400,
    );
    // A re-issue needs its reason and takes a new number linked to the first, which becomes «مستبدل».
    expect((await issue(fx.t.reem, { kind: 'monthly', period: last })).status).toBe(400);
    const second = await issue(fx.t.reem, {
      kind: 'monthly',
      period: last,
      reason: 'إضافة مبادرة أُغلقت متأخرة',
    });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body).toMatchObject({
      version: 2,
      code: `RPT-MON-${YEAR}-002`,
      amendsCode: `RPT-MON-${YEAR}-001`,
    });
    expect(
      awareness((await api(fx.t.sara).get(`/sustainability/reports/issued/${second.body._id}`)).body.report),
    ).toBe(awareness(live1));
    expect(await getCode(`RPT-MON-${YEAR}-001`)).toMatchObject({
      state: 'superseded',
      amendedBy: `RPT-MON-${YEAR}-002`,
    });
    expect((await SusIssuedReport.findById(first.body._id).lean())?.state).toBe('superseded');
    // Cancelling: the manager, with a reason; the code stays «ملغي»; a cancelled copy is not cancelled twice.
    const cancel = (token: string, id: string, body: Record<string, unknown>) =>
      api(token).post(`/sustainability/reports/issued/${id}/cancel`, body);
    expect((await cancel(fx.t.sara, second.body._id, { reason: 'خطأ' })).status).toBe(403);
    expect((await cancel(fx.t.ceo, second.body._id, { reason: 'خطأ' })).status).toBe(403);
    expect((await cancel(fx.t.reem, second.body._id, { reason: 'س'.repeat(501) })).status).toBe(400);
    expect((await cancel(fx.t.reem, second.body._id, {})).status).toBe(400);
    expect((await cancel(fx.t.reem, first.body._id, { reason: 'خطأ' })).status).toBe(409);
    const cancelled = await cancel(fx.t.reem, second.body._id, { reason: 'صدر بالخطأ قبل اكتمال المراجعة' });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(cancelled.body).toMatchObject({
      state: 'cancelled',
      stateAr: 'ملغي',
      cancelReason: 'صدر بالخطأ قبل اكتمال المراجعة',
    });
    expect(await getCode(`RPT-MON-${YEAR}-002`)).toMatchObject({
      state: 'cancelled',
      cancelReason: 'صدر بالخطأ قبل اكتمال المراجعة',
    });
    expect((await cancel(fx.t.reem, second.body._id, { reason: 'مرة ثانية' })).status).toBe(409);
    // A period whose copy was cancelled is issued again with a new number, not as an amendment.
    const third = await issue(fx.t.reem, { kind: 'monthly', period: last });
    expect(third.body).toMatchObject({ version: 3, code: `RPT-MON-${YEAR}-003`, amendsCode: null });
    const list = await api(fx.t.sara).get(`/sustainability/reports/issued?kind=monthly&period=${last}`);
    expect(list.body.items.map((i: { code: string; state: string }) => [i.code, i.state])).toEqual([
      [`RPT-MON-${YEAR}-003`, 'issued'],
      [`RPT-MON-${YEAR}-002`, 'cancelled'],
      [`RPT-MON-${YEAR}-001`, 'superseded'],
    ]);
    expect((await api(fx.t.omar).get('/sustainability/reports/issued')).status).toBe(403);
    expect(await AuditLog.countDocuments({ resource: 'coding.code' })).toBeGreaterThanOrEqual(4);
    expect(
      await AuditLog.exists({
        resource: 'sustainability.reports',
        action: 'approve',
        resourceId: third.body._id,
      }),
    ).toBeTruthy();
  });

  it('a stopped RPT-MON issues nothing: neither a first copy nor an amended one; active again, the series goes on', async () => {
    const YEAR = yearNow();
    const fx = await setup();
    const last = previousMonth(riyadhPeriod());
    const issue = (body: Record<string, unknown>) =>
      api(fx.t.reem).post('/sustainability/reports/issued', body);
    await stop(fx, 'RPT-MON');
    expect((await issue({ kind: 'monthly', period: last })).status).toBe(400);
    expect(await SusIssuedReport.countDocuments()).toBe(0);
    expect(await DocumentCode.countDocuments()).toBe(0);
    await stop(fx, 'RPT-MON', true);
    const first = await issue({ kind: 'monthly', period: last });
    expect(first.body).toMatchObject({ code: `RPT-MON-${YEAR}-001`, state: 'issued' });
    // Stopped again: the amended issue is refused and the first copy stays the live one.
    await stop(fx, 'RPT-MON');
    expect((await issue({ kind: 'monthly', period: last, reason: 'تصحيح' })).status).toBe(400);
    expect(await SusIssuedReport.countDocuments()).toBe(1);
    expect((await SusIssuedReport.findById(first.body._id).lean())?.state).toBe('issued');
    expect((await getCode(`RPT-MON-${YEAR}-001`))?.state).toBe('approved');
    await stop(fx, 'RPT-MON', true);
    const second = await issue({ kind: 'monthly', period: last, reason: 'تصحيح' });
    expect(second.body).toMatchObject({ code: `RPT-MON-${YEAR}-002`, amendsCode: `RPT-MON-${YEAR}-001` });
  });

  it('the annual report takes RPT-ANN after its year; its print and its Excel carry the code', async () => {
    const YEAR = yearNow();
    const fx = await setup();
    const year = Number(YEAR);
    expect(
      (await api(fx.t.reem).post('/sustainability/reports/issued', { kind: 'annual', period: YEAR })).status,
    ).toBe(400);
    expect(
      (await api(fx.t.reem).post('/sustainability/reports/issued', { kind: 'annual', period: `${year}-01` }))
        .status,
    ).toBe(400);
    const live = await api(fx.t.reem).get(`/sustainability/annual-report/${year - 1}`);
    expect(live.body).toMatchObject({ canIssue: true, issuable: true, issued: { current: null } });
    // Before any issue, the live print says it has no official number.
    expect((await api(fx.t.ceo).get(`/sustainability/annual-report/${year - 1}/print`)).text).toContain(
      'بلا رقم رسمي',
    );
    const issued = await api(fx.t.reem).post('/sustainability/reports/issued', {
      kind: 'annual',
      period: String(year - 1),
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    expect(issued.body).toMatchObject({
      kind: 'annual',
      period: String(year - 1),
      code: `RPT-ANN-${YEAR}-001`,
    });
    const copy = (await api(fx.t.sara).get(`/sustainability/reports/issued/${issued.body._id}`)).body;
    expect(copy.report).toMatchObject({ year: year - 1 });
    expect(copy.report.can).toBeUndefined();
    const page = await api(fx.t.ceo).get(`/sustainability/reports/issued/${issued.body._id}/print`);
    expect(page.status).toBe(200);
    expect(page.text).toContain(`RPT-ANN-${YEAR}-001`);
    expect((await api(fx.t.omar).get(`/sustainability/reports/issued/${issued.body._id}/print`)).status).toBe(
      403,
    );
    // After it, the live print names the issued copy: its figures are computed now.
    expect((await api(fx.t.ceo).get(`/sustainability/annual-report/${year - 1}/print`)).text).toContain(
      `وليست النسخة الصادرة RPT-ANN-${YEAR}-001`,
    );
    expect((await api(fx.t.sara).get(`/sustainability/reports/issued/${issued.body._id}/xlsx`)).status).toBe(
      403,
    );
    const cells = await cellsOf(fx.t.ceo, `/sustainability/reports/issued/${issued.body._id}/xlsx`);
    expect(cells).toContain(`RPT-ANN-${YEAR}-001`);
    // The live Excel names the issued copy: its figures are computed now.
    expect(await cellsOf(fx.t.ceo, `/sustainability/annual-report/${year - 1}/xlsx`)).toContain(
      `أرقام حية محسوبة الآن، وليست النسخة الصادرة RPT-ANN-${YEAR}-001`,
    );
    expect(cells.some((c) => c.includes('الأثر'))).toBe(false);
    expect(
      await AuditLog.exists({
        resource: 'sustainability.reports',
        action: 'export',
        resourceId: issued.body._id,
      }),
    ).toBeTruthy();
  });
});
