import {
  SETTING_DEFINITIONS,
  addClassificationSchema,
  codingRegistryEditorsSchema,
  deactivateClassificationSchema,
  renameClassificationSchema,
  type AddClassificationInput,
  type RoleAssignment,
  zodIssues,
} from '@eayni/shared';
import type { z } from 'zod';
import { recordAudit } from '../audit/service';
import { getSetting, getSettingMeta, setSetting } from '../settings/service';
import { Role } from '../rbac/model';
import { roleCodesOf } from '../rbac/service';
import { User } from '../auth/model';
import type { Actor } from '../http/context';
import { badRequest, conflict, notFound } from '../http/errors';
import { CodingClassification, DocumentCode } from './model';

/**
 * The registry of types and classifications, managed from the «الترميز» screen [POL-ADM-001 «التصنيفات الجديدة»;
 * DECISIONS §47 C1, C8, C9]: a classification is added or stopped (and started again); a code is never edited or deleted,
 * and a used one is not even renamed. Who manages it is the setting `coding.registryEditors` (role codes).
 */

/** The role codes that manage the registry now. */
export async function registryEditors(): Promise<string[]> {
  return getSetting('coding.registryEditors');
}
export async function isRegistryEditor(roleCodes: readonly string[]): Promise<boolean> {
  const editors = await registryEditors();
  return roleCodes.some((r) => editors.includes(r));
}

/** How many numbers each classification issued (any state): a used one is frozen (C9). */
async function usage(): Promise<Map<string, number>> {
  const rows = await DocumentCode.aggregate<{ _id: string; n: number }>([
    { $group: { _id: '$classification', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [r._id, r.n]));
}

export async function listRegistry() {
  const [rows, used] = await Promise.all([
    CodingClassification.find().sort({ type: 1, classification: 1 }).lean(),
    usage(),
  ]);
  const items = rows.map((r) => {
    const n = used.get(r.code) ?? 0;
    return {
      code: r.code,
      type: r.type,
      classification: r.classification,
      groupAr: r.groupAr,
      nameAr: r.nameAr,
      nameEn: r.nameEn,
      seeded: r.seeded,
      active: r.active,
      used: n,
      /** The names change only on a classification added here and never used (C9). */
      renamable: !r.seeded && n === 0,
      deactivatedAt: r.deactivatedAt ?? null,
      deactivationNote: r.deactivationNote ?? '',
      approvalRef: r.approvalRef ?? '',
      createdByName: r.createdByName ?? '',
      createdAt: (r as { createdAt?: Date }).createdAt ?? null,
    };
  });
  const types = new Map<string, string>();
  for (const r of rows) if (!types.has(r.type)) types.set(r.type, r.groupAr);
  return { items, types: [...types].map(([type, groupAr]) => ({ type, groupAr })) };
}

const snapshot = (r: { code: string; groupAr: string; nameAr: string; nameEn: string; active: boolean }) => ({
  code: r.code,
  groupAr: r.groupAr,
  nameAr: r.nameAr,
  nameEn: r.nameEn,
  active: r.active,
});

/** A new classification, under a known type (which keeps its group) or a new one (whose group is then required). */
export async function addClassification(raw: AddClassificationInput, actor: Actor, byName: string) {
  const input = addClassificationSchema.parse(raw);
  const code = `${input.type}-${input.classification}`;
  if (await CodingClassification.exists({ code }))
    throw conflict(`الرمز ${code} موجود في سجل التصنيفات؛ لا يُعاد استخدامه`);
  const sibling = await CodingClassification.findOne({ type: input.type }).select('groupAr').lean();
  const groupAr = sibling?.groupAr ?? input.groupAr?.trim() ?? '';
  if (!groupAr)
    throw badRequest('اسم المجموعة مطلوب لنوع جديد', [
      { path: 'groupAr', message: 'اسم المجموعة مطلوب لنوع جديد' },
    ]);
  const [doc] = await CodingClassification.create([
    {
      code,
      type: input.type,
      classification: input.classification,
      groupAr,
      nameAr: input.nameAr,
      nameEn: input.nameEn,
      seeded: false,
      active: true,
      approvalRef: input.approvalRef ?? '',
      createdBy: actor.userId ?? null,
      createdByName: byName,
    },
  ]);
  const row = doc!.toObject();
  await recordAudit(actor, {
    action: 'create',
    resource: 'coding.registry',
    resourceId: code,
    after: snapshot(row),
    meta: { newType: !sibling, approvalRef: row.approvalRef },
  });
  return row;
}

async function found(code: string) {
  const row = await CodingClassification.findOne({ code: String(code).toUpperCase() }).lean();
  if (!row) throw notFound('التصنيف غير موجود في سجل الترميز');
  return row;
}

/** The names of a classification added here and never used; a code never changes (C9). */
export async function renameClassification(
  code: string,
  raw: z.infer<typeof renameClassificationSchema>,
  actor: Actor,
) {
  const input = renameClassificationSchema.parse(raw);
  const before = await found(code);
  if (before.seeded) throw conflict('أسماء تصنيفات السياسة POL-ADM-001 كما وردت فيها؛ لا تُعدَّل من الشاشة');
  if (await DocumentCode.exists({ classification: before.code }))
    throw conflict(`التصنيف ${before.code} مستخدم: صدرت عليه أرقام، فلا يُعدَّل`);
  const set: Record<string, string> = {};
  if (input.nameAr !== undefined) set.nameAr = input.nameAr;
  if (input.nameEn !== undefined) set.nameEn = input.nameEn;
  const after = await CodingClassification.findOneAndUpdate(
    { _id: before._id },
    { $set: set },
    { returnDocument: 'after' },
  ).lean();
  await recordAudit(actor, {
    action: 'update',
    resource: 'coding.registry',
    resourceId: before.code,
    before: snapshot(before),
    after: snapshot(after!),
  });
  return after!;
}

/** Stops a classification (no new number on it; its numbers stay) or starts it again (C8). */
export async function setClassificationActive(
  code: string,
  active: boolean,
  raw: z.infer<typeof deactivateClassificationSchema>,
  actor: Actor,
) {
  const input = deactivateClassificationSchema.parse(raw ?? {});
  const before = await found(code);
  if (before.active === active)
    throw conflict(active ? `التصنيف ${before.code} فعّال مسبقاً` : `التصنيف ${before.code} موقوف مسبقاً`);
  const set = active
    ? { active: true, deactivatedAt: null, deactivatedBy: null, deactivationNote: '' }
    : {
        active: false,
        deactivatedAt: new Date(),
        deactivatedBy: actor.userId ?? null,
        deactivationNote: input.note ?? '',
      };
  const after = await CodingClassification.findOneAndUpdate(
    { _id: before._id, active: before.active },
    { $set: set },
    { returnDocument: 'after' },
  ).lean();
  if (!after) throw conflict(`التصنيف ${before.code} تغيّرت حالته للتو؛ أعد المحاولة`);
  await recordAudit(actor, {
    action: 'update',
    resource: 'coding.registry',
    resourceId: before.code,
    before: snapshot(before),
    after: snapshot(after),
    meta: active ? { activated: true } : { deactivated: true, note: input.note ?? '' },
  });
  return after;
}

// ---- `coding.registryEditors` -------------------------------------------------------------------------------------------
export async function registryEditorsSetting() {
  const def = SETTING_DEFINITIONS['coding.registryEditors'];
  const meta = await getSettingMeta('coding.registryEditors');
  const roles = await Role.find().select('code nameAr').sort({ code: 1 }).lean();
  return {
    key: 'coding.registryEditors',
    labelAr: def.labelAr,
    descriptionAr: def.descriptionAr ?? '',
    value: meta.value,
    provisional: meta.provisional,
    roles: roles.map((r) => ({ code: r.code, nameAr: r.nameAr })),
  };
}

/** True when an active account holds one of the roles — as its sessions see them (a department manager's role expanded). */
async function someActiveHolder(roles: string[]): Promise<boolean> {
  const wanted = new Set(roles);
  const users = await User.find({ status: 'active', deletedAt: null }).select('roles departmentId').lean();
  for (const u of users) {
    const codes = await roleCodesOf(
      (u.roles ?? []) as RoleAssignment[],
      u.departmentId ? String(u.departmentId) : undefined,
    );
    if (codes.some((c) => wanted.has(c))) return true;
  }
  return false;
}

/** Changed by a current registry editor only (the generic settings screen refuses the group). Known roles only. */
export async function setRegistryEditors(raw: unknown, actor: Actor) {
  const parsed = codingRegistryEditorsSchema.safeParse(raw);
  if (!parsed.success) {
    const details = zodIssues(parsed.error.issues).map((i) => ({
      path: ['value', ...i.path].join('.'),
      message: i.message,
    }));
    throw badRequest(details[0]?.message ?? 'قيمة غير صالحة', details);
  }
  const value = [...new Set(parsed.data)];
  const known = new Set(
    (
      await Role.find({ code: { $in: value } })
        .select('code')
        .lean()
    ).map((r) => r.code),
  );
  const unknown = value.filter((c) => !known.has(c));
  if (unknown.length)
    throw badRequest(`دور غير معروف: ${unknown.join('، ')}`, [
      { path: 'value', message: `دور غير معروف: ${unknown.join('، ')}` },
    ]);
  // A list nobody holds would lock the registry: the general settings screen refuses the group, so only the database
  // could undo it (review 2026-12-23).
  if (!(await someActiveHolder(value)))
    throw badRequest('لا يحمل أي مستخدم نشط هذه الأدوار؛ اختر دورًا واحدًا على الأقل يحمله مستخدم نشط', [
      { path: 'value', message: 'لا يحمل أي مستخدم نشط هذه الأدوار' },
    ]);
  await setSetting('coding.registryEditors', value, actor);
  return registryEditorsSetting();
}
