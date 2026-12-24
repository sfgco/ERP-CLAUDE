import {
  FIN_EXECUTIVE_SETTING_KEYS,
  FIN_MANAGER_SETTING_KEYS,
  SETTING_DEFINITIONS,
  type FinCostCentreInput,
  type FinDelegateInput,
  type SettingKey,
  zodIssues,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting, getSettingMeta, setSetting } from '../../core/settings/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { withTransaction } from '../../db';
import { OID, departmentNames, executiveUserIds, finReach, financeUserIds, userNames, type FinReach } from './access';
import { FinCostCentre, FinDelegate } from './requests.model';
import { claimSellerLogo, sellerLogoPreview } from './seller';

/**
 * Finance lists and settings [FIN §3, §6, §12; DECISIONS §29 Q3, Q5, Q7]. The lists belong to the Finance manager; the
 * authority matrix and the limits to the executive alone; the system admin edits none of them (FIN §12).
 */
const MANAGER_KEYS: readonly string[] = FIN_MANAGER_SETTING_KEYS;
const EXECUTIVE_KEYS: readonly string[] = FIN_EXECUTIVE_SETTING_KEYS;
const ALL_KEYS = [...MANAGER_KEYS, ...EXECUTIVE_KEYS, 'finance.paymentProofRequired'];
const mayEdit = (r: FinReach, key: string) => (EXECUTIVE_KEYS.includes(key) ? r.executive : MANAGER_KEYS.includes(key) ? r.financeManager : false);

export async function activeCostCentres() {
  const rows = await FinCostCentre.find({ active: true }).sort({ nameAr: 1 }).lean();
  return rows.map((c) => ({ _id: String(c._id), code: c.code, nameAr: c.nameAr, departmentId: c.departmentId ? String(c.departmentId) : null }));
}

/** What the screens need to know about the caller and the lists; the API enforces every one of these again. */
export async function financeMeta(req: AuthedRequest) {
  const r = await finReach(req);
  const [types, names, centres] = await Promise.all([getSetting('finance.requestTypes'), departmentNames(), r.raise.length || r.reader ? activeCostCentres() : []]);
  const dept = (id: string) => ({ _id: id, nameAr: names.get(id)?.nameAr ?? '', code: names.get(id)?.code ?? '', manager: r.managed.includes(id), delegate: r.delegated.includes(id) });
  return {
    finance: r.finance,
    financeManager: r.financeManager,
    executive: r.executive,
    reader: r.reader,
    canRaise: r.raise.length > 0,
    canSend: r.managed.length > 0,
    departments: r.raise.filter((id) => names.has(id)).map(dept),
    allDepartments: r.reader ? [...names.entries()].map(([id, d]) => ({ _id: id, nameAr: d.nameAr, code: d.code })).sort((a, b) => a.nameAr.localeCompare(b.nameAr, 'ar')) : [],
    requestTypes: types.filter((t) => t.active),
    costCentres: centres,
  };
}

// ---- Settings ------------------------------------------------------------------------------------------
export async function listFinSettings(req: AuthedRequest) {
  const r = await finReach(req);
  if (!r.reader) throw forbidden('إعدادات المالية');
  return {
    items: await Promise.all(
      ALL_KEYS.map(async (key) => {
        const d = SETTING_DEFINITIONS[key as SettingKey];
        const meta = await getSettingMeta(key as SettingKey);
        // R6 [DECISIONS §42 Q14]: the seller profile carries its uploaded logo's file name and image for the page.
        const logo = key === 'finance.sellerProfile' ? { logo: await sellerLogoPreview() } : {};
        return { key, labelAr: d.labelAr, descriptionAr: d.descriptionAr ?? '', value: meta.value, provisional: !!meta.provisional, canEdit: mayEdit(r, key), owner: EXECUTIVE_KEYS.includes(key) ? 'executive' : 'finance_manager', ...logo };
      }),
    ),
  };
}
/**
 * Who edits a setting: the executive the matrix and the limits, the Finance manager the lists. The route runs it before
 * the body is read and before the key is looked up (403 before 400 and 404 — QA API-2, API-3): a caller who edits no
 * Finance setting is refused whatever key he names; an editor naming an unknown key still gets 404.
 */
export async function assertFinSettingEditor(req: AuthedRequest, key: string): Promise<FinReach> {
  const r = await finReach(req);
  const allowed = ALL_KEYS.includes(key) ? mayEdit(r, key) : r.financeManager || r.executive;
  if (!allowed) throw forbidden(EXECUTIVE_KEYS.includes(key) ? 'مصفوفة الصلاحيات والحدود تعدّلها الإدارة التنفيذية فقط' : 'قوائم المالية يعدّلها مدير المالية');
  return r;
}
export async function setFinSetting(req: AuthedRequest, key: string, value: unknown) {
  const r = await assertFinSettingEditor(req, key);
  if (!ALL_KEYS.includes(key)) throw notFound();
  const parsed = SETTING_DEFINITIONS[key as SettingKey].schema.safeParse(value);
  if (!parsed.success) throw badRequest('القيمة غير صحيحة', zodIssues(parsed.error.issues).map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })));
  if (key === 'finance.requestTypes' || key === 'finance.expenseTypes' || key === 'finance.taxCategories') {
    // A code already used on records is never removed — it is switched off instead, so old records keep their label.
    const before = (await getSetting(key as 'finance.requestTypes')) as { code: string }[];
    const after = new Set((parsed.data as { code: string }[]).map((x) => x.code));
    const dropped = before.filter((x) => !after.has(x.code)).map((x) => x.code);
    if (dropped.length) throw badRequest('لا يُحذف عنصر من القائمة؛ عطّله بدلاً من حذفه', [{ path: 'value', message: dropped.join('، ') }]);
  }
  // R6 [DECISIONS §39, §42 Q14]: a new logo is an image the Finance manager uploaded, claimed by the profile.
  if (key === 'finance.sellerProfile') {
    const before = (await getSetting('finance.sellerProfile')) as { logoAttachmentId?: string };
    await claimSellerLogo(req, before?.logoAttachmentId, (parsed.data as { logoAttachmentId?: string }).logoAttachmentId);
  }
  await setSetting(key as SettingKey, parsed.data as never, actorFrom(req));
  // «every edit is a new version, audited and announced» (Q3): the audit row holds before and after.
  if (EXECUTIVE_KEYS.includes(key)) {
    const tell = [...new Set([...(await financeUserIds(true)), ...(await executiveUserIds())])].filter((id) => id !== r.userId);
    await notify({ userIds: tell, type: 'finance.authority.changed', bodyAr: `${SETTING_DEFINITIONS[key as SettingKey].labelAr} — عدّلها ${req.auth.user.displayNameAr}`, link: '/finance/settings', data: { key } });
  }
  return listFinSettings(req);
}

// ---- Cost centres (Q7) -----------------------------------------------------------------------------------
export async function listCostCentres(req: AuthedRequest) {
  const r = await finReach(req);
  if (!r.reader) throw forbidden();
  const rows = await FinCostCentre.find().sort({ nameAr: 1 }).lean();
  const names = await departmentNames(rows.map((c) => c.departmentId));
  return {
    canEdit: r.financeManager,
    items: rows.map((c) => ({ _id: String(c._id), code: c.code, nameAr: c.nameAr, departmentId: c.departmentId ? String(c.departmentId) : null, departmentAr: c.departmentId ? (names.get(String(c.departmentId))?.nameAr ?? '') : '', externalCode: c.externalCode ?? '', active: c.active }),
    ),
  };
}
/** Also run by the cost-centre routes before the body is read (403 before 400 — QA API-2). */
export async function assertFinanceManager(req: AuthedRequest) {
  if (!(await finReach(req)).financeManager) throw forbidden('مراكز التكلفة يعدّلها مدير المالية');
}
export async function saveCostCentre(req: AuthedRequest, id: string | null, input: FinCostCentreInput) {
  await assertFinanceManager(req);
  if (input.departmentId && !(await Department.exists({ _id: input.departmentId }))) throw badRequest('القسم غير موجود', [{ path: 'departmentId', message: 'القسم غير موجود' }]);
  const set = { code: input.code, nameAr: input.nameAr, departmentId: input.departmentId ?? null, externalCode: input.externalCode ?? '', active: input.active ?? true };
  try {
    if (!id) {
      const made = await FinCostCentre.create(set);
      await recordAudit(actorFrom(req), { action: 'create', resource: 'finance.settings', resourceId: `cost_centre:${String(made._id)}`, after: set });
    } else {
      if (!OID.test(id)) throw notFound();
      const before = await FinCostCentre.findById(id).lean();
      if (!before) throw notFound();
      // The code is what records and the ledger export carry: it does not change once the centre exists.
      if (before.code !== input.code) throw badRequest('لا يتغير رمز مركز التكلفة بعد إنشائه', [{ path: 'code', message: 'لا يتغير الرمز' }]);
      await FinCostCentre.updateOne({ _id: id }, { $set: set });
      await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.settings', resourceId: `cost_centre:${id}`, before, after: set });
    }
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw conflict('رمز مركز التكلفة مستخدم', [{ path: 'code', message: 'الرمز مستخدم' }]);
    throw err;
  }
  return listCostCentres(req);
}
/** One centre per department (Q7): run by the seed and by «مراكز من الأقسام» on the settings page. Never overwrites. */
export async function ensureDepartmentCostCentres(): Promise<number> {
  const depts = await Department.find({ deletedAt: null, active: { $ne: false } }).select('code nameAr').lean();
  let made = 0;
  for (const d of depts) {
    const res = await FinCostCentre.updateOne({ code: d.code.toUpperCase() }, { $setOnInsert: { code: d.code.toUpperCase(), nameAr: d.nameAr, departmentId: d._id, externalCode: '', active: true } }, { upsert: true });
    if (res.upsertedCount) made += 1;
  }
  return made;
}
export async function syncCostCentres(req: AuthedRequest) {
  await assertFinanceManager(req);
  const made = await ensureDepartmentCostCentres();
  if (made) await recordAudit(actorFrom(req), { action: 'create', resource: 'finance.settings', resourceId: 'cost_centres:sync', meta: { made } });
  return listCostCentres(req);
}

// ---- Delegates (Q5) ------------------------------------------------------------------------------------
const activeFilter = () => ({ revokedAt: null, $or: [{ until: null }, { until: { $exists: false } }, { until: { $gte: riyadhDate(new Date()) } }] });

export async function listDelegates(req: AuthedRequest, departmentId?: string) {
  const r = await finReach(req);
  const depts = r.reader ? (departmentId ? [departmentId] : null) : r.managed.filter((d) => !departmentId || d === departmentId);
  if (depts && !depts.length) throw forbidden('المفوضون يسميهم مدير القسم');
  const rows = await FinDelegate.find({ ...(depts ? { departmentId: { $in: depts } } : {}), ...activeFilter() })
    .sort({ createdAt: -1 })
    .lean();
  const [names, dnames] = await Promise.all([userNames(rows.flatMap((d) => [d.userId, d.byUserId])), departmentNames(rows.map((d) => d.departmentId))]);
  // The people a manager may name: active members of the department, not its managers.
  const candidates: { userId: string; fullNameAr: string; departmentId: string }[] = [];
  if (r.managed.length) {
    const users = await User.find({ departmentId: { $in: r.managed.filter((d) => !departmentId || d === departmentId) }, status: 'active', deletedAt: null }).select('displayNameAr departmentId roles').sort({ displayNameAr: 1 }).lean();
    for (const u of users) if (String(u._id) !== r.userId) candidates.push({ userId: String(u._id), fullNameAr: u.displayNameAr, departmentId: String(u.departmentId) });
  }
  return {
    items: rows.map((d) => ({
      _id: String(d._id),
      departmentId: String(d.departmentId),
      departmentAr: dnames.get(String(d.departmentId))?.nameAr ?? '',
      userId: String(d.userId),
      fullNameAr: names.get(String(d.userId)) ?? '',
      byName: names.get(String(d.byUserId)) ?? '',
      from: d.from,
      until: d.until ?? null,
      canRevoke: r.managed.includes(String(d.departmentId)),
    })),
    candidates,
  };
}
export async function nameDelegate(req: AuthedRequest, input: FinDelegateInput) {
  const r = await finReach(req);
  const departmentId = input.departmentId ?? (r.managed.length === 1 ? r.managed[0] : undefined);
  if (!departmentId) throw badRequest('حدد القسم', [{ path: 'departmentId', message: 'القسم مطلوب' }]);
  if (!r.managed.includes(departmentId)) throw forbidden('يسمي المفوضَ مديرُ القسم نفسه');
  if (input.userId === r.userId) throw badRequest('مدير القسم لا يفوّض نفسه', [{ path: 'userId', message: 'اختر موظفاً من القسم' }]);
  const user = await User.findOne({ _id: input.userId, status: 'active', deletedAt: null }).select('departmentId displayNameAr').lean();
  if (!user || String(user.departmentId) !== departmentId) throw badRequest('المفوض موظف على رأس العمل من القسم نفسه', [{ path: 'userId', message: 'ليس من موظفي القسم' }]);
  if (input.until && input.until < riyadhDate(new Date())) throw badRequest('تاريخ نهاية التفويض في الماضي', [{ path: 'until', message: 'التاريخ في الماضي' }]);
  if (await FinDelegate.exists({ departmentId, userId: input.userId, ...activeFilter() })) throw conflict('الموظف مفوض بالفعل');
  await withTransaction(async (session) => {
    const [made] = await FinDelegate.create([{ departmentId, userId: input.userId, byUserId: req.auth.user._id, from: new Date(), until: input.until ?? undefined }], { session });
    await recordAudit(actorFrom(req), { action: 'create', resource: 'finance.delegates', resourceId: String(made._id), after: { departmentId, userId: input.userId, until: input.until ?? null } }, session);
  });
  await notify({ userIds: [input.userId], type: 'finance.delegate.named', bodyAr: `فوّضك ${req.auth.user.displayNameAr} بتجهيز الطلبات المالية لقسمك ورفع مستنداتها والرد على طلبات الاستكمال`, link: '/financial-requests', data: { departmentId } });
  return listDelegates(req, departmentId);
}
export async function revokeDelegate(req: AuthedRequest, id: string) {
  const r = await finReach(req);
  if (!OID.test(id)) throw notFound();
  const d = await FinDelegate.findOne({ _id: id, revokedAt: null }).lean();
  if (!d) throw notFound();
  if (!r.managed.includes(String(d.departmentId))) throw forbidden('ينهي التفويضَ مديرُ القسم');
  await withTransaction(async (session) => {
    await FinDelegate.updateOne({ _id: id, revokedAt: null }, { $set: { revokedAt: new Date(), revokedByUserId: req.auth.user._id } }, { session });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.delegates', resourceId: id, before: { revokedAt: null }, after: { revokedAt: new Date() } }, session);
  });
  return listDelegates(req, String(d.departmentId));
}
