import { randomUUID } from 'node:crypto';
import { SUS_REVENUE_STATE_AR, salesPeriodMonths, type DecideSusRevenueInput, type EnterSusRevenueInput, type SusCertificateSendInput, type SusRevenueState } from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { Attachment } from '../../core/files/model';
import { storage } from '../../core/files/storage';
import { escapeHtml, htmlDocument } from '../../core/templates/render';
import { riyadhDate } from '../../core/dates/businessDays';
import { withTransaction } from '../../db';
import { OID, financeUserIds, perm, stageRelations, sustainabilityDepartmentId, sustainabilityManagerUserIds, wide } from './access';
import { issueCertificateCode, readyCodingRegistry } from './coding';
import { SusCertificate, SusInitiative, SusRevenue } from './model';
import { findReceipts } from '../ops/weights/receipts';
import { entityNames, logEvent, materialNames } from './service';
import { currentTarget } from './impact.service';
import { initiativeRevenue } from '../finance/reads';
import { riyadhPeriod } from '../../core/kpi/service';

/**
 * What follows a finished initiative [SUS §6.2 متطلبات إضافية]:
 *  - **Certificate** for the entity «عند استيفاء شرط الوزن المعتمد، بحد أقصى 200 كجم» — DECISIONS §26 Q3: a minimum
 *    weight per initiative kept in `sustainability.certificateMinWeightKg` (≤ 200), empty until the owner sets it.
 *    While it is empty nothing is checked automatically: the manager issues each certificate by hand and the log says
 *    no criterion was configured. One certificate per initiative, numbered, with an issue and a send log.
 *  - **Revenue** «وفق البيانات المعتمدة» — DECISIONS §26 Q5: read-only for Sustainability. Finance staff enter the amount
 *    on the initiative, the Finance manager approves it, never the person who entered it (FIN §12, golden rule 5).
 */

// ------------------------------------------------------------------------------------------------
// Certificates
// ------------------------------------------------------------------------------------------------
async function liveLines(initiativeId: unknown) {
  const rows = await findReceipts({ sourceType: 'initiative', sourceId: initiativeId, supersededById: null }, { select: 'lines' });
  const names = await materialNames();
  const by = new Map<string, number>();
  for (const r of rows) for (const l of r.lines) by.set(l.materialCode, (by.get(l.materialCode) ?? 0) + l.weightKg);
  return [...by.entries()].map(([materialCode, weightKg]) => ({ materialCode, materialName: names.get(materialCode) ?? materialCode, weightKg }));
}
const certCard = (c: InstanceType<typeof SusCertificate> | (Record<string, unknown> & { _id: unknown })) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const x = c as any;
  return {
    _id: String(x._id),
    /** The record's number `CRT-…` — the internal reference. */
    number: x.number as string,
    /** POL-ADM-001 [DECISIONS §47 NUM2]: the official code printed on the certificate; null for one issued before the policy. */
    code: (x.code ?? null) as string | null,
    initiativeId: String(x.initiativeId),
    initiativeNumber: x.initiativeNumber as string,
    initiativeName: x.initiativeName as string,
    entityId: String(x.entityId),
    entityName: x.entityName as string,
    weightKg: x.weightKg as number,
    lines: (x.lines ?? []).map((l: { materialCode: string; materialName: string; weightKg: number }) => ({ materialCode: l.materialCode, materialName: l.materialName, weightKg: l.weightKg })),
    criterionKg: (x.criterionKg ?? null) as number | null,
    attachmentId: String(x.attachmentId),
    issuedByName: (x.issuedByName ?? '') as string,
    issuedAt: x.issuedAt as Date,
    sendLog: (x.sendLog ?? []).map((s: { at: Date; to: string; note?: string; byName?: string }) => ({ at: s.at, to: s.to, note: s.note ?? '', byName: s.byName ?? '' })),
  };
};
/** Does the weight meet the approved condition? `null` = no condition is configured. */
const meets = (kg: number, criterion: number | null): boolean | null => (criterion === null ? null : kg >= criterion);

export async function certificateOf(initiativeId: unknown) {
  const c = await SusCertificate.findOne({ initiativeId }).lean();
  return c ? certCard(c) : null;
}

export async function listCertificates(req: AuthedRequest) {
  if (!(await perm(req, 'sustainability.certificates', 'view'))) throw forbidden();
  const criterionKg = await getSetting('sustainability.certificateMinWeightKg');
  const [issued, done] = await Promise.all([SusCertificate.find().sort({ issuedAt: -1 }).limit(500).lean(), SusInitiative.find({ deletedAt: null, state: 'done' }).sort({ closedAt: -1 }).limit(500).select('number nameAr entityId receivedKg closedAt').lean()]);
  const has = new Set(issued.map((c) => String(c.initiativeId)));
  const names = await entityNames(done.map((d) => d.entityId));
  return {
    criterionKg,
    // «إتاحة إصدار شهادة»: finished initiatives without a certificate, each with whether its weight meets the condition.
    candidates: done.filter((d) => !has.has(String(d._id))).map((d) => ({ initiativeId: String(d._id), number: d.number, nameAr: d.nameAr, entityName: names.get(String(d.entityId)) ?? '', receivedKg: d.receivedKg ?? 0, completedAt: d.closedAt ?? null, meets: meets(d.receivedKg ?? 0, criterionKg) })),
    issued: issued.map(certCard),
    can: { issue: await wide(req, 'sustainability.certificates', 'approve') },
  };
}

export async function issueCertificate(req: AuthedRequest, initiativeId: string) {
  const i = OID.test(initiativeId) ? await SusInitiative.findOne({ _id: initiativeId, deletedAt: null }).lean() : null;
  if (!i) throw notFound();
  if (i.state !== 'done') throw badRequest('تصدر الشهادة بعد إنجاز المبادرة');
  if (await SusCertificate.exists({ initiativeId: i._id })) throw conflict('صدرت شهادة لهذه المبادرة من قبل');
  const lines = await liveLines(i._id);
  const weightKg = lines.reduce((s, l) => s + l.weightKg, 0);
  const criterionKg = await getSetting('sustainability.certificateMinWeightKg');
  if (criterionKg !== null && weightKg < criterionKg) throw badRequest(`الوزن المستلم (${weightKg} كجم) أقل من شرط الوزن المعتمد (${criterionKg} كجم)`);
  const [orgName, entity] = await Promise.all([getSetting('general.organizationNameAr'), entityNames([i.entityId])]);
  const entityName = entity.get(String(i.entityId)) ?? '';
  const now = new Date();
  const number = await nextNumber('certificate');
  const actor = actorFrom(req);
  const departmentId = await sustainabilityDepartmentId();
  // NUM2 [POL-ADM-001; DECISIONS §47]: the manager's issue is the certificate's final approval, so its code `CRT-CMP-…`
  // is issued with it, in one transaction; the code is the number printed on it (the record keeps `CRT-…` inside).
  await readyCodingRegistry();
  const cert = await withTransaction(async (session) => {
    const id = new SusCertificate()._id;
    const code = await issueCertificateCode({ id: String(id), initiativeId: String(i._id), title: `شهادة للجهة — ${entityName} — ${i.nameAr}`, departmentId }, actor, session);
    // Wording is provisional until the department sends its own (DECISIONS §26 Q3 «مؤقت حتى اعتماد المالك»).
    const body = `<div style="text-align:center"><h2>${escapeHtml(orgName)}</h2><h3>شهادة شكر وتقدير</h3><p>رقم الشهادة: <span dir="ltr">${escapeHtml(code)}</span> · التاريخ: ${escapeHtml(riyadhDate(now))}</p></div>
<p>تتقدم ${escapeHtml(orgName)} بالشكر والتقدير إلى <strong>${escapeHtml(entityName)}</strong> لمشاركتها في مبادرة «${escapeHtml(i.nameAr)}» (${escapeHtml(i.number)})، وقد استُلمت منها مواد قابلة لإعادة التدوير بإجمالي <strong>${weightKg}</strong> كجم:</p>
<table><thead><tr><th>نوع المادة</th><th>الوزن (كجم)</th></tr></thead><tbody>${lines.map((l) => `<tr><td>${escapeHtml(l.materialName)}</td><td>${l.weightKg}</td></tr>`).join('')}</tbody></table>
<p>نسأل الله أن يبارك هذه الجهود في خدمة البيئة والمجتمع.</p><p style="margin-top:48px">قسم التنمية المستدامة والشراكات</p>`;
    const html = htmlDocument(body, code);
    // A retried transaction writes the object again under a new key; the attachment row below names the one kept.
    const key = `certificates/${now.getUTCFullYear()}/${code}-${randomUUID().slice(0, 8)}.html`;
    await storage().putObject(key, Buffer.from(html, 'utf8'), 'text/html; charset=utf-8');
    const [att] = await Attachment.create([{ key, originalName: `${code}.html`, mimeType: 'text/html', size: Buffer.byteLength(html), status: 'uploaded', uploadedAt: now, uploadedBy: req.auth.user._id, ownerType: 'sustainability_certificate', ownerId: String(id), sensitive: false }], { session });
    const [c] = await SusCertificate.create(
      [{ _id: id, number, code, initiativeId: i._id, initiativeNumber: i.number, initiativeName: i.nameAr, entityId: i.entityId, entityName, weightKg, lines, criterionKg: criterionKg ?? undefined, attachmentId: att._id, issuedByUserId: req.auth.user._id, issuedByName: req.auth.user.displayNameAr, issuedAt: now }],
      { session },
    );
    await logEvent(req, { recordType: 'initiative', recordId: i._id, type: 'certificate_issued', note: `${code} — ${weightKg} كجم — ${criterionKg === null ? 'لم يُحدد شرط الوزن المعتمد؛ صدرت بقرار المدير' : `شرط الوزن: ${criterionKg} كجم`}` }, session);
    await recordAudit(actor, { action: 'create', resource: 'sustainability.certificates', resourceId: String(c._id), after: { number, code, initiative: i.number, weightKg, criterionKg } }, session);
    await publish({ type: 'sustainability.certificate.issued', aggregateType: 'sustainability_certificate', aggregateId: String(c._id), actorUserId: String(req.auth.user._id), payload: { number, code, initiativeId: String(i._id), entityId: String(i.entityId), weightKg } }, session);
    return c;
  });
  await notify({ userIds: [String(i.requesterUserId)].filter((u) => u !== String(req.auth.user._id)), type: 'sustainability.certificate.issued', bodyAr: `${cert.code ?? number} — ${entityName} — ${i.nameAr}`, link: `/sustainability/initiatives/${i._id}`, data: { id: String(cert._id) } });
  return certCard(cert.toObject());
}

/** «سجل إصدار وإرسال»: who the certificate was sent to, when and by whom (the sending itself is outside the system). */
export async function logCertificateSend(req: AuthedRequest, id: string, input: SusCertificateSendInput) {
  const c = OID.test(id) ? await SusCertificate.findById(id) : null;
  if (!c) throw notFound();
  await SusCertificate.updateOne({ _id: c._id }, { $push: { sendLog: { at: new Date(), to: input.to, note: input.note, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr } } });
  await recordAudit(actorFrom(req), { action: 'send', resource: 'sustainability.certificates', resourceId: id, meta: { to: input.to } });
  return certCard((await SusCertificate.findById(c._id).lean())!);
}
/** The certificate file opens for whoever may see certificates. */
export const canReadCertificateFile = async (req: AuthedRequest) => !!(await perm(req, 'sustainability.certificates', 'view'));

// ------------------------------------------------------------------------------------------------
// Initiative revenue — thin Finance stage
// ------------------------------------------------------------------------------------------------
type RevenueRow = { _id: unknown; initiativeId: unknown; initiativeNumber?: string | null; amountHalalas: number; basis: string; invoiceNumber?: string | null; invoiceId?: unknown; receivedHalalas?: number | null; state: string; enteredByUserId: unknown; enteredByName?: string | null; enteredAt: Date; decidedByName?: string | null; decidedAt?: Date | null; rejectionReason?: string | null };
type Collection = { collectedHalalas: number; remainingHalalas: number; stateAr: string } | null;
/**
 * Finance F8 [SUS §13; DECISIONS §30 Q15]: what Finance collected of the approved revenue — through its invoice, read
 * from Finance's `share.ts`, or received without an invoice (the read copy of the receipts). Never typed here.
 */
async function collections(rows: RevenueRow[]): Promise<Map<string, Collection>> {
  const approved = rows.filter((r) => r.state === 'approved');
  const { collectionForShare } = await import('../finance/share');
  const byInvoice = await collectionForShare(approved.map((r) => r.invoiceId));
  return new Map(
    approved.map((r) => {
      if (r.invoiceId) return [String(r._id), byInvoice.get(String(r.invoiceId)) ?? null];
      const got = r.receivedHalalas ?? 0;
      return [String(r._id), { collectedHalalas: got, remainingHalalas: Math.max(0, r.amountHalalas - got), stateAr: got <= 0 ? 'لم يُحصَّل بعد' : got >= r.amountHalalas ? 'محصل بالكامل' : 'محصل جزئياً' }];
    }),
  );
}
/** Finance reads every entry with its amount; Sustainability reads the approved amount only (an unapproved figure is not a figure). */
const revenueCard = (r: RevenueRow, finance: boolean, collection: Collection = null) => ({
  collection,
  _id: String(r._id),
  initiativeId: String(r.initiativeId),
  state: r.state as SusRevenueState,
  stateAr: SUS_REVENUE_STATE_AR[r.state as SusRevenueState],
  amountHalalas: finance || r.state === 'approved' ? r.amountHalalas : null,
  basis: finance || r.state === 'approved' ? r.basis : null,
  invoiceNumber: finance || r.state === 'approved' ? (r.invoiceNumber ?? null) : null,
  enteredByName: r.enteredByName ?? '',
  enteredAt: r.enteredAt,
  decidedByName: r.decidedByName ?? '',
  decidedAt: r.decidedAt ?? null,
  rejectionReason: finance ? (r.rejectionReason ?? null) : null,
});
const isFinance = async (req: AuthedRequest) => (await stageRelations(req)).includes('finance_staff');
async function assertRevenueReader(req: AuthedRequest): Promise<boolean> {
  const finance = await isFinance(req);
  if (!finance && !(await perm(req, 'sustainability.revenue', 'view'))) throw forbidden();
  return finance;
}
/** The current entry of an initiative: the approved one, else the latest. */
function currentOf<T extends { state: string; enteredAt: Date }>(rows: T[]): T | null {
  return rows.find((r) => r.state === 'approved') ?? [...rows].sort((a, b) => b.enteredAt.getTime() - a.enteredAt.getTime())[0] ?? null;
}

export async function revenueOf(req: AuthedRequest, initiativeId: unknown) {
  const finance = await isFinance(req);
  if (!finance && !(await perm(req, 'sustainability.revenue', 'view'))) return undefined;
  const rows = await SusRevenue.find({ initiativeId }).sort({ enteredAt: -1 }).lean();
  const current = currentOf(rows);
  const paid = await collections(rows);
  return { current: current ? revenueCard(current, finance, paid.get(String(current._id)) ?? null) : null, entries: finance ? rows.map((r) => revenueCard(r, true, paid.get(String(r._id)) ?? null)) : [] };
}

export async function listRevenue(req: AuthedRequest, q: { view: 'sustainability' | 'finance'; year?: number }) {
  const finance = await assertRevenueReader(req);
  if (q.view === 'finance' && !finance) throw forbidden('هذه القائمة لقسم المالية');
  const filter: Record<string, unknown> = { deletedAt: null, state: 'done' };
  if (q.year) filter.closedAt = { $gte: new Date(`${q.year}-01-01T00:00:00+03:00`), $lt: new Date(`${q.year + 1}-01-01T00:00:00+03:00`) };
  const done = await SusInitiative.find(filter).sort({ closedAt: -1 }).limit(500).select('number nameAr entityId receivedKg closedAt region').lean();
  const [entries, names] = await Promise.all([SusRevenue.find({ initiativeId: { $in: done.map((d) => d._id) } }).lean(), entityNames(done.map((d) => d.entityId))]);
  const by = new Map<string, typeof entries>();
  for (const e of entries) by.set(String(e.initiativeId), [...(by.get(String(e.initiativeId)) ?? []), e]);
  const me = String(req.auth.user._id);
  const rel = await stageRelations(req);
  const paid = await collections(entries);
  const items = done.map((d) => {
    const cur = currentOf(by.get(String(d._id)) ?? []);
    return {
      initiativeId: String(d._id),
      number: d.number,
      nameAr: d.nameAr,
      entityName: names.get(String(d.entityId)) ?? '',
      region: d.region,
      receivedKg: d.receivedKg ?? 0,
      completedAt: d.closedAt ?? null,
      revenue: cur ? revenueCard(cur, finance, paid.get(String(cur._id)) ?? null) : null,
      can: {
        enter: rel.includes('finance_staff') && (!cur || cur.state === 'rejected'),
        // FIN §12: never the person who entered it.
        decide: rel.includes('finance_manager') && cur?.state === 'awaiting_approval' && String(cur.enteredByUserId) !== me,
      },
    };
  });
  return { items, total: items.length, totalApprovedHalalas: items.reduce((s, i) => s + (i.revenue?.state === 'approved' ? (i.revenue.amountHalalas ?? 0) : 0), 0), totalCollectedHalalas: items.reduce((s, i) => s + (i.revenue?.collection?.collectedHalalas ?? 0), 0), awaiting: items.filter((i) => i.revenue?.state === 'awaiting_approval').length, finance };
}

/** The last Riyadh day of a month `YYYY-MM`. */
const lastDayOf = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
/** «إيرادات المبادرات» of one month, as Finance's register counts it (FIN-s) — the KPI card's and Governance's figure. */
export async function initiativeRevenueOfMonth(month: string): Promise<number> {
  return (await initiativeRevenue(`${month}-01`, lastDayOf(month))).totalHalalas;
}

/**
 * SR4 «المستهدف، المحقق، المتبقي» [SUS §3.5 N5; DECISIONS §43 Q8, Q9 (a), §42 Q5, Q7]. The target is the monthly measure
 * «إيرادات المبادرات» in the one store, a longer period the sum of its months with the months that have none named; the
 * achieved figure is Finance's register for initiatives (FIN-s), never a figure of this module; remaining = target −
 * achieved, and above the target the excess. No target: target, remaining and excess are empty and nothing is judged.
 */
export async function revenueTarget(req: AuthedRequest, q: { period?: string; from?: string; to?: string }) {
  await assertRevenueReader(req);
  const { kind, months } = salesPeriodMonths(q, riyadhPeriod());
  const from = `${months[0]}-01`;
  const to = lastDayOf(months[months.length - 1]);
  const [achieved, targets] = await Promise.all([initiativeRevenue(from, to), Promise.all(months.map((m) => currentTarget('sus.initiative_revenue', m)))]);
  const set = targets.filter((v): v is number => v !== null);
  const targetHalalas = set.length ? set.reduce((a, b) => a + b, 0) : null;
  const achievedHalalas = achieved.totalHalalas;
  return {
    kind,
    months,
    from,
    to,
    targetHalalas,
    /** Months of the period with no target, while at least one has one (§42 Q7). */
    monthsWithoutTarget: targetHalalas === null ? [] : months.filter((_, i) => targets[i] === null),
    achievedHalalas,
    remainingHalalas: targetHalalas === null ? null : Math.max(0, targetHalalas - achievedHalalas),
    exceededHalalas: targetHalalas === null ? null : Math.max(0, achievedHalalas - targetHalalas),
    achievementBp: targetHalalas ? Math.round((achievedHalalas * 10_000) / targetHalalas) : null,
  };
}

/** Who records an initiative's revenue: Finance. Also run by the route before the body is read (403 before 400 — QA API-2). */
export async function requireRevenueEntry(req: AuthedRequest): Promise<void> {
  // Golden rule 5: no role of the Sustainability department has a write path to this figure.
  if (!(await isFinance(req))) throw forbidden('إيراد المبادرة يسجله قسم المالية');
}
export async function enterRevenue(req: AuthedRequest, initiativeId: string, input: EnterSusRevenueInput) {
  await requireRevenueEntry(req);
  const i = OID.test(initiativeId) ? await SusInitiative.findOne({ _id: initiativeId, deletedAt: null }).lean() : null;
  if (!i) throw notFound();
  if (i.state !== 'done') throw badRequest('يُسجل الإيراد بعد إنجاز المبادرة');
  const cur = currentOf(await SusRevenue.find({ initiativeId: i._id }).lean());
  if (cur && cur.state !== 'rejected') throw conflict(cur.state === 'approved' ? 'اعتُمد إيراد هذه المبادرة' : 'يوجد إيراد بانتظار الاعتماد');
  const now = new Date();
  const doc = await withTransaction(async (session) => {
    const [r] = await SusRevenue.create([{ initiativeId: i._id, initiativeNumber: i.number, ...input, state: 'awaiting_approval', enteredByUserId: req.auth.user._id, enteredByName: req.auth.user.displayNameAr, enteredAt: now }], { session });
    await logEvent(req, { recordType: 'initiative', recordId: i._id, type: 'revenue_entered', note: 'سجّلت المالية الإيراد — بانتظار الاعتماد' }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'sustainability.revenue', resourceId: String(r._id), sensitive: true, after: { initiative: i.number, amountHalalas: input.amountHalalas, basis: input.basis } }, session);
    return r;
  });
  const me = String(req.auth.user._id);
  await notify({ userIds: (await financeUserIds(true)).filter((u) => u !== me), type: 'sustainability.revenue.awaiting_approval', bodyAr: `${i.number} — ${i.nameAr}`, link: '/finance/sustainability-revenue', data: { id: String(doc._id) } });
  return revenueCard(doc.toObject(), true);
}

/** Who approves it: the Finance manager. Also run by the route before the body is read (403 before 400 — QA API-2). */
export async function requireRevenueDecision(req: AuthedRequest): Promise<void> {
  if (!(await stageRelations(req)).includes('finance_manager')) throw forbidden('اعتماد الإيراد لمدير المالية');
}
export async function decideRevenue(req: AuthedRequest, id: string, input: DecideSusRevenueInput) {
  await requireRevenueDecision(req);
  const r = OID.test(id) ? await SusRevenue.findById(id) : null;
  if (!r) throw notFound();
  if (r.state !== 'awaiting_approval') throw badRequest('الإيراد ليس بانتظار الاعتماد');
  // FIN §12 segregation of duties.
  if (String(r.enteredByUserId) === String(req.auth.user._id)) throw forbidden('لا يعتمد الإيراد من سجّله');
  if (input.decision === 'reject' && !input.reason?.trim()) throw badRequest('اكتب سبب الرفض', [{ path: 'reason', message: 'سبب الرفض مطلوب' }]);
  const state = input.decision === 'approve' ? 'approved' : 'rejected';
  const now = new Date();
  await withTransaction(async (session) => {
    const upd = await SusRevenue.updateOne({ _id: r._id, state: 'awaiting_approval' }, { $set: { state, decidedByUserId: req.auth.user._id, decidedByName: req.auth.user.displayNameAr, decidedAt: now, ...(state === 'rejected' ? { rejectionReason: input.reason?.trim() } : {}) } }, { session });
    if (upd.modifiedCount !== 1) throw conflict('تغيّرت حالة الإيراد');
    await logEvent(req, { recordType: 'initiative', recordId: r.initiativeId, type: state === 'approved' ? 'revenue_approved' : 'revenue_rejected', note: state === 'approved' ? 'اعتمدت المالية إيراد المبادرة' : undefined }, session);
    await recordAudit(actorFrom(req), { action: state === 'approved' ? 'approve' : 'reject', resource: 'sustainability.revenue', resourceId: id, sensitive: true, before: { state: 'awaiting_approval' }, after: { state, reason: input.reason } }, session);
    if (state === 'approved') await publish({ type: 'sustainability.revenue.approved', aggregateType: 'sustainability_initiative', aggregateId: String(r.initiativeId), actorUserId: String(req.auth.user._id), payload: { initiativeId: String(r.initiativeId), number: r.initiativeNumber, amountHalalas: r.amountHalalas } }, session);
  });
  if (state === 'approved') {
    const i = await SusInitiative.findById(r.initiativeId).select('number nameAr requesterUserId').lean();
    await notify({ userIds: [...new Set([String(i?.requesterUserId ?? ''), ...(await sustainabilityManagerUserIds())])].filter(Boolean), type: 'sustainability.revenue.approved', bodyAr: `${i?.number} — ${i?.nameAr}`, link: `/sustainability/initiatives/${r.initiativeId}`, data: { id } });
  } else await notify({ userIds: [String(r.enteredByUserId)], type: 'sustainability.revenue.awaiting_approval', titleAr: 'رُفض إيراد مبادرة — يحتاج إعادة تسجيل', bodyAr: `${r.initiativeNumber}: ${input.reason?.trim()}`, link: '/finance/sustainability-revenue', data: { id } });
  return revenueCard((await SusRevenue.findById(r._id).lean())!, true);
}
