import {
  SUS_ANNUAL_SECTIONS,
  SUS_ANNUAL_SECTION_AR,
  SUS_PLAN_KIND_AR,
  SUS_VOLUNTEERING_STATE_AR,
  arabicSearchRegex,
  type CreateSusVolunteeringInput,
  type ListSusVolunteeringQuery,
  type RecordSusKpiActualInput,
  type SaveSusAnnualReportInput,
  type SusPlanKind,
  type SusVolunteeringState,
  type SusVolunteeringStateInput,
  type UpdateSusVolunteeringInput,
  type UploadSusPlanInput,
} from '@eayni/shared';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { getSetting } from '../../core/settings/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { escapeHtml, htmlDocument } from '../../core/templates/render';
import { riyadhDate } from '../../core/dates/businessDays';
import { Department } from '../../core/org/model';
import { withTransaction } from '../../db';
import { spentFacts } from '../finance/share';
import { OID, perm, riyadhDay, wide } from './access';
import { computeImpact, kpiCards, kpiPeriodMonths } from './impact.service';
import { SusAgreement, SusAnnualReport, SusCertificate, SusDestruction, SusGrant, SusInitiative, SusKpiActual, SusPartnership, SusPartnershipReview, SusPlan, SusVolunteering } from './model';
import { assertListValue, eventsOf, logEvent } from './service';
import { isLive, issuedPanel, liveNumberLine, type ReportStamp } from './issuedReads';

/**
 * Volunteering [SUS §12], the operating and strategic plan [SUS §5.5], the KPI figure the system cannot compute
 * [SUS §3; Q16] and the annual sustainability report [SUS §2.1, §4].
 */
const VOL = 'sustainability.volunteering';
const VL = SUS_VOLUNTEERING_STATE_AR;
const NEXT: Record<SusVolunteeringState, SusVolunteeringState[]> = { planned: ['published', 'in_progress', 'cancelled'], published: ['in_progress', 'planned', 'cancelled'], in_progress: ['completed', 'cancelled'], completed: [], cancelled: [] };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const daysBetween = (from: string, to: string) => Math.round((new Date(`${to}T00:00:00+03:00`).getTime() - new Date(`${from}T00:00:00+03:00`).getTime()) / 86_400_000) + 1;
/** Achievement of the target in basis points: attended ÷ target. */
const rateBp = (attended: number | null | undefined, target: number) => (typeof attended === 'number' && target > 0 ? Math.round((attended * 10_000) / target) : null);

// ------------------------------------------------------------------------------------------------
// Volunteering
// ------------------------------------------------------------------------------------------------
async function departmentNames(ids: readonly unknown[]): Promise<Map<string, string>> {
  const rows = ids.length ? await Department.find({ _id: { $in: ids } }).select('nameAr').lean() : [];
  return new Map(rows.map((d) => [String(d._id), d.nameAr]));
}
async function assertDepartments(ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  if ((await Department.countDocuments({ _id: { $in: ids }, deletedAt: null })) !== new Set(ids).size) throw badRequest('قسم غير موجود', [{ path: 'departmentIds', message: 'اختر من الأقسام' }]);
}
/** Sustainability and the executive by grant; a member of a linked department sees the opportunities linked to it. */
async function visibility(req: AuthedRequest): Promise<Record<string, unknown> | null> {
  if (await perm(req, VOL, 'view')) return {};
  return req.auth.user.departmentId ? { departmentIds: req.auth.user.departmentId } : null;
}
function cards(rows: Row[], depts: Map<string, string>) {
  return rows.map((v) => ({
    _id: String(v._id),
    number: v.number as string,
    nameAr: v.nameAr as string,
    platform: v.platform as string,
    startDate: v.startDate as string,
    endDate: v.endDate as string,
    /** «المدة» — computed from the two dates, in days. */
    durationDays: daysBetween(v.startDate, v.endDate),
    targetVolunteers: v.targetVolunteers as number,
    registeredVolunteers: (v.registeredVolunteers ?? null) as number | null,
    actualParticipants: (v.actualParticipants ?? null) as number | null,
    achievementBp: rateBp(v.actualParticipants, v.targetVolunteers),
    beneficiaries: (v.beneficiaries ?? null) as number | null,
    departmentIds: (v.departmentIds ?? []).map(String) as string[],
    departmentNames: (v.departmentIds ?? []).map((d: unknown) => depts.get(String(d)) ?? '') as string[],
    region: v.region as string,
    state: v.state as SusVolunteeringState,
    stateAr: VL[v.state as SusVolunteeringState],
  }));
}
function summaryOf(items: ReturnType<typeof cards>) {
  const live = items.filter((i) => i.state !== 'cancelled');
  const done = live.filter((i) => typeof i.actualParticipants === 'number');
  const target = done.reduce((s, i) => s + i.targetVolunteers, 0);
  const attended = done.reduce((s, i) => s + (i.actualParticipants ?? 0), 0);
  return {
    opportunities: live.length,
    completed: live.filter((i) => i.state === 'completed').length,
    registeredVolunteers: live.reduce((s, i) => s + (i.registeredVolunteers ?? 0), 0),
    actualParticipants: attended,
    targetVolunteers: live.reduce((s, i) => s + i.targetVolunteers, 0),
    // «نسبة تحقيق العدد المستهدف»: over the opportunities whose attendance is recorded.
    achievementBp: rateBp(done.length ? attended : null, target),
    beneficiaries: live.some((i) => typeof i.beneficiaries === 'number') ? live.reduce((s, i) => s + (i.beneficiaries ?? 0), 0) : null,
  };
}
function narrow(q: Partial<ListSusVolunteeringQuery>): Record<string, unknown> {
  const f: Record<string, unknown> = { deletedAt: null };
  if (q.state) f.state = q.state;
  if (q.region) f.region = q.region;
  if (q.year) f.startDate = { $gte: `${q.year}-01-01`, $lte: `${q.year}-12-31` };
  if (q.q) f.$or = [{ number: q.q.toUpperCase() }, { nameAr: arabicSearchRegex(q.q) }];
  return f;
}

export async function listVolunteering(req: AuthedRequest, q: ListSusVolunteeringQuery) {
  const vis = await visibility(req);
  if (!vis) throw forbidden();
  const rows = await SusVolunteering.find({ ...narrow(q), ...vis }).sort({ startDate: -1 }).limit(500).lean();
  const items = cards(rows, await departmentNames(rows.flatMap((r) => r.departmentIds ?? [])));
  return { items, total: items.length, summary: summaryOf(items), can: { create: !!(await perm(req, VOL, 'create')) } };
}
export async function volunteeringMeta(req: AuthedRequest) {
  if (!(await perm(req, VOL, 'view'))) throw forbidden();
  const depts = await Department.find({ deletedAt: null }).select('nameAr code').sort({ nameAr: 1 }).lean();
  return { departments: depts.map((d) => ({ _id: String(d._id), nameAr: d.nameAr })), regions: await getSetting('sustainability.regions'), can: { create: !!(await perm(req, VOL, 'create')), remove: !!(await perm(req, VOL, 'delete')) } };
}

export async function createVolunteering(req: AuthedRequest, input: CreateSusVolunteeringInput) {
  await assertListValue('sustainability.regions', input.region, 'region');
  await assertDepartments(input.departmentIds);
  const doc = await withTransaction(async (session) => {
    const [v] = await SusVolunteering.create([{ number: await nextNumber('susVolunteering', session), ...input, state: 'planned', requesterUserId: req.auth.user._id, requesterName: req.auth.user.displayNameAr }], { session });
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, 'sustainability_volunteering', String(v._id), req.auth.user._id, session);
    await logEvent(req, { recordType: 'volunteering', recordId: v._id, type: 'created', to: VL.planned }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: VOL, resourceId: String(v._id), after: { number: v.number, nameAr: v.nameAr, targetVolunteers: v.targetVolunteers } }, session);
    return v;
  });
  return getVolunteering(req, String(doc._id));
}
async function load(req: AuthedRequest, id: string) {
  const vis = await visibility(req);
  const v = vis && OID.test(id) ? await SusVolunteering.findOne({ _id: id, deletedAt: null, ...vis }) : null;
  if (!v) throw notFound();
  return v;
}
export async function canReadVolunteering(req: AuthedRequest, id: string): Promise<boolean> {
  const vis = await visibility(req);
  return !!vis && OID.test(id) && !!(await SusVolunteering.exists({ _id: id, deletedAt: null, ...vis }));
}
export async function volunteeringLabel(idOrNumber: string) {
  const v = await SusVolunteering.findOne({ deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] }).select('number nameAr').lean();
  return v ? { id: String(v._id), label: `${v.number} — ${v.nameAr}` } : null;
}

export async function getVolunteering(req: AuthedRequest, id: string) {
  const v = await load(req, id);
  const [card] = cards([v.toObject()], await departmentNames(v.departmentIds ?? []));
  const edit = !!(await perm(req, VOL, 'edit'));
  const closed = ['completed', 'cancelled'].includes(v.state);
  return {
    ...card,
    idea: v.idea,
    description: v.description ?? '',
    platformReference: v.platformReference ?? '',
    platformUrl: v.platformUrl ?? '',
    expectedResult: v.expectedResult ?? '',
    actualResult: v.actualResult ?? '',
    notes: v.notes ?? '',
    cancelReason: v.cancelReason ?? null,
    attachmentIds: (v.attachmentIds ?? []).map(String),
    requesterName: v.requesterName ?? '',
    // «المصروفات» [SUS §12]: no amount is typed by the department (golden rule 5; DECISIONS §26 Q19). The figure comes
    // from Finance: what it approved on the financial requests linked to this opportunity («المشروع أو العقد» of the
    // request — FIN §3, §11; DECISIONS §29 Q19); empty while no approved request names it.
    expenses: { source: 'finance' as const, amountHalalas: (await spentFacts({ projectRef: { type: 'sustainability_volunteering', id: String(v._id) } }))?.approvedHalalas ?? null },
    nextStates: edit ? NEXT[v.state as SusVolunteeringState].map((s) => ({ state: s, labelAr: VL[s] })) : [],
    can: { edit: edit && v.state !== 'cancelled', results: edit && !['planned', 'cancelled'].includes(v.state), closed },
    log: await eventsOf('volunteering', v._id),
  };
}

export async function updateVolunteering(req: AuthedRequest, id: string, input: UpdateSusVolunteeringInput) {
  const v = await load(req, id);
  if (!(await perm(req, VOL, 'edit'))) throw forbidden();
  if (v.state === 'cancelled') throw badRequest('الفرصة ملغاة ولا تقبل التعديل');
  const { addAttachmentIds, ...fields } = input;
  await assertListValue('sustainability.regions', fields.region, 'region');
  if (fields.departmentIds) await assertDepartments(fields.departmentIds);
  const start = fields.startDate ?? v.startDate;
  const end = fields.endDate ?? v.endDate;
  if (start > end) throw badRequest('تاريخ النهاية قبل البداية', [{ path: 'endDate', message: 'تاريخ النهاية قبل البداية' }]);
  // Results are recorded once the opportunity has started; the plan is fixed once it is completed.
  const results = ['registeredVolunteers', 'actualParticipants', 'actualResult', 'beneficiaries'] as const;
  if (v.state === 'planned' && results.some((k) => k !== 'registeredVolunteers' && fields[k] !== undefined)) throw badRequest('النتائج الفعلية تُسجل بعد بدء الفرصة');
  if (v.state === 'completed' && Object.keys(fields).some((k) => !(results as readonly string[]).includes(k) && k !== 'notes')) throw badRequest('الفرصة مكتملة؛ تُعدّل النتائج الفعلية والملاحظات فقط');
  const changed = [...Object.keys(fields), ...(addAttachmentIds?.length ? ['attachments'] : [])];
  if (!changed.length) return getVolunteering(req, id);
  const before = Object.fromEntries(Object.keys(fields).map((k) => [k, (v as Row)[k]]));
  await withTransaction(async (session) => {
    if (addAttachmentIds?.length) await claimAttachments(addAttachmentIds, 'sustainability_volunteering', id, req.auth.user._id, session);
    await SusVolunteering.updateOne({ _id: v._id }, { ...(Object.keys(fields).length ? { $set: fields } : {}), ...(addAttachmentIds?.length ? { $addToSet: { attachmentIds: { $each: addAttachmentIds } } } : {}) }, { session });
    await logEvent(req, { recordType: 'volunteering', recordId: v._id, type: 'edited', fields: changed }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: VOL, resourceId: id, before, after: fields }, session);
  });
  return getVolunteering(req, id);
}

export async function setVolunteeringState(req: AuthedRequest, id: string, input: SusVolunteeringStateInput) {
  const v = await load(req, id);
  if (!(await perm(req, VOL, 'edit'))) throw forbidden();
  const from = v.state as SusVolunteeringState;
  if (!NEXT[from].includes(input.state)) throw badRequest(`لا تنتقل الفرصة من «${VL[from]}» إلى «${VL[input.state]}»`);
  if (input.state === 'cancelled' && !input.note?.trim()) throw badRequest('اكتب سبب الإلغاء', [{ path: 'note', message: 'السبب مطلوب' }]);
  // «العدد الفعلي للمشاركين» and «النتيجة الفعلية» close an opportunity: the reports of §12 rest on them.
  if (input.state === 'completed' && (typeof v.actualParticipants !== 'number' || !v.actualResult?.trim())) throw badRequest('سجّل العدد الفعلي للمشاركين والنتيجة الفعلية قبل إكمال الفرصة', [{ path: 'actualParticipants', message: 'مطلوب لإكمال الفرصة' }]);
  await withTransaction(async (session) => {
    const upd = await SusVolunteering.updateOne({ _id: v._id, state: from }, { $set: { state: input.state, ...(input.state === 'cancelled' ? { cancelReason: input.note?.trim() } : {}) } }, { session });
    if (upd.modifiedCount !== 1) throw badRequest('تغيّرت حالة الفرصة');
    await logEvent(req, { recordType: 'volunteering', recordId: v._id, type: 'state_changed', from: VL[from], to: VL[input.state], note: input.note?.trim() }, session);
    await recordAudit(actorFrom(req), { action: 'transition', resource: VOL, resourceId: id, before: { state: from }, after: { state: input.state } }, session);
  });
  return getVolunteering(req, id);
}
export async function deleteVolunteering(req: AuthedRequest, id: string) {
  const v = await load(req, id);
  if (!['planned', 'cancelled'].includes(v.state)) throw badRequest('لا تُحذف فرصة نُشرت أو نُفذت');
  await SusVolunteering.updateOne({ _id: v._id }, { $set: { deletedAt: new Date() } });
  await logEvent(req, { recordType: 'volunteering', recordId: v._id, type: 'deleted' });
  await recordAudit(actorFrom(req), { action: 'delete', resource: VOL, resourceId: id });
}
/** Rows for the «تقارير التطوع والمستفيدين» export and the annual report. */
export async function volunteeringRows(q: Partial<ListSusVolunteeringQuery>) {
  const rows = await SusVolunteering.find(narrow(q)).sort({ startDate: 1 }).limit(2000).lean();
  return cards(rows, await departmentNames(rows.flatMap((r) => r.departmentIds ?? []))).map((c, i) => ({ ...c, idea: rows[i].idea, expectedResult: rows[i].expectedResult ?? '', actualResult: rows[i].actualResult ?? '' }));
}
export const volunteeringSummary = async (year: number) => summaryOf(cards(await SusVolunteering.find(narrow({ year })).lean(), new Map()));
/** Opportunities on the calendar of whoever may open them [SUS §8]. */
export async function volunteeringBetween(req: AuthedRequest, from: Date, to: Date) {
  const vis = await visibility(req);
  if (!vis) return [];
  return SusVolunteering.find({ deletedAt: null, state: { $ne: 'cancelled' }, startDate: { $lte: riyadhDay(to) }, endDate: { $gte: riyadhDay(from) }, ...vis }).select('number nameAr startDate endDate state region').limit(200).lean();
}

// ------------------------------------------------------------------------------------------------
// «عدد المستفيدين من برامج التوعية» [SUS §3; Q16]
// ------------------------------------------------------------------------------------------------
/** The typed figure of the quarter (latest entry) plus the beneficiaries of the volunteering opportunities that ended in it. */
export async function awarenessBeneficiaries(period: string): Promise<{ actual: number | null; typed: number | null; fromVolunteering: number; source: string | null; typedAt: Date | null }> {
  const { from, to } = kpiPeriodMonths(period);
  const [latest, vol] = await Promise.all([
    SusKpiActual.findOne({ kpiCode: 'sus.awareness_beneficiaries', period }).sort({ at: -1 }).lean(),
    SusVolunteering.aggregate<{ _id: null; n: number }>([{ $match: { deletedAt: null, state: { $ne: 'cancelled' }, beneficiaries: { $gt: 0 }, endDate: { $gte: `${from}-01`, $lte: `${to}-31` } } }, { $group: { _id: null, n: { $sum: '$beneficiaries' } } }]),
  ]);
  const fromVolunteering = vol[0]?.n ?? 0;
  const typed = latest?.value ?? null;
  // `typedAt`: when the typed figure was entered — «آخر إدخال» on the card (DECISIONS §45 Q21).
  return { actual: typed === null && !fromVolunteering ? null : (typed ?? 0) + fromVolunteering, typed, fromVolunteering, source: latest?.source ?? null, typedAt: latest?.at ?? null };
}
export async function recordKpiActual(req: AuthedRequest, input: RecordSusKpiActualInput) {
  const last = await SusKpiActual.findOne({ kpiCode: input.kpiCode, period: input.period }).sort({ at: -1 }).lean();
  const [doc] = await SusKpiActual.create([{ ...input, previousValue: last?.value, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() }]);
  await recordAudit(actorFrom(req), { action: last ? 'update' : 'create', resource: 'sustainability.kpi', resourceId: String(doc._id), before: last ? { value: last.value } : undefined, after: input });
  return { _id: String(doc._id) };
}
export async function listKpiActuals(req: AuthedRequest, q: { kpiCode?: string }) {
  if (!(await perm(req, 'sustainability.kpi', 'view'))) throw forbidden();
  const rows = await SusKpiActual.find(q.kpiCode ? { kpiCode: q.kpiCode } : {}).sort({ period: -1, at: -1 }).limit(500).lean();
  const seen = new Set<string>();
  return {
    items: rows.map((r) => {
      const key = `${r.kpiCode}|${r.period}`;
      const current = !seen.has(key);
      seen.add(key);
      return { _id: String(r._id), kpiCode: r.kpiCode, period: r.period, value: r.value, previousValue: r.previousValue ?? null, source: r.source, note: r.note ?? '', byName: r.byName ?? '', at: r.at, current };
    }),
    can: { edit: await wide(req, 'sustainability.kpi', 'edit') },
  };
}

// ------------------------------------------------------------------------------------------------
// «الخطة التشغيلية والاستراتيجية» [SUS §5.5; Q15]
// ------------------------------------------------------------------------------------------------
export async function listPlans(req: AuthedRequest) {
  if (!(await perm(req, 'sustainability.plans', 'view'))) throw forbidden();
  const rows = await SusPlan.find().sort({ kind: 1, fromYear: -1, version: -1 }).limit(500).lean();
  const seen = new Set<string>();
  return {
    items: rows.map((p) => {
      const key = `${p.kind}|${p.fromYear}|${p.toYear}`;
      const current = !seen.has(key);
      seen.add(key);
      return { _id: String(p._id), kind: p.kind as SusPlanKind, kindAr: SUS_PLAN_KIND_AR[p.kind as SusPlanKind], title: p.title, fromYear: p.fromYear, toYear: p.toYear, version: p.version, fileAttachmentId: String(p.fileAttachmentId), notes: p.notes ?? '', byName: p.byName ?? '', at: p.at, current };
    }),
    can: { upload: await wide(req, 'sustainability.plans', 'edit') },
  };
}
/** A new upload for the same plan and period is its next version; earlier versions stay readable. */
export async function uploadPlan(req: AuthedRequest, input: UploadSusPlanInput) {
  if (input.kind === 'operating' && input.fromYear !== input.toYear) throw badRequest('الخطة التشغيلية لسنة واحدة', [{ path: 'toYear', message: 'اختر السنة نفسها' }]);
  const last = await SusPlan.findOne({ kind: input.kind, fromYear: input.fromYear, toYear: input.toYear }).sort({ version: -1 }).lean();
  const doc = await withTransaction(async (session) => {
    const id = new SusPlan()._id;
    await claimAttachments([input.fileAttachmentId], 'sustainability_plan', String(id), req.auth.user._id, session);
    const [p] = await SusPlan.create([{ _id: id, ...input, version: (last?.version ?? 0) + 1, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() }], { session });
    await recordAudit(actorFrom(req), { action: 'create', resource: 'sustainability.plans', resourceId: String(p._id), after: { kind: input.kind, fromYear: input.fromYear, toYear: input.toYear, version: p.version } }, session);
    return p;
  });
  return { _id: String(doc._id), version: doc.version };
}
export const canReadPlanFile = async (req: AuthedRequest) => !!(await perm(req, 'sustainability.plans', 'view'));

// ------------------------------------------------------------------------------------------------
// تقرير الاستدامة السنوي [SUS §2.1, §4]
// ------------------------------------------------------------------------------------------------
export async function annualReport(req: AuthedRequest, year: number) {
  if (!(await perm(req, 'sustainability.reports', 'view'))) throw forbidden();
  const from = new Date(`${year}-01-01T00:00:00+03:00`);
  const to = new Date(`${year + 1}-01-01T00:00:00+03:00`);
  const lastDay = `${year}-12-31`;
  const now = new Date();
  const endMonth = year === Number(riyadhDay(now).slice(0, 4)) ? riyadhDay(now).slice(0, 7) : `${year}-12`;
  const [impact, cards, initiatives, initiativesDone, destructionDone, activePartnerships, newPartnerships, signedAgreements, reviews, grants, certificates, volunteering, text] = await Promise.all([
    computeImpact(`${year}-01`, `${year}-12`),
    kpiCards(endMonth, now),
    SusInitiative.countDocuments({ deletedAt: null, createdAt: { $gte: from, $lt: to } }),
    SusInitiative.countDocuments({ deletedAt: null, state: 'done', closedAt: { $gte: from, $lt: to } }),
    SusDestruction.countDocuments({ deletedAt: null, state: 'done', closedAt: { $gte: from, $lt: to } }),
    SusPartnership.countDocuments({ deletedAt: null, activeFrom: { $lte: lastDay }, $or: [{ activeTo: null }, { activeTo: { $gt: lastDay } }] }),
    SusPartnership.countDocuments({ deletedAt: null, createdAt: { $gte: from, $lt: to } }),
    SusAgreement.countDocuments({ deletedAt: null, signedAt: { $gte: from, $lt: to } }),
    SusPartnershipReview.countDocuments({ at: { $gte: from, $lt: to } }),
    SusGrant.aggregate<{ _id: string; n: number; v: number }>([{ $match: { deletedAt: null, $or: [{ decidedOn: new RegExp(`^${year}`) }, { decidedOn: null, createdAt: { $gte: from, $lt: to } }] } }, { $group: { _id: '$state', n: { $sum: 1 }, v: { $sum: { $ifNull: ['$awardedHalalas', 0] } } } }]),
    SusCertificate.countDocuments({ issuedAt: { $gte: from, $lt: to } }),
    volunteeringSummary(year),
    SusAnnualReport.findOne({ year }).lean(),
  ]);
  const byMaterial = new Map<string, { materialName: string; kg: number }>();
  for (const m of impact.months) for (const r of m.materials) byMaterial.set(r.materialCode, { materialName: r.materialName, kg: (byMaterial.get(r.materialCode)?.kg ?? 0) + r.kg });
  const accepted = grants.find((g) => g._id === 'accepted');
  return {
    year,
    generatedAt: now,
    organizationNameAr: await getSetting('general.organizationNameAr'),
    sections: Object.fromEntries(SUS_ANNUAL_SECTIONS.map((s) => [s, text?.sections?.[s] ?? ''])) as Record<(typeof SUS_ANNUAL_SECTIONS)[number], string>,
    updatedByName: text?.updatedByName ?? null,
    updatedAt: text?.updatedAt ?? null,
    weights: { totalKg: impact.totalKg, byMaterial: [...byMaterial.values()].sort((a, b) => b.kg - a.kg), months: impact.months.map((m) => ({ period: m.period, totalKg: m.totalKg })) },
    impact: impact.totals,
    initiatives: { registered: initiatives, done: initiativesDone, destructionDone, certificates },
    partnerships: { active: activePartnerships, registered: newPartnerships, agreementsSigned: signedAgreements, reviews },
    grants: { applications: grants.reduce((s, g) => s + g.n, 0), accepted: accepted?.n ?? 0, awardedHalalas: accepted?.v ?? 0 },
    volunteering,
    // «عدد المستفيدين من برامج التوعية» over the four quarters of the year.
    awareness: await (async () => {
      const parts = await Promise.all([1, 2, 3, 4].map((q) => awarenessBeneficiaries(`${year}-Q${q}`)));
      return parts.every((p) => p.actual === null) ? null : parts.reduce((s, p) => s + (p.actual ?? 0), 0);
    })(),
    kpis: cards,
    can: { edit: await wide(req, 'sustainability.reports', 'export') },
    // POL-ADM-001 [DECISIONS §47 NUM2]: the year's issued copies (`RPT-ANN-…`), and whether the caller may issue it.
    ...(await issuedPanel(req, 'annual', String(year))),
  };
}
export async function saveAnnualReport(req: AuthedRequest, year: number, input: SaveSusAnnualReportInput) {
  await SusAnnualReport.updateOne({ year }, { $set: { sections: input.sections, updatedByUserId: req.auth.user._id, updatedByName: req.auth.user.displayNameAr } }, { upsert: true });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'sustainability.reports', resourceId: `annual:${year}`, after: { sections: Object.keys(input.sections) } });
  return annualReport(req, year);
}
/** The report as a printable page (the browser prints it to PDF until the PDF renderer exists — DECISIONS §1 item 11). */
export async function annualReportHtml(req: AuthedRequest, year: number): Promise<string> {
  const r = await annualReport(req, year);
  await recordAudit(actorFrom(req), { action: 'export', resource: 'sustainability.reports', resourceId: `annual:${year}`, meta: { format: 'html' } });
  return annualHtmlOf(r, { live: true, issuedCode: r.issued.current?.code ?? null });
}
export type AnnualHtmlData = Pick<Awaited<ReturnType<typeof annualReport>>, 'year' | 'organizationNameAr' | 'generatedAt' | 'sections' | 'weights' | 'impact' | 'initiatives' | 'partnerships' | 'grants' | 'volunteering' | 'awareness'>;
/**
 * The printable page from the report's data — the live report's (which says it has no official number), or an issued
 * copy's with its code and its state when it is no longer the live one [POL-ADM-001; DECISIONS §47 NUM2].
 */
export function annualHtmlOf(r: AnnualHtmlData, stamp: ReportStamp): string {
  const year = r.year;
  const n = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const head = isLive(stamp)
    ? `<p style="color:#555">${escapeHtml(liveNumberLine(stamp))}</p>`
    : `<p>رقم التقرير: <span dir="ltr">${escapeHtml(stamp.code)}</span> · تاريخ الإصدار: ${escapeHtml(riyadhDate(new Date(stamp.issuedAt)))}</p>${stamp.state === 'issued' ? '' : `<p style="color:#b91c1c">${escapeHtml([stamp.stateAr, stamp.note].filter(Boolean).join(' — '))}</p>`}`;
  const row = (label: string, value: string) => `<tr><td>${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`;
  const section = (title: string, body: string) => (body.trim() ? `<h3>${escapeHtml(title)}</h3><p style="white-space:pre-wrap">${escapeHtml(body)}</p>` : '');
  const html = `<div style="text-align:center"><h2>${escapeHtml(r.organizationNameAr)}</h2><h2>تقرير الاستدامة السنوي ${year}</h2><p>قسم التنمية المستدامة والشراكات · ${escapeHtml(riyadhDate(new Date(r.generatedAt)))}</p>${head}</div>
${section(SUS_ANNUAL_SECTION_AR.intro, r.sections.intro)}
<h3>الكميات المحولة عن المرادم</h3><table><thead><tr><th>نوع المادة</th><th>الكمية (طن)</th></tr></thead><tbody>${r.weights.byMaterial.map((m) => row(m.materialName, n(m.kg / 1000))).join('')}${row('الإجمالي', n(r.weights.totalKg / 1000))}</tbody></table><p style="color:#555">من المبادرات والجهات التي سجّلها القسم.</p>
<h3>الأثر البيئي</h3><table><thead><tr><th>المؤشر</th><th>القيمة</th></tr></thead><tbody>${r.impact.map((i) => row(i.nameAr, i.value === null ? 'لم يُعتمد معامل الأثر' : `${n(i.value)} ${i.unit}${i.missingMaterials.length ? ` (بلا معامل: ${i.missingMaterials.join('، ')})` : ''}`)).join('')}</tbody></table>
<h3>المبادرات</h3><table><tbody>${row('المبادرات المسجلة', n(r.initiatives.registered))}${row('المبادرات المنجزة', n(r.initiatives.done))}${row('طلبات الإتلاف المجاني المنفذة', n(r.initiatives.destructionDone))}${row('الشهادات الصادرة', n(r.initiatives.certificates))}</tbody></table>
<h3>الشراكات والمنح</h3><table><tbody>${row('الشراكات الفعالة في نهاية العام', n(r.partnerships.active))}${row('الشراكات المسجلة خلال العام', n(r.partnerships.registered))}${row('الاتفاقيات الموقعة', n(r.partnerships.agreementsSigned))}${row('تقييمات الشراكات', n(r.partnerships.reviews))}${row('طلبات المنح', n(r.grants.applications))}${row('قيمة المنح والدعم المستقطب (ريال، حسب خطابات المنح)', n(r.grants.awardedHalalas / 100))}</tbody></table>
<h3>التطوع والتوعية</h3><table><tbody>${row('عدد الفرص التطوعية', n(r.volunteering.opportunities))}${row('عدد المتطوعين', n(r.volunteering.registeredVolunteers))}${row('العدد الفعلي للمشاركين', n(r.volunteering.actualParticipants))}${row('نسبة تحقيق العدد المستهدف', r.volunteering.achievementBp === null ? '—' : `${n(r.volunteering.achievementBp / 100)}%`)}${row('عدد المستفيدين من الفرص التطوعية', r.volunteering.beneficiaries === null ? '—' : n(r.volunteering.beneficiaries))}${row('عدد المستفيدين من برامج التوعية', r.awareness === null ? '—' : n(r.awareness))}</tbody></table>
${section(SUS_ANNUAL_SECTION_AR.highlights, r.sections.highlights)}${section(SUS_ANNUAL_SECTION_AR.challenges, r.sections.challenges)}${section(SUS_ANNUAL_SECTION_AR.outlook, r.sections.outlook)}`;
  return htmlDocument(html, isLive(stamp) ? `تقرير الاستدامة السنوي ${year}` : `${stamp.code} — تقرير الاستدامة السنوي ${year}`);
}
