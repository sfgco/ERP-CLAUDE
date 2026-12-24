import { type Types, type ClientSession } from 'mongoose';
import {
  OPS_BOOKING_STATE_AR,
  OPS_VEHICLE_STATUS_AR,
  type CreateOpsVehicleInput,
  type OpsAvailabilityQuery,
  type OpsBookingInput,
  type OpsBookingState,
  type OpsVehicleStatus,
  type UpdateOpsVehicleInput,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { actorFrom } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { User } from '../../core/auth/model';
import { Branch, Site } from '../../core/org/model';
import { withTransaction, type Id } from '../../db';
import { OID, opsReach, userNames } from './access';
import { OpsContainer, OpsJob, OpsVehicle, OpsVehicleBooking, OpsVehicleEvent, OpsVisit } from './model';

/**
 * Vehicles and their bookings [OPS §2.3 ثالثاً; DECISIONS §28 Q4] and «تحديد التوفر حسب المنطقة» [§2.3 رابعاً; Q5].
 * «في مهمة» is never typed: it comes from a booking running now. The manager adds and retires vehicles; the desk books
 * them and marks one under maintenance.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const LIVE: OpsBookingState[] = ['booked', 'in_progress'];

async function assertReader(req: AuthedRequest) {
  const r = await opsReach(req, 'ops.vehicles');
  if (!r.reader) throw forbidden('سجل المركبات لقسم التشغيل');
  return r;
}
/** The status shown: a running booking makes it «في مهمة». */
async function displayStatus(rows: Row[], now = new Date()): Promise<Map<string, OpsVehicleStatus>> {
  const running = await OpsVehicleBooking.find({ vehicleId: { $in: rows.map((v) => v._id) }, state: { $in: LIVE }, from: { $lte: now }, to: { $gt: now } }).select('vehicleId').lean();
  const busy = new Set(running.map((b) => String(b.vehicleId)));
  return new Map(rows.map((v) => [String(v._id), v.status === 'available' && busy.has(String(v._id)) ? 'on_mission' : (v.status as OpsVehicleStatus)]));
}
export async function vehicleCards(rows: Row[], now = new Date()) {
  const [status, names] = await Promise.all([displayStatus(rows, now), userNames(rows.map((v) => v.driverUserId))]);
  return rows.map((v) => {
    const s = status.get(String(v._id)) ?? (v.status as OpsVehicleStatus);
    return {
      _id: String(v._id),
      plate: v.plate as string,
      typeLabel: v.typeLabel as string,
      serviceTypes: (v.serviceTypes ?? []) as string[],
      capacity: v.capacity?.value != null ? { value: v.capacity.value as number, unit: v.capacity.unit as string } : null,
      homeSiteId: v.homeSiteId ? String(v.homeSiteId) : null,
      homeRegion: (v.homeRegion ?? '') as string,
      homeCity: (v.homeCity ?? '') as string,
      serviceAreas: (v.serviceAreas ?? []).map((a: Row) => ({ region: a.region as string, city: (a.city ?? '') as string })),
      status: s,
      statusAr: OPS_VEHICLE_STATUS_AR[s],
      statusReason: (v.statusReason ?? '') as string,
      driverUserId: v.driverUserId ? String(v.driverUserId) : null,
      driverName: v.driverUserId ? (names.get(String(v.driverUserId)) ?? '') : '',
    };
  });
}

async function assertDriver(id?: string | null) {
  if (!id) return;
  const ok = await User.exists({ _id: id, status: 'active', deletedAt: null });
  if (!ok) throw badRequest('السائق أو الموظف المسؤول غير موجود', [{ path: 'driverUserId', message: 'اختر موظفاً على رأس العمل' }]);
}
async function homeOf(input: { homeSiteId?: string; homeRegion?: string; homeCity?: string }) {
  if (!input.homeSiteId) return {};
  const site = OID.test(input.homeSiteId) ? await Site.findOne({ _id: input.homeSiteId, deletedAt: null }).lean() : null;
  if (!site) throw badRequest('الموقع غير موجود', [{ path: 'homeSiteId', message: 'اختر موقعاً' }]);
  const branch = await Branch.findById(site.branchId).select('region city').lean();
  return { homeRegion: input.homeRegion ?? branch?.region, homeCity: input.homeCity ?? branch?.city };
}

export async function listVehicles(req: AuthedRequest, q: { region?: string; status?: string }) {
  const r = await assertReader(req);
  const f: Record<string, unknown> = { deletedAt: null };
  if (q.region) f.$or = [{ homeRegion: q.region }, { 'serviceAreas.region': q.region }];
  const rows = await OpsVehicle.find(f).sort({ plate: 1 }).lean();
  let items = await vehicleCards(rows);
  if (q.status) items = items.filter((v) => v.status === q.status);
  return { items, total: items.length, types: (await getSetting('ops.vehicleTypes')) as string[], can: { add: r.manager, book: r.desk } };
}
export async function getVehicle(req: AuthedRequest, id: string) {
  const r = await assertReader(req);
  const v = OID.test(id) ? await OpsVehicle.findOne({ _id: id, deletedAt: null }).lean() : null;
  if (!v) throw notFound();
  const [card] = await vehicleCards([v]);
  const [bookings, events] = await Promise.all([OpsVehicleBooking.find({ vehicleId: v._id }).sort({ from: -1 }).limit(100).lean(), OpsVehicleEvent.find({ vehicleId: v._id }).sort({ at: 1 }).lean()]);
  return { ...card, bookings: await bookingCards(bookings), events: events.map((e) => ({ _id: String(e._id), type: e.type, from: e.from ?? null, to: e.to ?? null, note: e.note ?? '', bookedFrom: e.bookedFrom ?? null, bookedTo: e.bookedTo ?? null, byName: e.byName ?? '', at: e.at })), can: { edit: r.manager, status: r.desk, retire: r.manager, book: r.desk } };
}
export async function bookingCards(rows: Row[]) {
  const visits = await OpsVisit.find({ _id: { $in: rows.map((b) => b.visitId).filter(Boolean) } }).select('number beneficiaryName').lean();
  const vmap = new Map(visits.map((v) => [String(v._id), v]));
  const names = await userNames(rows.map((b) => b.driverUserId));
  return rows.map((b) => ({ _id: String(b._id), vehicleId: String(b.vehicleId), from: b.from as Date, to: b.to as Date, state: b.state as OpsBookingState, stateAr: OPS_BOOKING_STATE_AR[b.state as OpsBookingState], visitId: b.visitId ? String(b.visitId) : null, visitNumber: b.visitId ? (vmap.get(String(b.visitId))?.number ?? '') : '', beneficiaryName: b.visitId ? (vmap.get(String(b.visitId))?.beneficiaryName ?? '') : '', driverName: b.driverUserId ? (names.get(String(b.driverUserId)) ?? '') : '', notes: (b.notes ?? '') as string }));
}

export async function createVehicle(req: AuthedRequest, input: CreateOpsVehicleInput) {
  if (!(await opsReach(req)).manager) throw forbidden('إضافة المركبات لمدير التشغيل');
  await assertDriver(input.driverUserId);
  const plate = input.plate.toUpperCase();
  if (await OpsVehicle.exists({ plate })) throw conflict('رقم المركبة مسجل من قبل');
  const v = await OpsVehicle.create({ ...input, plate, ...(await homeOf(input)) });
  await OpsVehicleEvent.create({ vehicleId: v._id, type: 'created', to: plate, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr });
  await recordAudit(actorFrom(req), { action: 'create', resource: 'ops.vehicles', resourceId: String(v._id), after: { plate, typeLabel: input.typeLabel } });
  return getVehicle(req, String(v._id));
}
export async function updateVehicle(req: AuthedRequest, id: string, input: UpdateOpsVehicleInput) {
  if (!(await opsReach(req)).manager) throw forbidden('تعديل بيانات المركبات لمدير التشغيل');
  const v = OID.test(id) ? await OpsVehicle.findOne({ _id: id, deletedAt: null }).lean() : null;
  if (!v) throw notFound();
  await assertDriver(input.driverUserId);
  const set: Record<string, unknown> = { ...input, ...(input.homeSiteId ? await homeOf(input) : {}) };
  if (input.plate) set.plate = input.plate.toUpperCase();
  await OpsVehicle.updateOne({ _id: id }, { $set: set });
  if (input.driverUserId !== undefined && String(input.driverUserId ?? '') !== String(v.driverUserId ?? '')) {
    const names = await userNames([v.driverUserId, input.driverUserId]);
    await OpsVehicleEvent.create({ vehicleId: v._id, type: 'driver', from: v.driverUserId ? names.get(String(v.driverUserId)) : undefined, to: input.driverUserId ? names.get(input.driverUserId) : 'بدون', byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr });
  }
  await recordAudit(actorFrom(req), { action: 'update', resource: 'ops.vehicles', resourceId: id, before: v, after: input });
  return getVehicle(req, id);
}
/** Under maintenance (the desk) or not available / back (the manager retires); a reason except when it is back. */
export async function setVehicleStatus(req: AuthedRequest, id: string, input: { status: 'available' | 'maintenance' | 'unavailable'; reason?: string }) {
  const r = await opsReach(req);
  if (input.status === 'unavailable' ? !r.manager : !r.desk) throw forbidden(input.status === 'unavailable' ? 'إيقاف المركبة لمدير التشغيل' : undefined);
  const v = OID.test(id) ? await OpsVehicle.findOne({ _id: id, deletedAt: null }).lean() : null;
  if (!v) throw notFound();
  if (input.status !== 'available' && !input.reason?.trim()) throw badRequest('اذكر السبب', [{ path: 'reason', message: 'السبب مطلوب' }]);
  if (v.status === 'unavailable' && !r.manager) throw forbidden('إعادة المركبة الموقوفة لمدير التشغيل');
  await OpsVehicle.updateOne({ _id: id }, { $set: { status: input.status, statusReason: input.reason?.trim() ?? null } });
  await OpsVehicleEvent.create({ vehicleId: v._id, type: 'status', from: OPS_VEHICLE_STATUS_AR[v.status as OpsVehicleStatus], to: OPS_VEHICLE_STATUS_AR[input.status], note: input.reason, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'ops.vehicles', resourceId: id, before: { status: v.status }, after: input });
  return getVehicle(req, id);
}

/** «جدول المهام والحجوزات»: no overlapping booking; not while under maintenance or not available. */
export async function bookVehicle(req: AuthedRequest, input: OpsBookingInput) {
  if (!(await opsReach(req)).desk) throw forbidden('حجز المركبات لموظفي التشغيل');
  const from = new Date(input.from);
  const to = new Date(input.to);
  if (to <= from) throw badRequest('نهاية الحجز بعد بدايته', [{ path: 'to', message: 'اختر وقتاً بعد البداية' }]);
  const v = OID.test(input.vehicleId) ? await OpsVehicle.findOne({ _id: input.vehicleId, deletedAt: null }).lean() : null;
  if (!v) throw badRequest('المركبة غير موجودة', [{ path: 'vehicleId', message: 'اختر مركبة' }]);
  if (v.status !== 'available') throw badRequest(`المركبة ${OPS_VEHICLE_STATUS_AR[v.status as OpsVehicleStatus]}`, [{ path: 'vehicleId', message: 'اختر مركبة متاحة' }]);
  const visit = input.visitId ? await OpsVisit.findOne({ _id: input.visitId, deletedAt: null }).lean() : null;
  if (input.visitId && !visit) throw badRequest('الزيارة غير موجودة', [{ path: 'visitId', message: 'اختر زيارة' }]);
  const driver = input.driverUserId ?? (v.driverUserId ? String(v.driverUserId) : undefined);
  await assertDriver(driver);
  const b = await withTransaction(async (session) => {
    // The overlap check and the insert run in one transaction; a concurrent booking of the same window loses with 409.
    const clash = await OpsVehicleBooking.exists({ vehicleId: v._id, state: { $in: LIVE }, from: { $lt: to }, to: { $gt: from } }).session(session ?? null);
    if (clash) throw conflict('المركبة محجوزة في هذا الوقت');
    await OpsVehicle.updateOne({ _id: v._id }, { $inc: { __bookingVersion: 1 } }, { session, strict: false });
    const [doc] = await OpsVehicleBooking.create([{ vehicleId: v._id, from, to, visitId: visit?._id, driverUserId: driver, state: 'booked', notes: input.notes, byUserId: req.auth.user._id }], { session });
    if (visit) await OpsVisit.updateOne({ _id: visit._id }, { $set: { vehicleBookingId: doc._id } }, { session });
    // The window is kept as dates; the page shows them in its own format (QA-e SUS-2).
    await OpsVehicleEvent.create([{ vehicleId: v._id, type: 'booked', bookedFrom: from, bookedTo: to, note: visit?.number, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr }], { session });
    await recordAudit(actorFrom(req), { action: 'create', resource: 'ops.vehicles.bookings', resourceId: String(doc._id), after: { plate: v.plate, from, to, visit: visit?.number } }, session);
    return doc;
  });
  if (driver && driver !== String(req.auth.user._id)) await notify({ userIds: [driver], type: 'ops.vehicle.booked', bodyAr: `${v.plate}${visit ? ` — ${visit.number} — ${visit.beneficiaryName ?? ''}` : ''}`, link: visit ? `/ops/visits/${visit._id}` : `/ops/vehicles/${v._id}`, data: { bookingId: String(b._id) } });
  return getVehicle(req, String(v._id));
}
export async function cancelBooking(req: AuthedRequest, id: string, reason?: string) {
  if (!(await opsReach(req)).desk) throw forbidden();
  const b = OID.test(id) ? await OpsVehicleBooking.findById(id).lean() : null;
  if (!b) throw notFound();
  if (!reason?.trim()) throw badRequest('اذكر السبب', [{ path: 'reason', message: 'السبب مطلوب' }]);
  const upd = await OpsVehicleBooking.updateOne({ _id: id, state: 'booked' }, { $set: { state: 'cancelled', cancelledReason: reason.trim() } });
  if (upd.modifiedCount !== 1) throw badRequest('لا يُلغى إلا حجز لم يبدأ');
  if (b.visitId) await OpsVisit.updateOne({ _id: b.visitId, vehicleBookingId: b._id }, { $unset: { vehicleBookingId: 1 } });
  await OpsVehicleEvent.create({ vehicleId: b.vehicleId, type: 'booking_cancelled', note: reason.trim(), byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr });
  return getVehicle(req, String(b.vehicleId));
}
/** The booking of a visit follows it: started with the visit, finished when it ends. */
export async function followVisitBooking(visitId: Id, state: 'in_progress' | 'finished' | 'cancelled', session?: ClientSession) {
  await OpsVehicleBooking.updateOne({ visitId, state: { $in: LIVE } }, { $set: { state } }, { session });
}

// ------------------------------------------------------------------------------------------------
// «تحديد التوفر حسب المنطقة» [OPS §2.3 رابعاً; Q5]
// ------------------------------------------------------------------------------------------------
const toRad = (d: number) => (d * Math.PI) / 180;
/** Straight-line distance in km (no maps provider — Q5, Q6). */
export function km(a: { lat?: number | null; lng?: number | null }, b: { lat?: number | null; lng?: number | null }): number | null {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

/**
 * The region asked for first, then the other regions grouped, nearest first by straight-line distance when both sides
 * have coordinates. Moving a resource is the manager's decision (a «نقل بين المواقع» movement, a booking from another
 * site); nothing here invents a transport rule, a distance limit or a cost.
 */
export async function availability(req: AuthedRequest, q: OpsAvailabilityQuery) {
  await assertReader(req);
  const at = q.at ? new Date(q.at) : new Date();
  const until = new Date(at.getTime() + q.hours * 3600_000);
  const target = { lat: q.lat ?? null, lng: q.lng ?? null };
  // Containers: available now, by region (and city), of the type asked for.
  const cf: Record<string, unknown> = { deletedAt: null, status: 'available' };
  if (q.typeLabel) cf.typeLabel = q.typeLabel;
  const containers = await OpsContainer.find(cf).select('number typeLabel location').lean();
  const group = new Map<string, { region: string; count: number; cities: Map<string, number>; nearestKm: number | null }>();
  for (const c of containers) {
    const region = c.location?.region ?? '';
    const g = group.get(region) ?? { region, count: 0, cities: new Map(), nearestKm: null };
    g.count++;
    const city = c.location?.city ?? '';
    g.cities.set(city, (g.cities.get(city) ?? 0) + 1);
    const d = km(target, { lat: c.location?.lat, lng: c.location?.lng });
    if (d !== null && (g.nearestKm === null || d < g.nearestKm)) g.nearestKm = d;
    group.set(region, g);
  }
  const inRegion = group.get(q.region);
  const inCity = q.city ? (inRegion?.cities.get(q.city) ?? 0) : (inRegion?.count ?? 0);
  const others = [...group.values()]
    .filter((g) => g.region !== q.region)
    .map((g) => ({ region: g.region, count: g.count, nearestKm: g.nearestKm }))
    .sort((a, b) => (a.nearestKm ?? Infinity) - (b.nearestKm ?? Infinity) || b.count - a.count);
  // Vehicles: available (not under maintenance or stopped) with no booking in the window, serving the region or based there.
  const vehicles = await OpsVehicle.find({ deletedAt: null, status: 'available', ...(q.vehicleType ? { typeLabel: q.vehicleType } : {}) }).lean();
  const busy = new Set((await OpsVehicleBooking.find({ vehicleId: { $in: vehicles.map((v) => v._id) }, state: { $in: LIVE }, from: { $lt: until }, to: { $gt: at } }).select('vehicleId').lean()).map((b) => String(b.vehicleId)));
  const free = vehicles.filter((v) => !busy.has(String(v._id)));
  const sites = await Site.find({ _id: { $in: free.map((v) => v.homeSiteId).filter(Boolean) } }).select('location').lean();
  const siteAt = new Map(sites.map((s) => [String(s._id), { lng: s.location?.coordinates?.[0], lat: s.location?.coordinates?.[1] }]));
  const serves = (v: Row, region: string) => v.homeRegion === region || (v.serviceAreas ?? []).some((a: Row) => a.region === region && (!q.city || !a.city || a.city === q.city));
  const cards = await vehicleCards(free, at);
  const withKm = cards.map((c, i) => ({ ...c, km: km(target, siteAt.get(String(free[i].homeSiteId)) ?? {}) }));
  const vIn = withKm.filter((_, i) => serves(free[i], q.region));
  const vOut = withKm
    .filter((_, i) => !serves(free[i], q.region))
    .sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity));
  return {
    at,
    until,
    containers: { region: q.region, available: inRegion?.count ?? 0, inCity, enough: (q.city ? inCity : (inRegion?.count ?? 0)) >= q.count, byCity: inRegion ? [...inRegion.cities.entries()].map(([city, count]) => ({ city, count })) : [], otherRegions: others },
    vehicles: { inRegion: vIn, otherRegions: vOut, enough: vIn.length > 0 },
  };
}

/** «صفحة إدارة توصيل الحاويات» [OPS §2.3 خامساً, §8.3]: requests that need containers, what is reserved, delivered, due back. */
export async function deliveries(req: AuthedRequest) {
  await assertReader(req);
  const jobs = await OpsJob.find({ sourceType: 'sales_request', serviceType: { $in: ['containerRental', 'containerSale', 'cleaningContract'] }, phase: { $in: ['new', 'in_progress', 'waiting', 'completed'] } }).sort({ referredAt: -1 }).limit(200).lean();
  const ids = jobs.map((j) => j.sourceId);
  const [reserved, delivered] = await Promise.all([
    OpsContainer.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { deletedAt: null, status: 'reserved', 'reservedFor.sourceId': { $in: ids } } }, { $group: { _id: '$reservedFor.sourceId', n: { $sum: 1 } } }]),
    OpsContainer.aggregate<{ _id: Types.ObjectId; n: number; due: number }>([{ $match: { deletedAt: null, status: 'delivered', 'holder.sourceId': { $in: ids } } }, { $group: { _id: '$holder.sourceId', n: { $sum: 1 }, due: { $sum: { $cond: [{ $lt: ['$expectedReturnAt', new Date()] }, 1, 0] } } } }]),
  ]);
  const r = new Map(reserved.map((x) => [String(x._id), x.n]));
  const d = new Map(delivered.map((x) => [String(x._id), x]));
  return {
    items: jobs.map((j) => ({ sourceType: j.sourceType, sourceId: String(j.sourceId), number: j.number, serviceAr: j.serviceAr ?? '', beneficiaryName: j.beneficiary?.name ?? '', region: j.site?.region ?? '', city: j.site?.city ?? '', stateAr: j.stateAr ?? j.state, phase: j.phase, reserved: r.get(String(j.sourceId)) ?? 0, delivered: d.get(String(j.sourceId))?.n ?? 0, returnDue: d.get(String(j.sourceId))?.due ?? 0 })),
  };
}
