import { type Types, type ClientSession } from 'mongoose';
import {
  IT_ASSET_STATUS_AR,
  IT_MAINTENANCE_AR,
  IT_MOVEMENT_AR,
  IT_SUBSCRIPTION_PERIOD_AR,
  IT_SUBSCRIPTION_STATE_AR,
  itSubscriptionShares,
  normalizeArabic,
  type ItAssetImportInput,
  type ItAssetInput,
  type ItAssetListQuery,
  type ItAssetMoveInput,
  type ItAssetStatus,
  type ItAssetType,
  type ItAssetUpdateInput,
  type ItLocation,
  type ItMaintenanceInput,
  type ItReceivedScope,
  type ItRegisterFromReceiptInput,
  type ItSubscriptionInput,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { getSetting } from '../../core/settings/service';
import { Counter } from '../../core/numbering/model';
import { Branch, Department, Site } from '../../core/org/model';
import { Party } from '../../core/parties/model';
import { notify } from '../../core/notifications/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { withTransaction, type FieldsOf, type Id } from '../../db';
import { closeDeviceCustody, employeeByUser, employeeCards, openDeviceCustody, returnedCustodies, searchEmployees } from '../hr/itCustody';
import { receivedDeviceLines } from '../procurement/itShare';
import { spentFacts } from '../finance/share';
import { Ticket } from '../tickets/model';
import { departmentNames, itUserIds, userNames } from './access';
import { refuse } from './errors';
import { ItCase } from './model';
import { ItAsset, ItAssetMovement, ItMaintenance, ItReceivedSkip, ItSubscription } from './assets.model';
import { requireItManager, requireItStaff, requireReader } from './service';

/**
 * «الأجهزة والأصول التقنية» [IT §7.3; docs/IT_PLAN.md §3.2–§3.5; DECISIONS §32 Q11–Q16, Q21]. The register, its
 * append-only movements, hand-over and return through HR's custody functions, the maintenance log, the devices that
 * came through Procurement, and the subscriptions with their budget on each device. Amounts are information: spending
 * goes through Finance (golden rule 5).
 */
const OID = /^[0-9a-f]{24}$/i;
const today = () => riyadhDate(new Date());
const addDays = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const serialKey = (type: string, serial: string) => `${type}:${serial.replace(/[\s-]/g, '').toUpperCase()}`;

async function assetTypes(): Promise<ItAssetType[]> {
  return ((await getSetting('it.assetTypes')) ?? []) as ItAssetType[];
}
async function warrantyAlertDays(): Promise<number | null> {
  return ((await getSetting('it.assets.warrantyAlertDays')) ?? null) as number | null;
}
async function preventiveDays(): Promise<Record<string, number | null>> {
  return ((await getSetting('it.assets.preventiveIntervalDays')) ?? {}) as Record<string, number | null>;
}

async function nextAssetNumber(session?: ClientSession): Promise<string> {
  for (;;) {
    const doc = await Counter.findOneAndUpdate({ key: 'ITA' }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after', session: session ?? null }).lean();
    const number = `ITA-${String(doc!.seq).padStart(5, '0')}`;
    // An imported device may already carry this tag (Q11): skip it.
    if (!(await ItAsset.exists({ number }).session(session ?? null))) return number;
  }
}

export async function locationNames(locs: (ItLocation | null | undefined)[]): Promise<Map<string, string>> {
  const b = [...new Set(locs.map((l) => l?.branchId).filter(Boolean).map(String))];
  const s = [...new Set(locs.map((l) => l?.siteId).filter(Boolean).map(String))];
  const [branches, sites] = await Promise.all([Branch.find({ _id: { $in: b } }).select('nameAr').lean(), Site.find({ _id: { $in: s } }).select('nameAr').lean()]);
  return new Map([...branches, ...sites].map((x) => [String(x._id), x.nameAr]));
}
export const locationAr = (l: ItLocation | null | undefined, names: Map<string, string>) =>
  l?.branchId ? [names.get(String(l.branchId)), l.siteId ? names.get(String(l.siteId)) : null].filter(Boolean).join(' — ') : '';

export async function checkLocation(l: ItLocation | null | undefined, path = 'location') {
  if (!l) return;
  const b = await Branch.findOne({ _id: l.branchId, deletedAt: null }).select('_id').lean();
  if (!b) throw refuse([{ path: `${path}.branchId`, message: 'الفرع غير موجود' }]);
  if (l.siteId && !(await Site.exists({ _id: l.siteId, branchId: l.branchId, deletedAt: null }))) throw refuse([{ path: `${path}.siteId`, message: 'موقع التشغيل لا يتبع هذا الفرع' }]);
}
async function checkType(code: string, path = 'typeCode') {
  const t = (await assetTypes()).find((x) => x.code === code);
  if (!t || !t.active) throw refuse([{ path, message: `نوع الجهاز «${code}» ليس في قائمة الأنواع` }]);
  return t;
}

export function warrantyOf(a: { warrantyEnd?: string | null }, alertDays: number | null, day = today()): 'expired' | 'soon' | 'valid' | 'none' {
  if (!a.warrantyEnd) return 'none';
  if (a.warrantyEnd < day) return 'expired';
  if (alertDays && a.warrantyEnd <= addDays(day, alertDays)) return 'soon';
  return 'valid';
}
const WARRANTY_AR = { expired: 'الضمان منتهٍ', soon: 'الضمان ينتهي قريباً', valid: 'ضمن الضمان', none: 'لا ضمان مسجل' } as const;

type AssetLean = Awaited<ReturnType<typeof loadLean>>;
async function loadLean(id: string) {
  const a = OID.test(id) ? await ItAsset.findById(id).lean() : null;
  if (!a) throw notFound('الجهاز غير موجود في السجل');
  return a;
}

/** HR closed a custody row itself (the end-of-service return, HR's own screen): IT records the return (Q14). */
export async function syncHrReturns(): Promise<number> {
  const held = await ItAsset.find({ 'holder.custodyId': { $ne: null } }).select('holder number').lean();
  if (!held.length) return 0;
  const closed = await returnedCustodies(held.map((a) => a.holder?.custodyId));
  let n = 0;
  for (const a of held) {
    const c = closed.get(String(a.holder?.custodyId));
    if (!c) continue;
    const res = await ItAsset.updateOne({ _id: a._id, 'holder.custodyId': a.holder!.custodyId }, { $set: { holder: null } });
    if (!res.modifiedCount) continue;
    await ItAssetMovement.create({ assetId: a._id, kind: 'returned', from: { holder: a.holder?.name }, to: null, custodyId: a.holder?.custodyId, note: `أُرجع في سجل العهد لدى الموارد البشرية${c.condition ? ` — ${c.condition}` : ''}`, byName: 'الموارد البشرية', at: c.returnedAt });
    n++;
  }
  return n;
}

async function cards(rows: AssetLean[]) {
  const [types, alertDays, names] = await Promise.all([assetTypes(), warrantyAlertDays(), locationNames(rows.map((r) => r.location as ItLocation | null))]);
  const typeAr = new Map(types.map((t) => [t.code, t.labelAr]));
  const day = today();
  return rows.map((a) => {
    const w = warrantyOf(a, alertDays, day);
    return {
      _id: String(a._id),
      number: a.number,
      typeCode: a.typeCode,
      typeAr: typeAr.get(a.typeCode) ?? a.typeCode,
      brand: a.brand,
      model: a.model,
      serialNumber: a.serialNumber,
      status: a.status as ItAssetStatus,
      statusAr: IT_ASSET_STATUS_AR[a.status as ItAssetStatus],
      holderEmployeeId: a.holder?.employeeId ? String(a.holder.employeeId) : null,
      holderName: a.holder?.name ?? '',
      holderSince: a.holder?.since ?? null,
      location: a.location?.branchId ? { branchId: String(a.location.branchId), siteId: a.location.siteId ? String(a.location.siteId) : null } : null,
      locationAr: locationAr(a.location as ItLocation | null, names),
      receivedAt: a.receivedAt,
      warrantyStart: a.warrantyStart,
      warrantyEnd: a.warrantyEnd,
      warranty: w,
      warrantyAr: WARRANTY_AR[w],
      costHalalas: a.costHalalas,
      costSource: a.costSource,
      source: { kind: a.source?.kind ?? 'manual', orderNumber: a.source?.orderNumber ?? null },
      retired: !!a.retiredAt,
      retiredAt: a.retiredAt,
      retiredReason: a.retiredReason,
    };
  });
}

export async function listAssets(req: AuthedRequest, q: ItAssetListQuery) {
  requireReader(req, 'assets');
  await syncHrReturns();
  const f: Record<string, unknown> = { retiredAt: q.retired ? { $ne: null } : null };
  if (q.typeCode) f.typeCode = q.typeCode;
  if (q.status) f.status = q.status;
  if (q.branchId) f['location.branchId'] = q.branchId;
  if (q.holder === 'held') f.holder = { $ne: null };
  if (q.holder === 'free') f.holder = null;
  if (q.employeeId) f['holder.employeeId'] = q.employeeId;
  const all = await ItAsset.find(f).sort({ number: 1 }).limit(5000).lean();
  let rows = await cards(all);
  if (q.warranty) rows = rows.filter((r) => r.warranty === q.warranty);
  if (q.q) {
    const n = normalizeArabic(q.q).toUpperCase();
    rows = rows.filter((r) => normalizeArabic(`${r.number} ${r.serialNumber} ${r.brand} ${r.model} ${r.holderName} ${r.typeAr}`).toUpperCase().includes(n));
  }
  const counts = {
    total: rows.length,
    working: rows.filter((r) => r.status === 'working').length,
    needs_maintenance: rows.filter((r) => r.status === 'needs_maintenance').length,
    damaged: rows.filter((r) => r.status === 'damaged').length,
    held: rows.filter((r) => r.holderEmployeeId).length,
    warrantyExpired: rows.filter((r) => r.warranty === 'expired').length,
  };
  return { items: rows.slice((q.page - 1) * q.limit, q.page * q.limit), total: rows.length, page: q.page, limit: q.limit, counts };
}

export async function assetsMeta(req: AuthedRequest) {
  const r = requireReader(req, 'assets');
  const [types, branches, sites, kinds] = await Promise.all([
    assetTypes(),
    Branch.find({ deletedAt: null, active: { $ne: false } }).select('nameAr').sort({ nameAr: 1 }).lean(),
    Site.find({ deletedAt: null, active: { $ne: false } }).select('nameAr branchId').sort({ nameAr: 1 }).lean(),
    getSetting('it.subscriptions.kinds'),
  ]);
  return {
    staff: r.staff,
    manager: r.manager,
    types: types.filter((t) => t.active),
    statuses: Object.entries(IT_ASSET_STATUS_AR).map(([code, labelAr]) => ({ code, labelAr })),
    branches: branches.map((b) => ({ _id: String(b._id), nameAr: b.nameAr, sites: sites.filter((s) => String(s.branchId) === String(b._id)).map((s) => ({ _id: String(s._id), nameAr: s.nameAr })) })),
    subscriptionKinds: kinds ?? [],
    periods: Object.entries(IT_SUBSCRIPTION_PERIOD_AR).map(([code, labelAr]) => ({ code, labelAr })),
  };
}

export async function getAsset(req: AuthedRequest, id: string) {
  const r = requireReader(req, 'assets');
  await syncHrReturns();
  const a = await loadLean(id);
  const [[card], moves, maint, subs, files] = await Promise.all([
    cards([a]),
    ItAssetMovement.find({ assetId: a._id }).sort({ at: 1, _id: 1 }).lean(),
    ItMaintenance.find({ assetId: a._id }).sort({ day: -1, at: -1 }).lean(),
    ItSubscription.find({ assetIds: a._id, deletedAt: null }).lean(),
    ItCase.find({ assetIds: a._id }).select('sourceType sourceId').lean(),
  ]);
  const superseded = new Set(maint.map((m) => m.supersedesId).filter(Boolean).map(String));
  const names = await userNames(maint.map((m) => m.byUserId));
  const tickets = await Ticket.find({ _id: { $in: files.filter((f) => f.sourceType === 'ticket').map((f) => f.sourceId) } }).select('number subject state').lean();
  const pd = (await preventiveDays())[a.typeCode] ?? null;
  const lastPreventive = maint.find((m) => m.kind === 'preventive' && !superseded.has(String(m._id)))?.day ?? null;
  const self = a.holder?.userId && String(a.holder.userId) === r.userId;
  return {
    ...card,
    notes: a.notes,
    attachmentIds: (a.attachmentIds ?? []).map(String),
    movements: moves.map((m) => ({ kind: m.kind, kindAr: IT_MOVEMENT_AR[m.kind as keyof typeof IT_MOVEMENT_AR] ?? m.kind, from: m.from, to: m.to, note: m.note, byName: m.byName ?? '', at: m.at })),
    maintenance: maint.map((m) => ({
      _id: String(m._id),
      kind: m.kind,
      kindAr: IT_MAINTENANCE_AR[m.kind as keyof typeof IT_MAINTENANCE_AR],
      day: m.day,
      description: m.description,
      byName: m.byUserId ? (names.get(String(m.byUserId)) ?? '') : m.vendorName,
      outcome: m.outcome,
      costHalalas: m.costHalalas,
      superseded: superseded.has(String(m._id)),
      supersedesId: m.supersedesId ? String(m.supersedesId) : null,
      recordedByName: m.recordedByName ?? '',
      at: m.at,
    })),
    preventive: { intervalDays: pd, lastDay: lastPreventive, dueDay: pd ? addDays(lastPreventive ?? a.receivedAt, pd) : null },
    subscriptions: subs.map((s) => {
      const share = itSubscriptionShares({ costHalalas: s.costHalalas, assetIds: s.assetIds.map(String), split: s.split as 'equal' | 'per_device', perDevice: (s.perDevice ?? []).map((p) => ({ assetId: String(p.assetId), halalas: p.halalas ?? 0 })) });
      return { _id: String(s._id), nameAr: s.nameAr, kind: s.kind, periodAr: IT_SUBSCRIPTION_PERIOD_AR[s.period as 'monthly' | 'yearly'], shareHalalas: share.get(String(a._id)) ?? 0, costHalalas: s.costHalalas, renewalDate: s.renewalDate };
    }),
    tickets: tickets.map((t) => ({ _id: String(t._id), number: t.number, subject: t.subject, state: t.state })),
    can: {
      edit: r.staff && !card.retired,
      move: r.staff && !card.retired,
      // Nobody records the return of a device he holds himself (plan §5.3 rule 2).
      return: r.staff && !card.retired && !!card.holderEmployeeId && !self,
      retire: r.manager && !card.retired && !card.holderEmployeeId,
      cost: r.manager && !card.retired && a.costSource !== 'procurement',
    },
  };
}

export async function createAsset(req: AuthedRequest, input: ItAssetInput) {
  const r = requireItStaff(req, 'assets');
  if (input.costHalalas !== undefined && input.costHalalas !== null && !r.manager) throw forbidden('التكلفة المسجلة يكتبها مدير التقنية');
  await checkType(input.typeCode);
  await checkLocation(input.location);
  const key = serialKey(input.typeCode, input.serialNumber);
  const dup = await ItAsset.findOne({ serialKey: key }).select('number').lean();
  if (dup) throw refuse([{ path: 'serialNumber', message: `الرقم التسلسلي مسجل لجهاز آخر من النوع نفسه (${dup.number})` }]);
  if (input.tag && (await ItAsset.exists({ number: input.tag }))) throw refuse([{ path: 'tag', message: `رقم الأصل ${input.tag} مستخدم` }]);
  const names = await locationNames([input.location]);
  const id = await withTransaction(async (session) => {
    const number = input.tag ?? (await nextAssetNumber(session));
    const [a] = await ItAsset.create(
      [
        {
          number,
          typeCode: input.typeCode,
          brand: input.brand ?? '',
          model: input.model ?? '',
          serialNumber: input.serialNumber,
          serialKey: key,
          location: input.location ?? null,
          receivedAt: input.receivedAt,
          warrantyStart: input.warrantyStart ?? null,
          warrantyEnd: input.warrantyEnd ?? null,
          costHalalas: input.costHalalas ?? null,
          costSource: input.costHalalas !== undefined && input.costHalalas !== null ? 'recorded' : null,
          source: { kind: 'manual' },
          notes: input.notes ?? '',
          attachmentIds: input.attachmentIds,
          createdByUserId: req.auth.user._id,
        },
      ],
      { session },
    );
    // A movement keeps names, as the status and move kinds do — not the state code or the location's ids (QA-b IT-1).
    await move(req, a._id, 'registered', null, { status: IT_ASSET_STATUS_AR.working, location: locationAr(input.location, names) || null }, '', session);
    // it3: the device's files follow the device (record access `it_asset`).
    await claimAttachments(input.attachmentIds, 'it_asset', String(a._id), req.auth.user._id, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.assets', resourceId: String(a._id), after: { number, typeCode: input.typeCode, serialNumber: input.serialNumber } }, session);
    return String(a._id);
  });
  return getAsset(req, id);
}

async function move(req: AuthedRequest | null, assetId: Id, kind: FieldsOf<typeof ItAssetMovement>['kind'], from: unknown, to: unknown, note: string, session?: ClientSession, custodyId?: string | null) {
  await ItAssetMovement.create([{ assetId, kind, from, to, note, custodyId: custodyId ?? null, byUserId: req?.auth.user._id, byName: req?.auth.user.displayNameAr ?? 'النظام', at: new Date() }], session ? { session } : {});
}

export async function updateAsset(req: AuthedRequest, id: string, input: ItAssetUpdateInput) {
  const r = requireItStaff(req, 'assets');
  const a = await loadLean(id);
  if (a.retiredAt) throw badRequest('الجهاز مستبعد؛ بياناته للاطلاع فقط');
  if (input.costHalalas !== undefined) {
    if (!r.manager) throw forbidden('التكلفة المسجلة يكتبها مدير التقنية');
    if (a.costSource === 'procurement') throw refuse([{ path: 'costHalalas', message: 'تكلفة الجهاز من أمر الشراء ولا تُعدَّل' }]);
  }
  const set: Record<string, unknown> = {};
  for (const k of ['brand', 'model', 'warrantyStart', 'warrantyEnd', 'notes'] as const) if (input[k] !== undefined) set[k] = input[k];
  if (input.costHalalas !== undefined) Object.assign(set, { costHalalas: input.costHalalas, costSource: input.costHalalas === null ? null : 'recorded' });
  const ws = (set.warrantyStart ?? a.warrantyStart) as string | null;
  const we = (set.warrantyEnd ?? a.warrantyEnd) as string | null;
  if (ws && we && ws > we) throw refuse([{ path: 'warrantyEnd', message: 'نهاية الضمان بعد بدايته' }]);
  await withTransaction(async (session) => {
    await ItAsset.updateOne({ _id: a._id }, { $set: set }, { session });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.assets', resourceId: id, before: Object.fromEntries(Object.keys(set).map((k) => [k, (a as Record<string, unknown>)[k]])), after: set }, session);
  });
  return getAsset(req, id);
}

/** One movement (Q12, Q14): hand over, take back, move, change status, retire — the only doors to those fields. */
export async function moveAsset(req: AuthedRequest, id: string, input: ItAssetMoveInput) {
  const r = requireItStaff(req, 'assets');
  if (input.kind === 'retire' && !r.manager) throw forbidden('استبعاد الأجهزة لمدير التقنية');
  const a = await loadLean(id);
  if (a.retiredAt) throw badRequest('الجهاز مستبعد؛ لا حركة عليه');
  const actor = actorFrom(req);
  const now = new Date();
  if (input.kind === 'assign') {
    if (a.holder) throw badRequest(`الجهاز لدى ${a.holder.name}؛ استرده أولاً`);
    if (a.status === 'damaged') throw badRequest('لا يُسلَّم جهاز تالف');
    const emp = (await employeeCards([input.employeeId])).get(input.employeeId);
    if (!emp) throw refuse([{ path: 'employeeId', message: 'الموظف غير موجود' }]);
    if (!emp.onDuty) throw refuse([{ path: 'employeeId', message: `${emp.fullNameAr} ليس على رأس العمل` }]);
    if (emp.userId && emp.userId === r.userId) throw forbidden('لا يسلّم موظف التقنية جهازاً لنفسه؛ يسلّمه زميل');
    const types = await assetTypes();
    const itemName = [types.find((t) => t.code === a.typeCode)?.labelAr ?? a.typeCode, a.brand, a.model].filter(Boolean).join(' ');
    await withTransaction(async (session) => {
      const custodyId = await openDeviceCustody({ employeeId: emp.employeeId, itemName, assetTag: a.number, serialNumber: a.serialNumber, assetId: String(a._id), issuedBy: r.userId, at: now, note: input.note }, actor, session);
      const holder = { employeeId: emp.employeeId, userId: emp.userId, name: emp.fullNameAr, custodyId, since: now };
      const res = await ItAsset.updateOne({ _id: a._id, holder: null, retiredAt: null }, { $set: { holder } }, { session });
      if (!res.modifiedCount) throw conflict('تغيّر الجهاز للتو؛ أعد المحاولة');
      await move(req, a._id, 'assigned', null, { holder: emp.fullNameAr, employeeId: emp.employeeId }, input.note ?? '', session, custodyId);
      await recordAudit(actor, { action: 'update', resource: 'it.assets', resourceId: id, after: { holder: emp.fullNameAr, custodyId } }, session);
    });
    if (emp.userId) await notify({ userIds: [emp.userId], type: 'it.asset.assigned', bodyAr: `${itemName} — ${a.number}${a.serialNumber ? ` (${a.serialNumber})` : ''}`, link: `/hr/employees/${emp.employeeId}` });
  } else if (input.kind === 'return') {
    if (!a.holder) throw badRequest('الجهاز ليس لدى أحد');
    if (a.holder.userId && String(a.holder.userId) === r.userId) throw forbidden('لا يسجّل الموظف استرداد جهاز في عهدته؛ يسجّله زميل');
    await withTransaction(async (session) => {
      const res = await ItAsset.updateOne({ _id: a._id, 'holder.custodyId': a.holder!.custodyId }, { $set: { holder: null } }, { session });
      if (!res.modifiedCount) throw conflict('تغيّر الجهاز للتو؛ أعد المحاولة');
      if (a.holder!.custodyId) await closeDeviceCustody({ custodyId: String(a.holder!.custodyId), at: now, condition: input.condition }, actor, session);
      await move(req, a._id, 'returned', { holder: a.holder!.name, employeeId: String(a.holder!.employeeId) }, null, [input.condition, input.note].filter(Boolean).join(' — '), session, a.holder!.custodyId ? String(a.holder!.custodyId) : null);
      await recordAudit(actor, { action: 'update', resource: 'it.assets', resourceId: id, before: { holder: a.holder!.name }, after: { holder: null } }, session);
    });
    if (a.holder.userId) await notify({ userIds: [String(a.holder.userId)], type: 'it.asset.returned', bodyAr: `${a.number}${input.condition ? ` — ${input.condition}` : ''}`, link: `/hr/employees/${a.holder.employeeId}` });
  } else if (input.kind === 'move') {
    await checkLocation(input.location);
    if (String(a.location?.branchId ?? '') === input.location.branchId && String(a.location?.siteId ?? '') === String(input.location.siteId ?? '')) throw badRequest('الجهاز في هذا الموقع أصلاً');
    const names = await locationNames([a.location as ItLocation | null, input.location]);
    await withTransaction(async (session) => {
      await ItAsset.updateOne({ _id: a._id }, { $set: { location: input.location } }, { session });
      await move(req, a._id, 'moved', { location: locationAr(a.location as ItLocation | null, names) || null }, { location: locationAr(input.location, names) }, input.note ?? '', session);
      await recordAudit(actor, { action: 'update', resource: 'it.assets', resourceId: id, after: { location: input.location } }, session);
    });
  } else if (input.kind === 'status') {
    if (a.status === input.status) throw badRequest(`الجهاز «${IT_ASSET_STATUS_AR[input.status]}» أصلاً`);
    await withTransaction(async (session) => {
      const res = await ItAsset.updateOne({ _id: a._id, status: a.status }, { $set: { status: input.status } }, { session });
      if (!res.modifiedCount) throw conflict('تغيّر الجهاز للتو؛ أعد المحاولة');
      await move(req, a._id, 'status', { status: IT_ASSET_STATUS_AR[a.status as ItAssetStatus] }, { status: IT_ASSET_STATUS_AR[input.status] }, input.reason, session);
      await recordAudit(actor, { action: 'update', resource: 'it.assets', resourceId: id, before: { status: a.status }, after: { status: input.status } }, session);
    });
  } else {
    if (a.holder) throw badRequest(`الجهاز لدى ${a.holder.name}؛ استرده قبل الاستبعاد`);
    await withTransaction(async (session) => {
      await ItAsset.updateOne({ _id: a._id, retiredAt: null }, { $set: { retiredAt: now, retiredReason: input.reason } }, { session });
      await move(req, a._id, 'retired', null, null, input.reason, session);
      await recordAudit(actor, { action: 'update', resource: 'it.assets', resourceId: id, after: { retiredAt: now, reason: input.reason } }, session);
    });
  }
  return getAsset(req, id);
}

export async function addMaintenance(req: AuthedRequest, id: string, input: ItMaintenanceInput) {
  requireItStaff(req, 'assets');
  const a = await loadLean(id);
  if (a.retiredAt) throw badRequest('الجهاز مستبعد؛ لا صيانة عليه');
  if (input.day > today()) throw refuse([{ path: 'day', message: 'تاريخ الصيانة لا يكون في المستقبل' }]);
  if (input.byUserId && !(await itUserIds()).includes(input.byUserId)) throw refuse([{ path: 'byUserId', message: 'المنفذ ليس من موظفي التقنية؛ اكتب اسم الجهة بدلاً منه' }]);
  if (input.ticketId && !(await Ticket.exists({ _id: input.ticketId, departmentCode: 'it' }))) throw refuse([{ path: 'ticketId', message: 'الطلب ليس من طلبات التقنية' }]);
  if (input.supersedesId && !(await ItMaintenance.exists({ _id: input.supersedesId, assetId: a._id }))) throw refuse([{ path: 'supersedesId', message: 'السطر المصحَّح ليس من صيانة هذا الجهاز' }]);
  await withTransaction(async (session) => {
    const [m] = await ItMaintenance.create(
      [{ ...input, assetId: a._id, vendorName: input.vendorName ?? '', outcome: input.outcome ?? '', recordedByUserId: req.auth.user._id, recordedByName: req.auth.user.displayNameAr, at: new Date() }],
      { session },
    );
    await claimAttachments(input.attachmentIds ?? [], 'it_asset', id, req.auth.user._id, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.maintenance', resourceId: String(m._id), after: { assetId: id, kind: input.kind, day: input.day } }, session);
  });
  return getAsset(req, id);
}

// ---- Devices received through Procurement (Q13) -------------------------------------------------------------
/**
 * Every received line not set aside, each marked `it` when it is IT's (the owner's walk 2026-12-07, point 4): the
 * purchase was raised by IT, or its purchase-request type is one the owner counts as IT devices
 * (`it.assets.deviceRequestTypes`, empty until the owner names them). The rest are shown only under «كل الاستلامات».
 */
async function deviceLines() {
  const [lines, skips, itDept, types, prcTypes] = await Promise.all([
    receivedDeviceLines(),
    ItReceivedSkip.find().select('orderId lineId').lean(),
    Department.findOne({ code: 'it', deletedAt: null }).select('_id').lean(),
    getSetting('it.assets.deviceRequestTypes'),
    getSetting('procurement.requestTypes'),
  ]);
  const skipped = new Set(skips.map((x) => `${x.orderId}:${x.lineId}`));
  const itId = itDept ? String(itDept._id) : null;
  const deviceTypes = new Set((types ?? []) as string[]);
  const typeAr = new Map(((prcTypes ?? []) as { code: string; nameAr: string }[]).map((x) => [x.code, x.nameAr]));
  const depts = await departmentNames(lines.map((l) => l.departmentId));
  return {
    lines: lines
      .filter((l) => !skipped.has(`${l.orderId}:${l.lineId}`))
      .map((l) => ({
        ...l,
        it: (!!itId && l.departmentId === itId) || (!!l.requestTypeCode && deviceTypes.has(l.requestTypeCode)),
        departmentAr: l.departmentId ? (depts.get(l.departmentId) ?? '') : '',
        requestTypeAr: l.requestTypeCode ? (typeAr.get(l.requestTypeCode) ?? l.requestTypeCode) : '',
      })),
    skipped: skips.length,
    deviceTypesSet: deviceTypes.size > 0,
  };
}

/** «أجهزة مستلمة بانتظار التسجيل»: IT's lines by default; «كل الاستلامات» (`scope=all`) shows every received line. */
export async function receivedQueue(req: AuthedRequest, scope: ItReceivedScope = 'it') {
  requireReader(req, 'received');
  const { lines: all, skipped, deviceTypesSet } = await deviceLines();
  const lines = scope === 'all' ? all : all.filter((l) => l.it);
  const counts = await ItAsset.aggregate<{ _id: { o: Types.ObjectId; l: Types.ObjectId }; n: number }>([
    { $match: { 'source.kind': 'prc_receipt' } },
    { $group: { _id: { o: '$source.orderId', l: '$source.lineId' }, n: { $sum: 1 } } },
  ]);
  const done = new Map(counts.map((c) => [`${c._id.o}:${c._id.l}`, c.n]));
  const items = lines.map((l) => {
    const registered = done.get(`${l.orderId}:${l.lineId}`) ?? 0;
    return { ...l, registered, remaining: Math.max(0, l.accepted - registered) };
  });
  // «في كل الاستلامات N بند آخر»: the other receipts still waiting, for the default view's hint.
  const otherReceipts = all.filter((l) => !l.it && l.accepted > (done.get(`${l.orderId}:${l.lineId}`) ?? 0)).length;
  return { scope, items: items.filter((i) => i.remaining > 0), done: items.filter((i) => i.remaining === 0).length, skipped, otherReceipts, deviceTypesSet };
}

/** A receipt on an order with device lines left to register tells the IT manager once per receipt (Q13). */
export async function notifyReceivedDevices(orderId: string): Promise<void> {
  if (!OID.test(orderId)) return;
  // Only IT's lines (point 4): a receipt of another department's purchase tells nobody in IT.
  const lines = (await deviceLines()).lines.filter((l) => l.orderId === orderId && l.it);
  if (!lines.length) return;
  const registered = await ItAsset.countDocuments({ 'source.orderId': orderId });
  const accepted = lines.reduce((n, l) => n + l.accepted, 0);
  if (accepted <= registered) return;
  await notify({ userIds: await itUserIds(true), type: 'it.asset.received', bodyAr: `${lines[0].orderNumber} — ${accepted - registered} جهاز بانتظار التسجيل`, link: '/it/assets/received' });
}

export async function registerFromReceipt(req: AuthedRequest, input: ItRegisterFromReceiptInput) {
  requireItStaff(req, 'received');
  const line = (await deviceLines()).lines.find((l) => l.orderId === input.orderId && l.lineId === input.lineId);
  if (!line) throw notFound('البند غير موجود بين الأجهزة المستلمة');
  await checkType(input.typeCode);
  await checkLocation(input.location);
  const names = await locationNames([input.location]);
  const registered = await ItAsset.countDocuments({ 'source.orderId': input.orderId, 'source.lineId': input.lineId });
  const remaining = line.accepted - registered;
  if (input.serialNumbers.length > remaining) throw refuse([{ path: 'serialNumbers', message: `المقبول من هذا البند ${line.accepted} وسُجّل منه ${registered}؛ يبقى ${remaining} فقط` }]);
  const keys = input.serialNumbers.map((s) => serialKey(input.typeCode, s));
  const twice = keys.findIndex((k, i) => keys.indexOf(k) !== i);
  if (twice >= 0) throw refuse([{ path: `serialNumbers.${twice}`, message: 'رقم تسلسلي مكرر في القائمة' }]);
  const dups = await ItAsset.find({ serialKey: { $in: keys } }).select('serialKey number').lean();
  if (dups.length) throw refuse(dups.map((d) => ({ path: `serialNumbers.${keys.indexOf(d.serialKey)}`, message: `الرقم التسلسلي مسجل للجهاز ${d.number}` })));
  await withTransaction(async (session) => {
    for (const [i, serial] of input.serialNumbers.entries()) {
      const number = await nextAssetNumber(session);
      const [a] = await ItAsset.create(
        [
          {
            number,
            typeCode: input.typeCode,
            brand: input.brand ?? '',
            model: input.model ?? '',
            serialNumber: serial,
            serialKey: keys[i],
            location: input.location ?? null,
            receivedAt: line.lastReceiptDay ?? today(),
            warrantyEnd: input.warrantyEnd ?? null,
            costHalalas: line.unitPriceHalalas,
            costSource: 'procurement',
            source: { kind: 'prc_receipt', orderId: line.orderId, orderNumber: line.orderNumber, lineId: line.lineId },
            createdByUserId: req.auth.user._id,
          },
        ],
        { session },
      );
      await move(req, a._id, 'registered', null, { status: IT_ASSET_STATUS_AR.working, location: locationAr(input.location, names) || null, order: line.orderNumber }, `من أمر الشراء ${line.orderNumber}`, session);
    }
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.assets', resourceId: `${line.orderNumber}:${line.lineId}`, after: { count: input.serialNumbers.length, orderNumber: line.orderNumber } }, session);
  });
  return receivedQueue(req);
}

/** «ليس جهازاً تقنياً»: the line leaves the queue with its reason; never once a device of it is registered. */
export async function skipReceived(req: AuthedRequest, input: { orderId: string; lineId: string; reason: string }) {
  requireItStaff(req, 'received');
  const line = (await deviceLines()).lines.find((l) => l.orderId === input.orderId && l.lineId === input.lineId);
  if (!line) throw notFound('البند غير موجود بين الأجهزة المستلمة');
  if (await ItAsset.exists({ 'source.orderId': input.orderId, 'source.lineId': input.lineId })) throw badRequest('سُجّل جهاز من هذا البند؛ لا يُستبعد من القائمة');
  await withTransaction(async (session) => {
    await ItReceivedSkip.create([{ ...input, orderNumber: line.orderNumber, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr }], { session });
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.assets', resourceId: `${line.orderNumber}:${line.lineId}`, after: { skipped: line.description, reason: input.reason } }, session);
  });
  return receivedQueue(req);
}

/** Import rows pasted from Excel — the IT manager's; all or nothing, each refusal names its row. */
export async function importAssets(req: AuthedRequest, input: ItAssetImportInput) {
  requireItManager(req, 'استيراد الأجهزة');
  const types = new Map((await assetTypes()).filter((t) => t.active).map((t) => [t.code, t]));
  const errors: { path: string; message: string }[] = [];
  const keys = input.rows.map((x) => serialKey(x.typeCode, x.serialNumber));
  const tags = input.rows.map((x) => x.tag ?? null);
  input.rows.forEach((x, i) => {
    if (!types.has(x.typeCode)) errors.push({ path: `rows.${i}.typeCode`, message: `نوع الجهاز «${x.typeCode}» ليس في قائمة الأنواع` });
    if (keys.indexOf(keys[i]) !== i) errors.push({ path: `rows.${i}.serialNumber`, message: 'رقم تسلسلي مكرر في الملف' });
    if (tags[i] && tags.indexOf(tags[i]) !== i) errors.push({ path: `rows.${i}.tag`, message: 'رقم أصل مكرر في الملف' });
  });
  const [dupSerials, dupTags] = await Promise.all([
    ItAsset.find({ serialKey: { $in: keys } }).select('serialKey number').lean(),
    ItAsset.find({ number: { $in: tags.filter(Boolean) } }).select('number').lean(),
  ]);
  for (const d of dupSerials) errors.push({ path: `rows.${keys.indexOf(d.serialKey)}.serialNumber`, message: `الرقم التسلسلي مسجل للجهاز ${d.number}` });
  for (const d of dupTags) errors.push({ path: `rows.${tags.indexOf(d.number)}.tag`, message: `رقم الأصل ${d.number} مستخدم` });
  if (errors.length) throw refuse(errors.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true })));
  await withTransaction(async (session) => {
    for (const [i, x] of input.rows.entries()) {
      const number = x.tag ?? (await nextAssetNumber(session));
      const [a] = await ItAsset.create(
        [{ number, typeCode: x.typeCode, brand: x.brand ?? '', model: x.model ?? '', serialNumber: x.serialNumber, serialKey: keys[i], receivedAt: x.receivedAt, warrantyEnd: x.warrantyEnd ?? null, costHalalas: x.costHalalas ?? null, costSource: x.costHalalas ? 'recorded' : null, source: { kind: 'import' }, createdByUserId: req.auth.user._id }],
        { session },
      );
      await move(req, a._id, 'registered', null, { status: IT_ASSET_STATUS_AR.working }, 'استيراد', session);
    }
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.assets', resourceId: 'import', after: { count: input.rows.length } }, session);
  });
  return { imported: input.rows.length };
}

export async function employeesForHandover(req: AuthedRequest, q: string) {
  requireItStaff(req, 'assets');
  return { items: (await searchEmployees(q)).map((e) => ({ employeeId: e.employeeId, fullNameAr: e.fullNameAr, employeeNumber: e.employeeNumber, departmentAr: e.departmentAr })) };
}

/** The devices an employee still holds — the end-of-service step reads it (Q31 «أُرجعت الأجهزة»). */
export async function heldBy(employeeId: string) {
  await syncHrReturns();
  return ItAsset.find({ 'holder.employeeId': employeeId, retiredAt: null }).select('number typeCode brand model serialNumber').lean();
}
export async function employeeOfUser(userId: string) {
  return employeeByUser(userId);
}

// ---- «الاشتراكات مع الميزانية على كل جهاز» (Q21) ----------------------------------------------------------------
async function checkSubscription(input: ItSubscriptionInput) {
  const kinds = ((await getSetting('it.subscriptions.kinds')) ?? []) as string[];
  if (!kinds.includes(input.kind)) throw refuse([{ path: 'kind', message: `نوع الاشتراك «${input.kind}» ليس في القائمة` }]);
  if (input.partyId && !(await Party.exists({ _id: input.partyId, roles: 'supplier', deletedAt: null }))) throw refuse([{ path: 'partyId', message: 'المورد ليس في سجل الموردين؛ يُطلب من المالية عبر «طلب إضافة مورد»' }]);
  const ids = [...new Set(input.assetIds)];
  if (ids.length !== input.assetIds.length) throw refuse([{ path: 'assetIds', message: 'جهاز مكرر في القائمة' }]);
  const found = await ItAsset.find({ _id: { $in: ids }, retiredAt: null }).select('_id').lean();
  if (found.length !== ids.length) throw refuse([{ path: 'assetIds', message: 'جهاز غير موجود في السجل أو مستبعد' }]);
  if (input.split === 'per_device') {
    const per = new Set(input.perDevice.map((p) => p.assetId));
    if (per.size !== input.perDevice.length || per.size !== ids.length || ids.some((x) => !per.has(x))) throw refuse([{ path: 'perDevice', message: 'حدّد مبلغاً لكل جهاز في الاشتراك مرة واحدة' }]);
    const sum = input.perDevice.reduce((s, p) => s + p.halalas, 0);
    if (sum !== input.costHalalas) throw refuse([{ path: 'perDevice', message: `مجموع حصص الأجهزة ${(sum / 100).toFixed(2)} ر.س لا يساوي تكلفة الاشتراك ${(input.costHalalas / 100).toFixed(2)} ر.س` }]);
  }
}
/** it3: «رقم الاشتراك» `ITS-#####` (own counter, no year) — the number a Finance request links to (FIN §11; Q21). */
async function nextSubscriptionNumber(session?: ClientSession): Promise<string> {
  const doc = await Counter.findOneAndUpdate({ key: 'ITS' }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after', session: session ?? null }).lean();
  return `ITS-${String(doc!.seq).padStart(5, '0')}`;
}
/** Subscriptions recorded before it3 get their number once, oldest first. */
export async function ensureSubscriptionNumbers(): Promise<void> {
  const missing = await ItSubscription.find({ number: null }).sort({ createdAt: 1, _id: 1 }).select('_id').lean();
  for (const m of missing) await ItSubscription.updateOne({ _id: m._id, number: null }, { $set: { number: await nextSubscriptionNumber() } });
}
async function subscriptionCards(rows: InstanceType<typeof ItSubscription>[], withSpend = false) {
  const [parties, assets] = await Promise.all([
    Party.find({ _id: { $in: rows.map((r) => r.partyId).filter(Boolean) } }).select('legalNameAr').lean(),
    ItAsset.find({ _id: { $in: rows.flatMap((r) => r.assetIds) } }).select('number').lean(),
  ]);
  const pn = new Map(parties.map((p) => [String(p._id), p.legalNameAr]));
  const an = new Map(assets.map((a) => [String(a._id), a.number]));
  const day = today();
  // What Finance approved and paid on requests linked to the subscription — read, never typed (golden rule 5; Q21).
  const spend = withSpend ? await Promise.all(rows.map((s) => spentFacts({ projectRef: { type: 'it_subscription', id: String(s._id) } }))) : rows.map(() => null);
  return rows.map((s, i) => {
    const share = itSubscriptionShares({ costHalalas: s.costHalalas, assetIds: s.assetIds.map(String), split: s.split as 'equal' | 'per_device', perDevice: (s.perDevice ?? []).map((p) => ({ assetId: String(p.assetId), halalas: p.halalas ?? 0 })) });
    const state = s.renewalDate < day ? 'expired' : 'active';
    return {
      _id: String(s._id),
      number: s.number ?? '',
      nameAr: s.nameAr,
      kind: s.kind,
      partyId: s.partyId ? String(s.partyId) : null,
      partyName: s.partyId ? (pn.get(String(s.partyId)) ?? '') : '',
      period: s.period,
      periodAr: IT_SUBSCRIPTION_PERIOD_AR[s.period as 'monthly' | 'yearly'],
      costHalalas: s.costHalalas,
      startDate: s.startDate,
      renewalDate: s.renewalDate,
      state,
      stateAr: IT_SUBSCRIPTION_STATE_AR[state],
      split: s.split,
      devices: s.assetIds.map((id) => ({ assetId: String(id), number: an.get(String(id)) ?? '', shareHalalas: share.get(String(id)) ?? 0 })),
      notes: s.notes,
      spend: spend[i],
    };
  });
}
export async function listSubscriptions(req: AuthedRequest) {
  const r = requireReader(req, 'subscriptions');
  await ensureSubscriptionNumbers();
  const rows = await ItSubscription.find({ deletedAt: null }).sort({ renewalDate: 1 });
  return { canEdit: r.staff, items: await subscriptionCards(rows, true) };
}
export async function createSubscription(req: AuthedRequest, input: ItSubscriptionInput) {
  requireItStaff(req, 'subscriptions');
  await checkSubscription(input);
  const [s] = await withTransaction(async (session) => {
    const made = await ItSubscription.create([{ ...input, number: await nextSubscriptionNumber(session), perDevice: input.split === 'per_device' ? input.perDevice : [], createdByUserId: req.auth.user._id }], { session });
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.subscriptions', resourceId: String(made[0]._id), after: { nameAr: input.nameAr, costHalalas: input.costHalalas, devices: input.assetIds.length } }, session);
    return made;
  });
  return (await subscriptionCards([s]))[0];
}
export async function updateSubscription(req: AuthedRequest, id: string, input: ItSubscriptionInput) {
  requireItStaff(req, 'subscriptions');
  const s = OID.test(id) ? await ItSubscription.findOne({ _id: id, deletedAt: null }) : null;
  if (!s) throw notFound('الاشتراك غير موجود');
  await checkSubscription(input);
  const before = s.toObject();
  s.set({ ...input, perDevice: input.split === 'per_device' ? input.perDevice : [] });
  await withTransaction(async (session) => {
    await s.save({ session });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.subscriptions', resourceId: id, before: { costHalalas: before.costHalalas, assetIds: before.assetIds, renewalDate: before.renewalDate }, after: { costHalalas: input.costHalalas, assetIds: input.assetIds, renewalDate: input.renewalDate } }, session);
  });
  return (await subscriptionCards([s]))[0];
}

// ---- Alerts (Q16): nothing on an empty number of days -------------------------------------------------------
export async function runItAssetAlerts(now = new Date()): Promise<{ warranty: number; preventive: number; renewals: number }> {
  const day = riyadhDate(now);
  const out = { warranty: 0, preventive: 0, renewals: 0 };
  const managers = await itUserIds(true);
  const staff = await itUserIds();
  const [wDays, pDays, sDays] = await Promise.all([warrantyAlertDays(), preventiveDays(), getSetting('it.subscriptions.renewalAlertDays')]);
  if (wDays) {
    const soon = await ItAsset.find({ retiredAt: null, warrantyEnd: { $gte: day, $lte: addDays(day, wDays) } }).lean();
    for (const a of soon.filter((x) => x.alertedWarrantyFor !== x.warrantyEnd)) {
      const res = await ItAsset.updateOne({ _id: a._id, alertedWarrantyFor: a.alertedWarrantyFor }, { $set: { alertedWarrantyFor: a.warrantyEnd } });
      if (!res.modifiedCount) continue;
      await notify({ userIds: managers, type: 'it.asset.warranty', bodyAr: `${a.number} — ينتهي الضمان ${a.warrantyEnd}`, link: `/it/assets/${a._id}` });
      out.warranty++;
    }
  }
  const typed = Object.entries(pDays).filter(([, d]) => !!d) as [string, number][];
  if (typed.length) {
    const assets = await ItAsset.find({ retiredAt: null, typeCode: { $in: typed.map(([t]) => t) } }).lean();
    const lastByAsset = new Map(
      (await ItMaintenance.aggregate<{ _id: Types.ObjectId; day: string }>([{ $match: { kind: 'preventive', assetId: { $in: assets.map((a) => a._id) } } }, { $group: { _id: '$assetId', day: { $max: '$day' } } }])).map((x) => [String(x._id), x.day]),
    );
    for (const a of assets) {
      const every = typed.find(([t]) => t === a.typeCode)![1];
      const due = addDays(lastByAsset.get(String(a._id)) ?? a.receivedAt, every);
      if (due > day || a.alertedPreventiveFor === due) continue;
      const res = await ItAsset.updateOne({ _id: a._id, alertedPreventiveFor: a.alertedPreventiveFor }, { $set: { alertedPreventiveFor: due } });
      if (!res.modifiedCount) continue;
      await notify({ userIds: staff, type: 'it.asset.preventive', bodyAr: `${a.number} — صيانة وقائية مستحقة منذ ${due}`, link: `/it/assets/${a._id}` });
      out.preventive++;
    }
  }
  if (sDays) {
    const subs = await ItSubscription.find({ deletedAt: null, renewalDate: { $gte: day, $lte: addDays(day, sDays) } }).lean();
    for (const s of subs.filter((x) => x.alertedRenewalFor !== x.renewalDate)) {
      const res = await ItSubscription.updateOne({ _id: s._id, alertedRenewalFor: s.alertedRenewalFor }, { $set: { alertedRenewalFor: s.renewalDate } });
      if (!res.modifiedCount) continue;
      await notify({ userIds: managers, type: 'it.subscription.renewal', bodyAr: `${s.nameAr} — التجديد ${s.renewalDate}`, link: `/it/subscriptions` });
      out.renewals++;
    }
  }
  await syncHrReturns();
  return out;
}
