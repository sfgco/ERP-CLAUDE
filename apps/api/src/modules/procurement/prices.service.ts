import type { ClientSession } from 'mongoose';
import {
  INVISIBLE_MARKS,
  PRC_PLACEMENT_AR,
  PRC_PRICE_FIELDS,
  SETTING_DEFINITIONS,
  VAT_RATE_BP,
  containerFigures,
  normalizeArabic,
  serviceFigures,
  type Action,
  type AddPrcPriceInput,
  type CreatePrcPriceItemInput,
  type PrcPlacement,
  type PrcPriceFigures,
  type PrcPriceKind,
  type PrcPriceLogQuery,
  type PrcPriceReviewInput,
  type RoleAssignment,
  type UpdatePrcPriceItemInput,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { perRequest } from '../../core/http/requestMemo';
import { conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { AuditLog } from '../../core/audit/model';
import { can } from '../../core/rbac/authorize';
import { fieldRestrictions } from '../../core/rbac/service';
import { nextSequence } from '../../core/numbering/service';
import { Notification } from '../../core/notifications/model';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { getSettingMeta } from '../../core/settings/service';
import { riyadhDate, startOfRiyadhDay, riyadhDayStartOf } from '../../core/dates/businessDays';
import { withTransaction } from '../../db';
import { OID, prcReach, procurementUserIds, userNames } from './access';
import { refuse } from './errors';
import {
  PrcPriceEntry,
  PrcPriceItem,
  PrcPriceItemEvent,
  PrcPriceReview,
  type PrcPriceItemDoc,
} from './prices.model';
import { PRICE_RESOURCES } from './prices.roles';

/**
 * «قائمة أسعار الحاويات والتوصيل» [DECISIONS §51]. Procurement writes; Finance and the executive read with the cost;
 * Operations reads the delivery and crane rates and sends review notes. The price in force is the latest entry whose
 * first day has arrived; the minimum price, the VAT and the total are computed on every read, never stored, so a change
 * of the markup shows at once everywhere.
 */
export type PriceItem = PrcPriceItemDoc & { _id: unknown };
type Source = 'manual' | 'import' | 'seed';

// ---- Who may do what ------------------------------------------------------------------------------------------------
type ListRights = Record<'view' | 'create' | 'edit' | 'approve' | 'export', boolean>;
export interface PriceReach {
  containers: ListRights;
  services: ListRights;
  reviews: { view: boolean; create: boolean };
  /** «سعر التكلفة» — the field rule; without it neither the cost nor the markup (which gives it away) is answered. */
  cost: boolean;
  /** The same rule's edit right: Finance and the executive read the cost and never write it, whatever grant is added. */
  costEdit: boolean;
}
export function priceReach(req: AuthedRequest): Promise<PriceReach> {
  return perRequest(req, 'procurement.priceReach', async () => {
    const u = req.auth.user;
    const rights = async (resource: string): Promise<ListRights> => {
      const actions = ['view', 'create', 'edit', 'approve', 'export'] as const satisfies readonly Action[];
      const held = await Promise.all(actions.map((a) => can(u, resource, a)));
      return Object.fromEntries(actions.map((a, i) => [a, held[i]])) as ListRights;
    };
    const [containers, services, viewReviews, createReviews, fields] = await Promise.all([
      rights(PRICE_RESOURCES.containers),
      rights(PRICE_RESOURCES.services),
      can(u, PRICE_RESOURCES.reviews, 'view'),
      can(u, PRICE_RESOURCES.reviews, 'create'),
      fieldRestrictions(
        u.roles as RoleAssignment[],
        PRICE_RESOURCES.containers,
        u.departmentId ? String(u.departmentId) : undefined,
      ),
    ]);
    return {
      containers,
      services,
      reviews: { view: viewReviews, create: createReviews },
      cost: containers.view && !fields.hidden.has('costHalalas'),
      costEdit: containers.view && !fields.hidden.has('costHalalas') && !fields.readOnly.has('costHalalas'),
    };
  });
}
const listOf = (r: PriceReach, kind: PrcPriceKind): ListRights =>
  kind === 'container' ? r.containers : r.services;
const resourceOf = (kind: PrcPriceKind) =>
  kind === 'container' ? PRICE_RESOURCES.containers : PRICE_RESOURCES.services;
/** Whoever changes a container's price holds the edit right on the list and on its cost field. */
export const mayEditKind = (r: PriceReach, kind: PrcPriceKind) =>
  listOf(r, kind).edit && (kind !== 'container' || r.costEdit);

// ---- Rules and figures ------------------------------------------------------------------------------------------------
export interface PriceRules {
  markupPercent: number;
  deliveryIncludesVat: boolean;
}
export async function priceRules(): Promise<
  PriceRules & { provisional: { markupPercent: boolean; deliveryIncludesVat: boolean } }
> {
  const [markup, vat] = await Promise.all([
    getSettingMeta('procurement.prices.markupPercent'),
    getSettingMeta('procurement.prices.deliveryIncludesVat'),
  ]);
  return {
    markupPercent: markup.value,
    deliveryIncludesVat: vat.value,
    provisional: { markupPercent: markup.provisional, deliveryIncludesVat: vat.provisional },
  };
}
export const figuresOf = (kind: PrcPriceKind, priceHalalas: number, rules: PriceRules): PrcPriceFigures =>
  kind === 'container'
    ? containerFigures(priceHalalas, rules.markupPercent)
    : serviceFigures(priceHalalas, rules.deliveryIncludesVat);

// ---- Identity ---------------------------------------------------------------------------------------------------------
export const norm = (s: string | null | undefined) =>
  normalizeArabic(
    (s ?? '')
      // Letters pasted from a PDF come as their drawn shapes (ﺣ), and mean the letter.
      .normalize('NFKC')
      .replace(INVISIBLE_MARKS, '')
      .replace(/ی/g, 'ي')
      .replace(/ک/g, 'ك')
      .replace(/ە/g, 'ه'),
  )
    // Arabic-Indic and Persian digits.
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/ـ/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
export interface PriceIdentity {
  kind: PrcPriceKind;
  placement?: PrcPlacement | null;
  productCode?: string | null;
  nameAr?: string | null;
  vehicleType?: string | null;
  fromPlace?: string | null;
  toPlace?: string | null;
  city?: string | null;
}
export function priceKey(x: PriceIdentity): string {
  const parts =
    x.kind === 'container'
      ? [x.placement, x.productCode, x.nameAr]
      : x.kind === 'delivery'
        ? [x.vehicleType, x.fromPlace, x.toPlace]
        : [x.city];
  return [x.kind, ...parts.map(norm)].join('|');
}
export function priceLabel(x: PriceIdentity): string {
  if (x.kind === 'delivery') return `${x.vehicleType}: ${x.fromPlace} ← ${x.toPlace}`;
  if (x.kind === 'crane') return `رافعة: ${x.city}`;
  return x.productCode ? `${x.nameAr} (${x.productCode})` : (x.nameAr ?? '');
}
const NUMBER_LETTER: Record<PrcPriceKind, string> = { container: 'C', delivery: 'D', crane: 'R' };

// ---- Reading ----------------------------------------------------------------------------------------------------------
export interface CurrentPrice {
  priceHalalas: number;
  validFrom: Date;
  byName: string;
}
/** The price in force per item at `now`: the latest first day that has arrived, the last written of the same day. */
export async function currentPrices(
  itemIds: readonly unknown[],
  now = new Date(),
  session?: ClientSession,
): Promise<Map<string, CurrentPrice>> {
  if (!itemIds.length) return new Map();
  const rows = await PrcPriceEntry.aggregate<CurrentPrice & { _id: unknown }>([
    { $match: { itemId: { $in: itemIds }, validFrom: { $lte: now } } },
    { $sort: { validFrom: -1, at: -1, _id: -1 } },
    {
      $group: {
        _id: '$itemId',
        priceHalalas: { $first: '$priceHalalas' },
        validFrom: { $first: '$validFrom' },
        byName: { $first: '$byName' },
      },
    },
  ]).session(session ?? null);
  return new Map(
    rows.map((r) => [
      String(r._id),
      { priceHalalas: r.priceHalalas, validFrom: r.validFrom, byName: r.byName },
    ]),
  );
}
/** The next price already entered for a day after `now`, if any. */
export async function scheduledPrices(
  itemIds: readonly unknown[],
  now: Date,
  session?: ClientSession,
): Promise<Map<string, CurrentPrice>> {
  if (!itemIds.length) return new Map();
  const rows = await PrcPriceEntry.aggregate<CurrentPrice & { _id: unknown }>([
    { $match: { itemId: { $in: itemIds }, validFrom: { $gt: now } } },
    { $sort: { validFrom: 1, at: -1, _id: -1 } },
    {
      $group: {
        _id: '$itemId',
        priceHalalas: { $first: '$priceHalalas' },
        validFrom: { $first: '$validFrom' },
        byName: { $first: '$byName' },
      },
    },
  ]).session(session ?? null);
  return new Map(
    rows.map((r) => [
      String(r._id),
      { priceHalalas: r.priceHalalas, validFrom: r.validFrom, byName: r.byName },
    ]),
  );
}

function shape(
  item: PriceItem,
  current: CurrentPrice | undefined,
  next: CurrentPrice | undefined,
  rules: PriceRules,
  r: PriceReach,
) {
  const container = item.kind === 'container';
  const seesRaw = !container || r.cost;
  return {
    _id: String(item._id),
    kind: item.kind,
    internalNumber: item.internalNumber,
    label: priceLabel(item as PriceIdentity),
    ...(container
      ? {
          placement: item.placement as PrcPlacement,
          productCode: item.productCode ?? '',
          nameAr: item.nameAr ?? '',
          availabilityNote: item.availabilityNote ?? '',
        }
      : item.kind === 'delivery'
        ? {
            vehicleType: item.vehicleType ?? '',
            fromPlace: item.fromPlace ?? '',
            toPlace: item.toPlace ?? '',
          }
        : { city: item.city ?? '' }),
    active: item.active !== false,
    /** An item without a price is shown and cannot be sold until Procurement enters one. */
    figures: current ? figuresOf(item.kind as PrcPriceKind, current.priceHalalas, rules) : null,
    validFrom: current?.validFrom ?? null,
    byName: current?.byName ?? '',
    ...(seesRaw
      ? {
          [container ? 'costHalalas' : 'priceHalalas']: current?.priceHalalas ?? null,
          scheduled: next ? { priceHalalas: next.priceHalalas, validFrom: next.validFrom } : null,
        }
      : {}),
  };
}

/** Reading the cost is recorded, as every view of a sensitive figure is (golden rule 4): who and when, never the figure. */
const recordCostView = (req: AuthedRequest, what: 'list' | 'log') =>
  recordAudit(actorFrom(req), {
    action: 'view',
    resource: 'procurement.prices',
    resourceId: what,
    sensitive: true,
  });

/** The page: each list only for whoever may read it; a stopped item only for whoever edits the list. */
export async function priceList(req: AuthedRequest) {
  const r = await priceReach(req);
  if (!r.containers.view && !r.services.view)
    throw forbidden('قائمة الأسعار لقسم المشتريات ومن أُذن له بالاطلاع عليها');
  const kinds: PrcPriceKind[] = [
    ...(r.containers.view ? (['container'] as const) : []),
    ...(r.services.view ? (['delivery', 'crane'] as const) : []),
  ];
  const now = new Date();
  const [all, rules, note] = await Promise.all([
    PrcPriceItem.find({ kind: { $in: kinds } })
      .sort({ kind: 1, position: 1 })
      .lean(),
    priceRules(),
    getSettingMeta('procurement.prices.indoorNote'),
  ]);
  const items = (all as unknown as PriceItem[]).filter(
    (i) => i.active !== false || listOf(r, i.kind as PrcPriceKind).edit,
  );
  const ids = items.map((i) => i._id);
  const [current, next] = await Promise.all([currentPrices(ids, now), scheduledPrices(ids, now)]);
  const rows = items.map((i) => shape(i, current.get(String(i._id)), next.get(String(i._id)), rules, r));
  const of = (kind: PrcPriceKind) => rows.filter((x) => x.kind === kind);
  if (r.cost && r.containers.view) await recordCostView(req, 'list');
  return {
    can: {
      cost: r.cost,
      containers: r.containers.view,
      services: r.services.view,
      editContainers: mayEditKind(r, 'container'),
      editServices: mayEditKind(r, 'delivery'),
      stopContainers: r.containers.approve,
      stopServices: r.services.approve,
      import: mayImport(r),
      saveImport: maySaveImport(r),
      export: mayExport(r),
      // The two rules of the calculation are on «إعدادات المشتريات», the Procurement manager's page.
      rules: (await prcReach(req)).manager,
      log: r.cost || logsServices(r),
      viewReviews: r.reviews.view,
      review: r.reviews.create,
    },
    rules: {
      // The markup next to the minimum price is the cost: it goes only with it.
      ...(r.cost
        ? { markupPercent: rules.markupPercent, markupProvisional: rules.provisional.markupPercent }
        : {}),
      vatPercent: VAT_RATE_BP / 100,
      deliveryIncludesVat: rules.deliveryIncludesVat,
      deliveryProvisional: rules.provisional.deliveryIncludesVat,
    },
    indoorNote: r.containers.view ? note.value : '',
    containers: of('container'),
    delivery: of('delivery'),
    cranes: of('crane'),
  };
}
/** The delivery and crane rows of the log: for who reads the cost and for who reviews the rates. Sales reads the prices only. */
const logsServices = (r: PriceReach) => r.services.view && (r.cost || r.reviews.view);
/** The file holds the costs and both lists: whoever imports or exports it holds the right on both. */
export const mayImport = (r: PriceReach) =>
  mayEditKind(r, 'container') && mayEditKind(r, 'delivery') && r.containers.create && r.services.create;
export const maySaveImport = (r: PriceReach) => mayImport(r) && r.containers.approve && r.services.approve;
export const mayExport = (r: PriceReach) => r.cost && r.containers.export && r.services.export;

// ---- Writing ----------------------------------------------------------------------------------------------------------
/**
 * One write of the list at a time: every write bumps this counter first, inside its transaction, so a second one that
 * started meanwhile is retried from the start and checks the list as the first one left it (the same price twice, an
 * item stopped a moment ago, a file previewed on another list). Read what a check depends on after this call.
 */
export const lockPriceList = (session: ClientSession | undefined) =>
  nextSequence('procurement.prices.revision', session);
const TODAY_ONWARD = 'تاريخ السريان من اليوم فصاعداً؛ الأسعار السابقة لا تُغيَّر';
/** No day, or today: from this moment (it replaces a price entered earlier today). A coming day: from its first minute. */
export function startOf(day: string | undefined, now: Date): Date {
  if (!day || day === riyadhDate(now)) return now;
  const start = riyadhDayStartOf(day);
  if (start < startOfRiyadhDay(now)) throw refuse([{ path: 'validFrom', message: TODAY_ONWARD }]);
  return start;
}
const DUPLICATE = 'الصنف موجود في القائمة؛ عدّل الموجود أو أضف له سعراً جديداً';
async function assertFree(key: string, session: ClientSession | undefined, except?: unknown) {
  const held = await PrcPriceItem.findOne({ key, ...(except ? { _id: { $ne: except } } : {}) })
    .select('internalNumber active')
    .session(session ?? null)
    .lean();
  if (held)
    throw conflict(
      held.active === false
        ? `الصنف موجود وموقوف (${held.internalNumber})؛ أعد تفعيله`
        : `${DUPLICATE} (${held.internalNumber})`,
    );
}
const duplicateAsConflict = (err: unknown): never => {
  if ((err as { code?: number }).code === 11000) throw conflict(DUPLICATE);
  throw err;
};
const me = (req: AuthedRequest) => ({ byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr });
/** What the audit log keeps of an item. A container's cost is left out: the log is read by people who may not see it. */
const auditOf = (x: PriceIdentity & { internalNumber?: string }, priceHalalas?: number) => ({
  internalNumber: x.internalNumber,
  label: priceLabel(x),
  ...(priceHalalas === undefined
    ? {}
    : x.kind === 'container'
      ? { price: 'أُدخل سعر جديد' }
      : { priceHalalas }),
});

/** Insert one item (and its first price, if given) inside the caller's transaction: the page, the import and the seed. */
export async function insertItem(
  req: AuthedRequest,
  input: CreatePrcPriceItemInput,
  start: Date,
  source: Source,
  session?: ClientSession,
  note = '',
) {
  const { priceHalalas, validFrom: _day, ...fields } = input;
  const key = priceKey(fields);
  await assertFree(key, session);
  const position = await nextSequence(`procurement.prices.${input.kind}`, session);
  const [item] = await PrcPriceItem.create(
    [
      {
        ...fields,
        key,
        position,
        internalNumber: `${NUMBER_LETTER[input.kind]}-${String(position).padStart(4, '0')}`,
        createdByUserId: req.auth.user._id,
      },
    ],
    { session },
  );
  await PrcPriceItemEvent.create(
    [{ itemId: item._id, kind: input.kind, type: 'created', source, note, ...me(req) }],
    { session },
  );
  if (priceHalalas !== undefined)
    await insertEntry(req, item as unknown as PriceItem, priceHalalas, start, source, note, session);
  await recordAudit(
    actorFrom(req),
    {
      action: 'create',
      resource: resourceOf(input.kind),
      resourceId: String(item._id),
      sensitive: input.kind === 'container',
      after: auditOf(item as unknown as PriceIdentity & { internalNumber: string }, priceHalalas),
      meta: { source },
    },
    session,
  );
  return item as unknown as PriceItem;
}
export async function insertEntry(
  req: AuthedRequest,
  item: PriceItem,
  priceHalalas: number,
  validFrom: Date,
  source: Source,
  note: string,
  session?: ClientSession,
) {
  const [entry] = await PrcPriceEntry.create(
    [{ itemId: item._id, kind: item.kind, priceHalalas, validFrom, source, note, ...me(req) }],
    { session },
  );
  return entry;
}

export async function createItem(req: AuthedRequest, input: CreatePrcPriceItemInput) {
  const r = await priceReach(req);
  if (!listOf(r, input.kind).create || !mayEditKind(r, input.kind))
    throw forbidden('يضيف الأصناف قسم المشتريات');
  if (input.validFrom && input.priceHalalas === undefined)
    throw refuse([{ path: 'priceHalalas', message: 'أدخل السعر مع تاريخ سريانه' }]);
  const item = await withTransaction(async (session) => {
    await lockPriceList(session);
    return insertItem(req, input, startOf(input.validFrom, new Date()), 'manual', session);
  }).catch(duplicateAsConflict);
  return itemView(req, item._id);
}

async function loadItem(req: AuthedRequest, id: string): Promise<{ item: PriceItem; r: PriceReach }> {
  const r = await priceReach(req);
  const item = OID.test(id)
    ? ((await PrcPriceItem.findById(id).lean()) as unknown as PriceItem | null)
    : null;
  if (!item || !listOf(r, item.kind as PrcPriceKind).view) throw notFound('الصنف غير موجود في قائمة الأسعار');
  return { item, r };
}
/** The item as it is inside the transaction: what the caller read before the lock may be old by now. */
async function itemIn(session: ClientSession | undefined, id: unknown): Promise<PriceItem> {
  const item = await PrcPriceItem.findById(id)
    .session(session ?? null)
    .lean();
  if (!item) throw notFound('الصنف غير موجود في قائمة الأسعار');
  return item as unknown as PriceItem;
}
async function itemView(req: AuthedRequest, id: unknown) {
  const { item, r } = await loadItem(req, String(id));
  const now = new Date();
  const [current, next, rules] = await Promise.all([
    currentPrices([item._id], now),
    scheduledPrices([item._id], now),
    priceRules(),
  ]);
  return shape(item, current.get(String(item._id)), next.get(String(item._id)), rules, r);
}

/** What a set of new values changes on an item: the fields, as the log keeps them. */
export function changesOf(item: PriceItem, values: UpdatePrcPriceItemInput) {
  const shown = (field: string, v: unknown) =>
    field === 'placement' ? PRC_PLACEMENT_AR[v as PrcPlacement] : String(v ?? '');
  const before = item as unknown as Record<string, unknown>;
  return (Object.entries(values) as [string, unknown][])
    .filter(([f, v]) => v !== undefined && String(before[f] ?? '') !== String(v))
    .map(([field, v]) => ({ field, from: shown(field, before[field] ?? ''), to: shown(field, v) }));
}
/** Write new details on an item read inside the caller's transaction, after the lock (the page and the import). */
export async function applyDetails(
  req: AuthedRequest,
  item: PriceItem,
  values: UpdatePrcPriceItemInput,
  source: Source,
  session?: ClientSession,
) {
  const changes = changesOf(item, values);
  if (!changes.length) return;
  const set = Object.fromEntries(changes.map((c) => [c.field, (values as Record<string, unknown>)[c.field]]));
  const key = priceKey({ ...(item as unknown as PriceIdentity), ...set });
  if (key !== item.key) await assertFree(key, session, item._id);
  await PrcPriceItem.updateOne({ _id: item._id }, { $set: { ...set, key } }, { session });
  await PrcPriceItemEvent.create(
    [{ itemId: item._id, kind: item.kind, type: 'updated', changes, source, ...me(req) }],
    { session },
  );
  await recordAudit(
    actorFrom(req),
    {
      action: 'update',
      resource: resourceOf(item.kind as PrcPriceKind),
      resourceId: String(item._id),
      before: Object.fromEntries(changes.map((c) => [c.field, c.from])),
      after: Object.fromEntries(changes.map((c) => [c.field, c.to])),
      meta: { internalNumber: item.internalNumber, source },
    },
    session,
  );
}

export async function updateItem(req: AuthedRequest, id: string, input: UpdatePrcPriceItemInput) {
  const { item, r } = await loadItem(req, id);
  const kind = item.kind as PrcPriceKind;
  if (!mayEditKind(r, kind)) throw forbidden('يعدّل الأصناف قسم المشتريات');
  const foreign = Object.keys(input).filter(
    (f) => !PRC_PRICE_FIELDS[kind].includes(f as keyof UpdatePrcPriceItemInput),
  );
  if (foreign.length)
    throw refuse(foreign.map((path) => ({ path, message: 'هذا الحقل ليس لهذا النوع من الأصناف' })));
  await withTransaction(async (session) => {
    await lockPriceList(session);
    const now = await itemIn(session, item._id);
    if (!changesOf(now, input).length) throw refuse([{ path: '', message: 'لا يوجد تعديل' }]);
    await applyDetails(req, now, input, 'manual', session);
  }).catch(duplicateAsConflict);
  return itemView(req, id);
}

export async function setItemStatus(
  req: AuthedRequest,
  id: string,
  input: { active: boolean; note: string },
) {
  const { item, r } = await loadItem(req, id);
  const kind = item.kind as PrcPriceKind;
  if (!listOf(r, kind).approve) throw forbidden('يوقف الصنف أو يعيد تفعيله مدير المشتريات');
  await withTransaction(async (session) => {
    await lockPriceList(session);
    const done = await PrcPriceItem.updateOne(
      { _id: item._id, active: !input.active },
      { $set: { active: input.active } },
      { session },
    );
    if (!done.modifiedCount) throw conflict(input.active ? 'الصنف مفعّل' : 'الصنف موقوف');
    await PrcPriceItemEvent.create(
      [{ itemId: item._id, kind, type: input.active ? 'restored' : 'stopped', note: input.note, ...me(req) }],
      { session },
    );
    await recordAudit(
      actorFrom(req),
      {
        action: 'update',
        resource: resourceOf(kind),
        resourceId: id,
        before: { active: !input.active },
        after: { active: input.active },
        meta: { internalNumber: item.internalNumber, note: input.note },
      },
      session,
    );
  });
  return itemView(req, id);
}

/** A new price: one more entry. No route edits or deletes one — a mistake is corrected by the next entry. */
export async function addPrice(req: AuthedRequest, id: string, input: AddPrcPriceInput) {
  const { item, r } = await loadItem(req, id);
  const kind = item.kind as PrcPriceKind;
  if (!mayEditKind(r, kind)) throw forbidden('يعدّل الأسعار قسم المشتريات');
  await withTransaction(async (session) => {
    await lockPriceList(session);
    if ((await itemIn(session, item._id)).active === false)
      throw conflict('الصنف موقوف؛ أعد تفعيله قبل إدخال سعر');
    const start = startOf(input.validFrom, new Date());
    const inForce = (await currentPrices([item._id], start, session)).get(String(item._id));
    if (inForce?.priceHalalas === input.priceHalalas)
      throw refuse([{ path: 'priceHalalas', message: 'السعر الجديد هو نفسه السعر الساري في هذا التاريخ' }]);
    const entry = await insertEntry(req, item, input.priceHalalas, start, 'manual', input.note, session);
    await recordAudit(
      actorFrom(req),
      {
        action: 'update',
        resource: resourceOf(kind),
        resourceId: id,
        sensitive: kind === 'container',
        after: {
          ...auditOf(item as unknown as PriceIdentity & { internalNumber: string }, input.priceHalalas),
          validFrom: start,
          entryId: String(entry._id),
        },
      },
      session,
    );
  });
  return itemView(req, id);
}

// ---- «سجل التغييرات» ---------------------------------------------------------------------------------------------------
const COST_SETTINGS = ['procurement.prices.markupPercent', 'procurement.prices.indoorNote'];
const SERVICE_SETTINGS = ['procurement.prices.deliveryIncludesVat'];
interface LogDoc {
  _id: unknown;
  log: 'price' | 'item' | 'setting';
  at: Date;
  itemId?: unknown;
  kind?: PrcPriceKind;
  priceHalalas?: number;
  validFrom?: Date;
  source?: Source;
  note?: string;
  byName?: string;
  type?: string;
  changes?: { field: string; from: string; to: string }[];
  resourceId?: string;
  actorUserId?: string;
  before?: { value?: unknown };
  after?: { value?: unknown };
}
/**
 * Every change of the list, newest first: the price entries themselves, what changed on an item, and the changes of the
 * calculation's settings (read from the audit log, whoever made them). The rows on containers carry costs, so they need
 * the cost field; the delivery and crane rows need their own list and the cost or the reviews.
 */
export async function priceLog(req: AuthedRequest, q: PrcPriceLogQuery) {
  const r = await priceReach(req);
  const allowed: PrcPriceKind[] = [
    ...(r.cost ? (['container'] as const) : []),
    ...(logsServices(r) ? (['delivery', 'crane'] as const) : []),
  ];
  if (!allowed.length || (q.kind && !allowed.includes(q.kind)))
    throw forbidden('سجل التغييرات لمن يرى الأسعار');
  let item: PriceItem | undefined;
  if (q.itemId) {
    item = (await loadItem(req, q.itemId)).item;
    if (!allowed.includes(item.kind as PrcPriceKind)) throw forbidden('سجل التغييرات لمن يرى الأسعار');
  }
  const match = { ...(item ? { itemId: item._id } : {}), kind: { $in: q.kind ? [q.kind] : allowed } };
  const settings = item
    ? []
    : [
        ...(allowed.includes('container') && (!q.kind || q.kind === 'container') ? COST_SETTINGS : []),
        ...(logsServices(r) && q.kind !== 'container' ? SERVICE_SETTINGS : []),
      ];
  const [page] = await PrcPriceEntry.aggregate<{ rows: LogDoc[]; count: { n: number }[] }>([
    { $match: match },
    { $addFields: { log: 'price' } },
    {
      $unionWith: {
        coll: PrcPriceItemEvent.collection.name,
        pipeline: [{ $match: match }, { $addFields: { log: 'item' } }],
      },
    },
    {
      $unionWith: {
        coll: AuditLog.collection.name,
        pipeline: [
          {
            $match: {
              resource: 'settings',
              resourceId: { $in: settings },
              action: { $in: ['create', 'update'] },
            },
          },
          { $addFields: { log: 'setting' } },
        ],
      },
    },
    { $sort: { at: -1, _id: -1 } },
    { $facet: { rows: [{ $skip: (q.page - 1) * q.limit }, { $limit: q.limit }], count: [{ $count: 'n' }] } },
  ]);
  const rows = page?.rows ?? [];
  if (rows.some((x) => x.log === 'price' && x.kind === 'container')) await recordCostView(req, 'log');
  const itemIds = [...new Set(rows.filter((x) => x.itemId).map((x) => String(x.itemId)))];
  const [items, entries, names, rules] = await Promise.all([
    PrcPriceItem.find({ _id: { $in: itemIds } }).lean(),
    // Every entry of these items, in the order they were written, to show «من … إلى …».
    PrcPriceEntry.find({ itemId: { $in: itemIds } })
      .select('itemId priceHalalas validFrom at')
      .sort({ at: 1, _id: 1 })
      .lean(),
    userNames(rows.map((x) => x.actorUserId)),
    priceRules(),
  ]);
  const itemOf = new Map((items as unknown as PriceItem[]).map((i) => [String(i._id), i]));
  // «من»: the price that was in force on the new price's first day when it was written — not the entry written before it,
  // which may be a coming price that has not started.
  const previous = new Map<string, number>();
  const written = new Map<string, { priceHalalas: number; validFrom: Date }[]>();
  for (const e of entries) {
    const before = written.get(String(e.itemId)) ?? [];
    const inForce = before.reduce<(typeof before)[number] | undefined>(
      (best, x) => (x.validFrom <= e.validFrom && (!best || x.validFrom >= best.validFrom) ? x : best),
      undefined,
    );
    if (inForce) previous.set(String(e._id), inForce.priceHalalas);
    written.set(String(e.itemId), [...before, { priceHalalas: e.priceHalalas, validFrom: e.validFrom }]);
  }
  return {
    page: q.page,
    limit: q.limit,
    total: page?.count[0]?.n ?? 0,
    items: rows.map((x) => {
      const i = x.itemId ? itemOf.get(String(x.itemId)) : undefined;
      const base = {
        _id: String(x._id),
        log: x.log,
        at: x.at,
        kind: x.kind ?? null,
        itemId: x.itemId ? String(x.itemId) : null,
        internalNumber: i?.internalNumber ?? '',
        label: i ? priceLabel(i as unknown as PriceIdentity) : '',
      };
      if (x.log === 'price')
        return {
          ...base,
          byName: x.byName ?? '',
          source: x.source ?? 'manual',
          note: x.note ?? '',
          fromHalalas: previous.get(String(x._id)) ?? null,
          toHalalas: x.priceHalalas!,
          validFrom: x.validFrom!,
          figures: figuresOf(x.kind!, x.priceHalalas!, rules),
        };
      if (x.log === 'item')
        return {
          ...base,
          byName: x.byName ?? '',
          source: x.source ?? 'manual',
          note: x.note ?? '',
          type: x.type!,
          changes: x.changes ?? [],
        };
      const def = SETTING_DEFINITIONS[x.resourceId as keyof typeof SETTING_DEFINITIONS];
      return {
        ...base,
        byName: (x.actorUserId && names.get(x.actorUserId)) || 'النظام',
        source: 'manual' as const,
        note: '',
        setting: x.resourceId!,
        label: def.labelAr,
        from: x.before?.value ?? def.default,
        to: x.after?.value ?? null,
      };
    }),
  };
}

// ---- «ملاحظة مراجعة» from Operations --------------------------------------------------------------------------------------
export async function addReview(req: AuthedRequest, input: PrcPriceReviewInput) {
  const r = await priceReach(req);
  if (!r.reviews.create) throw forbidden('يرسل ملاحظة المراجعة قسم التشغيل');
  const item = input.itemId
    ? ((await PrcPriceItem.findOne({
        _id: input.itemId,
        kind: input.kind,
        active: { $ne: false },
      }).lean()) as unknown as PriceItem | null)
    : null;
  if (input.itemId && !item) throw refuse([{ path: 'itemId', message: 'الصنف غير موجود في القائمة' }]);
  const price = item ? (await currentPrices([item._id])).get(String(item._id)) : undefined;
  const label = item ? priceLabel(item as unknown as PriceIdentity) : '';
  const review = await withTransaction(async (session) => {
    const [x] = await PrcPriceReview.create(
      [
        {
          kind: input.kind,
          itemId: item?._id,
          itemLabel: label,
          priceHalalas: price?.priceHalalas,
          note: input.note,
          ...me(req),
        },
      ],
      { session },
    );
    await recordAudit(
      actorFrom(req),
      {
        action: 'create',
        resource: PRICE_RESOURCES.reviews,
        resourceId: String(x._id),
        after: { kind: input.kind, item: label, note: input.note },
      },
      session,
    );
    await publish(
      {
        type: 'procurement.prices.review_noted',
        aggregateType: 'prc_price_review',
        aggregateId: String(x._id),
        actorUserId: String(req.auth.user._id),
        payload: { reviewId: String(x._id), kind: input.kind, itemId: item ? String(item._id) : null },
      },
      session,
    );
    return x;
  });
  return reviewView(review);
}
/** The event's subscriber: the note is saved with its event, so a notification that fails is retried, never lost. */
/** Run again after a failure half way, it tells only whoever was not told. */
export async function notifyReview(reviewId: string): Promise<void> {
  const x = OID.test(reviewId) ? await PrcPriceReview.findById(reviewId).lean() : null;
  if (!x) return;
  const type = 'procurement.prices.review_noted' as const;
  const people = (await procurementUserIds()).filter((u) => u !== String(x.byUserId));
  const told = await Notification.find({ userId: { $in: people }, type, 'data.reviewId': reviewId })
    .select('userId')
    .lean();
  const done = new Set(told.map((n) => String(n.userId)));
  const about = x.itemLabel || (x.kind === 'crane' ? 'أسعار الرافعات' : 'أسعار التوصيل');
  await notify({
    userIds: people.filter((u) => !done.has(u)),
    type,
    bodyAr: `${x.byName} — ${about}: ${x.note}`,
    link: `/procurement/prices?tab=${x.kind}`,
    data: { reviewId },
  });
}
type ReviewDoc = {
  _id: unknown;
  kind: string;
  itemId?: unknown;
  itemLabel?: string | null;
  priceHalalas?: number | null;
  note: string;
  byName: string;
  at?: Date | null;
};
const reviewView = (x: ReviewDoc) => ({
  _id: String(x._id),
  kind: x.kind,
  itemId: x.itemId ? String(x.itemId) : null,
  itemLabel: x.itemLabel ?? '',
  priceHalalas: x.priceHalalas ?? null,
  note: x.note,
  byName: x.byName,
  at: x.at,
});
export async function listReviews(req: AuthedRequest, q: PrcPriceLogQuery) {
  const r = await priceReach(req);
  if (!r.reviews.view) throw forbidden('ملاحظات المراجعة للمشتريات والتشغيل');
  const filter = { ...(q.kind ? { kind: q.kind } : {}), ...(q.itemId ? { itemId: q.itemId } : {}) };
  const [rows, total] = await Promise.all([
    PrcPriceReview.find(filter)
      .sort({ at: -1, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    PrcPriceReview.countDocuments(filter),
  ]);
  return {
    page: q.page,
    limit: q.limit,
    total,
    items: rows.map((x) => reviewView(x as unknown as ReviewDoc)),
  };
}
