import {
  PRC_PHASES,
  PRC_PHASE_AR,
  PRC_PRIORITIES,
  PRC_PRIORITY_AR,
  PRC_SOURCE_AR,
  PRC_SOURCE_TYPES,
  PRC_TARGET_STAGES,
  PRC_TARGET_STAGE_AR,
  PRC_SALES_SERVICE_DEPARTMENT,
  SALES_SERVICE_TYPES,
  SALES_SERVICE_TYPE_AR,
  SETTING_DEFINITIONS,
  type PrcDepartmentRequestTypes,
  type PrcRequestType,
  type SettingKey,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { actorFrom } from '../../core/http/context';
import { forbidden, notFound } from '../../core/http/errors';
import { getSetting, getSettingMeta, setSetting } from '../../core/settings/service';
import { departmentNames, prcReach, procurementPeople } from './access';
import { PrcRequest } from './model';
import { refuse } from './errors';

/** `/procurement/meta`: what the caller is for Procurement and the lists every Procurement screen needs. */
export async function prcMeta(req: AuthedRequest) {
  const r = await prcReach(req);
  const [types, units, depts, people, rules] = await Promise.all([
    getSetting('procurement.requestTypes') as Promise<PrcRequestType[]>,
    getSetting('procurement.units') as Promise<string[]>,
    departmentNames(r.raise),
    r.reader ? procurementPeople() : [],
    getSetting('procurement.departmentRequestTypes') as Promise<PrcDepartmentRequestTypes>,
  ]);
  return {
    staff: r.staff,
    manager: r.manager,
    executive: r.executive,
    reader: r.reader,
    canRaise: r.raise.length > 0,
    canSend: r.managed.length > 0,
    // R7 [DECISIONS §42 Q22–Q24]: the types each department may ask for (`null`: all) and whether it names a Sales service.
    departments: r.raise.map((id) => {
      const code = depts.get(id)?.code ?? '';
      const typeCodes = rules[code]?.length ? rules[code] : null;
      return { _id: id, nameAr: depts.get(id)?.nameAr ?? '', manager: r.managed.includes(id), typeCodes, salesService: !!typeCodes && code === PRC_SALES_SERVICE_DEPARTMENT };
    }),
    // R7: the seven services of SAL §5 — «بيع مواد» (SAL-c) sells the cooperative's own material and brings in no supplier.
    salesServices: SALES_SERVICE_TYPES.filter((c) => c !== 'materialSale').map((code) => ({ code, labelAr: SALES_SERVICE_TYPE_AR[code] })),
    types,
    units,
    priorities: PRC_PRIORITIES.map((code) => ({ code, labelAr: PRC_PRIORITY_AR[code] })),
    sources: PRC_SOURCE_TYPES.map((code) => ({ code, labelAr: PRC_SOURCE_AR[code] })),
    phases: PRC_PHASES.map((code) => ({ code, labelAr: PRC_PHASE_AR[code] })),
    people,
  };
}

// ---- «إعدادات المشتريات» (plan §3.10) ---------------------------------------------------------------------
/** Keys the Procurement manager edits from the department's own settings page; the admin page shows them too. */
export const PRC_MANAGER_SETTINGS = ['procurement.requestTypes', 'procurement.units', 'procurement.stageTargetDays', 'procurement.quoteRules', 'procurement.directPurchaseCeilingHalalas', 'procurement.deliveryAlertDays', 'procurement.quoteExpiryAlertDays', 'procurement.receiptTolerancePercent', 'procurement.buyerMayReceive', 'procurement.matchToleranceHalalas', 'procurement.orderRequiredAboveHalalas', 'procurement.evaluationCriteria', 'procurement.prices.markupPercent', 'procurement.prices.deliveryIncludesVat', 'procurement.prices.indoorNote'] as const;
const KEYS = PRC_MANAGER_SETTINGS as readonly string[];

export async function listPrcSettings(req: AuthedRequest) {
  const r = await prcReach(req);
  if (!r.reader) throw forbidden('إعدادات قسم المشتريات');
  return {
    canEdit: r.manager,
    targetStages: PRC_TARGET_STAGES.map((code) => ({ code, labelAr: PRC_TARGET_STAGE_AR[code] })),
    items: await Promise.all(
      KEYS.map(async (key) => {
        const d = SETTING_DEFINITIONS[key as SettingKey];
        const meta = await getSettingMeta(key as SettingKey);
        return { key, labelAr: d.labelAr, descriptionAr: d.descriptionAr ?? '', value: meta.value, provisional: !!meta.provisional };
      }),
    ),
  };
}

export async function setPrcSetting(req: AuthedRequest, key: string, value: unknown) {
  const r = await prcReach(req);
  if (!r.manager) throw forbidden('إعدادات المشتريات لمدير المشتريات');
  if (!KEYS.includes(key)) throw notFound();
  const parsed = SETTING_DEFINITIONS[key as SettingKey].schema.safeParse(value);
  if (!parsed.success) throw refuse(parsed.error.issues.map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })), 'القيمة غير صحيحة');
  if (key === 'procurement.requestTypes') {
    // A type already used on a request stays in the list (it may be deactivated), so old requests keep their label.
    const used: string[] = await PrcRequest.distinct('typeCode', { typeCode: { $ne: null } });
    const kept = new Set((parsed.data as PrcRequestType[]).map((t) => t.code));
    const dropped = used.filter((c) => !kept.has(c));
    if (dropped.length) throw refuse(dropped.map((c) => ({ path: 'value', message: `لا يُحذف النوع «${c}»: استُخدم في طلبات سابقة؛ عطّله بدلاً من حذفه` })));
  }
  await setSetting(key as SettingKey, parsed.data as never, actorFrom(req));
  return listPrcSettings(req);
}
