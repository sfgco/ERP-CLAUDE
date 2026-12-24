import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import {
  IT_CODING_DOCUMENT_TYPES,
  GOV_INCOMING_DOCUMENT_TYPE,
  MEETING_MINUTES_DOCUMENT_TYPE,
  OPS_CODING_DOCUMENT_TYPES,
  SALES_CODING_DOCUMENT_TYPES,
  SUS_CODING_DOCUMENT_TYPES,
} from '@eayni/shared';
import { makeDepartment, makeUser, loginAs, testApp } from '../../test/helpers';
import { govApi as api, govSetup, type GovFx } from '../../test/govFixtures';
import { baselineDefinitions } from '../../bootstrap';
import { Role } from '../rbac/model';
import { clearRoleCache, ensureCoreRoles } from '../rbac/service';
import type { Actor } from '../http/context';
import { LETTER_DOCUMENT_TYPE } from '../../modules/governance/letters.numbers';
import { NOTICE_DOCUMENT_TYPE } from '../../modules/governance/notices.service';
import { ATTACHMENT_DOCUMENT_TYPE } from '../../modules/governance/attachments.service';
import { CooperationCertificate, SalesContract } from '../../modules/sales/contracts.model';
import { Quote } from '../../modules/sales/quotes.model';
import { OpsIssuedReport } from '../../modules/ops/model';
import { GovLetter } from '../../modules/governance/letters.model';
import { GovApprovedAttachment } from '../../modules/governance/attachments.model';
import { GovIncoming } from '../../modules/governance/incoming.model';
import { ItContract } from '../../modules/it/infra.model';
import {
  SusAgreement,
  SusCertificate,
  SusInitiative,
  SusIssuedReport,
  SusPartnership,
} from '../../modules/sustainability/model';
import { MeetingMinutes } from '../calendar/minutes.model';
import { CodingClassification, DocumentCode, DocumentCodeEvent } from './model';
import { cancelCode, ensureCodingRegistry, issueCode } from './service';
import { hasCodedDocumentAccess, openOn, registerCodedDocumentAccess } from './access';

/**
 * «سجل الترميز لجميع الأقسام» [the owner's decision, DECISIONS §52 ز; §47 C10]: every department reads the whole register,
 * read only; the link from a number to its document opens only for one who may open that document itself — the owning
 * module's own check — and a row whose document the caller may not open shows only its code, type, department, dates and
 * state. People from the Governance fixtures: bassam (Governance manager), ziad (Governance staff), sultan (Sales
 * manager), reem (Sales staff), rashed (Operations staff), ceo (executive, no department), admin (system admin, no
 * department). Every name and text is invented.
 */
const AT = new Date('2026-06-01T09:00:00Z');
type Row = {
  code: string;
  restricted: boolean;
  title: string;
  link: string | null;
  departmentNameAr: string;
  state: string;
  issuedBy: { userId: string | null; nameAr: string };
  cancelReason: string;
  documentId: string;
  incoming: unknown;
};

async function setup() {
  await Promise.all([DocumentCode.init(), DocumentCodeEvent.init(), CodingClassification.init()]);
  await ensureCodingRegistry();
  const fx = await govSetup();
  const actor: Actor = {
    userId: String(fx.u.bassam._id),
    email: fx.u.bassam.email,
    roleCodes: ['gov_manager'],
  };
  let n = 0;
  // `test.contract` has no open check: its rows never have a link (fail closed).
  const issue = (dept: { _id: unknown }, over: Record<string, unknown> = {}) => {
    n += 1;
    return issueCode(
      {
        classification: 'CTR-SRV',
        documentType: 'test.contract',
        documentId: `doc-${n}`,
        title: `عقد صيانة المكيّفات ${n}`,
        departmentId: String(dept._id),
        link: `/test/contracts/doc-${n}`,
        ...over,
      },
      actor,
      null,
      AT,
    );
  };
  const gov1 = (await issue(fx.dept.governance)).code;
  const sales1 = await issue(fx.dept.sales);
  const ops1 = (await issue(fx.dept.ops)).code;
  await cancelCode(sales1, 'ألغي العقد بطلب العميل التجريبي', actor, null, AT);
  return { ...fx, actor, issue, codes: { gov1, sales1: sales1.code, ops1 } };
}
type Fx = GovFx & Awaited<ReturnType<typeof setup>>;
const list = (fx: Fx, who: keyof GovFx['t'], qs = '') => api(fx.t[who]).get(`/coding/register${qs}`);
const rowsOf = (body: { items: Row[] }) => new Map(body.items.map((r) => [r.code, r]));

/** A circular from Governance to one Sales employee (reem): `CIR-ADM` at its sending (DECISIONS §47 NUM2 G5). */
async function circular(fx: Fx) {
  const res = await api(fx.t.ziad).post('/governance/notices', {
    recipientKind: 'employee',
    recipientUserIds: [String(fx.u.reem._id)],
    title: 'تعميم تجريبي بشأن الحضور',
    body: 'نص تعميم تجريبي',
    type: 'circular',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body._id as string, code: res.body.code as string };
}

describe('§52 ز — a staff member of a department reads the whole register, read only', () => {
  it('every department’s numbers, each restricted to its code, type, department, dates and state; no write, no export, no registry', async () => {
    const fx = await setup();
    const res = await list(fx, 'reem');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    const rows = rowsOf(res.body);
    // Other departments' numbers too.
    expect([...rows.keys()].sort()).toEqual([fx.codes.gov1, fx.codes.ops1, fx.codes.sales1].sort());
    for (const r of rows.values())
      expect(r, r.code).toMatchObject({
        restricted: true,
        title: '',
        link: null,
        issuedBy: { userId: null, nameAr: '' },
        cancelReason: '',
        documentId: '',
        incoming: null,
        typeAr: 'العقود',
        classificationAr: 'خدمات',
      });
    expect(rows.get(fx.codes.ops1)!.departmentNameAr).toBe('التشغيل');
    expect(rows.get(fx.codes.sales1)).toMatchObject({
      state: 'cancelled',
      stateAr: 'ملغي',
      cancelReason: '',
    });
    // One number: restricted too, its history without who or why.
    const one = await api(fx.t.reem).get(`/coding/register/${fx.codes.sales1}`);
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ restricted: true, title: '', link: null, cancelReason: '' });
    expect(
      one.body.events.map((e: { type: string; by: { nameAr: string }; reason: string }) => [
        e.type,
        e.by.nameAr,
        e.reason,
      ]),
    ).toEqual([
      ['issued', '', ''],
      ['cancelled', '', ''],
    ]);
    // The search never matches a held-back title (it would tell which row names what); the code is found.
    expect((await list(fx, 'reem', `?q=${encodeURIComponent('عقد صيانه المكيفات')}`)).body.total).toBe(0);
    expect((await list(fx, 'reem', `?q=${encodeURIComponent(fx.codes.gov1)}`)).body.total).toBe(1);
    expect((await list(fx, 'reem', `?departmentId=${fx.dept.ops._id}`)).body.total).toBe(1);
    // Operations' staff read the same register.
    expect((await list(fx, 'rashed')).body.total).toBe(3);
    // Read only: every write refused as for everyone (405), no export, no registry screen.
    const a = api(fx.t.reem);
    const code = fx.codes.gov1;
    for (const res of [
      await a.post('/coding/register', { code: 'CTR-SRV-2026-050', title: 'رقم يدوي' }),
      await a.patch(`/coding/register/${code}`, { state: 'cancelled' }),
      await a.put(`/coding/register/${code}`, { title: 'تعديل' }),
      await a.del(`/coding/register/${code}`),
      await a.post(`/coding/register/${code}/cancel`, { reason: 'سبب' }),
      await a.post('/coding/issue', { classification: 'CTR-SRV' }),
    ])
      expect(res.status).toBe(405);
    const exported = await a.post('/export', {
      resource: 'coding.register',
      fields: ['code', 'title'],
      filters: {},
      format: 'preview',
      limit: 100,
    });
    expect(exported.status).toBe(403);
    const offered = await a.get('/export/resources');
    expect(
      offered.status === 200 ? offered.body.items.map((r: { resource: string }) => r.resource) : [],
    ).not.toContain('coding.register');
    for (const path of ['/coding/registry', '/coding/settings'])
      expect((await a.get(path)).status, path).toBe(403);
    expect(
      (await a.post('/coding/registry', { type: 'CTR', classification: 'ENV', nameAr: 'س', nameEn: 'X' }))
        .status,
    ).toBe(403);
    expect(await DocumentCode.countDocuments()).toBe(3);
  });

  it('an account with no department is refused, as before; the executive reads without one', async () => {
    const fx = await setup();
    await makeUser('nodept@eayni.local', [{ role: 'employee' }], { displayNameAr: 'حساب تجريبي بلا قسم' });
    const nodept = await loginAs('nodept@eayni.local');
    for (const token of [nodept, fx.t.admin]) {
      expect((await api(token).get('/coding/register')).status).toBe(403);
      expect((await api(token).get(`/coding/register/${fx.codes.gov1}`)).status).toBe(403);
      expect((await api(token).get('/coding/meta')).body).toMatchObject({ register: false, registry: false });
    }
    const ceo = await list(fx, 'ceo');
    expect(ceo.status).toBe(200);
    expect(ceo.body.total).toBe(3);
  });
});

describe('§52 ز — the department manager and Governance keep what they had', () => {
  it('Governance and the executive read every row in full; the manager his department’s in full, the rest restricted; the export’s reach is C10’s', async () => {
    const fx = await setup();
    for (const who of ['bassam', 'ziad', 'ceo'] as const) {
      const rows = rowsOf((await list(fx, who)).body);
      expect(rows.size, who).toBe(3);
      for (const r of rows.values())
        expect([r.restricted, r.title.startsWith('عقد صيانة')], who).toEqual([false, true]);
      expect(rows.get(fx.codes.sales1), who).toMatchObject({
        cancelReason: 'ألغي العقد بطلب العميل التجريبي',
        issuedBy: { nameAr: 'بسام' },
      });
    }
    expect((await list(fx, 'bassam', `?q=${encodeURIComponent('عقد صيانه المكيفات')}`)).body.total).toBe(3);
    const sultan = rowsOf((await list(fx, 'sultan')).body);
    expect(sultan.size).toBe(3);
    expect(sultan.get(fx.codes.sales1)).toMatchObject({ restricted: false, issuedBy: { nameAr: 'بسام' } });
    expect(sultan.get(fx.codes.gov1)).toMatchObject({ restricted: true, title: '' });
    expect(sultan.get(fx.codes.ops1)).toMatchObject({ restricted: true, title: '' });
    // His title search reaches his department's rows only.
    expect((await list(fx, 'sultan', `?q=${encodeURIComponent('عقد صيانه المكيفات')}`)).body.total).toBe(1);
    // The export stays C10's: his department's rows, in full; Governance every row.
    const exportAs = (who: keyof GovFx['t']) =>
      api(fx.t[who]).post('/export', {
        resource: 'coding.register',
        fields: ['code', 'title', 'link'],
        filters: {},
        format: 'preview',
        limit: 100,
      });
    const sales = await exportAs('sultan');
    expect(sales.status).toBe(200);
    expect(sales.body.rows).toEqual([[fx.codes.sales1, 'عقد صيانة المكيّفات 2', '']]);
    expect((await exportAs('bassam')).body.total).toBe(3);
  });
});

describe('§52 ز — a number’s link and content follow its document’s own check', () => {
  it('a circular: its desk opens it on the desk page, its recipient on «تعاميمي»; anyone else has neither title nor link, and the document’s own route refuses him', async () => {
    const fx = await setup();
    const { id, code } = await circular(fx);
    const rowFor = async (who: keyof GovFx['t']) => {
      const res = await api(fx.t[who]).get(`/coding/register/${code}`);
      expect(res.status, who).toBe(200);
      return res.body as Row;
    };
    // Governance (the sending desk) and the executive: the desk's page.
    for (const who of ['ziad', 'bassam', 'ceo'] as const)
      expect(await rowFor(who), who).toMatchObject({
        restricted: false,
        title: 'تعميم تجريبي بشأن الحضور',
        link: `/governance/notices/${id}`,
      });
    expect((await api(fx.t.ziad).get(`/governance/notices/${id}`)).status).toBe(200);
    // The recipient, a plain Sales employee: the document is his to open — on his own page, not on the desk's.
    expect(await rowFor('reem')).toMatchObject({
      restricted: false,
      title: 'تعميم تجريبي بشأن الحضور',
      link: `/governance/my-notices/${id}`,
    });
    expect((await api(fx.t.reem).get(`/governance/my-notices/${id}`)).status).toBe(200);
    expect((await api(fx.t.reem).get(`/governance/notices/${id}`)).status).toBe(403);
    // Not a recipient: Operations' staff and the Sales manager (a Governance document is outside his department).
    for (const who of ['rashed', 'sultan'] as const) {
      expect(await rowFor(who), who).toMatchObject({
        restricted: true,
        title: '',
        link: null,
        departmentNameAr: 'الحوكمة والرقابة',
        state: 'approved',
      });
      expect((await api(fx.t[who]).get(`/governance/notices/${id}`)).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/governance/my-notices/${id}`)).status, who).toBe(404);
    }
    expect(
      (await list(fx, 'rashed', `?q=${encodeURIComponent('تعميم تجريبي بشأن الحضور')}`)).body.total,
    ).toBe(0);
    // In the list too; and the export carries the link only where the exporter may open the document.
    expect(rowsOf((await list(fx, 'reem')).body).get(code)).toMatchObject({
      link: `/governance/my-notices/${id}`,
    });
    const exported = await api(fx.t.bassam).post('/export', {
      resource: 'coding.register',
      fields: ['code', 'link'],
      filters: {},
      format: 'preview',
      limit: 100,
    });
    const links = new Map((exported.body.rows as string[][]).map(([c, l]) => [c, l]));
    expect(links.get(code)).toMatch(new RegExp(`/governance/notices/${id}$`));
    expect(links.get(fx.codes.gov1)).toBe('');
  });

  it('a sensitive type: its content and link only for one who may open it — Governance, the executive and the department manager included', async () => {
    const fx = await setup();
    const reem = String(fx.u.reem._id);
    registerCodedDocumentAccess(
      'test.sensitive',
      async (req, ids) => openOn(String(req.auth.user._id) === reem ? ids : []),
      { sensitive: true },
    );
    const { code } = await issueCode(
      {
        classification: 'LTR-OUT',
        documentType: 'test.sensitive',
        documentId: 'hr-letter-1',
        title: 'خطاب إنذار تجريبي لموظف تجريبي',
        departmentId: String(fx.dept.sales._id),
        link: '/test/letters/hr-letter-1',
      },
      fx.actor,
      null,
      AT,
    );
    expect(rowsOf((await list(fx, 'reem')).body).get(code)).toMatchObject({
      restricted: false,
      title: 'خطاب إنذار تجريبي لموظف تجريبي',
      link: '/test/letters/hr-letter-1',
    });
    for (const who of ['bassam', 'ceo', 'sultan', 'rashed'] as const) {
      expect(rowsOf((await list(fx, who)).body).get(code), who).toMatchObject({
        restricted: true,
        title: '',
        link: null,
      });
      expect((await list(fx, who, `?q=${encodeURIComponent('خطاب إنذار')}`)).body.total, who).toBe(0);
    }
    const sales = await api(fx.t.sultan).post('/export', {
      resource: 'coding.register',
      fields: ['code', 'title'],
      filters: { classification: 'LTR-OUT' },
      format: 'preview',
      limit: 100,
    });
    expect(sales.body.rows).toEqual([[code, '']]);
  });

  it('every document type a module issues has its own open check; a type without one gives no link', () => {
    testApp();
    for (const type of [
      SALES_CODING_DOCUMENT_TYPES.contract,
      SALES_CODING_DOCUMENT_TYPES.quote,
      SALES_CODING_DOCUMENT_TYPES.certificate,
      OPS_CODING_DOCUMENT_TYPES.monthlyReport,
      LETTER_DOCUMENT_TYPE,
      NOTICE_DOCUMENT_TYPE,
      ATTACHMENT_DOCUMENT_TYPE,
      GOV_INCOMING_DOCUMENT_TYPE,
      IT_CODING_DOCUMENT_TYPES.contract,
      SUS_CODING_DOCUMENT_TYPES.agreement,
      SUS_CODING_DOCUMENT_TYPES.certificate,
      SUS_CODING_DOCUMENT_TYPES.monthlyReport,
      SUS_CODING_DOCUMENT_TYPES.annualReport,
      MEETING_MINUTES_DOCUMENT_TYPE,
    ])
      expect(hasCodedDocumentAccess(type), type).toBe(true);
    expect(hasCodedDocumentAccess('test.contract')).toBe(false);
  });
});

describe('§52 ز — each document type: one who may open it gets its link, anyone else a plain row', () => {
  /**
   * Each document is a bare record of its module (only the fields its page's check reads, written straight to its
   * collection) with a code issued for it; the row is read through the register as each person reads it. «Opens»: the
   * link is the page the module answered. «Plain»: no link, no subject — and the document's own route refuses him.
   */
  it('Sales, Operations, Governance, IT, Sustainability and the minutes: allowed and refused, through each module’s own check', async () => {
    const fx = await setup();
    const [it] = await Promise.all([
      makeDepartment('it', 'التقنية'),
      makeDepartment('sustainability', 'التنمية المستدامة والشراكات'),
    ]);
    await makeUser('itstaff@eayni.local', [{ role: 'employee' }], {
      departmentId: it._id,
      displayNameAr: 'موظف تقنية تجريبي',
    });
    const t = { ...fx.t, itstaff: await loginAs('itstaff@eayni.local') };
    type Who = keyof typeof t;
    const oid = () => new Types.ObjectId();
    const code = async (documentType: string, documentId: unknown, dept: { _id: unknown }, link: string) =>
      (
        await issueCode(
          {
            classification: 'CTR-SRV',
            documentType,
            documentId: String(documentId),
            title: `مستند تجريبي ${documentType}`,
            departmentId: String(dept._id),
            link,
          },
          fx.actor,
          null,
          AT,
        )
      ).code;
    const rowFor = async (who: Who, c: string) => {
      const res = await api(t[who]).get(`/coding/register/${c}`);
      expect(res.status, `${who} ${c}`).toBe(200);
      return res.body as Row;
    };
    const opens = async (who: Who, c: string, link: string) =>
      expect(await rowFor(who, c), `${who} opens ${c}`).toMatchObject({ link, restricted: false });
    const plain = async (who: Who, c: string, route: string) => {
      expect(await rowFor(who, c), `${who} plain ${c}`).toMatchObject({
        link: null,
        restricted: true,
        title: '',
      });
      expect([403, 404], `${who} ${route}`).toContain((await api(t[who]).get(route)).status);
    };
    const { reem, majed, sultan } = fx.u;
    const { sales, ops } = fx.dept;

    // Sales: a rep opens his own contract, quote and cooperation certificate (through its contract); another rep doesn't.
    const contract = oid();
    await SalesContract.collection.insertOne({
      _id: contract,
      ownerUserId: reem._id,
      departmentId: sales._id,
      deletedAt: null,
    });
    const contractCode = await code(
      SALES_CODING_DOCUMENT_TYPES.contract,
      contract,
      sales,
      `/sales/contracts/${contract}`,
    );
    await opens('reem', contractCode, `/sales/contracts/${contract}`);
    await plain('majed', contractCode, `/sales/contracts/${contract}`);
    const quote = oid();
    await Quote.collection.insertOne({
      _id: quote,
      ownerUserId: reem._id,
      departmentId: sales._id,
      deletedAt: null,
    });
    const quoteCode = await code(SALES_CODING_DOCUMENT_TYPES.quote, quote, sales, `/sales/quotes/${quote}`);
    await opens('reem', quoteCode, `/sales/quotes/${quote}`);
    await plain('majed', quoteCode, `/sales/quotes/${quote}`);
    const cert = oid();
    await CooperationCertificate.collection.insertOne({ _id: cert, contractId: contract });
    const certCode = await code(
      SALES_CODING_DOCUMENT_TYPES.certificate,
      cert,
      sales,
      `/sales/contracts/${contract}`,
    );
    await opens('reem', certCode, `/sales/contracts/${contract}`);
    await plain('majed', certCode, `/sales/contracts/${contract}`);

    // Operations: the issued monthly report for its readers (the executive), not for a field employee; a report that
    // does not exist has no link even for its readers.
    const report = oid();
    await OpsIssuedReport.collection.insertOne({
      _id: report,
      report: 'monthly',
      period: '2026-11',
      state: 'issued',
    });
    const reportCode = await code(
      OPS_CODING_DOCUMENT_TYPES.monthlyReport,
      report,
      ops,
      `/ops/monthly-report?issued=${report}`,
    );
    await opens('ceo', reportCode, `/ops/monthly-report?issued=${report}`);
    await plain('rashed', reportCode, `/ops/reports/monthly/issued/${report}`);
    const goneReport = oid();
    const goneReportCode = await code(
      OPS_CODING_DOCUMENT_TYPES.monthlyReport,
      goneReport,
      ops,
      `/ops/monthly-report?issued=${goneReport}`,
    );
    expect(await rowFor('ceo', goneReportCode)).toMatchObject({ link: null });

    // Governance: a Sales letter for its department's manager; the approved attachment for a reader of its audience,
    // through Governance's door outside BD (the executive keeps the recorded page); the incoming document referred to
    // Sales for the Sales manager.
    const letter = oid();
    await GovLetter.collection.insertOne({
      _id: letter,
      departmentId: sales._id,
      createdBy: sultan._id,
      forwardedAt: null,
    });
    const letterCode = await code(LETTER_DOCUMENT_TYPE, letter, sales, `/governance/letters/${letter}`);
    await opens('sultan', letterCode, `/governance/letters/${letter}`);
    await plain('reem', letterCode, `/governance/letters/${letter}`);
    const attachment = oid();
    await GovApprovedAttachment.collection.insertOne({
      _id: attachment,
      audience: 'departments',
      departmentIds: [sales._id],
      deletedAt: null,
    });
    const attachmentCode = await code(
      ATTACHMENT_DOCUMENT_TYPE,
      attachment,
      fx.dept.governance,
      `/bd/attachments/${attachment}`,
    );
    await opens('reem', attachmentCode, `/governance/attachments/${attachment}`);
    await opens('ceo', attachmentCode, `/bd/attachments/${attachment}`);
    await plain('rashed', attachmentCode, `/governance/attachments/${attachment}`);
    const incoming = oid();
    await GovIncoming.collection.insertOne({ _id: incoming, referredDepartmentId: sales._id });
    const incomingCode = await code(
      GOV_INCOMING_DOCUMENT_TYPE,
      incoming,
      fx.dept.governance,
      `/governance/incoming/${incoming}`,
    );
    await opens('sultan', incomingCode, `/governance/incoming/${incoming}`);
    await plain('reem', incomingCode, `/governance/incoming/${incoming}`);

    // IT: a vendor contract for IT's staff, not for Sales' staff; one that does not exist has no link.
    const itContract = oid();
    await ItContract.collection.insertOne({ _id: itContract });
    const itCode = await code(
      IT_CODING_DOCUMENT_TYPES.contract,
      itContract,
      it,
      `/it/contracts/${itContract}`,
    );
    await opens('itstaff', itCode, `/it/contracts/${itContract}`);
    await plain('reem', itCode, `/it/contracts/${itContract}`);
    const goneContract = oid();
    const goneItCode = await code(
      IT_CODING_DOCUMENT_TYPES.contract,
      goneContract,
      it,
      `/it/contracts/${goneContract}`,
    );
    expect(await rowFor('itstaff', goneItCode)).toMatchObject({ link: null, restricted: true });

    // Sustainability: the agreement on its partnership's page, the certificate on its initiative's, the issued monthly
    // and annual reports — for their readers (the executive), not for a Sales employee.
    const partnership = oid();
    const agreement = oid();
    await SusPartnership.collection.insertOne({ _id: partnership, deletedAt: null });
    await SusAgreement.collection.insertOne({ _id: agreement, partnershipId: partnership, deletedAt: null });
    const agreementCode = await code(
      SUS_CODING_DOCUMENT_TYPES.agreement,
      agreement,
      sales,
      `/sustainability/partnerships/${partnership}`,
    );
    await opens('ceo', agreementCode, `/sustainability/partnerships/${partnership}`);
    await plain('reem', agreementCode, `/sustainability/partnerships/${partnership}`);
    const initiative = oid();
    const susCert = oid();
    await SusInitiative.collection.insertOne({ _id: initiative, deletedAt: null });
    await SusCertificate.collection.insertOne({ _id: susCert, initiativeId: initiative });
    const susCertCode = await code(
      SUS_CODING_DOCUMENT_TYPES.certificate,
      susCert,
      sales,
      `/sustainability/initiatives/${initiative}`,
    );
    await opens('ceo', susCertCode, `/sustainability/initiatives/${initiative}`);
    await plain('reem', susCertCode, `/sustainability/initiatives/${initiative}`);
    for (const [kind, type, period] of [
      ['monthly', SUS_CODING_DOCUMENT_TYPES.monthlyReport, '2026-11'],
      ['annual', SUS_CODING_DOCUMENT_TYPES.annualReport, '2025'],
    ] as const) {
      const copy = oid();
      // `code` is unique on the issued copies: an invented one per copy.
      await SusIssuedReport.collection.insertOne({
        _id: copy,
        kind,
        period,
        state: 'issued',
        code: `TEST-${kind}-${copy}`,
      });
      const copyCode = await code(type, copy, sales, `/sustainability/${kind}-report?issued=${copy}`);
      await opens('ceo', copyCode, `/sustainability/${kind}-report?issued=${copy}`);
      await plain('reem', copyCode, `/sustainability/reports/issued/${copy}`);
    }

    // The minutes: an invitee of the approved minutes opens them; an employee who was not invited does not.
    const minutes = oid();
    const minutesCode = await code(
      MEETING_MINUTES_DOCUMENT_TYPE,
      minutes,
      ops,
      `/calendar/minutes/${minutes}`,
    );
    await MeetingMinutes.collection.insertOne({
      _id: minutes,
      state: 'approved',
      code: minutesCode,
      organizerId: majed._id,
      departmentId: ops._id,
      participantIds: [reem._id],
    });
    await opens('reem', minutesCode, `/calendar/minutes/${minutes}`);
    await plain('rashed', minutesCode, `/calendar/minutes/${minutes}`);

    // The list and the export draw the same answers, one check per type for all the rows.
    const rows = rowsOf((await list(fx, 'reem', '?limit=100')).body);
    for (const [c, link] of [
      [contractCode, `/sales/contracts/${contract}`],
      [attachmentCode, `/governance/attachments/${attachment}`],
      [minutesCode, `/calendar/minutes/${minutes}`],
    ] as const)
      expect(rows.get(c), c).toMatchObject({ link, restricted: false });
    for (const c of [letterCode, itCode, agreementCode, reportCode])
      expect(rows.get(c), c).toMatchObject({ link: null, restricted: true });
    const exported = await api(t.ceo).post('/export', {
      resource: 'coding.register',
      fields: ['code', 'link'],
      filters: {},
      format: 'preview',
      limit: 1000,
    });
    const links = new Map((exported.body.rows as string[][]).map(([c, l]) => [c, l]));
    expect(links.get(reportCode)).toMatch(new RegExp(`/ops/monthly-report\\?issued=${report}$`));
    expect(links.get(goneReportCode)).toBe('');
    // The executive reads every Sales contract (his own grant), so the export gives him its page.
    expect(links.get(contractCode)).toMatch(new RegExp(`/sales/contracts/${contract}$`));
  });
});

describe('§52 ز — a database seeded before the decision gains the grants', () => {
  it('the next baseline adds `coding.register` to the employee role and `coding.register.details` to C10’s readers', async () => {
    const fx = await setup();
    const roles = baselineDefinitions().roles;
    try {
      // As a database seeded before §52 ز holds them.
      await Role.updateOne(
        { code: 'employee' },
        { $pull: { grants: { resource: 'coding.register' }, seededResources: 'coding.register' } },
      );
      for (const code of ['executive', 'gov_manager', 'department_manager'])
        await Role.updateOne(
          { code },
          {
            $pull: {
              grants: { resource: 'coding.register.details' },
              seededResources: 'coding.register.details',
            },
          },
        );
      clearRoleCache();
      expect((await list(fx, 'reem')).status).toBe(403);
      await ensureCoreRoles(roles);
      expect((await list(fx, 'reem')).status).toBe(200);
      const employee = await Role.findOne({ code: 'employee' }).lean();
      const grant = (employee!.grants as { resource: string; actions: string[]; scope: string }[]).find(
        (g) => g.resource === 'coding.register',
      );
      expect(grant).toMatchObject({ actions: ['view'], scope: 'all' });
      expect(employee!.seededResources).toContain('coding.register');
      const manager = await Role.findOne({ code: 'department_manager' }).lean();
      expect(
        (manager!.grants as { resource: string; scope: string }[]).find(
          (g) => g.resource === 'coding.register.details',
        ),
      ).toMatchObject({ scope: 'department' });
      expect(rowsOf((await list(fx, 'sultan')).body).get(fx.codes.sales1)).toMatchObject({
        restricted: false,
      });
      expect(rowsOf((await list(fx, 'bassam')).body).get(fx.codes.ops1)).toMatchObject({ restricted: false });
    } finally {
      await ensureCoreRoles(roles);
    }
  });
});
