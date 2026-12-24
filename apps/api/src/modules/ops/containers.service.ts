import { randomBytes } from 'node:crypto';
import ExcelJS from 'exceljs';
import QRCode from 'qrcode';
import { Types, type ClientSession } from 'mongoose';
import {
  OPS_CONTAINER_STATUSES,
  OPS_CONTAINER_STATUS_AR,
  OPS_MOVEMENT_AR,
  arabicSearchRegex,
  type CreateOpsContainerInput,
  type ListOpsContainersQuery,
  type OpsContainerMoveInput,
  type OpsContainerStatus,
  type OpsMovementKind,
  type OpsSupplierReceiptInput,
  type UpdateOpsContainerInput,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { actorFrom } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { Counter } from '../../core/numbering/model';
import { Branch, Site } from '../../core/org/model';
import { env } from '../../config';
import { withTransaction, type Id } from '../../db';
import { OID, opsReach } from './access';
import { OpsContainer, OpsContainerMovement, OpsJob, OpsTeam, OpsVisit } from './model';
import { opsDeskUserIds } from './people';
import { afterRegistryReceipt, openRegistryOrders, recordRegistryReceipt, registryLine } from '../procurement/orders.service';

/**
 * Containers [OPS §2.3 أولاً، ثانياً، خامساً; DECISIONS §28 Q3, Q9]: the registry, QR codes, append-only movements, the
 * starting stock (Excel import), receipts from suppliers, and deliveries and recoveries on visits. A container's status,
 * place and holder change only through a movement, in the same transaction.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;

/** `CON-#####` without a year — a container lives for years (Q3). */
async function nextContainerNumber(session?: ClientSession): Promise<string> {
  const doc = await Counter.findOneAndUpdate({ key: 'CON' }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after', session: session ?? null }).lean();
  return `CON-${String(doc!.seq).padStart(5, '0')}`;
}
const token = () => randomBytes(12).toString('base64url');
export const qrUrl = (qrToken: string) => `${env().APP_URL}/ops/c/${qrToken}`;

async function containerTypes(): Promise<string[]> {
  return (await getSetting('ops.containerTypes')) as string[];
}
async function assertType(label: string) {
  if (!(await containerTypes()).includes(label)) throw badRequest('نوع الحاوية ليس من القائمة', [{ path: 'typeLabel', message: 'اختر من أنواع الحاويات' }]);
}
/** A place from a site of the org chart (its branch's region and city, its coordinates) or typed. */
export async function resolvePlace(p: { siteId?: string; region?: string; city?: string; address?: string; lat?: number; lng?: number }) {
  if (p.siteId) {
    const site = OID.test(p.siteId) ? await Site.findOne({ _id: p.siteId, deletedAt: null }).lean() : null;
    if (!site) throw badRequest('الموقع غير موجود', [{ path: 'siteId', message: 'اختر موقعاً من مواقع التشغيل' }]);
    const branch = await Branch.findById(site.branchId).select('region city nameAr').lean();
    const [lng, lat] = site.location?.coordinates ?? [];
    return { kind: 'site', siteId: site._id, region: p.region ?? branch?.region ?? '', city: p.city ?? branch?.city ?? '', address: p.address ?? `${branch?.nameAr ?? ''} — ${site.nameAr}`, lat: p.lat ?? lat, lng: p.lng ?? lng };
  }
  if (p.region && !((await getSetting('sustainability.regions')) as string[]).includes(p.region)) throw badRequest('المنطقة ليست من القائمة', [{ path: 'region', message: 'اختر من المناطق الإدارية' }]);
  return { kind: 'site', region: p.region ?? '', city: p.city ?? '', address: p.address ?? '', lat: p.lat, lng: p.lng };
}

// ------------------------------------------------------------------------------------------------
// Cards, lists, one container
// ------------------------------------------------------------------------------------------------
export async function containerCards(rows: Row[]) {
  const now = Date.now();
  return rows.map((c) => ({
    _id: String(c._id),
    number: c.number as string,
    typeLabel: c.typeLabel as string,
    size: (c.size ?? '') as string,
    capacity: c.capacity?.value != null ? { value: c.capacity.value as number, unit: c.capacity.unit as string } : null,
    status: c.status as OpsContainerStatus,
    statusAr: OPS_CONTAINER_STATUS_AR[c.status as OpsContainerStatus],
    location: { region: (c.location?.region ?? '') as string, city: (c.location?.city ?? '') as string, address: (c.location?.address ?? '') as string, lat: (c.location?.lat ?? null) as number | null, lng: (c.location?.lng ?? null) as number | null, siteId: c.location?.siteId ? String(c.location.siteId) : null },
    holder: c.holder?.name ? { name: c.holder.name as string, sourceType: (c.holder.sourceType ?? null) as string | null, sourceId: c.holder.sourceId ? String(c.holder.sourceId) : null, sourceNumber: (c.holder.sourceNumber ?? '') as string } : null,
    reservedFor: c.reservedFor?.visitId ? { visitId: String(c.reservedFor.visitId), sourceNumber: (c.reservedFor.sourceNumber ?? '') as string } : null,
    deliveredAt: (c.deliveredAt ?? null) as Date | null,
    expectedReturnAt: (c.expectedReturnAt ?? null) as Date | null,
    returnedAt: (c.returnedAt ?? null) as Date | null,
    returnDue: c.status === 'delivered' && !!c.expectedReturnAt && new Date(c.expectedReturnAt).getTime() < now,
    conditionNote: (c.conditionNote ?? '') as string,
  }));
}
async function assertReader(req: AuthedRequest) {
  const r = await opsReach(req, 'ops.containers');
  if (!r.reader && !r.field) throw forbidden('سجل الحاويات لقسم التشغيل');
  return r;
}
/** The statuses counted as «المستخدمة» [OPS §5]. */
export const OPS_CONTAINERS_IN_USE = ['reserved', 'delivered'];
export function containerFilter(q: Partial<ListOpsContainersQuery>, now = new Date()): Record<string, unknown> {
  const f: Record<string, unknown> = { deletedAt: null };
  if (q.status) f.status = q.status;
  if (q.typeLabel) f.typeLabel = q.typeLabel;
  if (q.region) f['location.region'] = q.region;
  if (q.city) f['location.city'] = q.city;
  if (q.siteId) f['location.siteId'] = new Types.ObjectId(q.siteId);
  if (q.visitId) f['reservedFor.visitId'] = new Types.ObjectId(q.visitId);
  if (q.holderCustomerId) f['holder.customerId'] = new Types.ObjectId(q.holderCustomerId);
  if (q.sourceId) f.$or = [{ 'holder.sourceId': new Types.ObjectId(q.sourceId) }, { 'reservedFor.sourceId': new Types.ObjectId(q.sourceId) }];
  if (q.returnDue) Object.assign(f, { status: 'delivered', expectedReturnAt: { $lt: now } });
  if (q.q) f.$and = [{ $or: [{ number: q.q.toUpperCase() }, { number: arabicSearchRegex(q.q) }, { 'holder.name': arabicSearchRegex(q.q) }] }];
  // «الحاويات المستخدمة» = reserved + delivered, the same sum as the dashboard card [OPS §5].
  if (q.inUse) f.$and = [...((f.$and as unknown[]) ?? []), { status: { $in: OPS_CONTAINERS_IN_USE } }];
  // OR10 (Q44 (b)): «بلا صورة».
  if (q.noPhoto) f.$and = [...((f.$and as unknown[]) ?? []), { $or: [{ photoIds: { $exists: false } }, { photoIds: { $size: 0 } }] }];
  return f;
}
/** «العدد المتاح» per type, status and region — computed, never typed. */
export async function containerCounts(match: Record<string, unknown> = { deletedAt: null }) {
  const rows = await OpsContainer.aggregate<{ _id: { type: string; status: string; region: string }; n: number }>([{ $match: match }, { $group: { _id: { type: '$typeLabel', status: '$status', region: '$location.region' }, n: { $sum: 1 } } }]);
  const byStatus = Object.fromEntries(OPS_CONTAINER_STATUSES.map((s) => [s, 0])) as Record<OpsContainerStatus, number>;
  const byType = new Map<string, Record<string, number>>();
  const byRegion = new Map<string, Record<string, number>>();
  for (const r of rows) {
    byStatus[r._id.status as OpsContainerStatus] = (byStatus[r._id.status as OpsContainerStatus] ?? 0) + r.n;
    const t = byType.get(r._id.type) ?? {};
    t[r._id.status] = (t[r._id.status] ?? 0) + r.n;
    byType.set(r._id.type, t);
    const g = byRegion.get(r._id.region || '') ?? {};
    g[r._id.status] = (g[r._id.status] ?? 0) + r.n;
    byRegion.set(r._id.region || '', g);
  }
  return { byStatus, byType: [...byType.entries()].map(([typeLabel, s]) => ({ typeLabel, ...s })), byRegion: [...byRegion.entries()].map(([region, s]) => ({ region, ...s })) };
}

export async function listContainers(req: AuthedRequest, q: ListOpsContainersQuery) {
  const r = await assertReader(req);
  const f = containerFilter(q);
  // Field staff read the containers of their own visits (reserved for them or delivered on them).
  if (!r.reader) {
    const me = new Types.ObjectId(r.userId);
    const visits = await OpsVisit.find({ deletedAt: null, assigneeUserIds: me }).select('_id sourceId').lean();
    f.$or = [{ 'reservedFor.visitId': { $in: visits.map((v) => v._id) } }, { 'holder.sourceId': { $in: visits.map((v) => v.sourceId) } }];
  }
  const [rows, total, counts, types] = await Promise.all([OpsContainer.find(f).sort({ number: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(), OpsContainer.countDocuments(f), r.reader ? containerCounts() : null, containerTypes()]);
  return { items: await containerCards(rows), total, page: q.page, limit: q.limit, counts, types, can: { add: r.manager, move: r.desk, unfit: r.manager, photos: r.desk } };
}

export async function getContainer(req: AuthedRequest, id: string) {
  const r = await assertReader(req);
  if (!OID.test(id)) throw notFound();
  const c = await OpsContainer.findOne({ _id: id, deletedAt: null }).lean();
  if (!c) throw notFound();
  const [card] = await containerCards([c]);
  const moves = await OpsContainerMovement.find({ containerId: c._id }).sort({ at: 1 }).lean();
  return {
    ...card,
    qrUrl: qrUrl(c.qrToken),
    qrSvg: await QRCode.toString(qrUrl(c.qrToken), { type: 'svg', margin: 1, width: 160 }),
    photoIds: (c.photoIds ?? []).map(String),
    movements: moves.map((m) => ({ _id: String(m._id), kind: m.kind as OpsMovementKind, kindAr: OPS_MOVEMENT_AR[m.kind as OpsMovementKind], fromStatusAr: m.fromStatus ? OPS_CONTAINER_STATUS_AR[m.fromStatus as OpsContainerStatus] : '', toStatusAr: m.toStatus ? OPS_CONTAINER_STATUS_AR[m.toStatus as OpsContainerStatus] : '', to: m.to ?? null, holderName: m.holder?.name ?? '', condition: m.condition ?? '', reason: m.reason ?? '', supplierName: m.supplier?.name ?? '', visitId: m.visitId ? String(m.visitId) : null, photoIds: (m.photoIds ?? []).map(String), byName: m.byName ?? '', at: m.at })),
    can: { edit: r.manager, move: r.desk, unfit: r.manager, photos: r.desk },
  };
}

/**
 * «إضافة صور» (OR10; Q44 (b), the owner 2026-12-16): the desk — the Operations manager and the Operations employee — adds
 * photos to a container's record and changes nothing else on it. Photos are added, never replaced or removed.
 */
export async function addContainerPhotos(req: AuthedRequest, id: string, attachmentIds: string[]) {
  if (!(await opsReach(req)).desk) throw forbidden('إضافة صور الحاوية لمدير التشغيل وموظف التشغيل');
  const c = OID.test(id) ? await OpsContainer.findOne({ _id: id, deletedAt: null }).select('_id photoIds').lean() : null;
  if (!c) throw notFound();
  await withTransaction(async (session) => {
    await claimAttachments(attachmentIds, 'ops_container', id, req.auth.user._id, session);
    await OpsContainer.updateOne({ _id: id }, { $addToSet: { photoIds: { $each: attachmentIds } } }, { session });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'ops.containers', resourceId: id, before: { photos: (c.photoIds ?? []).length }, after: { addPhotoIds: attachmentIds } }, session);
  });
  return getContainer(req, id);
}
/** What a QR code opens: the container card, after login. */
export async function containerByToken(req: AuthedRequest, qrToken: string) {
  await assertReader(req);
  const c = await OpsContainer.findOne({ $or: [{ qrToken }, { number: qrToken.toUpperCase() }], deletedAt: null }).select('_id').lean();
  if (!c) throw notFound();
  return { id: String(c._id) };
}
/** The QR image (SVG): only the URL with the opaque token. */
export async function containerQrSvg(req: AuthedRequest, id: string): Promise<string> {
  await assertReader(req);
  const c = OID.test(id) ? await OpsContainer.findOne({ _id: id, deletedAt: null }).select('qrToken').lean() : null;
  if (!c) throw notFound();
  return QRCode.toString(qrUrl(c.qrToken), { type: 'svg', margin: 1, width: 160 });
}
/** «طباعة ملصقات QR»: the cards plus each QR as an SVG string, for a printable sheet. */
export async function labels(req: AuthedRequest, ids: string[]) {
  const r = await opsReach(req, 'ops.containers');
  if (!r.desk) throw forbidden();
  const rows = await OpsContainer.find({ _id: { $in: ids.filter((i) => OID.test(i)) }, deletedAt: null }).sort({ number: 1 }).limit(300).lean();
  return { items: await Promise.all(rows.map(async (c) => ({ number: c.number, typeLabel: c.typeLabel, svg: await QRCode.toString(qrUrl(c.qrToken), { type: 'svg', margin: 1, width: 140 }) }))) };
}

// ------------------------------------------------------------------------------------------------
// Adding containers: one by one, the starting stock, from a supplier (the manager / the desk)
// ------------------------------------------------------------------------------------------------
async function insertContainer(req: AuthedRequest, input: CreateOpsContainerInput, kind: 'opening' | 'received_supplier', session: ClientSession | undefined, supplier?: { partyId?: string; name?: string; documentAttachmentId?: string; purchaseOrder?: { orderId: Id; number: string } }, reason?: string) {
  const number = (input.number ?? (await nextContainerNumber(session))).toUpperCase();
  if (await OpsContainer.exists({ number }).session(session ?? null)) throw conflict(`رقم الحاوية ${number} مسجل من قبل`);
  const location = await resolvePlace(input);
  const [c] = await OpsContainer.create([{ number, qrToken: token(), typeLabel: input.typeLabel, size: input.size, capacity: input.capacity, status: input.status, location, photoIds: input.photoIds, conditionNote: input.conditionNote }], { session });
  if (input.photoIds.length) await claimAttachments(input.photoIds, 'ops_container', String(c._id), req.auth.user._id, session);
  await OpsContainerMovement.create([{ containerId: c._id, kind, toStatus: input.status, to: location, condition: input.conditionNote, reason, ...(supplier ? { supplier: { partyId: supplier.partyId, name: supplier.name, documentAttachmentId: supplier.documentAttachmentId } } : {}), ...(supplier?.purchaseOrder ? { purchaseOrder: supplier.purchaseOrder } : {}), byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr }], { session });
  return c;
}
export async function createContainer(req: AuthedRequest, input: CreateOpsContainerInput) {
  if (!(await opsReach(req)).manager) throw forbidden('إضافة الحاويات لمدير التشغيل');
  await assertType(input.typeLabel);
  const c = await withTransaction(async (session) => {
    const doc = await insertContainer(req, input, 'opening', session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'ops.containers', resourceId: String(doc._id), after: { number: doc.number, typeLabel: input.typeLabel, status: input.status } }, session);
    return doc;
  });
  return getContainer(req, String(c._id));
}
export async function updateContainer(req: AuthedRequest, id: string, input: UpdateOpsContainerInput) {
  if (!(await opsReach(req)).manager) throw forbidden('تعديل بيانات الحاويات لمدير التشغيل');
  const c = OID.test(id) ? await OpsContainer.findOne({ _id: id, deletedAt: null }).lean() : null;
  if (!c) throw notFound();
  if (input.typeLabel) await assertType(input.typeLabel);
  const { addPhotoIds, ...fields } = input;
  await withTransaction(async (session) => {
    if (addPhotoIds?.length) await claimAttachments(addPhotoIds, 'ops_container', id, req.auth.user._id, session);
    await OpsContainer.updateOne({ _id: id }, { ...(Object.keys(fields).length ? { $set: fields } : {}), ...(addPhotoIds?.length ? { $addToSet: { photoIds: { $each: addPhotoIds } } } : {}) }, { session });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'ops.containers', resourceId: id, before: { typeLabel: c.typeLabel, size: c.size, capacity: c.capacity, conditionNote: c.conditionNote }, after: input }, session);
  });
  return getContainer(req, id);
}

/**
 * «استلام الحاويات والمعدات من الموردين وتحديث المخزون» [OPS §2.1, §4; Q9] — the desk. P3 [DECISIONS §31 Q18]: the
 * receipt may name a purchase-order line of Procurement; then the supplier is the order's, the type is the line's, and
 * Procurement's «محضر الاستلام» is written in the same transaction as the containers and movements (they roll back
 * together). A receipt with no order stays as it was in O3.
 */
export async function receiveFromSupplier(req: AuthedRequest, input: OpsSupplierReceiptInput) {
  if (!(await opsReach(req)).desk) throw forbidden('استلام الحاويات من الموردين لموظفي التشغيل');
  await assertType(input.typeLabel);
  let supplier: { partyId?: string; name?: string; documentAttachmentId?: string; purchaseOrder?: { orderId: Id; number: string } } = { partyId: input.supplierPartyId, name: input.supplierName, documentAttachmentId: input.documentAttachmentId };
  if (input.order) {
    const { order, line } = await registryLine(input.order);
    if (line.registryType !== input.typeLabel) throw badRequest('نوع الحاوية غير نوع بند أمر الشراء', [{ path: 'typeLabel', message: `نوع البند: ${line.registryType}` }]);
    supplier = { partyId: String(order.partyId), name: order.supplier?.legalNameAr ?? '', documentAttachmentId: input.documentAttachmentId, purchaseOrder: { orderId: order._id, number: order.number } };
  }
  // Set inside the transaction (a holder, so the type survives the closure).
  const registry: { v: Awaited<ReturnType<typeof recordRegistryReceipt>> | null } = { v: null };
  const created = await withTransaction(async (session) => {
    await claimAttachments([input.documentAttachmentId], 'ops_stock_receipt', String(req.auth.user._id), req.auth.user._id, session);
    const out = [];
    for (let i = 0; i < input.count; i++)
      out.push(await insertContainer(req, { number: input.numbers?.[i], typeLabel: input.typeLabel, size: input.size, capacity: input.capacity, siteId: input.siteId, region: input.region, city: input.city, address: input.address, lat: input.lat, lng: input.lng, status: 'available', conditionNote: input.notes, photoIds: [] }, 'received_supplier', session, supplier, `استلام ${input.receivedAt}`));
    // Procurement's receipt comes last: a count above what the order still awaits undoes the containers too.
    if (input.order) registry.v = await recordRegistryReceipt(req, input.order, { count: input.count, receivedAt: input.receivedAt, documentAttachmentId: input.documentAttachmentId, containerIds: out.map((c) => c._id), notes: input.notes }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'ops.containers', resourceId: 'supplier_receipt', after: { supplier: supplier.name ?? supplier.partyId, count: input.count, typeLabel: input.typeLabel, numbers: out.map((c) => c.number), purchaseOrder: supplier.purchaseOrder?.number } }, session);
    // Procurement takes this over when its module exists (Q9): the event says what was received and from whom.
    await publish({ type: 'ops.stock.received', aggregateType: 'ops_container', aggregateId: String(out[0]._id), actorUserId: String(req.auth.user._id), payload: { supplierPartyId: supplier.partyId ?? null, supplierName: supplier.name ?? null, typeLabel: input.typeLabel, count: input.count, numbers: out.map((c) => c.number), receivedAt: input.receivedAt, purchaseOrderId: supplier.purchaseOrder ? String(supplier.purchaseOrder.orderId) : null } }, session);
    return out;
  });
  if (registry.v) await afterRegistryReceipt(req, registry.v.order, registry.v.row, registry.v.later);
  return { numbers: created.map((c) => c.number), items: await containerCards(created.map((c) => c.toObject())) };
}

/** P3 [DECISIONS §31 Q18]: the desk picks the purchase-order line the containers arrive on. */
export async function registryOrders(req: AuthedRequest) {
  if (!(await opsReach(req)).desk) throw forbidden('استلام الحاويات من الموردين لموظفي التشغيل');
  return { items: await openRegistryOrders() };
}

const IMPORT_COLUMNS = ['الرقم', 'النوع', 'المقاس', 'السعة', 'وحدة السعة', 'المنطقة', 'المدينة', 'العنوان', 'الحالة', 'ملاحظات الحالة'];
/** The template of the starting stock (Q3): one container per row; empty «الرقم» = the next `CON-…`. */
export async function importTemplate(req: AuthedRequest): Promise<Buffer> {
  if (!(await opsReach(req)).manager) throw forbidden();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('الحاويات', { views: [{ rightToLeft: true }] });
  ws.addRow(IMPORT_COLUMNS);
  ws.getRow(1).font = { bold: true };
  const types = await containerTypes();
  ws.addRow(['', types[0] ?? '', 'مثال: 1100 لتر', 1100, 'لتر', 'الرياض', 'الرياض', 'مستودع تجريبي', 'متاحة', 'صف مثال — احذفه']);
  ws.columns.forEach((c) => (c.width = 18));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
/** Preview (dry run) and import of the starting stock; every row is checked before anything is written. */
export async function importContainers(req: AuthedRequest, input: { fileBase64: string; dryRun: boolean }) {
  if (!(await opsReach(req)).manager) throw forbidden('استيراد الحاويات لمدير التشغيل');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(input.fileBase64, 'base64') as never);
  } catch {
    throw badRequest('الملف ليس ملف Excel صالحاً', [{ path: 'fileBase64', message: 'استخدم القالب' }]);
  }
  const ws = wb.worksheets[0];
  if (!ws) throw badRequest('الملف فارغ');
  const [types, regions] = await Promise.all([containerTypes(), getSetting('sustainability.regions') as Promise<string[]>]);
  const statusOf: Record<string, 'available' | 'maintenance' | 'unfit'> = { متاحة: 'available', 'تحت الصيانة': 'maintenance', 'غير صالحة': 'unfit' };
  const rows: { row: number; input: CreateOpsContainerInput; errors: string[] }[] = [];
  const seen = new Set<string>();
  const cell = (r: ExcelJS.Row, i: number) => {
    const v = r.getCell(i).value;
    return v === null || v === undefined ? '' : String(typeof v === 'object' && 'result' in v ? v.result : v).trim();
  };
  ws.eachRow((r, n) => {
    if (n === 1) return;
    const values = IMPORT_COLUMNS.map((_, i) => cell(r, i + 1));
    if (values.every((v) => !v)) return;
    const [number, typeLabel, size, cap, unit, region, city, address, statusAr, note] = values;
    const errors: string[] = [];
    if (!types.includes(typeLabel)) errors.push('النوع ليس من القائمة');
    if (region && !regions.includes(region)) errors.push('المنطقة ليست من القائمة');
    const status = statusOf[statusAr || 'متاحة'];
    if (!status) errors.push('الحالة: متاحة أو تحت الصيانة أو غير صالحة');
    if (cap && Number.isNaN(Number(cap))) errors.push('السعة رقم');
    if (number) {
      if (seen.has(number.toUpperCase())) errors.push('الرقم مكرر في الملف');
      seen.add(number.toUpperCase());
    }
    rows.push({ row: n, errors, input: { number: number || undefined, typeLabel, size: size || undefined, capacity: cap ? { value: Number(cap), unit: unit || 'لتر' } : undefined, region: region || undefined, city: city || undefined, address: address || undefined, status: status ?? 'available', conditionNote: note || undefined, photoIds: [] } });
  });
  const numbers = rows.map((r) => r.input.number?.toUpperCase()).filter(Boolean) as string[];
  const taken = new Set((await OpsContainer.find({ number: { $in: numbers } }).select('number').lean()).map((c) => c.number));
  for (const r of rows) if (r.input.number && taken.has(r.input.number.toUpperCase())) r.errors.push('الرقم مسجل من قبل');
  const invalid = rows.filter((r) => r.errors.length);
  const preview = { rows: rows.length, valid: rows.length - invalid.length, errors: invalid.map((r) => ({ row: r.row, errors: r.errors })) };
  if (input.dryRun || invalid.length) return { ...preview, imported: 0 };
  if (!rows.length) throw badRequest('لا توجد صفوف في الملف');
  const created = await withTransaction(async (session) => {
    const out = [];
    for (const r of rows) out.push(await insertContainer(req, r.input, 'opening', session, undefined, 'استيراد الرصيد الافتتاحي'));
    await recordAudit(actorFrom(req), { action: 'create', resource: 'ops.containers', resourceId: 'import', after: { count: out.length, numbers: out.map((c) => c.number) } }, session);
    return out;
  });
  return { ...preview, imported: created.length };
}

// ------------------------------------------------------------------------------------------------
// Movements: the only way a status, place or holder changes
// ------------------------------------------------------------------------------------------------
const ALLOWED_FROM: Record<OpsMovementKind, OpsContainerStatus[]> = {
  opening: [],
  received_supplier: [],
  reserved: ['available'],
  released: ['reserved'],
  delivered: ['reserved', 'available'],
  recovered: ['delivered'],
  moved: ['available', 'reserved', 'maintenance', 'unfit'],
  to_maintenance: ['available', 'reserved'],
  from_maintenance: ['maintenance'],
  unfit: ['available', 'reserved', 'maintenance'],
};
const STATUS_AFTER: Partial<Record<OpsMovementKind, OpsContainerStatus>> = { reserved: 'reserved', released: 'available', delivered: 'delivered', recovered: 'available', to_maintenance: 'maintenance', from_maintenance: 'available', unfit: 'unfit' };

async function visitHolder(req: AuthedRequest, visitId: string) {
  const v = OID.test(visitId) ? await OpsVisit.findOne({ _id: visitId, deletedAt: null }).lean() : null;
  if (!v) throw badRequest('الزيارة غير موجودة', [{ path: 'visitId', message: 'اختر زيارة' }]);
  const team = v.teamId ? await OpsTeam.findById(v.teamId).select('memberUserIds leaderUserId').lean() : null;
  const people = new Set([...v.assigneeUserIds.map(String), ...(team?.memberUserIds ?? []).map(String), ...(team?.leaderUserId ? [String(team.leaderUserId)] : [])]);
  return { v, holder: people.has(String(req.auth.user._id)) };
}
/**
 * Who may ask for a movement at all, checked by the route before the body is read (403 before 400 — QA API-2): the
 * desk, a member of Operations, or anyone a visit or a team names. `moveContainers` still decides by the kind and the
 * visit; this only refuses a caller none of them could ever let through.
 */
export async function requireMover(req: AuthedRequest): Promise<void> {
  const r = await opsReach(req, 'ops.containers');
  if (r.desk || r.field) return;
  const me = req.auth.user._id;
  if (await OpsVisit.exists({ assigneeUserIds: me })) return;
  if (await OpsTeam.exists({ $or: [{ memberUserIds: me }, { leaderUserId: me }] })) return;
  throw forbidden('حركات الحاويات لموظفي التشغيل أو المكلّفين بالزيارة');
}

/** Expected return of a rental: delivery + «مدة التأجير» of the request (SAL §5.5), when it has one. */
async function expectedReturn(jobId: unknown, at: Date): Promise<Date | null> {
  const job = await OpsJob.findById(jobId).select('rentalDays').lean();
  return job?.rentalDays ? new Date(at.getTime() + job.rentalDays * 86_400_000) : null;
}

export async function moveContainers(req: AuthedRequest, input: OpsContainerMoveInput, opts: { session?: ClientSession; fromVisit?: boolean } = {}) {
  const r = await opsReach(req, 'ops.containers');
  const visit = input.visitId ? await visitHolder(req, input.visitId) : null;
  const byVisitHolder = !!visit?.holder && (input.kind === 'delivered' || input.kind === 'recovered');
  if (input.kind === 'unfit' ? !r.manager : !(r.desk || byVisitHolder || opts.fromVisit)) throw forbidden(input.kind === 'unfit' ? 'إخراج الحاوية من الخدمة لمدير التشغيل' : 'حركات الحاويات لموظفي التشغيل أو المكلّفين بالزيارة');
  // OR10, the finding of §3.11: a movement's photos belong to one container, never to the first of several.
  if (input.photoIds?.length && input.containerIds.length > 1) throw badRequest('صور الحركة لحاوية واحدة؛ أضف صور كل حاوية من صفحتها', [{ path: 'photoIds', message: 'حاوية واحدة لكل صور' }]);
  if (['reserved', 'delivered', 'recovered'].includes(input.kind) && !visit) throw badRequest('الحجز والتسليم والاستعادة على زيارة', [{ path: 'visitId', message: 'اختر الزيارة' }]);
  if (['to_maintenance', 'unfit'].includes(input.kind) && !input.reason?.trim()) throw badRequest('اذكر السبب', [{ path: 'reason', message: 'السبب مطلوب' }]);
  if (input.kind === 'recovered' && !input.condition?.trim()) throw badRequest('سجّل حالة الحاوية عند الاستعادة', [{ path: 'condition', message: 'الحالة مطلوبة' }]);
  if ((input.kind === 'recovered' || input.kind === 'moved') && !input.siteId && !input.region) throw badRequest('حدّد موقع التخزين الجديد', [{ path: 'siteId', message: 'اختر الموقع' }]);
  const job = visit ? await OpsJob.findById(visit.v.jobId).lean() : null;
  const now = new Date();
  const to = input.kind === 'recovered' || input.kind === 'moved' ? await resolvePlace(input) : input.kind === 'delivered' && job ? { kind: 'customer', region: job.site?.region ?? '', city: job.site?.city ?? '', address: job.site?.address ?? '', lat: job.site?.lat, lng: job.site?.lng } : null;
  const holder = input.kind === 'delivered' && job ? { name: job.beneficiary?.name, customerId: job.beneficiary?.customerId, entityId: job.beneficiary?.entityId, sourceType: job.sourceType, sourceId: job.sourceId, sourceNumber: job.number } : null;
  const returnAt = input.kind === 'delivered' && job ? await expectedReturn(job._id, now) : null;
  const run = async (session?: ClientSession) => {
    const containers = await OpsContainer.find({ _id: { $in: input.containerIds }, deletedAt: null }).session(session ?? null);
    if (containers.length !== input.containerIds.length) throw badRequest('حاوية غير موجودة', [{ path: 'containerIds', message: 'اختر من السجل' }]);
    const ids: unknown[] = [];
    for (const c of containers) {
      const from = c.status as OpsContainerStatus;
      if (!ALLOWED_FROM[input.kind].includes(from)) throw badRequest(`الحاوية ${c.number} «${OPS_CONTAINER_STATUS_AR[from]}»: لا يمكن «${OPS_MOVEMENT_AR[input.kind]}»`, [{ path: 'containerIds', message: c.number }]);
      if (input.kind === 'recovered' && visit && String(c.holder?.sourceId ?? '') !== String(visit.v.sourceId) && String(c.holder?.customerId ?? c.holder?.entityId ?? '') !== String(job?.beneficiary?.customerId ?? job?.beneficiary?.entityId ?? '')) throw badRequest(`الحاوية ${c.number} ليست لدى هذه الجهة`, [{ path: 'containerIds', message: c.number }]);
      const toStatus = STATUS_AFTER[input.kind] ?? from;
      const set: Record<string, unknown> = { status: toStatus };
      const unset: Record<string, 1> = {};
      if (input.kind === 'reserved') set.reservedFor = { visitId: visit!.v._id, jobId: job?._id, sourceType: job?.sourceType, sourceId: job?.sourceId, sourceNumber: job?.number };
      if (input.kind === 'released' || input.kind === 'delivered') unset.reservedFor = 1;
      if (input.kind === 'delivered') Object.assign(set, { location: to, holder, deliveredAt: now, expectedReturnAt: returnAt, returnedAt: null, returnDueNotifiedAt: null });
      if (input.kind === 'recovered') {
        Object.assign(set, { location: to, returnedAt: now, conditionNote: input.condition });
        unset.holder = 1;
        unset.expectedReturnAt = 1;
      }
      if (input.kind === 'moved') set.location = to;
      if (input.condition && input.kind !== 'recovered') set.conditionNote = input.condition;
      const upd = await OpsContainer.updateOne({ _id: c._id, status: from }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { session });
      if (upd.modifiedCount !== 1) throw conflict(`تغيّرت الحاوية ${c.number} أثناء العمل`);
      const [m] = await OpsContainerMovement.create([{ containerId: c._id, kind: input.kind, fromStatus: from, toStatus, from: c.location, to: to ?? c.location, holder: holder ?? (input.kind === 'recovered' ? c.holder : undefined), visitId: visit?.v._id, jobId: job?._id, photoIds: input.photoIds, condition: input.condition, reason: input.reason, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: now }], { session });
      ids.push(m._id);
    }
    if (input.photoIds.length) await claimAttachments(input.photoIds, 'ops_container', String(containers[0]._id), req.auth.user._id, session);
    if (visit && (input.kind === 'delivered' || input.kind === 'recovered')) await OpsVisit.updateOne({ _id: visit.v._id }, { $addToSet: { containerMovementIds: { $each: ids } } }, { session });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'ops.containers', resourceId: containers.map((c) => c.number).join(','), meta: { movement: input.kind, visitId: input.visitId, reason: input.reason } }, session);
    if (input.kind === 'delivered' || input.kind === 'recovered')
      await publish({ type: `ops.container.${input.kind}`, aggregateType: 'ops_container', aggregateId: String(containers[0]._id), actorUserId: String(req.auth.user._id), payload: { numbers: containers.map((c) => c.number), visitId: input.visitId, sourceType: job?.sourceType, sourceId: job ? String(job.sourceId) : null } }, session);
    return containers.length;
  };
  const moved = opts.session ? await run(opts.session) : await withTransaction(run);
  return { moved };
}

/** On finishing a «تسليم» visit, the containers reserved for it are delivered to the beneficiary (OPS §2.3 خامساً 6–7). */
export async function deliverReservedOnVisit(req: AuthedRequest, visitId: Id, session?: ClientSession): Promise<number> {
  const ids = (await OpsContainer.find({ 'reservedFor.visitId': visitId, status: 'reserved', deletedAt: null }).select('_id').lean()).map((c) => String(c._id));
  if (!ids.length) return 0;
  return (await moveContainers(req, { kind: 'delivered', containerIds: ids, visitId: String(visitId), photoIds: [] }, { session, fromVisit: true })).moved;
}

/** «عند استعادة الحاوية…» — rentals past their period are told once to the desk. */
export async function runReturnDueAlerts(now = new Date()): Promise<{ notified: number }> {
  const rows = await OpsContainer.find({ deletedAt: null, status: 'delivered', expectedReturnAt: { $lt: now }, returnDueNotifiedAt: null }).limit(300).lean();
  if (!rows.length) return { notified: 0 };
  const claimed: Row[] = [];
  for (const c of rows) if ((await OpsContainer.updateOne({ _id: c._id, returnDueNotifiedAt: null }, { $set: { returnDueNotifiedAt: now } })).modifiedCount === 1) claimed.push(c);
  if (!claimed.length) return { notified: 0 };
  const desk = await opsDeskUserIds();
  const bySource = new Map<string, Row[]>();
  for (const c of claimed) bySource.set(String(c.holder?.sourceNumber ?? ''), [...(bySource.get(String(c.holder?.sourceNumber ?? '')) ?? []), c]);
  for (const [number, list] of bySource) await notify({ userIds: desk, type: 'ops.container.return_due', bodyAr: `${number} — ${list[0].holder?.name ?? ''}: ${list.map((c: Row) => c.number).join('، ')}`, link: '/ops/containers?returnDue=true', data: { numbers: list.map((c: Row) => c.number) } });
  return { notified: claimed.length };
}

export async function canReadContainerFiles(req: AuthedRequest): Promise<boolean> {
  const r = await opsReach(req, 'ops.containers');
  return r.reader || r.field;
}
