import { Types } from 'mongoose';
import {
  OPS_RECEIPT_SOURCES,
  OPS_RECEIPT_SOURCE_AR,
  SUS_RECEIPT_SOURCES,
  susWeightsFormTitle,
  type CorrectSusReceiptInput,
  type CreateSusReceiptInput,
  type ListSusReceiptsQuery,
  type OpsReceiptSource,
  type SusMaterialsInput,
  type SusWeightGroup,
  type SusWeightsSummaryQuery,
} from '@eayni/shared';
import { conflict, forbidden, notFound } from '../../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../../core/http/context';
import { recordAudit } from '../../../core/audit/service';
import { claimAttachments } from '../../../core/files/service';
import { publish } from '../../../core/outbox/service';
import { withTransaction } from '../../../db';
import { canReadSusWeights, entityNames, onReceipt, receivableSources, resolveSource } from '../../sustainability/weightsPort';
import { OID, opsReach, perm } from '../access';
import { listMaterials, materialNames, saveMaterials } from './materials';
import { WeightReceipt } from './model';
import { assertReceiptInput, insertReceipt, receiptCards } from './receipts';

/**
 * Weights, the form «أوزان الجمعيات والمبادرات <السنة>» and the daily report [SUS §10, §11; OPS §2.4, §5, §6;
 * DECISIONS §26 Q2, §28 Q8]. Moved from Sustainability in O2 with the same rules: the form is for logged-in Operations
 * staff (no public link); rows are append-only; only the Operations manager corrects one, by a new row with a reason.
 *
 * Two views of the one store: Sustainability reads its own sources (initiatives, destruction requests, entities) —
 * its figures are unchanged by the move; Operations reads every source.
 */
export type Scope = 'sustainability' | 'ops';
const SUS_SOURCES = [...SUS_RECEIPT_SOURCES] as string[];

/** Who reads weights: Sustainability and the executive by grant, the Operations desk and readers. */
export async function canReadWeights(req: AuthedRequest): Promise<boolean> {
  return (await canReadSusWeights(req)) || (await opsReach(req, 'ops.receipts')).reader;
}
async function assertRead(req: AuthedRequest) {
  if (!(await canReadWeights(req))) throw forbidden();
}
async function assertOps(req: AuthedRequest, manager = false) {
  const r = await opsReach(req);
  if (!(manager ? r.manager : r.desk)) throw forbidden(manager ? 'تصحيح الأوزان لمدير التشغيل' : 'نموذج الأوزان يعبئه موظف التشغيل');
}
/** The same check for the routes (Operations' and Sustainability's), run before the body is read — 403 before 400 (QA API-2). */
export const requireReceiptWriter = (req: AuthedRequest, manager = false): Promise<void> => assertOps(req, manager);

/** What the form offers: entities, and the initiatives / destruction requests Operations can still receive for. */
export async function receiptSources(req: AuthedRequest) {
  await assertOps(req);
  return { title: susWeightsFormTitle(new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 4)), ...(await receivableSources()) };
}

export async function createReceipt(req: AuthedRequest, input: CreateSusReceiptInput) {
  await assertOps(req);
  await assertReceiptInput(input);
  const source = await resolveSource(input);
  const doc = await withTransaction(async (session) => {
    const row = await insertReceipt(req, source, input, 'form', session);
    const ownerType = source.type === 'entity' ? 'sustainability_receipt' : `sustainability_${source.type}`;
    if (input.photoAttachmentIds.length) await claimAttachments(input.photoAttachmentIds, ownerType, String(source.type === 'entity' ? row._id : source.id), req.auth.user._id, session);
    await onReceipt(req, source, { addKg: row.totalKg, photoIds: input.photoAttachmentIds, note: `${row.number} — ${row.totalKg} كجم` }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'sustainability.receipts', resourceId: String(row._id), after: { number: row.number, sourceType: source.type, totalKg: row.totalKg, receivedOn: row.receivedOn } }, session);
    await publish({ type: 'sustainability.receipt.recorded', aggregateType: 'sustainability_receipt', aggregateId: String(row._id), actorUserId: String(req.auth.user._id), payload: { id: String(row._id), number: row.number, sourceType: source.type, sourceId: source.id ? String(source.id) : null, entityId: source.entityId ? String(source.entityId) : null, receivedOn: row.receivedOn, totalKg: row.totalKg, lines: input.lines } }, session);
    return row;
  });
  return getReceipt(req, String(doc._id));
}

/** A correction never edits the row: a new one replaces it, with the reason [golden rule 3]. */
export async function correctReceipt(req: AuthedRequest, id: string, input: CorrectSusReceiptInput) {
  await assertOps(req, true);
  const old = OID.test(id) ? await WeightReceipt.findById(id).lean() : null;
  if (!old) throw notFound();
  if (old.supersededById) throw conflict('صُحّح هذا السجل من قبل؛ صحّح السجل الأحدث');
  const full = { receivedAt: input.receivedAt, lines: input.lines, photoAttachmentIds: (old.photoAttachmentIds ?? []).map(String), notes: input.notes };
  await assertReceiptInput(full);
  const doc = await withTransaction(async (session) => {
    const row = await insertReceipt(
      req,
      { type: old.sourceType, id: old.sourceId ?? undefined, number: old.sourceNumber ?? undefined, label: old.sourceLabel ?? undefined, entityId: old.entityId ?? undefined, customerId: old.customerId ?? undefined, region: old.region ?? undefined },
      full,
      old.origin === 'ops_module' ? 'ops_module' : 'form',
      session,
      { supersedesId: old._id, reason: input.reason },
      old.visitId ?? undefined,
    );
    const marked = await WeightReceipt.updateOne({ _id: old._id, supersededById: null }, { $set: { supersededById: row._id } }, { session });
    if (marked.modifiedCount !== 1) throw conflict('صُحّح هذا السجل للتو');
    await onReceipt(req, { type: old.sourceType, id: old.sourceId }, { addKg: row.totalKg - old.totalKg, note: `${old.number} ← ${row.number}: ${old.totalKg} ← ${row.totalKg} كجم — ${input.reason}`, corrected: true }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'sustainability.receipts', resourceId: String(row._id), before: { number: old.number, totalKg: old.totalKg, lines: old.lines }, after: { number: row.number, totalKg: row.totalKg, lines: input.lines, reason: input.reason } }, session);
    await publish({ type: 'sustainability.receipt.corrected', aggregateType: 'sustainability_receipt', aggregateId: String(row._id), actorUserId: String(req.auth.user._id), payload: { id: String(row._id), number: row.number, supersedes: old.number, totalKg: row.totalKg } }, session);
    return row;
  });
  return getReceipt(req, String(doc._id));
}

/** The filters of the store: Sustainability's, with every source of Operations and the customer file. */
export type ReceiptQuery = Omit<Partial<ListSusReceiptsQuery>, 'sourceType'> & { sourceType?: string; customerId?: string };
export function receiptFilter(q: ReceiptQuery, scope: Scope = 'sustainability'): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  if (!q.includeCorrected) f.supersededById = null;
  if (q.from || q.to) f.receivedOn = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
  if (q.entityId) f.entityId = q.entityId;
  if (q.customerId) f.customerId = q.customerId;
  if (q.region) f.region = q.region;
  if (q.materialCode) f['lines.materialCode'] = q.materialCode;
  if (q.sourceType) f.sourceType = q.sourceType;
  // Sustainability's figures count its own sources only — unchanged by the move (DECISIONS §26 Q18).
  else if (scope === 'sustainability') f.sourceType = { $in: SUS_SOURCES };
  if (q.sourceId) f.sourceId = q.sourceId;
  return f;
}
async function withEntities<T extends { entityId: string }>(rows: T[]) {
  const names = await entityNames(rows.filter((r) => r.entityId).map((r) => r.entityId));
  return rows.map((r) => ({ ...r, entityName: r.entityId ? (names.get(r.entityId) ?? '') : '' }));
}
/** Totals per material of a set of rows; with a material filter only that material's lines count. */
function materialTotals(rows: { lines: { materialCode: string; weightKg: number }[] }[], names: Map<string, string>, only?: string) {
  const by = new Map<string, number>();
  for (const r of rows) for (const l of r.lines) if (!only || l.materialCode === only) by.set(l.materialCode, (by.get(l.materialCode) ?? 0) + l.weightKg);
  return [...by.entries()].map(([materialCode, kg]) => ({ materialCode, materialName: names.get(materialCode) ?? materialCode, kg })).sort((a, b) => b.kg - a.kg);
}

const kgRows = (by: Map<string, number>, names: Map<string, string>) =>
  [...by.entries()].map(([materialCode, kg]) => ({ materialCode, materialName: names.get(materialCode) ?? materialCode, kg })).sort((a, b) => b.kg - a.kg);
const sourceAr = (code: string) => OPS_RECEIPT_SOURCE_AR[code as OpsReceiptSource] ?? code;

/**
 * The totals of a filter, read from the store itself and not from the rows a page or a file happens to hold
 * [OPS §5, §6; SUS §10; DECISIONS §44 N6, findings 1–3]: the receipts nobody corrected, their kilograms for each
 * material, and the same for each source. With a material chosen, only that material's kilograms are counted.
 */
export async function receiptTotals(q: ReceiptQuery, scope: Scope = 'sustainability') {
  const match = receiptFilter({ ...q, includeCorrected: false }, scope);
  // An aggregation does not cast as `find` does: the ids of the filter are made ObjectIds here.
  for (const k of ['entityId', 'customerId', 'sourceId']) if (typeof match[k] === 'string') match[k] = new Types.ObjectId(match[k] as string);
  const [kg, counts, names] = await Promise.all([
    WeightReceipt.aggregate<{ _id: { s: string; m: string }; kg: number }>([
      { $match: match },
      { $unwind: '$lines' },
      ...(q.materialCode ? [{ $match: { 'lines.materialCode': q.materialCode } }] : []),
      { $group: { _id: { s: '$sourceType', m: '$lines.materialCode' }, kg: { $sum: '$lines.weightKg' } } },
    ]),
    WeightReceipt.aggregate<{ _id: string; n: number }>([{ $match: match }, { $group: { _id: '$sourceType', n: { $sum: 1 } } }]),
    materialNames(),
  ]);
  const all = new Map<string, number>();
  const perSource = new Map<string, Map<string, number>>();
  for (const r of kg) {
    all.set(r._id.m, (all.get(r._id.m) ?? 0) + r.kg);
    const m = perSource.get(r._id.s) ?? new Map<string, number>();
    m.set(r._id.m, r.kg);
    perSource.set(r._id.s, m);
  }
  const order = OPS_RECEIPT_SOURCES as readonly string[];
  const bySource = counts
    .map((c) => {
      const byMaterial = kgRows(perSource.get(c._id) ?? new Map(), names);
      return { sourceType: c._id, labelAr: sourceAr(c._id), receipts: c.n, kg: byMaterial.reduce((s, m) => s + m.kg, 0), byMaterial };
    })
    .sort((a, b) => order.indexOf(a.sourceType) - order.indexOf(b.sourceType));
  const byMaterial = kgRows(all, names);
  return { receipts: counts.reduce((s, c) => s + c.n, 0), totalKg: byMaterial.reduce((s, m) => s + m.kg, 0), byMaterial, bySource };
}
/** What a row adds to the totals of its filter: the whole receipt, or the chosen material's kilograms. */
export const countedKg = (r: { lines: { materialCode: string; weightKg: number }[]; totalKg: number }, materialCode?: string) =>
  materialCode ? r.lines.reduce((s, l) => s + (l.materialCode === materialCode ? l.weightKg : 0), 0) : r.totalKg;

/** The page shows this many rows; its totals cover the whole filter, and the export carries the rest. */
const LIST_ROWS = 1000;

/**
 * «تقرير يومي من قسم التشغيل يوضح عمليات الاستلام والأوزان» [SUS §10; OPS §5]: the rows of a day or a range, with totals.
 * The totals and the count are of the whole filter and of live receipts only (DECISIONS §44 N6): a long period is not
 * cut at the rows shown, and a corrected row that is shown on request is counted apart, never in a total.
 */
export async function listReceipts(req: AuthedRequest, q: ListSusReceiptsQuery & { customerId?: string }, scope: Scope = 'sustainability') {
  await assertRead(req);
  if (q.sourceType && !(OPS_RECEIPT_SOURCES as readonly string[]).includes(q.sourceType)) throw notFound();
  const filter = receiptFilter(q, scope);
  const [found, totals, corrected, r, mayExport, mayRun] = await Promise.all([
    WeightReceipt.find(filter).sort({ receivedOn: -1, at: -1 }).limit(LIST_ROWS + 1).lean(),
    receiptTotals(q, scope),
    q.includeCorrected ? WeightReceipt.countDocuments({ ...filter, supersededById: { $ne: null } }) : 0,
    opsReach(req),
    perm(req, 'ops.reports', 'export'),
    perm(req, 'exports', 'create'),
  ]);
  const rows = found.slice(0, LIST_ROWS);
  const items = (await withEntities(await receiptCards(rows))).map((c) => ({ ...c, countedKg: countedKg(c, q.materialCode) }));
  // Sustainability's own route answers as before the move (DECISIONS §26 Q18, §28 Q8): its count is of the rows it
  // returns and it carries no export flag. No screen reads it since O2; the page is Operations' `/ops/weights`.
  const ops = scope === 'ops';
  return {
    items,
    total: ops ? totals.receipts : items.length,
    totalKg: totals.totalKg,
    byMaterial: totals.byMaterial,
    bySource: totals.bySource,
    corrected,
    truncated: found.length > LIST_ROWS,
    can: ops ? { add: r.desk, correct: r.manager, export: !!mayExport && !!mayRun } : { add: r.desk, correct: r.manager },
  };
}
export async function getReceipt(req: AuthedRequest, id: string) {
  await assertRead(req);
  const r = OID.test(id) ? await WeightReceipt.findById(id).lean() : null;
  if (!r) throw notFound();
  const [card] = await withEntities(await receiptCards([r]));
  return card;
}
/** Photos of a receipt that belongs to an entity only (no request): whoever reads weights. */
export const canReadReceiptFiles = (req: AuthedRequest) => canReadWeights(req);

/** «تجميع تلقائي للأوزان … تصنيف حسب نوع المادة والجهة والمبادرة والمنطقة … يومي وشهري وسنوي» [SUS §11; OPS §5]. */
export async function summarize(q: Partial<SusWeightsSummaryQuery> & { groupBy: SusWeightGroup }, scope: Scope = 'sustainability') {
  const rows = await WeightReceipt.find(receiptFilter({ ...q, includeCorrected: false }, scope)).select('receivedOn period sourceType sourceId sourceNumber sourceLabel entityId region lines totalKg').limit(20_000).lean();
  const names = await materialNames();
  const entities = q.groupBy === 'entity' ? await entityNames(rows.filter((r) => r.entityId).map((r) => r.entityId)) : new Map<string, string>();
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
            ? [String(r.entityId ?? ''), r.entityId ? (entities.get(String(r.entityId)) ?? '') : (r.sourceLabel ?? '')]
            : q.groupBy === 'initiative'
              ? r.sourceType === 'initiative'
                ? [String(r.sourceId), `${r.sourceNumber} — ${r.sourceLabel ?? ''}`]
                : [`_${r.sourceType}`, r.sourceType === 'destruction' ? 'طلبات الإتلاف المجاني' : r.sourceType === 'entity' ? 'استلام مباشر من الجهات' : r.sourceType === 'sales_request' ? 'طلبات المبيعات' : 'طلبات خدمة العملاء']
              : q.groupBy === 'region'
                ? [r.region ?? '', r.region ?? '']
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
export async function weightsSummary(req: AuthedRequest, q: SusWeightsSummaryQuery, scope: Scope = 'sustainability') {
  await assertRead(req);
  return summarize(q, scope);
}

/** Kilograms per month and material over whole months (`YYYY-MM`), live rows only — the base of impact and KPIs. */
export async function monthlyMaterialKg(fromPeriod: string, toPeriod: string, scope: Scope = 'sustainability'): Promise<Map<string, Map<string, number>>> {
  const rows = await WeightReceipt.aggregate<{ _id: { period: string; material: string }; kg: number }>([
    { $match: { supersededById: null, period: { $gte: fromPeriod, $lte: toPeriod }, ...(scope === 'sustainability' ? { sourceType: { $in: SUS_SOURCES } } : {}) } },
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

// ---- The materials list (Q8): the Operations manager edits it too -------------------------------------
export async function opsMaterials(req: AuthedRequest) {
  const r = await opsReach(req);
  if (!r.reader && !r.field) throw forbidden();
  return { items: await listMaterials(), canEdit: r.manager };
}
export async function saveOpsMaterials(req: AuthedRequest, input: SusMaterialsInput) {
  if (!(await opsReach(req)).manager) throw forbidden('قائمة المواد لمدير التشغيل ومدير التنمية المستدامة');
  return saveMaterials(req, input, 'ops.lists');
}
