import type { Action, FieldRule, PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * «قائمة أسعار الحاويات والتوصيل» — who may do what [DECISIONS §51, the owner's notes of 2026-12-20]. Every ruling is a
 * grant or a field rule here, so changing one is a one-line change (or a click in «الأدوار» for a grant):
 *
 *  - «المشتريات بس تعدّل الأسعار»: only Procurement's two roles hold `create` / `edit` on the two lists.
 *  - «موظف المشتريات له نفس الحقول، بصلاحيات أقل»: the same fields; saving an imported file, stopping an item and the
 *    rules of the calculation (`approve`), and the Excel export, are the manager's.
 *  - «سعر التكلفة يشوفه بس المشتريات والمالية والإدارة التنفيذية»: the field rule on `costHalalas`; a role without it reads
 *    the minimum price and the price with VAT only.
 *  - «المبيعات تشوف أقل سعر بيع، والسعر مع الضريبة» (slice 2): both lists to read, no cost, no log of changes.
 *  - «التشغيل يراجع أسعار التوصيل»: the desk and the manager of Operations read the delivery and crane rates and send notes;
 *    the containers are not theirs, and the field staff see neither.
 */
export const PRICE_RESOURCES = {
  containers: 'procurement.prices',
  services: 'procurement.deliveryPrices',
  reviews: 'procurement.priceReviews',
} as const;

const grant = (resource: string, actions: Action[]): PermissionGrant => ({ resource, actions, scope: 'all' });
const lists = (actions: Action[]): PermissionGrant[] => [
  grant(PRICE_RESOURCES.containers, actions),
  grant(PRICE_RESOURCES.services, actions),
];
const COST: FieldRule = {
  resource: PRICE_RESOURCES.containers,
  fields: ['costHalalas'],
  view: true,
  edit: false,
};

export const PRICE_GRANTS_BY_ROLE: Record<string, { grants: PermissionGrant[]; fieldRules?: FieldRule[] }> = {
  procurement_staff: {
    grants: [...lists(['view', 'create', 'edit']), grant(PRICE_RESOURCES.reviews, ['view'])],
    fieldRules: [{ ...COST, edit: true }],
  },
  procurement_manager: {
    grants: [
      ...lists(['view', 'create', 'edit', 'approve', 'export']),
      grant(PRICE_RESOURCES.reviews, ['view']),
    ],
    fieldRules: [{ ...COST, edit: true }],
  },
  finance_staff: { grants: lists(['view']), fieldRules: [COST] },
  finance_manager: { grants: lists(['view']), fieldRules: [COST] },
  executive: { grants: [...lists(['view']), grant(PRICE_RESOURCES.reviews, ['view'])], fieldRules: [COST] },
  sales_rep: { grants: lists(['view']) },
  sales_manager: { grants: lists(['view']) },
  ops_staff: {
    grants: [grant(PRICE_RESOURCES.services, ['view']), grant(PRICE_RESOURCES.reviews, ['view', 'create'])],
  },
  ops_manager: {
    grants: [grant(PRICE_RESOURCES.services, ['view']), grant(PRICE_RESOURCES.reviews, ['view', 'create'])],
  },
};

/** The baseline's roles with the price list's grants added (seeded once per resource, like every module's grants). */
export function withPriceListGrants(roles: RoleDefinition[]): RoleDefinition[] {
  return roles.map((r) => {
    const x = PRICE_GRANTS_BY_ROLE[r.code];
    return x
      ? { ...r, grants: [...r.grants, ...x.grants], fieldRules: [...r.fieldRules, ...(x.fieldRules ?? [])] }
      : r;
  });
}
