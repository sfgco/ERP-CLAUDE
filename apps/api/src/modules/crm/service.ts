import { Types, type ClientSession, type QueryFilter } from 'mongoose';
import { randomUUID } from 'node:crypto';
import {
  MAX_CONTACTS_PER_CUSTOMER,
  OPEN_LEAD_STATES,
  arabicSearchRegex,
  normalizeArabic,
  type ContactInput,
  type CreateCommunicationLogInput,
  type CreateCustomerInput,
  type CreateLeadInput,
  type CustomerKind,
  type RoleAssignment,
  type SalesOwnerGroup,
  type TransferCustomersInput,
  type UpdateCustomerInput,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type Actor, type Authz, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { effectivePermission } from '../../core/rbac/service';
import { claimAttachments } from '../../core/files/service';
import { canonicalTags } from '../../core/tags/service';
import { ensureCustomerParty, findPartyByNumbers } from '../../core/parties/service';
import { Party } from '../../core/parties/model';
import { Department } from '../../core/org/model';
import { User, type UserDoc } from '../../core/auth/model';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { lookupAssignee } from '../../core/tasks/service';
import { roleCodesOf } from '../../core/rbac/service';
import { withTransaction, type FilterOf, type Id } from '../../db';
import { riyadhDate, riyadhDayEndOf, riyadhDayRange } from '../../core/dates/businessDays';
import {
  CommunicationLog,
  Contact,
  Customer,
  CustomerEvent,
  Lead,
  LeadEvent,
  type CustomerDoc,
  type LeadDoc,
} from './model';

export const DUPLICATE_MESSAGE = 'هذه الجهة مسجلة لدى موظف آخر — راجع مدير القسم';
export const TAG_SCOPE = 'sales';

// ------------------------------------------------------------------------------------------------
// Departments, people, names
// ------------------------------------------------------------------------------------------------
const deptCache = new Map<string, { id: string | null; at: number }>();
/** Test hook: the suite wipes the database between tests, so cached department ids must go too. */
export function clearCrmCache(): void {
  deptCache.clear();
}
export async function departmentIdByCode(code: string): Promise<string | null> {
  const hit = deptCache.get(code);
  if (hit && Date.now() - hit.at < 10_000) return hit.id;
  const d = await Department.findOne({ code, deletedAt: null }).select('_id').lean();
  const id = d ? String(d._id) : null;
  deptCache.set(code, { id, at: Date.now() });
  return id;
}
export async function salesDepartmentId(): Promise<string> {
  const id = await departmentIdByCode('sales');
  if (!id) throw badRequest('قسم المبيعات غير معرّف في الهيكل التنظيمي');
  return id;
}

/** Sales managers to notify: department managers of Sales plus explicit `sales_manager` holders [SAL §8.1, §14]. */
export async function salesManagerUserIds(departmentId?: string): Promise<string[]> {
  const deptId = departmentId ?? (await salesDepartmentId());
  const explicit = await User.find({
    status: 'active',
    deletedAt: null,
    $or: [
      { roles: { $elemMatch: { role: 'sales_manager', departmentId: deptId } } },
      { departmentId: deptId, roles: { $elemMatch: { role: 'sales_manager', departmentId: null } } },
    ],
  })
    .select('_id')
    .lean();
  return [...new Set([...(await departmentManagerUserIds(deptId)), ...explicit.map((u) => String(u._id))])];
}

/**
 * «مدير القسم» / «أعضاء الفريق فقط» on the Sales home and the lists it opens [DECISIONS §42 Q1, Q2 — provisional]: the
 * records held by a manager of the Sales department (`salesManagerUserIds`), or by anyone else. It is added beside the
 * caller's scope (`andAlso`), never in its place, so a representative who asks for a group still reads his own records
 * only. `team` leaves out a record nobody holds — a lead still in the queue — so «الكل» is the two groups plus the queue.
 */
export async function ownerGroupCond(group: SalesOwnerGroup, field: string): Promise<QueryFilter<unknown>> {
  const managers = (await salesManagerUserIds()).map((id) => new Types.ObjectId(id));
  return group === 'manager' ? { [field]: { $in: managers } } : { [field]: { $nin: [...managers, null] } };
}

/** Whom «موظف واحد» of the Sales home may name: a user of the Sales department, or one of its managers. */
export async function isSalesPerson(userId: string, salesId: string, managers: readonly string[]): Promise<boolean> {
  if (managers.includes(userId)) return true;
  return !!(await User.exists({ _id: userId, departmentId: salesId, deletedAt: null }));
}

export async function userNames(ids: readonly unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const users = await User.find({ _id: { $in: unique } })
    .select('displayNameAr')
    .lean();
  return new Map(users.map((u) => [String(u._id), u.displayNameAr]));
}

/** Digits only, Saudi numbers normalised to the local form (+966 5x → 05x) so one phone matches whatever way it was typed. */
export const NOT_SALES_STAFF = 'الموظف المستلم ليس من موظفي المبيعات';

/**
 * Who may receive a customer, lead or opportunity (S1 approval fix 1): an active, on-duty member of a department in
 * the actor's scope (the Sales department for 'all' scope) who holds Sales rights (sales_rep / sales_manager, implied
 * included). Anything else is 400 — a file never lands outside Sales, and no outsider learns a customer's name.
 */
export async function assertSalesTarget(authz: Authz, userId: string): Promise<UserDoc> {
  const u = await User.findOne({ _id: userId, status: 'active', deletedAt: null });
  if (!u || !u.departmentId) throw badRequest(NOT_SALES_STAFF, { code: 'not_sales_staff' });
  const deptId = String(u.departmentId);
  const allowed = authz.scope === 'all' ? [await salesDepartmentId()] : authz.departmentIds;
  if (!allowed.includes(deptId)) throw badRequest(NOT_SALES_STAFF, { code: 'not_sales_staff' });
  const emp = await lookupAssignee(userId);
  if (emp && (!emp.active || (emp.departmentId && emp.departmentId !== deptId)))
    throw badRequest(NOT_SALES_STAFF, { code: 'not_sales_staff' });
  const codes = await roleCodesOf(u.roles as RoleAssignment[], deptId);
  if (!codes.includes('sales_rep') && !codes.includes('sales_manager'))
    throw badRequest(NOT_SALES_STAFF, { code: 'not_sales_staff' });
  return u;
}

const digits = (s?: string | null) => {
  if (!s) return undefined;
  let d = s.replace(/\D/g, '');
  if (d.startsWith('00966')) d = d.slice(5);
  else if (d.startsWith('966') && d.length >= 12) d = d.slice(3);
  if (d.length === 9 && d.startsWith('5')) d = `0${d}`;
  return d || undefined;
};

/** Number and name of customers, for other modules' lists (golden rule 2: reference, never copy). */
export async function customerLabels(
  ids: readonly unknown[],
): Promise<Map<string, { number: string; nameAr: string }>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const rows = await Customer.find({ _id: { $in: unique } })
    .select('number nameAr')
    .lean();
  return new Map(rows.map((c) => [String(c._id), { number: c.number, nameAr: c.nameAr }]));
}
export async function customerPartyId(customerId: string): Promise<string | null> {
  const c = await Customer.findById(customerId).select('partyId').lean();
  return c?.partyId ? String(c.partyId) : null;
}
/** The CRM customer registered on a party, if any (Finance F5: an initiative's entity is billed through its party). */
export async function customerIdOfParty(partyId: unknown): Promise<string | null> {
  if (!partyId) return null;
  const c = await Customer.findOne({ partyId, deletedAt: null }).select('_id').lean();
  return c ? String(c._id) : null;
}
/**
 * The kind of each customer file — «فرد» or «منشأة» [CS §6.2, §6.3] — for Operations' intake (OR1, DECISIONS §44 Q3),
 * read from the one file every time, never copied.
 */
export async function customerKindsOf(ids: readonly unknown[]): Promise<Map<string, 'individual' | 'organization'>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter((x) => /^[0-9a-f]{24}$/i.test(x));
  if (!unique.length) return new Map();
  const rows = await Customer.find({ _id: { $in: unique }, deletedAt: null }).select('kind').lean();
  return new Map(rows.map((c) => [String(c._id), (c.kind ?? 'organization') as 'individual' | 'organization']));
}
/** The region and city of each customer file — for Finance's sales by place (FIN-a, DECISIONS §44 Q25, O8) — never copied. */
export async function customerPlacesOf(ids: readonly unknown[]): Promise<Map<string, { region: string; city: string }>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter((x) => /^[0-9a-f]{24}$/i.test(x));
  if (!unique.length) return new Map();
  const rows = await Customer.find({ _id: { $in: unique } }).select('region city').lean();
  return new Map(rows.map((c) => [String(c._id), { region: c.region ?? '', city: c.city ?? '' }]));
}
export const countCustomers = (filter: QueryFilter<unknown>) =>
  Customer.countDocuments({ deletedAt: null, ...filter });
export const countLeads = (filter: QueryFilter<unknown>) =>
  Lead.countDocuments({ deletedAt: null, ...filter });

// ------------------------------------------------------------------------------------------------
// Scope and access
// ------------------------------------------------------------------------------------------------
/** Rep → own records; Sales manager → department (plus own); executive / admin → all [SAL §15]. */
export function customerScopeFilter(user: UserDoc, authz: Authz): QueryFilter<unknown> {
  if (authz.scope === 'all') return {};
  if (authz.scope === 'department')
    return {
      $or: [
        { departmentId: { $in: authz.departmentIds.map((d) => new Types.ObjectId(d)) } },
        { ownerUserId: user._id },
      ],
    };
  return { ownerUserId: user._id };
}

/**
 * A condition the caller asked for, added beside what the filter already holds and never in place of it. Writing
 * `filter.ownerUserId = …` on a filter built from an own scope replaced the scope's key of the same name, so a
 * representative who put a colleague's id in the address read that colleague's list [SAL §15].
 */
export function andAlso(filter: QueryFilter<unknown>, cond: QueryFilter<unknown>): void {
  filter.$and = [...((filter.$and as QueryFilter<unknown>[] | undefined) ?? []), cond];
}
/** The id as it is stored, so the condition also matches inside an aggregation, which casts nothing. */
export const asId = (v: unknown): unknown => (typeof v === 'string' && Types.ObjectId.isValid(v) ? new Types.ObjectId(v) : v);

export async function permissionOn(
  req: AuthedRequest,
  resource: string,
  action: 'view' | 'edit' | 'create' | 'approve' | 'delete' | 'export',
) {
  return effectivePermission(
    req.auth.user.roles as RoleAssignment[],
    req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined,
    resource,
    action,
    String(req.auth.user._id),
  );
}

export async function canAccessCustomer(req: AuthedRequest, customerId: string): Promise<boolean> {
  const eff = await permissionOn(req, 'crm.customers', 'view');
  if (!eff) return false;
  const filter = customerScopeFilter(req.auth.user, { resource: 'crm.customers', action: 'view', ...eff });
  return !!(await Customer.exists({ _id: customerId, deletedAt: null, ...filter }));
}

async function loadCustomerFor(req: AuthedRequest, id: string, action: 'view' | 'edit' = 'view') {
  const eff = await permissionOn(req, 'crm.customers', action);
  if (!eff) throw forbidden();
  const filter = customerScopeFilter(req.auth.user, { resource: 'crm.customers', action, ...eff });
  const c = await Customer.findOne({ _id: id, deletedAt: null, ...filter });
  if (!c) {
    // Hidden records look like missing ones; a rep learns nothing about another rep's file (SAL §15).
    throw notFound();
  }
  return { customer: c, eff };
}

const isManagerScope = (scope: string) => scope === 'department' || scope === 'all';

// ------------------------------------------------------------------------------------------------
// Duplicates [SAL §19 «ملف موحد»]
// ------------------------------------------------------------------------------------------------
export interface DuplicateCheck {
  nameAr?: string;
  phone?: string;
  crNumber?: string;
  unifiedNumber?: string;
  vatNumber?: string;
  excludeId?: string;
}
async function findDuplicates(input: DuplicateCheck) {
  const or: Record<string, unknown>[] = [];
  const hard: Record<string, unknown>[] = [];
  if (input.nameAr) or.push({ normalizedName: normalizeArabic(input.nameAr) });
  const d = digits(input.phone);
  if (d && d.length >= 9) or.push({ phoneDigits: d });
  const party = await findPartyByNumbers({ legalNameAr: input.nameAr ?? '', ...input });
  if (party) hard.push({ partyId: party._id });
  const base: Record<string, unknown> = { deletedAt: null };
  if (input.excludeId) base._id = { $ne: input.excludeId };
  const all = or.length || hard.length ? await Customer.find({ ...base, $or: [...or, ...hard] }).lean() : [];
  const hardIds = hard.length
    ? new Set(
        (
          await Customer.find({ ...base, $or: hard })
            .select('_id')
            .lean()
        ).map((c) => String(c._id)),
      )
    : new Set<string>();
  return { all, hardIds };
}

/**
 * «هل الجهة مسجلة؟» before saving: matches on normalized name, phone and official numbers. A match the caller may
 * see is returned with its number and owner; a match outside the caller's scope is reported only as a message.
 */
export async function checkDuplicate(req: AuthedRequest, input: DuplicateCheck) {
  const eff = await permissionOn(req, 'crm.customers', 'view');
  if (!eff) throw forbidden();
  const { all, hardIds } = await findDuplicates(input);
  if (!all.length) return { duplicate: false as const, hard: false, visible: [], hiddenCount: 0 };
  const filter = customerScopeFilter(req.auth.user, { resource: 'crm.customers', action: 'view', ...eff });
  const visibleIds = new Set(
    (
      await Customer.find({ _id: { $in: all.map((c) => c._id) }, ...filter })
        .select('_id')
        .lean()
    ).map((c) => String(c._id)),
  );
  const names = await userNames(all.map((c) => c.ownerUserId));
  const visible = all
    .filter((c) => visibleIds.has(String(c._id)))
    .map((c) => ({
      id: String(c._id),
      number: c.number,
      nameAr: c.nameAr,
      ownerUserId: String(c.ownerUserId),
      ownerName: names.get(String(c.ownerUserId)) ?? '',
      hard: hardIds.has(String(c._id)),
    }));
  return {
    duplicate: true as const,
    hard: hardIds.size > 0,
    visible,
    hiddenCount: all.length - visible.length,
    message: all.length - visible.length > 0 ? DUPLICATE_MESSAGE : undefined,
  };
}

// ------------------------------------------------------------------------------------------------
// Hooks for other modules (no cross-module model imports)
// ------------------------------------------------------------------------------------------------
export type CustomerCreatedHook = (args: {
  customer: CustomerDoc & { _id: Types.ObjectId };
  input: CreateCustomerInput;
  req: AuthedRequest;
  session: ClientSession | undefined;
}) => Promise<void>;
const createdHooks: CustomerCreatedHook[] = [];
export function registerCustomerCreatedHook(fn: CustomerCreatedHook): void {
  createdHooks.push(fn);
}
export type OwnerChangeHook = (args: {
  customerIds: string[];
  fromByCustomer: Map<string, string>;
  toUserId: string;
  actor: Actor;
  reason: string;
  batchId: string;
  session: ClientSession | undefined;
}) => Promise<void>;
const ownerChangeHooks: OwnerChangeHook[] = [];
export function registerOwnerChangeHook(fn: OwnerChangeHook): void {
  ownerChangeHooks.push(fn);
}
/** When a lead is converted onto an EXISTING customer, Sales may still open the first opportunity. */
export type LeadConvertedHook = (args: {
  lead: LeadDoc & { _id: Types.ObjectId };
  customerId: string;
  input: { createOpportunity: boolean; opportunityTitle?: string; expectedValueHalalas?: number };
  req: AuthedRequest;
  session: ClientSession | undefined;
}) => Promise<void>;
const leadConvertedHooks: LeadConvertedHook[] = [];
export function registerLeadConvertedHook(fn: LeadConvertedHook): void {
  leadConvertedHooks.push(fn);
}
/**
 * «الفرص البيعية» on the customers list [SAL §4.2; DECISIONS §42 Q38]. An opportunity is Sales' record, so Sales
 * registers the read: the customers of the opportunities the caller may see, or null when he may see none.
 */
export type OpportunityCustomersReader = (
  req: AuthedRequest,
  q: { open?: boolean; stage?: string },
) => Promise<unknown[] | null>;
let opportunityCustomersReader: OpportunityCustomersReader | null = null;
export function registerOpportunityCustomersReader(fn: OpportunityCustomersReader): void {
  opportunityCustomersReader = fn;
}
/**
 * «حالة العقد» on the customers list [SAL §6.3; DECISIONS §42 Q13]. A contract is Sales' record, so Sales registers the
 * read over the contracts the caller may see: the state that stands for each listed customer, and the customers in a
 * state (or with none). Null when the caller may see no contract: the column is left out and the filter refused.
 */
export interface CustomerContractsReader {
  states(req: AuthedRequest, customerIds: unknown[]): Promise<Map<string, string> | null>;
  customersIn(req: AuthedRequest, state: string): Promise<{ ids: unknown[]; none: boolean } | null>;
}
let customerContractsReader: CustomerContractsReader | null = null;
export function registerCustomerContractsReader(fn: CustomerContractsReader): void {
  customerContractsReader = fn;
}

// ------------------------------------------------------------------------------------------------
// Customers
// ------------------------------------------------------------------------------------------------
async function resolveOwner(
  req: AuthedRequest,
  requested: string | undefined,
  scope: string,
): Promise<UserDoc> {
  if (!requested || requested === String(req.auth.user._id)) return req.auth.user;
  if (!isManagerScope(scope)) throw forbidden('تعيين الموظف المسؤول من صلاحيات مدير القسم');
  return assertSalesTarget(req.authz!, requested);
}

async function ownerDepartmentId(owner: UserDoc): Promise<string> {
  // The file belongs to the owner's department (Sales now; Sustainability later), falling back to Sales.
  if (owner.departmentId) {
    const code = (await Department.findById(owner.departmentId).select('code').lean())?.code;
    if (code === 'sales' || code === 'sustainability') return String(owner.departmentId);
  }
  return salesDepartmentId();
}

/** «عميل جديد / فرصة بيعية جديدة» [SAL §4.1]: customer + up to 3 contacts (+ the first opportunity through the Sales hook). */
export async function createCustomer(req: AuthedRequest, input: CreateCustomerInput) {
  const authz = req.authz!;
  const owner = await resolveOwner(req, input.ownerUserId, authz.scope);
  const dup = await findDuplicates(input);
  if (dup.hardIds.size)
    throw conflict('الجهة مسجلة مسبقًا بالرقم الرسمي نفسه', { code: 'duplicate_customer' });
  if (dup.all.length) {
    const allowed = isManagerScope(authz.scope) && input.confirmDuplicateName;
    if (!allowed) {
      // A rep never learns who owns the other file.
      const eff = await permissionOn(req, 'crm.customers', 'view');
      const filter = customerScopeFilter(req.auth.user, {
        resource: 'crm.customers',
        action: 'view',
        ...eff!,
      });
      const visible = await Customer.findOne({ _id: { $in: dup.all.map((c) => c._id) }, ...filter })
        .select('number')
        .lean();
      throw conflict(visible ? `الجهة مسجلة مسبقًا (${visible.number})` : DUPLICATE_MESSAGE, {
        code: 'duplicate_customer',
        number: visible?.number,
      });
    }
  }
  const tags = await canonicalTags(TAG_SCOPE, input.tags);
  const lead = input.leadId ? await Lead.findOne({ _id: input.leadId, deletedAt: null }) : null;
  if (input.leadId && !lead) throw badRequest('العميل المحتمل غير موجود');
  const departmentId = await ownerDepartmentId(owner);
  const actor = actorFrom(req);
  const customer = await withTransaction(async (session) => {
    const party =
      input.kind === 'organization' && (input.crNumber || input.unifiedNumber || input.vatNumber)
        ? await ensureCustomerParty(
            {
              legalNameAr: input.nameAr,
              crNumber: input.crNumber,
              unifiedNumber: input.unifiedNumber,
              vatNumber: input.vatNumber,
              nationalAddress: input.nationalAddress,
              email: input.email,
              phone: input.phone,
            },
            session,
          )
        : null;
    const [doc] = await Customer.create(
      [
        {
          number: await nextNumber('customer', session),
          kind: input.kind,
          partyId: party?._id,
          nameAr: input.nameAr,
          normalizedName: normalizeArabic(input.nameAr),
          country: input.country,
          region: input.region,
          city: input.city,
          activity: input.activity,
          organizationType: input.organizationType,
          facilitySize: input.facilitySize,
          source: lead ? 'customer_service' : input.source,
          sourceNote: input.sourceNote,
          status: input.status,
          phone: input.phone,
          phoneDigits: digits(input.phone),
          email: input.email,
          notes: input.notes,
          tags,
          ownerUserId: owner._id,
          departmentId,
          createdByUserId: req.auth.user._id,
          leadId: lead?._id,
        },
      ],
      { session, ordered: true },
    );
    if (input.contacts.length)
      await Contact.create(
        input.contacts.map((c) => ({ ...c, customerId: doc._id })),
        { session, ordered: true },
      );
    await CustomerEvent.create(
      [
        {
          customerId: doc._id,
          type: 'created',
          toUserId: owner._id,
          byUserId: actor.userId,
          byEmail: actor.email,
        },
        ...(lead
          ? [
              {
                customerId: doc._id,
                type: 'lead_linked' as const,
                to: lead.number,
                byUserId: actor.userId,
                byEmail: actor.email,
              },
            ]
          : []),
      ],
      { session, ordered: true },
    );
    if (lead) {
      const from = lead.state;
      lead.state = 'converted';
      lead.customerId = doc._id;
      lead.registeredAt ??= new Date();
      await lead.save({ session });
      await LeadEvent.create(
        [
          {
            leadId: lead._id,
            type: 'converted',
            from,
            to: 'converted',
            byUserId: actor.userId,
            byEmail: actor.email,
            note: doc.number,
          },
        ],
        { session, ordered: true },
      );
    }
    for (const hook of createdHooks) await hook({ customer: doc, input, req, session });
    await recordAudit(
      actor,
      {
        action: 'create',
        resource: 'crm.customers',
        resourceId: String(doc._id),
        after: { number: doc.number, nameAr: doc.nameAr, ownerUserId: String(owner._id) },
      },
      session,
    );
    await publish(
      {
        type: 'crm.customer.created',
        aggregateType: 'customer',
        aggregateId: String(doc._id),
        payload: {
          number: doc.number,
          ownerUserId: String(owner._id),
          leadId: lead ? String(lead._id) : undefined,
        },
        actorUserId: actor.userId,
      },
      session,
    );
    return doc;
  });
  if (String(owner._id) !== String(req.auth.user._id))
    await notify({
      userIds: [String(owner._id)],
      type: 'crm.customer.assigned',
      bodyAr: `${customer.number} — ${customer.nameAr}`,
      link: `/sales/customers/${customer._id}`,
      data: { customerId: String(customer._id) },
    });
  return customer;
}

export interface ListCustomersQuery {
  page: number;
  limit: number;
  q?: string;
  status?: string;
  source?: string;
  classification?: string;
  ownerUserId?: string;
  /** «مدير القسم» / «أعضاء الفريق فقط»: read by `listCustomers` through `ownerGroupCond`, not by `customerListFilter`. */
  ownerGroup?: SalesOwnerGroup;
  tag?: string;
  followUpDue?: boolean;
  followUpToday?: boolean;
  referredFromCs?: boolean;
  /** «الفرص البيعية»: read by `listCustomers` through the read Sales registers, not by `customerListFilter`. */
  hasOpenOpportunity?: boolean;
  opportunityStage?: string;
  /** «حالة العقد»: read by `listCustomers` through the read Sales registers (Q13). */
  contractState?: string;
  createdFrom?: string;
  createdTo?: string;
  sort: 'recent' | 'name' | 'followUp' | 'lastContact';
}
/**
 * The customer list filter, shared by the list and the Sales dashboard so every card opens exactly the records it
 * counts [SAL §13]. `authz` is the caller's `crm.customers` view permission.
 */
export function customerListFilter(
  user: UserDoc,
  authz: Authz,
  q: Partial<ListCustomersQuery>,
  now = new Date(),
): QueryFilter<unknown> {
  const filter: QueryFilter<unknown> = { deletedAt: null, ...customerScopeFilter(user, authz) };
  if (q.status) filter.status = q.status;
  if (q.source) filter.source = q.source;
  if (q.classification) filter.classification = q.classification;
  if (q.ownerUserId) andAlso(filter, { ownerUserId: asId(q.ownerUserId) });
  if (q.tag) filter.tags = q.tag;
  if (q.followUpDue) filter.nextFollowUpAt = { $lt: now };
  // To the end of today in Riyadh — the rule of the Sales home's «متابعات مستحقة اليوم» [SAL §10.2; DECISIONS §42 R2].
  else if (q.followUpToday) filter.nextFollowUpAt = { $lte: riyadhDayEndOf(riyadhDate(now)) };
  if (q.referredFromCs) filter.leadId = { $ne: null };
  const created = riyadhDayRange(q.createdFrom, q.createdTo);
  if (created) filter.createdAt = created;
  if (q.q) {
    const d = digits(q.q);
    andAlso(filter, {
      $or: [
        { nameAr: arabicSearchRegex(q.q) },
        { number: q.q.toUpperCase() },
        { city: arabicSearchRegex(q.q) },
        { activity: arabicSearchRegex(q.q) },
        ...(d && d.length >= 4 ? [{ phoneDigits: new RegExp(d) }] : []),
      ],
    });
  }
  return filter;
}

export async function listCustomers(req: AuthedRequest, q: ListCustomersQuery) {
  const filter = customerListFilter(req.auth.user, req.authz!, q);
  // Beside the caller's scope and his other filters, never in place of them.
  if (q.ownerGroup) andAlso(filter, await ownerGroupCond(q.ownerGroup, 'ownerUserId'));
  if (q.hasOpenOpportunity || q.opportunityStage) {
    const ids = await opportunityCustomersReader?.(req, { open: q.hasOpenOpportunity, stage: q.opportunityStage });
    if (!ids) throw forbidden('التصفية بالفرص البيعية متاحة لمن يطّلع على الفرص البيعية');
    andAlso(filter, { _id: { $in: ids } });
  }
  if (q.contractState) {
    const hit = await customerContractsReader?.customersIn(req, q.contractState);
    if (!hit) throw forbidden('التصفية بحالة العقد متاحة لمن يطّلع على العقود');
    andAlso(filter, hit.none ? { _id: { $nin: hit.ids } } : { _id: { $in: hit.ids } });
  }
  const sort: Record<string, 1 | -1> =
    q.sort === 'name'
      ? { nameAr: 1 }
      : q.sort === 'followUp'
        ? { nextFollowUpAt: 1 }
        : q.sort === 'lastContact'
          ? { lastContactAt: -1 }
          : { createdAt: -1 };
  const [rows, total] = await Promise.all([
    Customer.find(filter)
      .sort(sort)
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Customer.countDocuments(filter),
  ]);
  const [names, contracts] = await Promise.all([
    userNames(rows.map((r) => r.ownerUserId)),
    customerContractsReader?.states(req, rows.map((r) => r._id)) ?? null,
  ]);
  return {
    items: rows.map((r) => ({
      ...r,
      ownerName: names.get(String(r.ownerUserId)) ?? '',
      // «—» for a customer with no contract; absent when the caller may see no contract (Q13).
      ...(contracts ? { contractState: contracts.get(String(r._id)) ?? null } : {}),
    })),
    total,
    page: q.page,
    limit: q.limit,
  };
}

export async function getCustomer(req: AuthedRequest, id: string) {
  const { customer, eff } = await loadCustomerFor(req, id);
  const [contacts, party, events, names] = await Promise.all([
    Contact.find({ customerId: customer._id, deletedAt: null }).sort({ createdAt: 1 }).lean(),
    customer.partyId ? Party.findById(customer.partyId).lean() : null,
    CustomerEvent.find({ customerId: customer._id }).sort({ at: 1 }).lean(),
    userNames([customer.ownerUserId, customer.createdByUserId]),
  ]);
  const eventNames = await userNames(events.flatMap((e) => [e.fromUserId, e.toUserId, e.byUserId]));
  return {
    ...customer.toObject(),
    ownerName: names.get(String(customer.ownerUserId)) ?? '',
    createdByName: customer.createdByUserId ? names.get(String(customer.createdByUserId)) : undefined,
    party: party
      ? {
          id: String(party._id),
          legalNameAr: party.legalNameAr,
          crNumber: party.crNumber,
          unifiedNumber: party.unifiedNumber,
          vatNumber: party.vatNumber,
          nationalAddress: party.nationalAddress,
        }
      : null,
    contacts,
    events: events.map((e) => ({
      ...e,
      fromUserName: e.fromUserId ? eventNames.get(String(e.fromUserId)) : undefined,
      toUserName: e.toUserId ? eventNames.get(String(e.toUserId)) : undefined,
      byUserName: e.byUserId ? eventNames.get(String(e.byUserId)) : undefined,
    })),
    canManage: isManagerScope(eff.scope),
  };
}

export async function updateCustomer(req: AuthedRequest, id: string, input: UpdateCustomerInput) {
  const { customer, eff } = await loadCustomerFor(req, id, 'edit');
  const actor = actorFrom(req);
  const before = customer.toObject();
  if (input.classification !== undefined && !isManagerScope(eff.scope))
    throw forbidden('تصنيف العميل من صلاحيات مدير القسم');
  if (input.nameAr !== undefined || input.phone !== undefined) {
    const dup = await findDuplicates({
      nameAr: input.nameAr ?? customer.nameAr,
      phone: input.phone ?? customer.phone ?? undefined,
      excludeId: id,
    });
    if (dup.all.length) throw conflict(DUPLICATE_MESSAGE, { code: 'duplicate_customer' });
  }
  const events: Record<string, unknown>[] = [];
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue;
    if (k === 'tags') set.tags = await canonicalTags(TAG_SCOPE, v as string[]);
    else if (k === 'nameAr') {
      set.nameAr = v;
      set.normalizedName = normalizeArabic(v as string);
    } else if (k === 'phone') {
      set.phone = v;
      set.phoneDigits = digits(v as string);
    } else if (k === 'crNumber' || k === 'unifiedNumber' || k === 'vatNumber' || k === 'nationalAddress') {
      // Legal identity lives on the party (FIN §8); only Finance edits tax numbers once the party exists.
      if (customer.partyId && k === 'vatNumber' && !req.auth.roleCodes.some((r) => r.startsWith('finance_')))
        throw forbidden('الرقم الضريبي يعدّله القسم المالي');
      set[`party.${k}`] = v;
    } else set[k] = v;
  }
  if (input.status && input.status !== customer.status)
    events.push({
      customerId: customer._id,
      type: 'status_changed',
      from: customer.status,
      to: input.status,
      byUserId: actor.userId,
      byEmail: actor.email,
    });
  if (
    input.classification !== undefined &&
    (input.classification ?? null) !== (customer.classification ?? null)
  )
    events.push({
      customerId: customer._id,
      type: 'classification_changed',
      from: customer.classification,
      to: input.classification ?? undefined,
      byUserId: actor.userId,
      byEmail: actor.email,
    });
  const partyUpdate: Record<string, unknown> = {};
  for (const k of Object.keys(set)) if (k.startsWith('party.')) partyUpdate[k.slice(6)] = set[k];
  for (const k of Object.keys(partyUpdate)) delete set[`party.${k}`];
  await withTransaction(async (session) => {
    if (Object.keys(partyUpdate).length) {
      if (customer.partyId)
        await Party.updateOne({ _id: customer.partyId }, { $set: partyUpdate }, { session });
      else {
        const party = await ensureCustomerParty(
          { legalNameAr: customer.nameAr, ...(partyUpdate as Record<string, string>) },
          session,
        );
        set.partyId = party._id;
      }
    }
    if (input.classification === null) {
      set.classification = undefined;
      await Customer.updateOne(
        { _id: customer._id },
        { $set: set, $unset: { classification: 1 } },
        { session },
      );
    } else await Customer.updateOne({ _id: customer._id }, { $set: set }, { session });
    if (events.length) await CustomerEvent.create(events, { session, ordered: true });
    await recordAudit(
      actor,
      { action: 'update', resource: 'crm.customers', resourceId: id, before, after: set },
      session,
    );
  });
  return getCustomer(req, id);
}

// ------------------------------------------------------------------------------------------------
// Contacts (≤ 3) [SAL §4.1 ثانياً]
// ------------------------------------------------------------------------------------------------
/** One contact of a customer's file (R4: «جهة الاتصال في الموقع» on a Sales request, shown to Operations); null if not his. */
export async function customerContact(
  customerId: Id,
  contactId: unknown,
): Promise<{ name: string; phone: string; jobTitle: string } | null> {
  if (!contactId || !Types.ObjectId.isValid(String(contactId))) return null;
  const c = await Contact.findOne({ _id: contactId, customerId, deletedAt: null }).select('nameAr phone jobTitle').lean();
  return c ? { name: c.nameAr, phone: c.phone ?? '', jobTitle: c.jobTitle ?? '' } : null;
}

export async function addContact(req: AuthedRequest, customerId: string, input: ContactInput) {
  const { customer } = await loadCustomerFor(req, customerId, 'edit');
  const actor = actorFrom(req);
  return withTransaction(async (session) => {
    const count = await Contact.countDocuments({ customerId: customer._id, deletedAt: null }).session(
      session ?? null,
    );
    if (count >= MAX_CONTACTS_PER_CUSTOMER)
      throw conflict(`الحد الأقصى ${MAX_CONTACTS_PER_CUSTOMER} أشخاص مسؤولين لكل جهة`, {
        code: 'max_contacts',
      });
    const [c] = await Contact.create([{ ...input, customerId: customer._id }], { session, ordered: true });
    await recordAudit(
      actor,
      { action: 'create', resource: 'crm.contacts', resourceId: String(c._id), after: c },
      session,
    );
    return c;
  });
}
export async function updateContact(
  req: AuthedRequest,
  customerId: string,
  contactId: string,
  input: Partial<ContactInput>,
) {
  await loadCustomerFor(req, customerId, 'edit');
  const before = await Contact.findOne({ _id: contactId, customerId, deletedAt: null }).lean();
  if (!before) throw notFound();
  const after = await Contact.findByIdAndUpdate(contactId, { $set: input }, { returnDocument: 'after' }).lean();
  await recordAudit(actorFrom(req), {
    action: 'update',
    resource: 'crm.contacts',
    resourceId: contactId,
    before,
    after,
  });
  return after;
}
export async function removeContact(req: AuthedRequest, customerId: string, contactId: string) {
  await loadCustomerFor(req, customerId, 'edit');
  const before = await Contact.findOne({ _id: contactId, customerId, deletedAt: null }).lean();
  if (!before) throw notFound();
  await Contact.updateOne({ _id: contactId }, { $set: { deletedAt: new Date() } });
  await recordAudit(actorFrom(req), {
    action: 'delete',
    resource: 'crm.contacts',
    resourceId: contactId,
    before,
  });
}

// ------------------------------------------------------------------------------------------------
// Communication log — append-only [SAL §4.1 ثالثاً, §10.2]
// ------------------------------------------------------------------------------------------------
export async function addLog(req: AuthedRequest, customerId: string, input: CreateCommunicationLogInput) {
  // Anyone who may VIEW the file may log a contact (a manager following up on a rep's customer); the entry carries its author.
  const { customer } = await loadCustomerFor(req, customerId, 'view');
  const actor = actorFrom(req);
  const now = new Date();
  const log = await withTransaction(async (session) => {
    const [doc] = await CommunicationLog.create(
      [
        {
          customerId: customer._id,
          opportunityId: input.opportunityId,
          authorUserId: req.auth.user._id,
          authorName: req.auth.user.displayNameAr,
          at: now,
          method: input.method,
          details: input.details,
          outcome: input.outcome,
          customerNeed: input.customerNeed,
          nextStep: input.nextStep,
          nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : undefined,
          attachmentIds: input.attachmentIds,
        },
      ],
      { session, ordered: true },
    );
    if (input.attachmentIds.length)
      await claimAttachments(
        input.attachmentIds,
        'customer',
        String(customer._id),
        req.auth.user._id,
        session,
      );
    const set: Record<string, unknown> = { lastContactAt: now };
    if (input.nextFollowUpAt) set.nextFollowUpAt = new Date(input.nextFollowUpAt);
    await Customer.updateOne({ _id: customer._id }, { $set: set }, { session });
    await recordAudit(
      actor,
      {
        action: 'create',
        resource: 'crm.logs',
        resourceId: String(doc._id),
        after: { customerId: String(customer._id), method: input.method },
      },
      session,
    );
    return doc;
  });
  return log;
}
export async function listLogs(req: AuthedRequest, customerId: string) {
  const { customer } = await loadCustomerFor(req, customerId);
  // Chronological from the first contact [SAL §4.1 ثالثاً «من أول تواصل حتى آخر تحديث»].
  return CommunicationLog.find({ customerId: customer._id }).sort({ at: 1 }).lean();
}

// ------------------------------------------------------------------------------------------------
// Ownership transfer [SAL §8.1, §14 «تغيير الموظف المسؤول», §19]
// ------------------------------------------------------------------------------------------------
export async function transferCustomers(req: AuthedRequest, input: TransferCustomersInput) {
  const authz = req.authz!;
  if (!isManagerScope(authz.scope)) throw forbidden('نقل العملاء من صلاحيات مدير القسم');
  const to = await assertSalesTarget(authz, input.toUserId);
  const filter = {
    _id: { $in: input.customerIds },
    deletedAt: null,
    ...customerScopeFilter(req.auth.user, authz),
  };
  const customers = await Customer.find(filter).select('_id number nameAr ownerUserId').lean();
  if (customers.length !== input.customerIds.length)
    throw notFound('بعض العملاء غير موجودين أو خارج نطاق صلاحيتك');
  const actor = actorFrom(req);
  const batchId = randomUUID();
  const moved = customers.filter((c) => String(c.ownerUserId) !== String(to._id));
  if (!moved.length) return { moved: 0, batchId };
  await withTransaction(async (session) => {
    await Customer.updateMany(
      { _id: { $in: moved.map((c) => c._id) } },
      { $set: { ownerUserId: to._id } },
      { session },
    );
    await CustomerEvent.create(
      moved.map((c) => ({
        customerId: c._id,
        type: 'owner_changed',
        fromUserId: c.ownerUserId,
        toUserId: to._id,
        byUserId: actor.userId,
        byEmail: actor.email,
        reason: input.reason,
        batchId,
      })),
      { session, ordered: true },
    );
    if (input.includeOpportunities)
      for (const hook of ownerChangeHooks)
        await hook({
          customerIds: moved.map((c) => String(c._id)),
          fromByCustomer: new Map(moved.map((c) => [String(c._id), String(c.ownerUserId)])),
          toUserId: String(to._id),
          actor,
          reason: input.reason,
          batchId,
          session,
        });
    await recordAudit(
      actor,
      {
        action: 'update',
        resource: 'crm.customers',
        resourceId: batchId,
        meta: {
          transfer: true,
          count: moved.length,
          toUserId: String(to._id),
          reason: input.reason,
          customerIds: moved.map((c) => String(c._id)),
        },
      },
      session,
    );
    for (const c of moved)
      await publish(
        {
          type: 'crm.customer.owner_changed',
          aggregateType: 'customer',
          aggregateId: String(c._id),
          payload: { fromUserId: String(c.ownerUserId), toUserId: String(to._id), batchId },
          actorUserId: actor.userId,
        },
        session,
      );
  });
  // Both reps are told [SAL §14 item 16]; one notification per batch per person, listing the customers.
  const summary = moved.length === 1 ? `${moved[0].number} — ${moved[0].nameAr}` : `${moved.length} عملاء`;
  const previousOwners = [...new Set(moved.map((c) => String(c.ownerUserId)))];
  await notify({
    userIds: [String(to._id)],
    type: 'crm.customer.assigned',
    bodyAr: `${summary} (${input.reason})`,
    link: moved.length === 1 ? `/sales/customers/${moved[0]._id}` : '/sales/customers',
    data: { batchId },
  });
  await notify({
    userIds: previousOwners.filter((u) => u !== String(to._id)),
    type: 'crm.owner_changed',
    bodyAr: `${summary} → ${to.displayNameAr} (${input.reason})`,
    link: '/sales/customers',
    data: { batchId },
  });
  return { moved: moved.length, batchId };
}

// ------------------------------------------------------------------------------------------------
// Leads [SAL §3, §8.1; CS §6.8]
// ------------------------------------------------------------------------------------------------
export async function canReferLeads(req: AuthedRequest): Promise<boolean> {
  if (await permissionOn(req, 'crm.leads', 'create')) return true;
  const u = req.auth.user;
  if (!u.departmentId) return false;
  const code = (await Department.findById(u.departmentId).select('code').lean())?.code;
  return code === 'cs';
}

/**
 * `marketing` is passed by the Marketing module only, after its own permission check: Marketing refers a lead straight
 * to Sales with the campaign it came from on the same record [MKT §4, §14; DECISIONS §25 Q7]. The public route never
 * sets it.
 */
export interface MarketingLeadOrigin {
  campaignId?: string;
  projectId?: string;
  label: string;
  /**
   * The record of another department the lead came from [SUS §6.2 «تحويل طلب متابعة إلى قسم المبيعات»; DECISIONS §26]:
   * passed by that module after its own permission check, never by the public route.
   */
  record?: { type: string; id: string };
}
/** Who refers a lead through the public route; also run by the route before the body is read (403 before 400 — QA API-2). */
export async function requireLeadReferrer(req: AuthedRequest): Promise<void> {
  if (!(await canReferLeads(req))) throw forbidden('إحالة العملاء المحتملين من صلاحيات خدمة العملاء');
}
export async function createLead(req: AuthedRequest, input: CreateLeadInput, marketing?: MarketingLeadOrigin) {
  if (!marketing) await requireLeadReferrer(req);
  const targetDepartmentId = await departmentIdByCode(input.targetDepartment);
  if (!targetDepartmentId) throw badRequest('القسم المستهدف غير معرّف');
  if (input.customerId && !(await Customer.exists({ _id: input.customerId, deletedAt: null })))
    throw badRequest('العميل غير موجود');
  const actor = actorFrom(req);
  const lead = await withTransaction(async (session) => {
    const [doc] = await Lead.create(
      [
        {
          number: await nextNumber('lead', session),
          ...input,
          phoneDigits: digits(input.phone),
          targetDepartmentId,
          referredByUserId: req.auth.user._id,
          referredByDepartmentId: req.auth.user.departmentId,
          referredAt: new Date(),
          state: 'new',
          ...(marketing?.record
            ? { originType: marketing.record.type, originId: marketing.record.id, originLabel: marketing.label }
            : marketing
              ? { marketingCampaignId: marketing.campaignId, marketingProjectId: marketing.projectId, marketingLabel: marketing.label }
              : {}),
        },
      ],
      { session, ordered: true },
    );
    if (input.attachmentIds.length)
      await claimAttachments(input.attachmentIds, 'lead', String(doc._id), req.auth.user._id, session);
    await LeadEvent.create(
      [{ leadId: doc._id, type: 'referred', to: 'new', byUserId: actor.userId, byEmail: actor.email }],
      { session, ordered: true },
    );
    await recordAudit(
      actor,
      {
        action: 'create',
        resource: 'crm.leads',
        resourceId: String(doc._id),
        after: { number: doc.number, customerName: doc.customerName },
      },
      session,
    );
    await publish(
      {
        type: 'crm.lead.referred',
        aggregateType: 'lead',
        aggregateId: String(doc._id),
        payload: { number: doc.number, targetDepartment: input.targetDepartment },
        actorUserId: actor.userId,
      },
      session,
    );
    return doc;
  });
  // Notification 1 [SAL §14]: the receiving department's managers.
  const managers =
    input.targetDepartment === 'sales'
      ? await salesManagerUserIds(targetDepartmentId)
      : await departmentManagerUserIds(targetDepartmentId);
  // QA-c SAL-3 [SAL §14; SUS §13]: each department's managers open the lead on their own page — Sustainability's is
  // «الجهات المهتمة», since Sales' leads page is not theirs.
  const leadPage =
    input.targetDepartment === 'sales' ? `/sales/leads?lead=${lead._id}` : '/sustainability/leads';
  await notify({
    userIds: managers,
    type: 'crm.lead.referred',
    bodyAr: `${lead.number} — ${lead.customerName}: ${lead.interest}`,
    link: leadPage,
    data: { leadId: String(lead._id) },
  });
  return lead;
}

/** Leads Marketing referred, for Marketing's own follow-up, KPI and report: state and outcome come back from Sales. */
export async function marketingLeads(q: { projectIds: string[] | null; campaignId?: string; from?: Date; to?: Date; referredByUserId?: unknown; limit?: number }) {
  if (q.projectIds?.length === 0 && !q.referredByUserId) return [];
  const filter: QueryFilter<unknown> = { deletedAt: null, $or: [{ marketingProjectId: { $ne: null } }, { marketingCampaignId: { $ne: null } }] };
  if (q.projectIds) filter.$and = [{ $or: [{ marketingProjectId: { $in: q.projectIds } }, ...(q.referredByUserId ? [{ referredByUserId: q.referredByUserId }] : [])] }];
  if (q.campaignId) filter.marketingCampaignId = q.campaignId;
  if (q.from || q.to) filter.referredAt = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lt: q.to } : {}) };
  const rows = await Lead.find(filter).sort({ referredAt: -1 }).limit(q.limit ?? 1000).lean();
  const names = await userNames(rows.flatMap((r) => [r.assigneeUserId, r.referredByUserId]));
  return rows.map((r) => ({
    _id: String(r._id),
    number: r.number,
    customerName: r.customerName,
    contactName: r.contactName ?? '',
    interest: r.interest,
    targetDepartment: r.targetDepartment,
    marketingCampaignId: r.marketingCampaignId ? String(r.marketingCampaignId) : null,
    marketingProjectId: r.marketingProjectId ? String(r.marketingProjectId) : null,
    marketingLabel: r.marketingLabel ?? '',
    referredAt: r.referredAt,
    referredByName: names.get(String(r.referredByUserId)) ?? '',
    assigneeName: r.assigneeUserId ? (names.get(String(r.assigneeUserId)) ?? '') : '',
    state: r.state,
    outcome: r.outcome ?? '',
    converted: !!r.customerId,
  }));
}

/** Leads raised from another department's records (e.g. Sustainability initiatives): state and outcome come back from Sales. */
export async function originLeads(type: string, ids: readonly Id[]) {
  if (!ids.length) return [];
  const rows = await Lead.find({ deletedAt: null, originType: type, originId: { $in: ids } }).sort({ referredAt: -1 }).lean();
  const names = await userNames(rows.flatMap((r) => [r.assigneeUserId, r.referredByUserId]));
  return rows.map((r) => ({
    _id: String(r._id),
    number: r.number,
    originId: String(r.originId),
    customerName: r.customerName,
    interest: r.interest,
    referredAt: r.referredAt,
    referredByName: names.get(String(r.referredByUserId)) ?? '',
    assigneeName: r.assigneeUserId ? (names.get(String(r.assigneeUserId)) ?? '') : '',
    state: r.state,
    outcome: r.outcome ?? '',
    converted: !!r.customerId,
    customerId: r.customerId ? String(r.customerId) : null,
    registeredAt: r.registeredAt ?? null,
  }));
}

/**
 * Leads referred to another department's inbox (today «التنمية المستدامة والشراكات», CS §6.8). The owning module checks
 * its own permission, then reads and moves them here: Sales' assignment rules (`assertSalesTarget`) do not apply to them.
 */
export async function departmentLeads(targetDepartment: 'sustainability', q: { open?: boolean; assigneeUserId?: unknown } = {}) {
  const filter: QueryFilter<unknown> = { deletedAt: null, targetDepartment };
  if (q.open) filter.state = { $in: OPEN_LEAD_STATES };
  if (q.assigneeUserId) filter.assigneeUserId = q.assigneeUserId;
  const rows = await Lead.find(filter).sort({ referredAt: -1 }).limit(500).lean();
  const names = await userNames(rows.flatMap((r) => [r.assigneeUserId, r.referredByUserId]));
  return rows.map((r) => ({
    _id: String(r._id),
    number: r.number,
    customerName: r.customerName,
    contactName: r.contactName ?? '',
    phone: r.phone ?? '',
    email: r.email ?? '',
    interest: r.interest,
    channel: r.channel ?? '',
    notes: r.notes ?? '',
    referredAt: r.referredAt,
    referredByName: names.get(String(r.referredByUserId)) ?? '',
    assigneeUserId: r.assigneeUserId ? String(r.assigneeUserId) : null,
    assigneeName: r.assigneeUserId ? (names.get(String(r.assigneeUserId)) ?? '') : '',
    state: r.state,
    outcome: r.outcome ?? '',
    open: (OPEN_LEAD_STATES as readonly string[]).includes(r.state),
  }));
}
export async function updateDepartmentLead(
  req: AuthedRequest,
  targetDepartment: 'sustainability',
  id: string,
  input: { state?: LeadDoc['state']; outcome?: string; assigneeUserId?: string },
) {
  const lead = /^[0-9a-f]{24}$/i.test(id) ? await Lead.findOne({ _id: id, deletedAt: null, targetDepartment }) : null;
  if (!lead) throw notFound();
  if (input.state === 'converted') throw badRequest('التحويل إلى عميل من إجراءات المبيعات');
  if ((input.state === 'not_interested' || input.state === 'closed') && !input.outcome) throw badRequest('النتيجة مطلوبة عند الإغلاق');
  const actor = actorFrom(req);
  await withTransaction(async (session) => {
    const set: Record<string, unknown> = {};
    if (input.assigneeUserId) {
      set.assigneeUserId = input.assigneeUserId;
      set.assignedAt = new Date();
      if (lead.state === 'new' && !input.state) set.state = 'referred';
      await LeadEvent.create([{ leadId: lead._id, type: 'assigned', from: lead.assigneeUserId ? String(lead.assigneeUserId) : undefined, to: input.assigneeUserId, byUserId: actor.userId, byEmail: actor.email }], { session, ordered: true });
    }
    if (input.state) {
      set.state = input.state;
      if (input.outcome) set.outcome = input.outcome;
      if (input.state === 'opportunity' || input.state === 'following_up') set.registeredAt = lead.registeredAt ?? new Date();
      await LeadEvent.create([{ leadId: lead._id, type: 'state_changed', from: lead.state, to: input.state, byUserId: actor.userId, byEmail: actor.email, note: input.outcome }], { session, ordered: true });
    }
    await Lead.updateOne({ _id: lead._id }, { $set: set }, { session });
    await recordAudit(actor, { action: 'update', resource: 'crm.leads', resourceId: id, before: { state: lead.state, assigneeUserId: lead.assigneeUserId ? String(lead.assigneeUserId) : undefined }, after: set }, session);
  });
  return { _id: id, number: lead.number, customerName: lead.customerName };
}

export interface ListLeadsQuery {
  page: number;
  limit: number;
  state?: string;
  open?: boolean;
  overdue?: boolean;
  assigneeUserId?: string;
  ownerGroup?: SalesOwnerGroup;
  unassigned?: boolean;
  targetDepartment?: string;
  view?: 'mine' | 'department' | 'referred';
}
async function leadScopeFilter(req: AuthedRequest, view?: string): Promise<QueryFilter<unknown> | null> {
  if (view === 'referred') return { referredByUserId: req.auth.user._id };
  const eff = await permissionOn(req, 'crm.leads', 'view');
  if (!eff) return null;
  if (eff.scope === 'all') return view === 'mine' ? { assigneeUserId: req.auth.user._id } : {};
  if (eff.scope === 'department')
    return view === 'mine'
      ? { assigneeUserId: req.auth.user._id }
      : { $or: [{ targetDepartmentId: { $in: eff.departmentIds } }, { assigneeUserId: req.auth.user._id }] };
  return { assigneeUserId: req.auth.user._id };
}
/**
 * The leads list filter, shared by the list and the Sales home so a card opens exactly the leads it counts [SAL §13].
 * Every condition the caller asks for is added beside his scope, never in its place.
 */
export async function leadListFilter(
  q: Partial<ListLeadsQuery>,
  scope: QueryFilter<unknown>,
): Promise<QueryFilter<unknown>> {
  const filter: QueryFilter<unknown> = { deletedAt: null, ...scope };
  if (q.state) filter.state = q.state;
  if (q.open) filter.state = { $in: OPEN_LEAD_STATES };
  if (q.assigneeUserId) andAlso(filter, { assigneeUserId: asId(q.assigneeUserId) });
  if (q.ownerGroup) andAlso(filter, await ownerGroupCond(q.ownerGroup, 'assigneeUserId'));
  if (q.unassigned) andAlso(filter, { assigneeUserId: null });
  if (q.targetDepartment) filter.targetDepartment = q.targetDepartment;
  if (q.overdue) {
    const hours = await getSetting('crm.leadRegistrationHours');
    filter.registeredAt = null;
    filter.state = { $in: OPEN_LEAD_STATES };
    filter.referredAt = { $lt: new Date(Date.now() - hours * 3_600_000) };
  }
  return filter;
}
/** The caller's scope on the leads list (`null` without a Sales grant on leads) — what `listLeads` starts from. */
export const leadListScope = (req: AuthedRequest, view?: string) => leadScopeFilter(req, view);

export async function listLeads(req: AuthedRequest, q: ListLeadsQuery) {
  const scope = await leadScopeFilter(req, q.view);
  if (!scope) {
    // Without a Sales grant only the caller's own referrals are visible (Customer Service users).
    if (!(await canReferLeads(req))) throw forbidden();
    q.view = 'referred';
  }
  const filter = await leadListFilter(q, scope ?? { referredByUserId: req.auth.user._id });
  const [rows, total, hours] = await Promise.all([
    Lead.find(filter)
      .sort({ referredAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Lead.countDocuments(filter),
    getSetting('crm.leadRegistrationHours'),
  ]);
  const names = await userNames(rows.flatMap((r) => [r.assigneeUserId, r.referredByUserId]));
  const deadline = (r: LeadDoc) => new Date(r.referredAt.getTime() + hours * 3_600_000);
  return {
    items: rows.map((r) => ({
      ...r,
      assigneeName: r.assigneeUserId ? names.get(String(r.assigneeUserId)) : undefined,
      referredByName: names.get(String(r.referredByUserId)),
      registrationDeadline: deadline(r as LeadDoc),
      overdue:
        !r.registeredAt &&
        (OPEN_LEAD_STATES as readonly string[]).includes(r.state) &&
        deadline(r as LeadDoc) < new Date(),
    })),
    total,
    page: q.page,
    limit: q.limit,
    registrationHours: hours,
  };
}

async function loadLeadFor(req: AuthedRequest, id: string, action: 'view' | 'edit' | 'approve') {
  const lead = await Lead.findOne({ _id: id, deletedAt: null });
  if (!lead) throw notFound();
  if (action === 'view' && String(lead.referredByUserId) === String(req.auth.user._id))
    return { lead, manager: false };
  const eff = await permissionOn(req, 'crm.leads', action);
  if (!eff) throw forbidden();
  const manager =
    isManagerScope(eff.scope) &&
    (eff.scope === 'all' || eff.departmentIds.includes(String(lead.targetDepartmentId)));
  if (!manager && String(lead.assigneeUserId ?? '') !== String(req.auth.user._id)) throw forbidden();
  return { lead, manager };
}
export async function canAccessLead(req: AuthedRequest, id: string): Promise<boolean> {
  try {
    await loadLeadFor(req, id, 'view');
    return true;
  } catch {
    return false;
  }
}
export async function getLead(req: AuthedRequest, id: string) {
  const { lead, manager } = await loadLeadFor(req, id, 'view');
  const [events, names] = await Promise.all([
    LeadEvent.find({ leadId: lead._id }).sort({ at: 1 }).lean(),
    userNames([lead.assigneeUserId, lead.referredByUserId]),
  ]);
  const actors = await userNames(events.map((e) => e.byUserId));
  return {
    ...lead.toObject(),
    assigneeName: lead.assigneeUserId ? names.get(String(lead.assigneeUserId)) : undefined,
    referredByName: names.get(String(lead.referredByUserId)),
    // «سجل الإحالة» names the person, not the login.
    events: events.map((e) => ({ ...e, byName: e.byUserId ? actors.get(String(e.byUserId)) : undefined })),
    canManage: manager,
  };
}

/** The Sales manager distributes leads to reps [SAL §8.1 «توجيه العملاء وتوزيعهم على موظفي القسم»]. */
export async function assignLead(req: AuthedRequest, id: string, assigneeUserId: string) {
  const { lead, manager } = await loadLeadFor(req, id, 'approve');
  if (!manager) throw forbidden('توزيع العملاء المحتملين من صلاحيات مدير القسم');
  const eff = (await permissionOn(req, 'crm.leads', 'approve'))!;
  const to = await assertSalesTarget({ resource: 'crm.leads', action: 'approve', ...eff }, assigneeUserId);
  const actor = actorFrom(req);
  const from = lead.assigneeUserId ? String(lead.assigneeUserId) : undefined;
  await withTransaction(async (session) => {
    const set: Record<string, unknown> = { assigneeUserId: to._id, assignedAt: new Date() };
    if (lead.state === 'new') set.state = 'referred';
    await Lead.updateOne({ _id: lead._id }, { $set: set }, { session });
    await LeadEvent.create(
      [
        {
          leadId: lead._id,
          type: 'assigned',
          from,
          to: String(to._id),
          byUserId: actor.userId,
          byEmail: actor.email,
        },
      ],
      { session, ordered: true },
    );
    await recordAudit(
      actor,
      {
        action: 'update',
        resource: 'crm.leads',
        resourceId: id,
        before: { assigneeUserId: from },
        after: { assigneeUserId: String(to._id) },
      },
      session,
    );
  });
  // Notification 2 [SAL §14]: the rep is told a customer was assigned to them.
  await notify({
    userIds: [String(to._id)],
    type: 'crm.customer.assigned',
    bodyAr: `${lead.number} — ${lead.customerName}`,
    link: `/sales/leads?lead=${lead._id}`,
    data: { leadId: id },
  });
  return getLead(req, id);
}

export async function setLeadState(
  req: AuthedRequest,
  id: string,
  input: { state: LeadDoc['state']; outcome?: string },
) {
  const { lead } = await loadLeadFor(req, id, 'edit');
  if (input.state === 'converted') throw badRequest('التحويل إلى عميل يكون عبر إجراء التحويل');
  if ((input.state === 'not_interested' || input.state === 'closed') && !input.outcome)
    throw badRequest('النتيجة مطلوبة عند الإغلاق');
  const actor = actorFrom(req);
  await withTransaction(async (session) => {
    const set: Record<string, unknown> = { state: input.state };
    if (input.outcome) set.outcome = input.outcome;
    if (input.state === 'opportunity' || input.state === 'following_up')
      set.registeredAt = lead.registeredAt ?? new Date();
    await Lead.updateOne({ _id: lead._id }, { $set: set }, { session });
    await LeadEvent.create(
      [
        {
          leadId: lead._id,
          type: 'state_changed',
          from: lead.state,
          to: input.state,
          byUserId: actor.userId,
          byEmail: actor.email,
          note: input.outcome,
        },
      ],
      { session, ordered: true },
    );
    await recordAudit(
      actor,
      {
        action: 'transition',
        resource: 'crm.leads',
        resourceId: id,
        before: { state: lead.state },
        after: { state: input.state },
      },
      session,
    );
  });
  return getLead(req, id);
}

/** Convert a lead into a customer (new or existing) and optionally an opportunity, keeping the link [SAL §3]. */
export async function convertLead(
  req: AuthedRequest,
  id: string,
  input: {
    customerId?: string;
    createOpportunity: boolean;
    opportunityTitle?: string;
    expectedValueHalalas?: number;
  },
) {
  const { lead } = await loadLeadFor(req, id, 'edit');
  if (lead.state === 'converted') throw conflict('تم تحويل هذا العميل المحتمل مسبقًا');
  let customerId: string;
  // A lead Customer Service raised about a file it opened is converted onto that file: no second file is created, and
  // the file moves to the receiving department with the lead's assignee as its responsible employee (DECISIONS §27 Q9).
  const linkedId = !input.customerId && lead.customerId ? String(lead.customerId) : undefined;
  if (input.customerId || linkedId) {
    if (input.customerId && !(await canAccessCustomer(req, input.customerId))) throw notFound('العميل غير موجود');
    customerId = (input.customerId ?? linkedId)!;
    const actor = actorFrom(req);
    const csDepartmentId = linkedId ? await departmentIdByCode('cs') : null;
    await withTransaction(async (session) => {
      const file = csDepartmentId ? await Customer.findOne({ _id: customerId, deletedAt: null, departmentId: csDepartmentId }).session(session ?? null) : null;
      if (file) {
        const ownerUserId = lead.assigneeUserId ?? req.auth.user._id;
        await Customer.updateOne({ _id: file._id }, { $set: { ownerUserId, departmentId: lead.targetDepartmentId } }, { session });
        await CustomerEvent.create(
          [{ customerId: file._id, type: 'owner_changed', fromUserId: file.ownerUserId, toUserId: ownerUserId, byUserId: actor.userId, byEmail: actor.email, reason: `تحويل العميل المحتمل ${lead.number} المحال من خدمة العملاء` }],
          { session, ordered: true },
        );
      }
      await Lead.updateOne(
        { _id: lead._id },
        { $set: { state: 'converted', customerId, registeredAt: lead.registeredAt ?? new Date() } },
        { session },
      );
      await Customer.updateOne(
        { _id: customerId, leadId: null },
        { $set: { leadId: lead._id } },
        { session },
      );
      await LeadEvent.create(
        [
          {
            leadId: lead._id,
            type: 'converted',
            from: lead.state,
            to: 'converted',
            byUserId: actor.userId,
            byEmail: actor.email,
          },
        ],
        { session, ordered: true },
      );
      await CustomerEvent.create(
        [{ customerId, type: 'lead_linked', to: lead.number, byUserId: actor.userId, byEmail: actor.email }],
        { session, ordered: true },
      );
      for (const hook of leadConvertedHooks) await hook({ lead, customerId, input, req, session });
      await recordAudit(
        actor,
        {
          action: 'transition',
          resource: 'crm.leads',
          resourceId: id,
          before: { state: lead.state },
          after: { state: 'converted', customerId },
        },
        session,
      );
    });
  } else {
    // A new file from the lead data; the lead's assignee (or the manager acting) becomes الموظف المسؤول.
    const created = await createCustomer(
      {
        ...req,
        authz: req.authz ?? {
          resource: 'crm.customers',
          action: 'create',
          ...(await permissionOn(req, 'crm.customers', 'create'))!,
        },
      } as AuthedRequest,
      {
        kind: 'organization',
        nameAr: lead.customerName,
        source: 'customer_service',
        status: 'potential',
        phone: lead.phone ?? undefined,
        email: lead.email ?? undefined,
        notes: lead.notes ?? undefined,
        tags: [],
        contacts: lead.contactName
          ? [{ nameAr: lead.contactName, phone: lead.phone ?? undefined, email: lead.email ?? undefined }]
          : [],
        leadId: String(lead._id),
        ownerUserId: lead.assigneeUserId ? String(lead.assigneeUserId) : undefined,
        opportunity: input.createOpportunity
          ? {
              title: input.opportunityTitle ?? lead.interest,
              expectedValueHalalas: input.expectedValueHalalas,
            }
          : undefined,
      },
    );
    customerId = String(created._id);
  }
  return { ...(await getLead(req, id)), customerId };
}

// ------------------------------------------------------------------------------------------------
// Customer Service reads and creates customer files [CS §6.4, §6.6; DECISIONS §27 Q9]
// ------------------------------------------------------------------------------------------------
/**
 * The base card of a customer file as Customer Service sees it. These functions are called by `modules/cs` only, after
 * its own permission check: a Sales rep's reach (`customerScopeFilter`) does not apply to them, and they return nothing
 * beyond the basic data and the means of contact [CS §6.6 «بيانات العميل الأساسية ووسائل التواصل»].
 */
export interface CsCustomerCard {
  _id: string;
  number: string;
  kind: string;
  nameAr: string;
  phone: string | null;
  email: string | null;
  region: string | null;
  city: string | null;
  status: string;
  ownerName: string;
  departmentId: string;
  createdAt: Date;
}
async function csCards(rows: CustomerDoc[] | Record<string, unknown>[]): Promise<CsCustomerCard[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const list = rows as any[];
  const names = await userNames(list.map((c) => c.ownerUserId));
  return list.map((c) => ({
    _id: String(c._id),
    number: c.number,
    kind: c.kind,
    nameAr: c.nameAr,
    phone: c.phone ?? null,
    email: c.email ?? null,
    region: c.region ?? null,
    city: c.city ?? null,
    status: c.status,
    ownerName: names.get(String(c.ownerUserId)) ?? '',
    departmentId: String(c.departmentId),
    createdAt: c.createdAt,
  }));
}
/** «يبحث الموظف عن العميل برقم الجوال أو رقم العميل أو اسم الجهة» [CS §6.6]. */
export async function csSearchCustomers(q: string, kind?: CustomerKind): Promise<CsCustomerCard[]> {
  const or: FilterOf<typeof Customer>[] = [{ number: q.toUpperCase() }, { nameAr: arabicSearchRegex(q) }];
  const d = digits(q);
  if (d && d.length >= 4) or.push({ phoneDigits: new RegExp(d.replace(/^0/, '')) });
  const contactHits = await Contact.find({ deletedAt: null, $or: [{ nameAr: arabicSearchRegex(q) }, ...(d && d.length >= 4 ? [{ phone: new RegExp(d.replace(/^0/, '')) }] : [])] }).select('customerId').limit(50).lean();
  if (contactHits.length) or.push({ _id: { $in: contactHits.map((c) => c.customerId) } });
  const rows = await Customer.find({ deletedAt: null, ...(kind ? { kind } : {}), $or: or }).sort({ nameAr: 1 }).limit(25).lean();
  return csCards(rows);
}
export async function csCustomerCards(ids: readonly unknown[]): Promise<Map<string, CsCustomerCard>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const rows = await Customer.find({ _id: { $in: unique }, deletedAt: null }).lean();
  return new Map((await csCards(rows)).map((c) => [c._id, c]));
}
/**
 * The phone and the national address of customer files, for a Customer Service transfer that reaches Operations [OPS
 * §2.1; DECISIONS §44 Q4]: the phone of the file and, for an organization, the national address of its party (FIN §8).
 * An individual's file has no address field: the app brings it (A3).
 */
export async function customerContactsOf(ids: readonly unknown[]): Promise<Map<string, { phone: string | null; address: string | null; kind: string }>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))].filter((x) => /^[0-9a-f]{24}$/i.test(x));
  if (!unique.length) return new Map();
  const rows = await Customer.find({ _id: { $in: unique }, deletedAt: null }).select('phone kind partyId').lean();
  const parties = await Party.find({ _id: { $in: rows.map((c) => c.partyId).filter(Boolean) } }).select('nationalAddress').lean();
  const address = new Map(parties.map((p) => [String(p._id), p.nationalAddress ?? null]));
  return new Map(rows.map((c) => [String(c._id), { phone: c.phone ?? null, address: c.partyId ? (address.get(String(c.partyId)) ?? null) : null, kind: c.kind ?? 'organization' }]));
}
/** Base data and the contact persons of one file; `null` when it does not exist. */
export async function csCustomerBase(id: string) {
  if (!/^[0-9a-f]{24}$/i.test(id)) return null;
  const c = await Customer.findOne({ _id: id, deletedAt: null }).lean();
  if (!c) return null;
  const [card] = await csCards([c]);
  const contacts = await Contact.find({ customerId: c._id, deletedAt: null }).sort({ createdAt: 1 }).lean();
  return {
    ...card,
    organizationType: c.organizationType ?? null,
    activity: c.activity ?? null,
    segment: c.segment ?? null,
    source: c.source,
    partyId: c.partyId ? String(c.partyId) : null,
    contacts: contacts.map((x) => ({ _id: String(x._id), nameAr: x.nameAr, jobTitle: x.jobTitle ?? null, phone: x.phone ?? null, email: x.email ?? null })),
  };
}
/** Customers whose phone matches, for linking an incoming contact to its file [CS §6.4 «ربط المحادثة بملف العميل»]. */
export async function csCustomersByPhone(phone: string | undefined): Promise<CsCustomerCard[]> {
  const d = digits(phone);
  if (!d || d.length < 9) return [];
  return csCards(await Customer.find({ deletedAt: null, phoneDigits: d }).limit(5).lean());
}
export const csPhoneDigits = (phone?: string | null) => digits(phone);

/**
 * «إنشاء ملف عميل جديد عند عدم وجود سجل سابق» [CS §6.4]: the file belongs to the Customer Service department with the
 * agent as its responsible employee and «خدمة العملاء» as its source (DECISIONS §27 Q9). No Sales hook runs — no
 * opportunity is opened. A possible match is shown to the agent with its number instead of the Sales message.
 */
export async function createCustomerByCs(
  req: AuthedRequest,
  input: { kind: 'organization' | 'individual'; nameAr: string; phone?: string; email?: string; region?: string; city?: string; notes?: string; confirmDuplicate?: boolean },
): Promise<CsCustomerCard> {
  const departmentId = await departmentIdByCode('cs');
  if (!departmentId) throw badRequest('قسم خدمة العملاء غير معرّف في الهيكل التنظيمي');
  const dup = await findDuplicates({ nameAr: input.nameAr, phone: input.phone });
  if (dup.all.length && !input.confirmDuplicate)
    throw conflict('يوجد ملف مطابق بالاسم أو رقم الجوال', { code: 'duplicate_customer', matches: await csCards(dup.all) });
  const actor = actorFrom(req);
  const doc = await withTransaction(async (session) => {
    const [d] = await Customer.create(
      [
        {
          number: await nextNumber('customer', session),
          kind: input.kind,
          nameAr: input.nameAr,
          normalizedName: normalizeArabic(input.nameAr),
          region: input.region,
          city: input.city,
          source: 'customer_service',
          phone: input.phone,
          phoneDigits: digits(input.phone),
          email: input.email,
          notes: input.notes,
          ownerUserId: req.auth.user._id,
          departmentId,
          createdByUserId: req.auth.user._id,
        },
      ],
      { session, ordered: true },
    );
    await CustomerEvent.create([{ customerId: d._id, type: 'created', toUserId: req.auth.user._id, byUserId: actor.userId, byEmail: actor.email }], { session, ordered: true });
    await recordAudit(actor, { action: 'create', resource: 'crm.customers', resourceId: String(d._id), after: { number: d.number, nameAr: d.nameAr, source: 'customer_service', departmentId } }, session);
    await publish({ type: 'crm.customer.created', aggregateType: 'customer', aggregateId: String(d._id), actorUserId: String(req.auth.user._id), payload: { id: String(d._id), number: d.number, source: 'customer_service', byDepartment: 'cs' } }, session);
    return d;
  });
  return (await csCards([doc.toObject()]))[0];
}
/** Customer files created in a period, for the Customer Service dashboard [CS §6.10 «العملاء الجدد»]. */
export async function csCustomerCounts(filter: QueryFilter<unknown> = {}) {
  return Customer.countDocuments({ deletedAt: null, ...filter });
}

// ------------------------------------------------------------------------------------------------
// Leads as Customer Service follows them [CS §6.8; DECISIONS §27 Q10]
// ------------------------------------------------------------------------------------------------
export interface CsLeadCard {
  _id: string;
  number: string;
  customerName: string;
  contactName: string;
  phone: string;
  region: string;
  city: string;
  entityType: string;
  interest: string;
  channel: string;
  targetDepartment: string;
  referredAt: Date;
  referredByUserId: string;
  referredByName: string;
  assigneeName: string;
  state: string;
  outcome: string;
  open: boolean;
  /** «تحويل العملاء المحتملين: عدد العملاء الذين تحولوا إلى فرص أو عملاء فعليين» [CS §6.10]. */
  converted: boolean;
  conversationId: string | null;
  conversationNumber: string | null;
}
async function csLeadRows(rows: Record<string, unknown>[]): Promise<CsLeadCard[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const list = rows as any[];
  const names = await userNames(list.flatMap((r) => [r.assigneeUserId, r.referredByUserId]));
  return list.map((r) => ({
    _id: String(r._id),
    number: r.number,
    customerName: r.customerName,
    contactName: r.contactName ?? '',
    phone: r.phone ?? '',
    region: r.region ?? '',
    city: r.city ?? '',
    entityType: r.entityType ?? '',
    interest: r.interest,
    channel: r.channel ?? '',
    targetDepartment: r.targetDepartment,
    referredAt: r.referredAt,
    referredByUserId: String(r.referredByUserId),
    referredByName: names.get(String(r.referredByUserId)) ?? '',
    assigneeName: r.assigneeUserId ? (names.get(String(r.assigneeUserId)) ?? '') : '',
    state: r.state,
    outcome: r.outcome ?? '',
    open: (OPEN_LEAD_STATES as readonly string[]).includes(r.state),
    converted: r.state === 'opportunity' || r.state === 'converted',
    conversationId: r.conversationId ? String(r.conversationId) : null,
    conversationNumber: r.conversationNumber ?? null,
  }));
}
export async function csLeadCards(ids: readonly unknown[]): Promise<CsLeadCard[]> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return [];
  return csLeadRows(await Lead.find({ _id: { $in: unique }, deletedAt: null }).lean());
}
/** The filter of the leads a department referred; the Customer Service dashboard counts with the same filter (C4). */
export function csReferredLeadsFilter(q: { departmentId: string; userId?: string; target?: string; open?: boolean; converted?: boolean; from?: string; to?: string }): QueryFilter<unknown> {
  const f: QueryFilter<unknown> = { deletedAt: null, referredByDepartmentId: q.departmentId };
  if (q.userId) f.referredByUserId = q.userId;
  if (q.target) f.targetDepartment = q.target;
  if (q.converted) f.state = { $in: ['opportunity', 'converted'] };
  else if (q.open !== undefined) f.state = q.open ? { $in: OPEN_LEAD_STATES } : { $nin: OPEN_LEAD_STATES };
  const range = riyadhDayRange(q.from, q.to);
  if (range) f.referredAt = range;
  return f;
}
export async function csReferredLeads(q: Parameters<typeof csReferredLeadsFilter>[0]): Promise<CsLeadCard[]> {
  return csLeadRows(await Lead.find(csReferredLeadsFilter(q)).sort({ referredAt: -1 }).limit(500).lean());
}

// ------------------------------------------------------------------------------------------------
// Customer Service pages of individuals and organizations [CS §6.2, §6.3, §6.13.1–2; DECISIONS §27 Q16]
// ------------------------------------------------------------------------------------------------
export async function csListCustomers(q: { kind?: string; q?: string; region?: string; segment?: string; from?: string; to?: string; page: number; limit: number }) {
  const f: QueryFilter<unknown> = { deletedAt: null };
  if (q.kind) f.kind = q.kind;
  // «العملاء الجدد»: files opened in the window (Riyadh days) — the dashboard counts the same window.
  const range = riyadhDayRange(q.from, q.to);
  if (range) f.createdAt = range;
  if (q.region) f.region = q.region;
  if (q.segment) f.segment = q.segment;
  if (q.q) {
    const d = digits(q.q);
    f.$or = [{ number: q.q.toUpperCase() }, { nameAr: arabicSearchRegex(q.q) }, { city: arabicSearchRegex(q.q) }, ...(d && d.length >= 4 ? [{ phoneDigits: new RegExp(d.replace(/^0/, '')) }] : [])];
  }
  const [rows, total] = await Promise.all([Customer.find(f).sort({ nameAr: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(), Customer.countDocuments(f)]);
  const cards = await csCards(rows);
  return { items: cards.map((c, i) => ({ ...c, segment: (rows[i] as { segment?: string }).segment ?? null, lastContactAt: (rows[i] as { lastContactAt?: Date }).lastContactAt ?? null })), total, page: q.page, limit: q.limit };
}
/** Customer Service sets the segment of any file; every change is a history row (golden rule 3). */
export async function setCustomerSegment(req: AuthedRequest, id: string, segment: string | null) {
  const c = /^[0-9a-f]{24}$/i.test(id) ? await Customer.findOne({ _id: id, deletedAt: null }) : null;
  if (!c) throw notFound();
  if ((c.segment ?? null) === segment) return;
  const actor = actorFrom(req);
  await withTransaction(async (session) => {
    await Customer.updateOne({ _id: c._id }, segment ? { $set: { segment } } : { $unset: { segment: 1 } }, { session });
    await CustomerEvent.create([{ customerId: c._id, type: 'segment_changed', from: c.segment ?? undefined, to: segment ?? undefined, byUserId: actor.userId, byEmail: actor.email }], { session, ordered: true });
    await recordAudit(actor, { action: 'update', resource: 'crm.customers', resourceId: id, before: { segment: c.segment ?? null }, after: { segment } }, session);
  });
}
/** «سجل تواصل المبيعات» for Customer Service: date, method and author only — never the text (DECISIONS §27 Q3). */
export async function csSalesLogMeta(customerId: Id) {
  const rows = await CommunicationLog.find({ customerId }).sort({ at: -1 }).limit(30).select('at method authorName').lean();
  return rows.map((r) => ({ _id: String(r._id), at: r.at, method: r.method, authorName: r.authorName ?? '' }));
}
/** «تسجيل بيانات التواصل والمسؤولين المعنيين» [CS §6.3]: Customer Service adds a contact person (at most three, SAL §4.1). */
export async function csAddContact(req: AuthedRequest, customerId: string, input: ContactInput) {
  const c = /^[0-9a-f]{24}$/i.test(customerId) ? await Customer.findOne({ _id: customerId, deletedAt: null }).select('_id').lean() : null;
  if (!c) throw notFound();
  if ((await Contact.countDocuments({ customerId: c._id, deletedAt: null })) >= MAX_CONTACTS_PER_CUSTOMER) throw badRequest(`لا يزيد عدد المسؤولين على ${MAX_CONTACTS_PER_CUSTOMER}`);
  const actor = actorFrom(req);
  const doc = await withTransaction(async (session) => {
    const [d] = await Contact.create([{ ...input, customerId: c._id }], { session, ordered: true });
    await recordAudit(actor, { action: 'create', resource: 'crm.contacts', resourceId: String(d._id), after: { customerId, nameAr: input.nameAr, by: 'cs' } }, session);
    return d;
  });
  return { _id: String(doc._id) };
}
/** Files whose activity Customer Service follows for inactivity [CS §6.2; Q8]: «عميل نشط» and «عميل متعاون». */
export async function csFollowedCustomers(): Promise<{ _id: string; partyId: string | null; createdAt: Date; region: string | null; segment: string | null; nameAr: string; number: string }[]> {
  const rows = await Customer.find({ deletedAt: null, status: { $in: ['active', 'cooperating'] } }).select('_id partyId createdAt region segment nameAr number').lean();
  return rows.map((c) => ({ _id: String(c._id), partyId: c.partyId ? String(c.partyId) : null, createdAt: (c as { createdAt: Date }).createdAt, region: c.region ?? null, segment: c.segment ?? null, nameAr: c.nameAr, number: c.number }));
}
/** New customer files in a window, all departments, for the Customer Service report [CS §6.10 «العملاء الجدد»]. */
export async function csDepartmentCustomers(q: { from?: string; to?: string; limit: number }) {
  const range = riyadhDayRange(q.from, q.to);
  const rows = await Customer.find({ deletedAt: null, ...(range ? { createdAt: range } : {}) }).sort({ createdAt: 1 }).limit(q.limit).lean();
  const cards = await csCards(rows);
  return cards.map((c, i) => ({ ...c, segment: (rows[i] as { segment?: string }).segment ?? null }));
}
