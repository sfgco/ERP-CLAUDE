import type { ClientSession } from 'mongoose';
import type { TargetClassificationKind, TargetDirection, TargetEditorRole, TargetPeriodKind, TargetSource, TargetUnit } from '@eayni/shared';
import { nextNumber } from '../numbering/service';
import { badRequest, conflict } from '../http/errors';
import { periodBounds } from '../kpi/service';
import { Target, TargetVersion, type TargetDoc } from './model';

/**
 * The one target store's service [GOV §1.4, §1.5; DECISIONS §34 Q16]: Governance, Business Development and the modules
 * write targets only through these functions, so a cell has one record and one history. Callers check who may write.
 */
export interface TargetCell {
  source: TargetSource;
  year: number;
  periodKind: TargetPeriodKind;
  period: string;
  siteId?: string | null;
  /** Null only for a module's own target when the org chart has no row for its department yet. */
  departmentId: string | null;
  departmentCode: string;
  classification?: { kind: TargetClassificationKind; ref: string; labelAr: string } | null;
  measure: string;
  unit: TargetUnit;
  direction: TargetDirection;
  scope?: { userId?: string; dimension?: string; dimensionKey?: string; projectId?: string; campaignId?: string; platform?: string } | null;
}
export interface TargetValues {
  minValue: number | null;
  maxValue: number | null;
  developmentActions?: string;
}
export interface TargetEditor {
  userId: string;
  name: string;
  role: TargetEditorRole;
}

/**
 * The unique business key of a cell (Q16): two records for the same cell are impossible, whoever writes it — Governance,
 * Business Development or the owning module (answer a: one record, never two copies), so the writer is not part of it.
 */
export function targetKey(c: Pick<TargetCell, 'measure' | 'period' | 'siteId' | 'departmentCode' | 'classification' | 'scope'>): string {
  const s = c.scope ?? {};
  return [
    c.measure,
    c.period,
    c.siteId ?? '-',
    c.departmentCode,
    c.classification ? `${c.classification.kind}:${c.classification.ref}` : '-',
    s.userId ?? '-',
    s.dimension ?? '-',
    s.dimensionKey ?? '-',
    s.projectId ?? '-',
    s.campaignId ?? '-',
    s.platform ?? '-',
  ].join('|');
}

/** Start and end (exclusive) of a target period in Riyadh time: `YYYY-MM`, `YYYY-Qn` or `YYYY`. */
export function targetPeriodBounds(period: string): { from: Date; to: Date } {
  const q = /^(\d{4})-Q([1-4])$/.exec(period);
  if (q) {
    const first = (Number(q[2]) - 1) * 3 + 1;
    return { from: periodBounds(`${q[1]}-${String(first).padStart(2, '0')}`).from, to: periodBounds(`${q[1]}-${String(first + 2).padStart(2, '0')}`).to };
  }
  if (/^\d{4}$/.test(period)) return { from: periodBounds(`${period}-01`).from, to: periodBounds(`${period}-12`).to };
  return periodBounds(period);
}
/** The months of a target period (`YYYY-MM`). */
export function targetMonths(period: string): string[] {
  const q = /^(\d{4})-Q([1-4])$/.exec(period);
  if (q) {
    const first = (Number(q[2]) - 1) * 3 + 1;
    return [first, first + 1, first + 2].map((m) => `${q[1]}-${String(m).padStart(2, '0')}`);
  }
  if (/^\d{4}$/.test(period)) return Array.from({ length: 12 }, (_, i) => `${period}-${String(i + 1).padStart(2, '0')}`);
  return [period];
}

/**
 * Achievement against a minimum and a maximum (plan §8.4; Q17). Higher is better: the minimum is the target — below it
 * «دون المستهدف», above the maximum (when set) «متجاوز», otherwise «محقق»; achievement = actual ÷ minimum, gap = what is
 * missing to the minimum. Lower is better: the maximum is the limit — above it «دون المستهدف», under the minimum (when
 * set) «متجاوز»; achievement = maximum ÷ actual, gap = what is over the maximum.
 */
export function targetStatus(actual: number | null, minValue: number | null, maxValue: number | null, direction: TargetDirection) {
  if (actual === null) return { status: 'no_data' as const, achievementBp: null as number | null, gap: null as number | null };
  if (direction === 'higher') {
    const status = minValue !== null && actual < minValue ? 'below' : maxValue !== null && actual > maxValue ? 'exceeded' : 'achieved';
    return { status: status as 'below' | 'achieved' | 'exceeded', achievementBp: minValue ? Math.round((actual / minValue) * 10_000) : null, gap: minValue !== null ? Math.max(0, minValue - actual) : 0 };
  }
  const status = maxValue !== null && actual > maxValue ? 'below' : minValue !== null && actual < minValue ? 'exceeded' : 'achieved';
  return { status: status as 'below' | 'achieved' | 'exceeded', achievementBp: maxValue !== null && actual > 0 ? Math.round((maxValue / actual) * 10_000) : null, gap: maxValue !== null ? Math.max(0, actual - maxValue) : 0 };
}

/** The bound a direction needs: the minimum when higher is better, the maximum when lower is better. */
export function missingBound(direction: TargetDirection, v: { minValue: number | null; maxValue: number | null }): { path: string; message: string } | null {
  if (direction === 'higher' && v.minValue === null) return { path: 'minValue', message: 'أدخل الحد الأدنى: هذا المؤشر كلما زاد كان أفضل' };
  if (direction === 'lower' && v.maxValue === null) return { path: 'maxValue', message: 'أدخل الحد الأقصى: هذا المؤشر كلما قلّ كان أفضل' };
  return null;
}

/**
 * A minimum above the maximum is refused on every write of the store, whoever writes — Governance, a department's manager or
 * a module's own target screen (owner 2026-12-09, DECISIONS §34). A module writes one bound and keeps Governance's other
 * one, so it checks first with its own wording (modules.ts); this is the store's own guard.
 */
export const CROSSED_BOUNDS_AR = 'الحد الأدنى لا يزيد على الحد الأقصى: راجع القيمتين';
export function crossedBounds(v: { minValue: number | null; maxValue: number | null }): boolean {
  return v.minValue !== null && v.maxValue !== null && v.minValue > v.maxValue;
}
function refuseCrossed(v: { minValue: number | null; maxValue: number | null }, message = CROSSED_BOUNDS_AR, path = 'maxValue') {
  if (crossedBounds(v)) throw badRequest(message, [{ path, message }]);
}

/** A new cell, version 1 (the reason is optional on the first version). */
export async function createTarget(cell: TargetCell, values: TargetValues, by: TargetEditor, reason = '', session?: ClientSession) {
  refuseCrossed(values);
  const key = targetKey(cell);
  if (await Target.exists({ key }).session(session ?? null)) throw conflict('يوجد مستهدف لنفس الفترة والإدارة والمنطقة والتصنيف والمؤشر: عدّل المستهدف القائم');
  const number = await nextNumber('target', session);
  const [doc] = await Target.create(
    [
      {
        number,
        ...cell,
        siteId: cell.siteId ?? null,
        classification: cell.classification ?? undefined,
        scope: cell.scope ?? undefined,
        minValue: values.minValue,
        maxValue: values.maxValue,
        developmentActions: values.developmentActions ?? '',
        key,
        version: 1,
        updatedBy: by.userId,
        updatedByName: by.name,
      },
    ],
    session ? { session } : {},
  ).catch((e: { code?: number }) => {
    if (e.code === 11000) throw conflict('يوجد مستهدف لنفس الفترة والإدارة والمنطقة والتصنيف والمؤشر: عدّل المستهدف القائم');
    throw e;
  });
  await TargetVersion.create(
    [{ targetId: doc._id, key, version: 1, minValue: values.minValue, maxValue: values.maxValue, developmentActions: values.developmentActions ?? '', reason, byUserId: by.userId, byName: by.name, byRole: by.role }],
    session ? { session } : {},
  );
  return doc.toObject() as unknown as TargetDoc;
}

/** A new version of a cell: the caller's `version` must be the current one (otherwise someone saved in between). */
export async function changeTarget(id: string, expectedVersion: number, values: TargetValues & { withdrawn?: boolean }, by: TargetEditor, reason: string, session?: ClientSession) {
  // A withdrawal keeps the values as they are (even a pair saved before this guard existed).
  if (!values.withdrawn) refuseCrossed(values);
  const before = (await Target.findById(id).session(session ?? null).lean()) as unknown as TargetDoc | null;
  if (!before) return null;
  if (before.version !== expectedVersion) throw conflict('عدّل غيرك هذا المستهدف قبلك: أعد فتحه لترى آخر نسخة');
  const next = before.version + 1;
  const updated = await Target.findOneAndUpdate(
    { _id: id, version: before.version },
    {
      $set: {
        minValue: values.minValue,
        maxValue: values.maxValue,
        developmentActions: values.developmentActions ?? before.developmentActions ?? '',
        withdrawn: values.withdrawn ?? before.withdrawn ?? false,
        version: next,
        updatedBy: by.userId,
        updatedByName: by.name,
        // A new bound is judged again at the period's end.
        lowAlertedAt: null,
      },
    },
    { returnDocument: 'after', ...(session ? { session } : {}) },
  ).lean();
  if (!updated) throw conflict('عدّل غيرك هذا المستهدف قبلك: أعد فتحه لترى آخر نسخة');
  await TargetVersion.create(
    [
      {
        targetId: before._id,
        key: before.key,
        version: next,
        minValue: values.minValue,
        maxValue: values.maxValue,
        developmentActions: values.developmentActions ?? before.developmentActions ?? '',
        withdrawn: values.withdrawn ?? before.withdrawn ?? false,
        previousMin: before.minValue ?? null,
        previousMax: before.maxValue ?? null,
        reason,
        byUserId: by.userId,
        byName: by.name,
        byRole: by.role,
      },
    ],
    session ? { session } : {},
  );
  return { before, after: updated as unknown as TargetDoc };
}

export async function targetVersions(id: string) {
  return TargetVersion.find({ targetId: id }).sort({ version: -1 }).lean();
}
