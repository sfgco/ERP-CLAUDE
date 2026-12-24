import { DEFAULT_SUS_MATERIALS, type SusMaterialsInput } from '@eayni/shared';
import { badRequest } from '../../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../../core/http/context';
import { recordAudit } from '../../../core/audit/service';
import { withTransaction } from '../../../db';
import { Material, WeightReceipt } from './model';

/**
 * «نوع المادة» — one list for every source [SUS §6.1, §11; OPS §5; DECISIONS §26 Q10, §28 Q8]. Moved from the
 * Sustainability module in O2 unchanged; the Operations and Sustainability managers both edit it.
 */
/** The two materials the spec names exist from the first start; the managers add the rest. Idempotent. */
export async function ensureMaterials(): Promise<void> {
  for (const [i, m] of DEFAULT_SUS_MATERIALS.entries())
    await Material.updateOne({ code: m.code }, { $setOnInsert: { code: m.code, nameAr: m.nameAr, active: true, order: i } }, { upsert: true });
}
/**
 * The list is never empty (nobody can save an empty one), so an empty collection means a fresh database. Calls that
 * overlap share one check: two readers in one request (the customer file reads Operations' and Sustainability's weights
 * together) could otherwise see the first material inserted and not the second, and show its code instead of its name.
 */
let materialsPending: Promise<void> | null = null;
function materialsReady(): Promise<void> {
  materialsPending ??= (async () => {
    if (!(await Material.exists({}))) await ensureMaterials();
  })().finally(() => {
    materialsPending = null;
  });
  return materialsPending;
}
export async function listMaterials(activeOnly = false) {
  await materialsReady();
  const rows = await Material.find(activeOnly ? { active: true } : {}).sort({ order: 1, nameAr: 1 }).lean();
  return rows.map((m) => ({ code: m.code, nameAr: m.nameAr, active: m.active, salesPriceItemId: m.salesPriceItemId ? String(m.salesPriceItemId) : null }));
}
export async function materialNames(): Promise<Map<string, string>> {
  await materialsReady();
  return new Map((await Material.find().select('code nameAr').lean()).map((m) => [m.code, m.nameAr]));
}
export async function assertMaterials(codes: readonly string[], path = 'materialCodes'): Promise<void> {
  await materialsReady();
  const known = new Set((await Material.find({ active: true }).select('code').lean()).map((m) => m.code));
  if (codes.some((c) => !known.has(c))) throw badRequest('نوع المادة ليس من القائمة', [{ path, message: 'اختر من قائمة المواد' }]);
}
/** A manager edits the list; a material that has receipts is deactivated, never removed. */
export async function saveMaterials(req: AuthedRequest, input: SusMaterialsInput, resource: string) {
  const codes = input.items.map((i) => i.code);
  if (new Set(codes).size !== codes.length) throw badRequest('رمز المادة مكرر', [{ path: 'items', message: 'لكل مادة رمز واحد' }]);
  const before = await listMaterials();
  const dropped = before.filter((b) => !codes.includes(b.code)).map((b) => b.code);
  if (dropped.length && (await WeightReceipt.exists({ 'lines.materialCode': { $in: dropped } })))
    throw badRequest('لا تُحذف مادة سُجلت عليها أوزان؛ عطّلها بدلاً من ذلك', [{ path: 'items', message: 'عطّل المادة بدل حذفها' }]);
  await withTransaction(async (session) => {
    for (const [i, m] of input.items.entries())
      await Material.updateOne({ code: m.code }, { $set: { nameAr: m.nameAr, active: m.active, order: i, salesPriceItemId: m.salesPriceItemId ?? null } }, { upsert: true, session });
    if (dropped.length) await Material.deleteMany({ code: { $in: dropped } }, { session });
    await recordAudit(actorFrom(req), { action: 'update', resource, resourceId: 'materials', before: { items: before }, after: { items: input.items } }, session);
  });
  return { items: await listMaterials() };
}
