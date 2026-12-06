import type { ClientSession } from 'mongoose';
import { normalizeArabic } from '@eayni/shared';
import type { Actor } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { Department } from '../../core/org/model';
import { Custody, Employee } from './model';
import { ON_DUTY_STATUSES } from './service';

/**
 * HR's custody functions for IT's device register [HR §3.3 «سجل العهد»; IT §7.3 «الموظف المستلم»; DECISIONS §11.8,
 * §32 Q14]. The device is IT's record; who holds it is HR's custody row, written here, by HR's folder, with the
 * `assetId` HR kept for it. The employee sees the row in «عهدي» as any other custody.
 */
export interface EmployeeCard {
  employeeId: string;
  userId: string | null;
  fullNameAr: string;
  employeeNumber: string;
  departmentId: string | null;
  departmentAr: string;
  onDuty: boolean;
}

export async function employeeCards(ids: readonly unknown[]): Promise<Map<string, EmployeeCard>> {
  const list = [...new Set(ids.filter(Boolean).map(String))];
  if (!list.length) return new Map();
  const rows = await Employee.find({ _id: { $in: list } }).select('fullNameAr employeeNumber userId departmentId status').lean();
  const depts = new Map((await Department.find({ _id: { $in: rows.map((r) => r.departmentId) } }).select('nameAr').lean()).map((d) => [String(d._id), d.nameAr]));
  return new Map(
    rows.map((e) => [
      String(e._id),
      {
        employeeId: String(e._id),
        userId: e.userId ? String(e.userId) : null,
        fullNameAr: e.fullNameAr,
        employeeNumber: e.employeeNumber,
        departmentId: e.departmentId ? String(e.departmentId) : null,
        departmentAr: depts.get(String(e.departmentId)) ?? '',
        onDuty: (ON_DUTY_STATUSES as readonly string[]).includes(e.status as string),
      },
    ]),
  );
}

/** Employees on duty, searched by name or number — the hand-over picker. Names and numbers only. */
export async function searchEmployees(q: string, limit = 20): Promise<EmployeeCard[]> {
  const f: Record<string, unknown> = { status: { $in: ON_DUTY_STATUSES }, deletedAt: null };
  const rows = await Employee.find(f).select('_id fullNameAr employeeNumber').sort({ fullNameAr: 1 }).limit(2000).lean();
  const needle = normalizeArabic(q.trim());
  const hit = rows.filter((e) => !needle || normalizeArabic(`${e.fullNameAr} ${e.employeeNumber}`).includes(needle)).slice(0, limit);
  const cards = await employeeCards(hit.map((e) => e._id));
  return hit.map((e) => cards.get(String(e._id))!).filter(Boolean);
}
/**
 * IT it5 [IT §7.5 «الوصول»; DECISIONS §32 Q27]: the user accounts of employees whose service ended («مستقيل» /
 * «منتهي الخدمة») — read by IT's security panel to show the ones still active. HR's data, read only.
 */
export async function endedServiceUsers(): Promise<{ userId: string; fullNameAr: string; status: string }[]> {
  const rows = await Employee.find({ status: { $in: ['resigned', 'terminated'] }, userId: { $ne: null }, deletedAt: null }).select('userId fullNameAr status').lean();
  return rows.map((e) => ({ userId: String(e.userId), fullNameAr: e.fullNameAr, status: String(e.status) }));
}

export async function employeeByUser(userId: string): Promise<string | null> {
  const e = await Employee.findOne({ userId }).select('_id').lean();
  return e ? String(e._id) : null;
}

/** Hand a device over: a new custody row with the device's tag, serial and id. */
export async function openDeviceCustody(
  input: { employeeId: string; itemName: string; assetTag: string; serialNumber: string; assetId: string; issuedBy: string; at: Date; note?: string },
  actor: Actor,
  session?: ClientSession,
): Promise<string> {
  const [c] = await Custody.create(
    [{ employeeId: input.employeeId, itemName: input.itemName, assetTag: input.assetTag, serialNumber: input.serialNumber, assetId: input.assetId, issuedAt: input.at, issuedBy: input.issuedBy, notes: input.note }],
    session ? { session } : {},
  );
  await recordAudit(actor, { action: 'create', resource: 'hr.custody', resourceId: String(c._id), after: { employeeId: input.employeeId, itemName: input.itemName, assetTag: input.assetTag, assetId: input.assetId }, meta: { by: 'it.assets' } }, session);
  return String(c._id);
}

/** Take a device back: the custody row is closed (once). */
export async function closeDeviceCustody(input: { custodyId: string; at: Date; condition?: string }, actor: Actor, session?: ClientSession): Promise<void> {
  const res = await Custody.updateOne({ _id: input.custodyId, returnedAt: null }, { $set: { returnedAt: input.at, ...(input.condition ? { condition: input.condition } : {}) } }, session ? { session } : {});
  if (res.modifiedCount) await recordAudit(actor, { action: 'update', resource: 'hr.custody', resourceId: input.custodyId, after: { returnedAt: input.at, condition: input.condition }, meta: { by: 'it.assets' } }, session);
}

/** Custody rows HR closed itself (the end-of-service custody return, HR's own return screen) — IT records the return. */
export async function returnedCustodies(ids: readonly unknown[]): Promise<Map<string, { returnedAt: Date; condition: string }>> {
  const list = [...new Set(ids.filter(Boolean).map(String))];
  if (!list.length) return new Map();
  const rows = await Custody.find({ _id: { $in: list }, returnedAt: { $ne: null } }).select('returnedAt condition').lean();
  return new Map(rows.map((r) => [String(r._id), { returnedAt: r.returnedAt as Date, condition: (r.condition ?? '') as string }]));
}
