import {
  SUS_RECEIPT_SOURCE_AR,
  susWeightsFormTitle,
  type CorrectSusReceiptInput,
  type CreateSusReceiptInput,
  type ListSusReceiptsQuery,
  type SusWeightGroup,
  type SusWeightsSummaryQuery,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { publish } from '../../core/outbox/service';
import { withTransaction } from '../../db';
import { OID, perm, riyadhDay, stageRelations } from './access';
import { SusDestruction, SusEntity, SusInitiative, SusReceipt } from './model';
import { assertReceiptInput, insertReceipt, receiptCards } from './receipts.service';
import { entityNames, logEvent, materialNames } from './service';

/**
 * Weights and the daily report [SUS §10, §11]. The form «أوزان الجمعيات والمبادرات <السنة>» is filled by Operations
 * staff after login (DECISIONS §26 Q2 — no public link). A row links to an initiative, a destruction request or an
 * entity; Sustainability reads it at once, without re-entry. Rows are append-only: the Operations manager corrects one
 * by a new row with a reason.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const requestModel = (type: 'initiative' | 'destruction'): any => (type === 'initiative' ? SusInitiative : SusDestruction);

/** Who reads weights: Sustainability and the executive by grant, Operations by department. */
export async function canReadWeights(req: AuthedRequest): Promise<boolean> {
  return !!(await perm(req, 'sustainability.receipts', 'view')) || (await stageRelations(req)).includes('ops_staff');
}
async function assertRead(req: AuthedRequest) {
  if (!(await canReadWeights(req))) throw forbidden();
}
async function assertOps(req: AuthedRequest, manager = false) {
  const rel = await stageRelations(req);
  if (!rel.includes(manager ? 'ops_manager' : 'ops_staff')) throw forbidden(manager ? 'تصحيح الأوزان لمدير التشغيل' : 'نموذج الأوزان يعبئه موظف التشغيل');
}

/**
 * Records Operations can receive for: an appointment is set or execution has started, or the record is finished and gets
 * an extra receipt (a second pickup — DECISIONS §26 SU2). Not offered and not accepted: requests still new or under
 * review, postponed, rejected or cancelled (owner walk 2026-12-01).
 */
export const RECEIVABLE_STATES = ['ops_scheduled', 'ops_in_progress', 'done'] as const;

/** What the form offers: entities, and the initiatives / destruction requests Operations can still receive for. */
export async function receiptSources(req: AuthedRequest) {
  await assertOps(req);
  const [entities, initiatives, destruction] = await Promise.all([
    SusEntity.find({ deletedAt: null }).select('region partyId').lean(),
    SusInitiative.find({ deletedAt: null, state: { $in: RECEIVABLE_STATES } }).sort({ createdAt: -1 }).limit(300).select('number nameAr entityId region materialCodes state').lean(),
    SusDestruction.find({ deletedAt: null, state: { $in: RECEIVABLE_STATES } }).sort({ createdAt: -1 }).limit(300).select('number entityId region materialCodes state').lean(),
  ]);
  const names = await entityNames([...entities.map((e) => e._id), ...initiatives.map((i) => i.entityId), ...destruction.map((d) => d.entityId)]);
  return {
    title: susWeightsFormTitle(riyadhDay(new Date()).slice(0, 4)),
    entities: entities.map((e) => ({ _id: String(e._id), nameAr: names.get(String(e._id)) ?? '', region: e.region })).sort((a, b) => a.nameAr.localeCompare(b.nameAr, 'ar')),
    initiatives: initiatives.map((i) => ({ _id: String(i._id), number: i.number, label: `${i.number} — ${i.nameAr}`, entityName: names.get(String(i.entityId)) ?? '', region: i.region, materialCodes: i.materialCodes, open: i.state !== 'done' })),
    destruction: destruction.map((d) => ({ _id: String(d._id), number: d.number, label: `${d.number} — ${names.get(String(d.entityId)) ?? ''}`, entityName: names.get(String(d.entityId)) ?? '', region: d.region, materialCodes: d.materialCodes, open: d.state !== 'done' })),
  };
}

export async function createReceipt(req: AuthedRequest, input: CreateSusReceiptInput) {
  await assertOps(req);
  await assertReceiptInput(input);
  let source: Parameters<typeof insertReceipt>[1];
  if (input.sourceType === 'entity') {
    const e = OID.test(input.entityId ?? '') ? await SusEntity.findOne({ _id: input.entityId, deletedAt: null }).lean() : null;
    if (!e) throw badRequest('الجهة غير موجودة', [{ path: 'entityId', message: 'اختر جهة مسجلة' }]);
    source = { type: 'entity', entityId: e._id, region: e.region, label: (await entityNames([e._id])).get(String(e._id)) };
  } else {
    const r = await requestModel(input.sourceType).findOne({ _id: input.sourceId, deletedAt: null }).lean();
    if (!r) throw badRequest('السجل غير موجود', [{ path: 'sourceId', message: 'اختر مبادرة أو طلباً قائماً' }]);
    // The API enforces what the picker shows (golden rule 1).
    if (!(RECEIVABLE_STATES as readonly string[]).includes(r.state)) throw badRequest('لا تُسجل أوزان على طلب لم يُحدد موعده أو رُفض أو أُلغي', [{ path: 'sourceId', message: 'اختر طلباً مجدولاً أو قيد التنفيذ أو منجزاً' }]);
    source = { type: input.sourceType, id: r._id, number: r.number, label: r.nameAr ?? (await entityNames([r.entityId])).get(String(r.entityId)), entityId: r.entityId, region: r.region };
  }
  const doc = await withTransaction(async (session) => {
    const row = await insertReceipt(req, source, input, 'form', session);
    const ownerType = source.type === 'entity' ? 'sustainability_receipt' : `sustainability_${source.type}`;
    if (input.photoAttachmentIds.length) await claimAttachments(input.photoAttachmentIds, ownerType, String(source.type === 'entity' ? row._id : source.id), req.auth.user._id, session);
    if (source.type !== 'entity') {
      await requestModel(source.type).updateOne({ _id: source.id }, { $inc: { receivedKg: row.totalKg }, $addToSet: { 'ops.photoAttachmentIds': { $each: input.photoAttachmentIds } } }, { session });
      await logEvent(req, { recordType: source.type, recordId: source.id, type: 'receipt_added', note: `${row.number} — ${row.totalKg} كجم` }, session);
    }
    await recordAudit(actorFrom(req), { action: 'create', resource: 'sustainability.receipts', resourceId: String(row._id), after: { number: row.number, sourceType: source.type, totalKg: row.totalKg, receivedOn: row.receivedOn } }, session);
    await publish({ type: 'sustainability.receipt.recorded', aggregateType: 'sustainability_receipt', aggregateId: String(row._id), actorUserId: String(req.auth.user._id), payload: { id: String(row._id), number: row.number, sourceType: source.type, sourceId: source.id ? String(source.id) : null, entityId: String(source.entityId), receivedOn: row.receivedOn, totalKg: row.totalKg, lines: input.lines } }, session);
    return row;
  });
  return getReceipt(req, String(doc._id));
}

/** A correction never edits the row: a new one replaces it, with the reason [golden rule 3]. */
export async function correctReceipt(req: AuthedRequest, id: string, input: CorrectSusReceiptInput) {
  await assertOps(req, true);
  const old = OID.test(id) ? await SusReceipt.findById(id).lean() : null;
  if (!old) throw notFound();
  if (old.supersededById) throw conflict('صُحّح هذا السجل من قبل؛ صحّح السجل الأحدث');
  const full = { receivedAt: input.receivedAt, lines: input.lines, photoAttachmentIds: (old.photoAttachmentIds ?? []).map(String), notes: input.notes };
  await assertReceiptInput(full);
  const doc = await withTransaction(async (session) => {
    const row = await insertReceipt(
      req,
      { type: old.sourceType, id: old.sourceId ?? undefined, number: old.sourceNumber ?? undefined, label: old.sourceLabel ?? undefined, entityId: old.entityId, region: old.region },
      full,
      'form',
      session,
      { supersedesId: old._id, reason: input.reason },
    );
    const marked = await SusReceipt.updateOne({ _id: old._id, supersededById: null }, { $set: { supersededById: row._id } }, { session });
    if (marked.modifiedCount !== 1) throw conflict('صُحّح هذا السجل للتو');
    if (old.sourceType !== 'entity' && old.sourceId) {
      await requestModel(old.sourceType).updateOne({ _id: old.sourceId }, { $inc: { receivedKg: row.totalKg - old.totalKg } }, { session });
      await logEvent(req, { recordType: old.sourceType, recordId: old.sourceId, type: 'receipt_corrected', note: `${old.number} ← ${row.number}: ${old.totalKg} ← ${row.totalKg} كجم — ${input.reason}` }, session);
    }
    await recordAudit(actorFrom(req), { action: 'update', resource: 'sustainability.receipts', resourceId: String(row._id), before: { number: old.number, totalKg: old.totalKg, lines: old.lines }, after: { number: row.number, totalKg: row.totalKg, lines: input.lines, reason: input.reason } }, session);
    await publish({ type: 'sustainability.receipt.corrected', aggregateType: 'sustainability_receipt', aggregateId: String(row._id), actorUserId: String(req.auth.user._id), payload: { id: String(row._id), number: row.number, supersedes: old.number, totalKg: row.totalKg } }, session);
    return row;
  });
  return getReceipt(req, String(doc._id));
}

export function receiptFilter(q: Partial<ListSusReceiptsQuery>): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  if (!q.includeCorrected) f.supersededById = null;
  if (q.from || q.to) f.receivedOn = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
  if (q.entityId) f.entityId = q.entityId;
  if (q.region) f.region = q.region;
  if (q.materialCode) f['lines.materialCode'] = q.materialCode;
  if (q.sourceType) f.sourceType = q.sourceType;
  if (q.sourceId) f.sourceId = q.sourceId;
  return f;
}
async function withEntities<T extends { entityId: string }>(rows: T[]) {
  const names = await entityNames(rows.map((r) => r.entityId));
  return rows.map((r) => ({ ...r, entityName: names.get(r.entityId) ?? '' }));
}
/** Totals per material of a set of rows; with a material filter only that material's lines count. */
function materialTotals(rows: { lines: { materialCode: string; weightKg: number }[] }[], names: Map<string, string>, only?: string) {
  const by = new Map<string, number>();
  for (const r of rows) for (const l of r.lines) if (!only || l.materialCode === only) by.set(l.materialCode, (by.get(l.materialCode) ?? 0) + l.weightKg);
  return [...by.entries()].map(([materialCode, kg]) => ({ materialCode, materialName: names.get(materialCode) ?? materialCode, kg })).sort((a, b) => b.kg - a.kg);
}

/** «تقرير يومي من قسم التشغيل يوضح عمليات الاستلام والأوزان» [SUS §10]: the rows of a day or a range, with totals. */
export async function listReceipts(req: AuthedRequest, q: ListSusReceiptsQuery) {
  await assertRead(req);
  const rows = await SusReceipt.find(receiptFilter(q)).sort({ receivedOn: -1, at: -1 }).limit(1000).lean();
  const items = await withEntities(await receiptCards(rows));
  const names = await materialNames();
  const live = rows.filter((r) => !r.supersededById);
  const byMaterial = materialTotals(live, names, q.materialCode);
  const rel = await stageRelations(req);
  return { items, total: items.length, totalKg: byMaterial.reduce((s, m) => s + m.kg, 0), byMaterial, can: { add: rel.includes('ops_staff'), correct: rel.includes('ops_manager') } };
}
export async function getReceipt(req: AuthedRequest, id: string) {
  await assertRead(req);
  const r = OID.test(id) ? await SusReceipt.findById(id).lean() : null;
  if (!r) throw notFound();
  const [card] = await withEntities(await receiptCards([r]));
  return card;
}
/** Photos of a receipt that belongs to an entity only (no request): whoever reads weights. */
export const canReadReceiptFiles = (req: AuthedRequest) => canReadWeights(req);

/** «تجميع تلقائي للأوزان … تصنيف حسب نوع المادة والجهة والمبادرة والمنطقة … يومي وشهري وسنوي» [SUS §11]. */
export async function summarize(q: Partial<SusWeightsSummaryQuery> & { groupBy: SusWeightGroup }) {
  const rows = await SusReceipt.find(receiptFilter({ ...q, includeCorrected: false })).select('receivedOn period sourceType sourceId sourceNumber sourceLabel entityId region lines totalKg').limit(20_000).lean();
  const names = await materialNames();
  const entities = q.groupBy === 'entity' ? await entityNames(rows.map((r) => r.entityId)) : new Map<string, string>();
  const groups = new Map<string, { key: string; label: string; kg: number; receipts: number; lines: Map<string, number> }>();
  const add = (key: string, label: string, code: string, kg: number, receiptId: string, seen: Set<string>) => {
    const g = groups.get(key) ?? { key, label, kg: 0, receipts: 0, lines: new Map<string, number>() };
    g.kg += kg;
    g.lines.set(code, (g.lines.get(code) ?? 0) + kg);
    if (!seen.has(`${key}|${receiptId}`)) {
      seen.add(`${key}|${receiptId}`);
      g.receipts += 1;
    }
    groups.set(key, g);
  };
  const seen = new Set<string>();
  for (const r of rows) {
    for (const l of r.lines) {
      if (q.materialCode && l.materialCode !== q.materialCode) continue;
      const [key, label] =
        q.groupBy === 'material'
          ? [l.materialCode, names.get(l.materialCode) ?? l.materialCode]
          : q.groupBy === 'entity'
            ? [String(r.entityId), entities.get(String(r.entityId)) ?? '']
            : q.groupBy === 'initiative'
              ? r.sourceType === 'initiative'
                ? [String(r.sourceId), `${r.sourceNumber} — ${r.sourceLabel ?? ''}`]
                : [`_${r.sourceType}`, r.sourceType === 'destruction' ? 'طلبات الإتلاف المجاني' : 'استلام مباشر من الجهات']
              : q.groupBy === 'region'
                ? [r.region, r.region]
                : q.groupBy === 'day'
                  ? [r.receivedOn, r.receivedOn]
                  : q.groupBy === 'month'
                    ? [r.period, r.period]
                    : [r.receivedOn.slice(0, 4), r.receivedOn.slice(0, 4)];
      add(key, label, l.materialCode, l.weightKg, String(r._id), seen);
    }
  }
  const time = ['day', 'month', 'year'].includes(q.groupBy);
  const items = [...groups.values()]
    .map((g) => ({ key: g.key, label: g.label, kg: g.kg, receipts: g.receipts, byMaterial: [...g.lines.entries()].map(([materialCode, kg]) => ({ materialCode, materialName: names.get(materialCode) ?? materialCode, kg })).sort((a, b) => b.kg - a.kg) }))
    .sort((a, b) => (time ? a.key.localeCompare(b.key) : b.kg - a.kg));
  return { groupBy: q.groupBy, items, totalKg: items.reduce((s, i) => s + i.kg, 0), byMaterial: materialTotals(rows, names, q.materialCode), receipts: rows.length };
}
export async function weightsSummary(req: AuthedRequest, q: SusWeightsSummaryQuery) {
  await assertRead(req);
  return summarize(q);
}

/** Kilograms per month and material over whole months (`YYYY-MM`), live rows only — the base of impact and KPIs. */
export async function monthlyMaterialKg(fromPeriod: string, toPeriod: string): Promise<Map<string, Map<string, number>>> {
  const rows = await SusReceipt.aggregate<{ _id: { period: string; material: string }; kg: number }>([
    { $match: { supersededById: null, period: { $gte: fromPeriod, $lte: toPeriod } } },
    { $unwind: '$lines' },
    { $group: { _id: { period: '$period', material: '$lines.materialCode' }, kg: { $sum: '$lines.weightKg' } } },
  ]);
  const out = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const m = out.get(r._id.period) ?? new Map<string, number>();
    m.set(r._id.material, r.kg);
    out.set(r._id.period, m);
  }
  return out;
}
export const sourceLabelAr = (t: keyof typeof SUS_RECEIPT_SOURCE_AR) => SUS_RECEIPT_SOURCE_AR[t];
