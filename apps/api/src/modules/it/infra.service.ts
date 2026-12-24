import type { Types } from 'mongoose';
import {
  IT_CONTRACT_STATE_AR,
  IT_OUTAGE_STATE_AR,
  IT_SYSTEM_STATE_AR,
  defaultItContractClassification,
  normalizeArabic,
  type ItAssetType,
  type ItCodeItem,
  type ItContractInput,
  type ItContractRatingInput,
  type ItContractRenewInput,
  type ItContractState,
  type ItContractUpdateInput,
  type ItLocation,
  type ItOutageEndInput,
  type ItOutageInput,
  type ItOutageNoteInput,
  type ItSystemInput,
  type ItSystemReleaseInput,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { getSetting } from '../../core/settings/service';
import { nextNumber } from '../../core/numbering/service';
import { Branch, Site } from '../../core/org/model';
import { Party } from '../../core/parties/model';
import { notify } from '../../core/notifications/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { withTransaction, type Id } from '../../db';
import { objectIdsOf } from '../../core/coding/access';
import { spentFacts } from '../finance/share';
import { CsTransfer } from '../cs/model';
import { Ticket } from '../tickets/model';
import { itReach, itUserIds, userNames } from './access';
import { refuse } from './errors';
import { ItCase } from './model';
import { ItAsset } from './assets.model';
import { checkLocation, locationAr, locationNames } from './assets.service';
import { IT_CONTRACT_RENEWAL_INDEX, ItContract, ItContractRating, ItOutage, ItSystem, ItSystemRelease } from './infra.model';
import { requireReader } from './service';
import { classificationNames, contractClassificationFor, contractClassifications, issueContractCode, itDepartmentId } from './coding';

/**
 * IT it3 [IT §7.4, §7.5 «الأنظمة والمنصات», §7.6; docs/IT_PLAN.md §3.6–§3.8, §8; DECISIONS §32 Q17–Q20, Q22–Q24].
 * Vendor contracts on the party master with their computed state, renewals and ratings; the systems and their updates;
 * outages; the card of every branch and operating site. Contract values are agreed figures — what was spent is read
 * from Finance (golden rule 5). No address, IP plan, account or password is stored (plan §8).
 */
const OID = /^[0-9a-f]{24}$/i;
const today = () => riyadhDate(new Date());
const addDays = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const monthStart = (now = new Date()) => new Date(`${riyadhDate(now).slice(0, 8)}01T00:00:00+03:00`);
const minutes = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000));

async function codes(key: 'it.contracts.services' | 'it.systems.kinds' | 'it.outages.kinds'): Promise<ItCodeItem[]> {
  return ((await getSetting(key)) ?? []) as ItCodeItem[];
}
const labelOf = (list: ItCodeItem[], code: string) => list.find((x) => x.code === code)?.labelAr ?? code;
async function checkCode(key: 'it.contracts.services' | 'it.systems.kinds' | 'it.outages.kinds', code: string, path: string, what: string) {
  const item = (await codes(key)).find((x) => x.code === code);
  if (!item || !item.active) throw refuse([{ path, message: `${what} «${code}» ليس في القائمة` }]);
}
async function checkLocations(locs: ItLocation[], path = 'locations') {
  for (const [i, l] of locs.entries()) await checkLocation(l, `${path}.${i}`);
  const keys = locs.map((l) => `${l.branchId}:${l.siteId ?? ''}`);
  if (new Set(keys).size !== keys.length) throw refuse([{ path, message: 'موقع مكرر في القائمة' }]);
}
/** Stored locations carry ObjectIds; the shared helpers read them as strings. */
const asLoc = (l: unknown) => l as ItLocation | null;
const locKey = (l: { branchId?: unknown; siteId?: unknown } | null | undefined) => (l?.branchId ? `${l.branchId}:${l.siteId ?? ''}` : '');

/** Contracts and ratings are the IT manager's; the executive reads (plan §5.2). Checked before the body (403 before 400). */
export function requireContractManager(req: AuthedRequest) {
  const r = itReach(req);
  if (!r.manager) throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على العقود التقنية ولا تعدّلها' : 'العقود التقنية وتقييم الموردين لمدير التقنية');
  return r;
}
/** Systems, their updates and outages are recorded by IT staff and the IT manager. */
export function requireInfraStaff(req: AuthedRequest) {
  const r = itReach(req);
  if (!r.staff) throw forbidden(r.executive ? 'الإدارة التنفيذية تطّلع على الأنظمة والأعطال ولا تسجلها' : 'الأنظمة والأعطال يسجلها موظفو التقنية');
  return r;
}

// ---- «الموردون والعقود التقنية» [IT §7.4] ------------------------------------------------------------------
async function renewalAlertDays(): Promise<number | null> {
  return ((await getSetting('it.contracts.renewalAlertDays')) ?? null) as number | null;
}
/**
 * «حالة العقد» (Q18): «منتهي» after the end date; «يحتاج تجديد» when the IT manager marked it or within the owner's
 * days (empty: never by days); else «ساري». A contract already renewed never needs renewal again.
 */
export function contractState(c: { endDate: string; renewalMark?: unknown }, alertDays: number | null, renewed: boolean, day = today()): ItContractState {
  if (c.endDate < day) return 'expired';
  if (renewed) return 'active';
  if (c.renewalMark) return 'needs_renewal';
  if (alertDays && c.endDate <= addDays(day, alertDays)) return 'needs_renewal';
  return 'active';
}

type ContractDoc = InstanceType<typeof ItContract>;
async function contractCards(rows: ContractDoc[]) {
  const ids = rows.map((c) => c._id);
  const [parties, services, names, successors, previous, ratings, alertDays, classNames] = await Promise.all([
    Party.find({ _id: { $in: rows.map((c) => c.partyId) } }).select('legalNameAr').lean(),
    codes('it.contracts.services'),
    locationNames(rows.flatMap((c) => (c.locations ?? []).map(asLoc))),
    ItContract.find({ previousContractId: { $in: ids } }).select('number code previousContractId').lean(),
    ItContract.find({ _id: { $in: rows.map((c) => c.previousContractId).filter(Boolean) } }).select('number code').lean(),
    ItContractRating.aggregate<{ _id: Types.ObjectId; count: number; last: { quality: number; commitment: number; at: Date } }>([
      { $match: { contractId: { $in: ids } } },
      { $sort: { at: 1 } },
      { $group: { _id: '$contractId', count: { $sum: 1 }, last: { $last: { quality: '$quality', commitment: '$commitment', at: '$at' } } } },
    ]),
    renewalAlertDays(),
    classificationNames(rows.map((c) => c.codeClassification)),
  ]);
  const pn = new Map(parties.map((p) => [String(p._id), p.legalNameAr]));
  const next = new Map(successors.map((s) => [String(s.previousContractId), { _id: String(s._id), number: s.number, code: s.code ?? null }]));
  const prev = new Map(previous.map((p) => [String(p._id), { number: p.number, code: p.code ?? null }]));
  const rate = new Map(ratings.map((r) => [String(r._id), r]));
  const day = today();
  return rows.map((c) => {
    const renewedBy = next.get(String(c._id)) ?? null;
    const state = contractState(c, alertDays, !!renewedBy, day);
    const r = rate.get(String(c._id));
    return {
      _id: String(c._id),
      /** The record's number: the internal reference under the official code (DECISIONS §47 C2). */
      number: c.number,
      /** NUM2: the official code issued at the recording; null on a contract recorded before NUM2. */
      code: c.code ?? null,
      codeClassification: c.codeClassification ?? null,
      codeClassificationAr: c.codeClassification ? (classNames.get(c.codeClassification) ?? '') : '',
      partyId: String(c.partyId),
      partyName: pn.get(String(c.partyId)) ?? '',
      serviceCode: c.serviceCode,
      serviceAr: labelOf(services, c.serviceCode),
      titleAr: c.titleAr,
      contact: { name: c.contact?.name ?? '', jobTitle: c.contact?.jobTitle ?? '', phone: c.contact?.phone ?? '', email: c.contact?.email ?? '' },
      valueHalalas: c.valueHalalas,
      startDate: c.startDate,
      endDate: c.endDate,
      responseTimeText: c.responseTimeText ?? '',
      responseHours: c.responseHours ?? null,
      locations: (c.locations ?? []).map((l) => ({ branchId: String(l.branchId), siteId: l.siteId ? String(l.siteId) : null, nameAr: locationAr(asLoc(l), names) })),
      state,
      stateAr: IT_CONTRACT_STATE_AR[state],
      renewalMark: c.renewalMark ? { byName: c.renewalMark.byName ?? '', at: c.renewalMark.at, reason: c.renewalMark.reason ?? '' } : null,
      renewedBy,
      previous: c.previousContractId ? { _id: String(c.previousContractId), number: prev.get(String(c.previousContractId))?.number ?? '', code: prev.get(String(c.previousContractId))?.code ?? null } : null,
      ratings: { count: r?.count ?? 0, last: r?.last ?? null },
      attachmentIds: (c.attachmentIds ?? []).map(String),
      notes: c.notes ?? '',
    };
  });
}
async function loadContract(id: string) {
  const c = OID.test(id) ? await ItContract.findById(id) : null;
  if (!c) throw notFound('العقد غير موجود');
  return c;
}

export async function contractsMeta(req: AuthedRequest) {
  const r = requireReader(req, 'contracts');
  const [services, suppliers, classifications] = await Promise.all([
    codes('it.contracts.services'),
    r.manager ? Party.find({ roles: 'supplier', deletedAt: null, status: { $ne: 'inactive' } }).select('legalNameAr').sort({ legalNameAr: 1 }).limit(500).lean() : [],
    contractClassifications(),
  ]);
  const active = services.filter((s) => s.active);
  return {
    manager: r.manager,
    services: active,
    // NUM2 [POL-ADM-001; DECISIONS §47]: the registry's CTR-* for the form (stopped ones flagged), and each service's default.
    classifications,
    defaultClassifications: Object.fromEntries(active.map((s) => [s.code, defaultItContractClassification(s)])),
    states: Object.entries(IT_CONTRACT_STATE_AR).map(([code, labelAr]) => ({ code, labelAr })),
    suppliers: suppliers.map((p) => ({ _id: String(p._id), nameAr: p.legalNameAr })),
    renewalAlertDays: await renewalAlertDays(),
  };
}

export async function listContracts(req: AuthedRequest, q: { state?: ItContractState; serviceCode?: string; partyId?: string; q?: string }) {
  const r = requireReader(req, 'contracts');
  const filter: Record<string, unknown> = {};
  if (q.serviceCode) filter.serviceCode = q.serviceCode;
  if (q.partyId) filter.partyId = q.partyId;
  const rows = await ItContract.find(filter).sort({ endDate: 1 }).limit(1000);
  let cards = await contractCards(rows);
  const counts = { active: 0, expired: 0, needs_renewal: 0 } as Record<ItContractState, number>;
  for (const c of cards) counts[c.state]++;
  if (q.state) cards = cards.filter((c) => c.state === q.state);
  if (q.q) {
    const needle = normalizeArabic(q.q);
    const upper = q.q.toUpperCase();
    // The official code finds the contract as its record number does (NUM2).
    cards = cards.filter((c) => normalizeArabic(`${c.number} ${c.titleAr} ${c.partyName}`).includes(needle) || c.number.includes(upper) || !!c.code?.includes(upper));
  }
  return { canCreate: r.manager, counts, items: cards };
}

/**
 * «سجل الترميز» [DECISIONS §52 ز]: of these vendor contracts, those the caller opens — the contract page's own check
 * (`requireReader`: IT and the executive) over the contracts that exist, in one query.
 */
export async function openableContractIds(req: AuthedRequest, ids: readonly string[]): Promise<Set<string>> {
  const valid = objectIdsOf(ids);
  if (!valid.length || !itReach(req).reader) return new Set();
  const rows = await ItContract.find({ _id: { $in: valid } }).select('_id').lean();
  return new Set(rows.map((r) => String(r._id)));
}

export async function getContract(req: AuthedRequest, id: string) {
  const r = requireReader(req, 'contracts');
  const c = await loadContract(id);
  const [card] = await contractCards([c]);
  const [ratings, spend, outages, systems] = await Promise.all([
    ItContractRating.find({ contractId: c._id }).sort({ at: -1 }).lean(),
    spentFacts({ projectRef: { type: 'it_contract', id: String(c._id) } }),
    ItOutage.find({ contractId: c._id }).sort({ startedAt: -1 }).limit(50).lean(),
    ItSystem.find({ contractId: c._id, deletedAt: null }).select('nameAr').lean(),
  ]);
  return {
    ...card,
    ratingsLog: ratings.map((x) => ({ quality: x.quality, commitment: x.commitment, note: x.note ?? '', byName: x.byName ?? '', at: x.at })),
    // «لا مصروف مسجّل في المالية» when Finance has nothing approved on it (plan §9).
    spend,
    // The vendor's answer against «مدة الاستجابة» when the agreement names hours (Q19).
    outages: outages.map((o) => {
      const answered = o.vendorCalledAt && o.vendorAnsweredAt ? minutes(o.vendorCalledAt, o.vendorAnsweredAt) : null;
      return {
        _id: String(o._id),
        number: o.number,
        title: o.title,
        startedAt: o.startedAt,
        ongoing: !o.endedAt,
        vendorCalledAt: o.vendorCalledAt,
        vendorAnsweredAt: o.vendorAnsweredAt,
        answerMinutes: answered,
        withinAgreed: answered === null || !c.responseHours ? null : answered <= c.responseHours * 60,
      };
    }),
    systems: systems.map((s) => ({ _id: String(s._id), nameAr: s.nameAr })),
    can: { edit: r.manager && card.state !== 'expired' && !card.renewedBy, mark: r.manager && card.state !== 'expired' && !card.renewedBy, renew: r.manager && !card.renewedBy, rate: r.manager },
  };
}

async function checkContract(input: { partyId?: string; serviceCode?: string; locations?: ItLocation[] }) {
  if (input.partyId && !(await Party.exists({ _id: input.partyId, roles: 'supplier', deletedAt: null }))) {
    throw refuse([{ path: 'partyId', message: 'المورد ليس في سجل الموردين؛ تضيفه المالية بعد «طلب إضافة مورد» من المشتريات' }]);
  }
  if (input.serviceCode !== undefined) await checkCode('it.contracts.services', input.serviceCode, 'serviceCode', 'الخدمة');
  if (input.locations) await checkLocations(input.locations);
}

/**
 * A contract is recorded once it is agreed — it has no draft — so its recording is its final approval: the official code
 * is issued in the same transaction [POL-ADM-001 «متى يصدر»; DECISIONS §47 «NUM2: التقنية»]. The classification and the
 * responsible department are checked before it; a refusal writes nothing and spends no number.
 */
export async function createContract(req: AuthedRequest, input: ItContractInput) {
  requireContractManager(req);
  await checkContract(input);
  const codeClassification = await contractClassificationFor(input);
  const departmentId = await itDepartmentId();
  const partyName = (await Party.findById(input.partyId).select('legalNameAr').lean())?.legalNameAr ?? '';
  const actor = actorFrom(req);
  const id = await withTransaction(async (session) => {
    const number = await nextNumber('itContract', session);
    const [c] = await ItContract.create(
      [{ ...input, codeClassification, responseHours: input.responseHours ?? null, notes: input.notes ?? '', number, createdByUserId: req.auth.user._id }],
      { session },
    );
    // The files are claimed before the code is issued: a refused file leaves no code, even without a transaction.
    await claimAttachments(input.attachmentIds, 'it_contract', String(c._id), req.auth.user._id, session);
    const code = await issueContractCode({ id: String(c._id), classification: codeClassification, titleAr: input.titleAr, partyName, departmentId }, actor, session);
    await ItContract.updateOne({ _id: c._id }, { $set: { code } }, { session });
    await recordAudit(actor, { action: 'create', resource: 'it.contracts', resourceId: String(c._id), after: { number, code, codeClassification, partyId: input.partyId, serviceCode: input.serviceCode, valueHalalas: input.valueHalalas, startDate: input.startDate, endDate: input.endDate } }, session);
    return String(c._id);
  });
  return getContract(req, id);
}

/** The terms a recorded contract keeps once its code is out; notes, files and the contact snapshot stay editable. */
const CODED_TERMS = ['serviceCode', 'titleAr', 'valueHalalas', 'startDate', 'endDate', 'responseTimeText', 'responseHours', 'locations'] as const;
const locationsKey = (ls: readonly { branchId?: unknown; siteId?: unknown }[] | null | undefined) =>
  (ls ?? [])
    .map((l) => `${l.branchId ?? ''}:${l.siteId ?? ''}`)
    .sort()
    .join('|');
/** The terms the edit would really change (the same value sent again is no change). */
function changedTerms(c: ContractDoc, input: Omit<ItContractUpdateInput, 'codeClassification'>): string[] {
  const now = c.toObject() as Record<string, unknown>;
  return CODED_TERMS.filter((k) => {
    if (input[k] === undefined) return false;
    if (k === 'locations') return locationsKey(input.locations) !== locationsKey(c.locations);
    if (k === 'responseHours') return (input.responseHours ?? null) !== (c.responseHours ?? null);
    return input[k] !== now[k];
  });
}

export async function updateContract(req: AuthedRequest, id: string, rawInput: ItContractUpdateInput) {
  requireContractManager(req);
  const c = await loadContract(id);
  // NUM2 [POL-ADM-001 control 4]: the classification changes only before the code is issued — and the code is issued at
  // the recording, so never after it; a contract recorded before NUM2 takes no code, hence no classification either.
  const { codeClassification, ...input } = rawInput;
  if (codeClassification !== undefined && codeClassification !== c.codeClassification) {
    throw conflict(
      c.code
        ? `للعقد رمز رسمي ${c.code}؛ لا يتغير تصنيفه بعد صدور الرمز`
        : `سُجّل العقد ${c.number} قبل تطبيق سياسة الترميز؛ لا يصدر له رمز بأثر رجعي ولا يُحفظ له تصنيف`,
      [{ path: 'codeClassification', message: 'لا يتغير التصنيف بعد تسجيل العقد' }],
    );
  }
  const renewedBy = await ItContract.findOne({ previousContractId: c._id }).select('number code').lean();
  const state = contractState(c, await renewalAlertDays(), !!renewedBy);
  // A closed contract keeps its terms: only its notes and files may still be added (Q18).
  const terms = Object.keys(input).filter((k) => !['notes', 'attachmentIds'].includes(k));
  if (renewedBy && terms.length) throw refuse([{ path: terms[0], message: `جُدِّد العقد بالعقد ${renewedBy.code ?? renewedBy.number}؛ شروطه لا تتغير` }]);
  if (state === 'expired' && terms.length) throw refuse([{ path: terms[0], message: 'العقد منتهٍ؛ شروطه لا تتغير — جدّده بعقد جديد' }]);
  // NUM2 [POL-ADM-001 control 6; DECISIONS §47 «NUM2: التقنية»]: a contract with its official code keeps its terms — a
  // substantive change is a renewal (a new contract with a new code), as in Sales. Notes, files and the contact stay open.
  if (c.code) {
    const changed = changedTerms(c, input);
    if (changed.length)
      throw conflict(
        `للعقد رمز رسمي ${c.code}: لا تتغير خدمته ولا وصفه ولا قيمته ولا مدته ولا مدة الاستجابة ولا مواقعه بعد تسجيله — جدّده بعقد جديد يصدر له رمز جديد`,
        changed.map((path) => ({ path, message: 'لا يتغير بعد صدور الرمز الرسمي — جدّده بعقد جديد' })),
      );
  }
  await checkContract(input);
  const start = input.startDate ?? c.startDate;
  const end = input.endDate ?? c.endDate;
  if (start > end) throw refuse([{ path: 'endDate', message: 'تاريخ الانتهاء بعد تاريخ البداية' }]);
  const before = Object.fromEntries(Object.keys(input).map((k) => [k, (c.toObject() as Record<string, unknown>)[k]]));
  c.set(input);
  await withTransaction(async (session) => {
    await c.save({ session });
    if (input.attachmentIds) await claimAttachments(input.attachmentIds, 'it_contract', id, req.auth.user._id, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.contracts', resourceId: id, before, after: input }, session);
  });
  return getContract(req, id);
}

/** «يحتاج تجديد» marked by the IT manager, or the mark taken off — the reason is in the audit trail (Q18). */
export async function markContract(req: AuthedRequest, id: string, input: { needsRenewal: boolean; reason: string }) {
  requireContractManager(req);
  const c = await loadContract(id);
  const renewedBy = await ItContract.findOne({ previousContractId: c._id }).select('number code').lean();
  if (renewedBy) throw refuse([{ path: 'needsRenewal', message: `جُدِّد العقد بالعقد ${renewedBy.code ?? renewedBy.number}` }]);
  if (c.endDate < today()) throw refuse([{ path: 'needsRenewal', message: 'العقد منتهٍ؛ جدّده بعقد جديد' }]);
  if (input.needsRenewal === !!c.renewalMark) throw refuse([{ path: 'needsRenewal', message: input.needsRenewal ? 'العقد معلَّم «يحتاج تجديد» من قبل' : 'العقد غير معلَّم «يحتاج تجديد»' }]);
  const mark = input.needsRenewal ? { by: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date(), reason: input.reason } : null;
  await withTransaction(async (session) => {
    await ItContract.updateOne({ _id: c._id }, { $set: { renewalMark: mark } }, { session });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.contracts', resourceId: id, before: { renewalMark: c.renewalMark ?? null }, after: { renewalMark: mark, reason: input.reason } }, session);
  });
  return getContract(req, id);
}

/** A renewal is a new contract linked to the old one; the old one is never edited (Q18). */
export async function renewContract(req: AuthedRequest, id: string, input: ItContractRenewInput) {
  requireContractManager(req);
  const c = await loadContract(id);
  const renewedBy = await ItContract.findOne({ previousContractId: c._id }).select('number code').lean();
  if (renewedBy) throw renewedBefore(renewedBy);
  if (input.startDate <= c.startDate) throw refuse([{ path: 'startDate', message: `بداية العقد الجديد بعد بداية العقد السابق (${c.startDate})` }]);
  const party = await Party.findOne({ _id: c.partyId, roles: 'supplier', deletedAt: null }).select('legalNameAr').lean();
  if (!party) throw refuse([{ path: 'startDate', message: 'المورد لم يعد في سجل الموردين' }]);
  // NUM2: the new contract takes its own code at its recording — the previous contract's classification unless the IT
  // manager chose another (a stopped one is refused until he does); the previous contract keeps its code «معتمد».
  const codeClassification = await contractClassificationFor({ codeClassification: input.codeClassification ?? c.codeClassification, serviceCode: c.serviceCode });
  const departmentId = await itDepartmentId();
  const actor = actorFrom(req);
  const newId = await withTransaction(async (session) => {
    const number = await nextNumber('itContract', session);
    // Two renewals at once: the partial unique index refuses the second inside its transaction (E11000 below).
    const [n] = await ItContract.create(
      [
        {
          number,
          codeClassification,
          partyId: c.partyId,
          serviceCode: c.serviceCode,
          titleAr: c.titleAr,
          contact: c.contact,
          valueHalalas: input.valueHalalas,
          startDate: input.startDate,
          endDate: input.endDate,
          responseTimeText: input.responseTimeText ?? c.responseTimeText,
          responseHours: input.responseHours === undefined ? c.responseHours : input.responseHours,
          locations: c.locations,
          attachmentIds: input.attachmentIds,
          notes: input.notes ?? '',
          previousContractId: c._id,
          createdByUserId: req.auth.user._id,
        },
      ],
      { session },
    );
    await claimAttachments(input.attachmentIds, 'it_contract', String(n._id), req.auth.user._id, session);
    const code = await issueContractCode({ id: String(n._id), classification: codeClassification, titleAr: c.titleAr, partyName: party.legalNameAr, departmentId }, actor, session);
    await ItContract.updateOne({ _id: n._id }, { $set: { code } }, { session });
    await recordAudit(actor, { action: 'create', resource: 'it.contracts', resourceId: String(n._id), after: { number, code, codeClassification, renews: c.number, renewsCode: c.code ?? null, valueHalalas: input.valueHalalas, startDate: input.startDate, endDate: input.endDate } }, session);
    return String(n._id);
  }).catch(async (err: unknown) => {
    if (!isRenewalDuplicate(err)) throw err;
    const by = await ItContract.findOne({ previousContractId: c._id }).select('number code').lean();
    throw renewedBefore(by ?? { number: '', code: null });
  });
  return getContract(req, newId);
}
/** «جُدِّد هذا العقد من قبل» — a state conflict (409), whether the check saw it or the store refused a second renewal. */
const renewedBefore = (by: { number: string; code?: string | null }) =>
  conflict(by.number || by.code ? `جُدِّد هذا العقد من قبل بالعقد ${by.code ?? by.number}` : 'جُدِّد هذا العقد من قبل', [{ path: 'startDate', message: 'جُدِّد هذا العقد من قبل' }]);
/** E11000 on the renewal index only — any other duplicate stays what it is. */
function isRenewalDuplicate(err: unknown): boolean {
  const e = err as { code?: number; keyPattern?: Record<string, unknown>; message?: string } | null;
  return e?.code === 11000 && (!!e.keyPattern?.previousContractId || String(e.message ?? '').includes(IT_CONTRACT_RENEWAL_INDEX));
}

/** «تقييم المورد» (Q20): append-only; no score, ranking or block. */
export async function rateContract(req: AuthedRequest, id: string, input: ItContractRatingInput) {
  requireContractManager(req);
  const c = await loadContract(id);
  if (c.startDate > today()) throw refuse([{ path: 'quality', message: `لم يبدأ العقد بعد (${c.startDate})؛ يُقيَّم المورد بعد بدء الخدمة` }]);
  await withTransaction(async (session) => {
    const [x] = await ItContractRating.create([{ ...input, note: input.note ?? '', contractId: c._id, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() }], { session });
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.contracts.ratings', resourceId: String(x._id), after: { contract: c.number, quality: input.quality, commitment: input.commitment } }, session);
  });
  return getContract(req, id);
}

/** Renewal alerts — silent while the owner's days are empty; once per end date (Q18). */
export async function runItContractAlerts(now = new Date()): Promise<number> {
  const days = await renewalAlertDays();
  if (!days) return 0;
  const day = riyadhDate(now);
  const rows = await ItContract.find({ endDate: { $gte: day, $lte: addDays(day, days) } }).lean();
  const renewed = new Set((await ItContract.find({ previousContractId: { $in: rows.map((r) => r._id) } }).select('previousContractId').lean()).map((x) => String(x.previousContractId)));
  const managers = await itUserIds(true);
  let n = 0;
  for (const c of rows.filter((x) => !renewed.has(String(x._id)) && x.alertedRenewalFor !== x.endDate)) {
    const res = await ItContract.updateOne({ _id: c._id, alertedRenewalFor: c.alertedRenewalFor }, { $set: { alertedRenewalFor: c.endDate } });
    if (!res.modifiedCount) continue;
    await notify({ userIds: managers, type: 'it.contract.renewal', bodyAr: `${c.code ?? c.number} — ${c.titleAr} ينتهي ${c.endDate}`, link: `/it/contracts/${c._id}` });
    n++;
  }
  return n;
}

// ---- «الأنظمة والمنصات» [IT §7.5; Q22] -----------------------------------------------------------------------
type SystemDoc = InstanceType<typeof ItSystem>;
async function openOutagesBySystem(systemIds: Id[]): Promise<Map<string, { _id: string; number: string }[]>> {
  const rows = await ItOutage.find({ endedAt: null, systemIds: { $in: systemIds } }).select('number systemIds').lean();
  const out = new Map<string, { _id: string; number: string }[]>();
  for (const o of rows) for (const s of o.systemIds) out.set(String(s), [...(out.get(String(s)) ?? []), { _id: String(o._id), number: o.number }]);
  return out;
}
async function systemCards(rows: SystemDoc[]) {
  const ids = rows.map((s) => s._id);
  const [kinds, owners, contracts, hosts, names, open, last] = await Promise.all([
    codes('it.systems.kinds'),
    userNames(rows.map((s) => s.ownerUserId)),
    ItContract.find({ _id: { $in: rows.map((s) => s.contractId).filter(Boolean) } }).select('number code').lean(),
    ItAsset.find({ _id: { $in: rows.map((s) => s.hostAssetId).filter(Boolean) } }).select('number').lean(),
    locationNames(rows.flatMap((s) => (s.locations ?? []).map(asLoc))),
    openOutagesBySystem(ids),
    ItSystemRelease.aggregate<{ _id: Types.ObjectId; day: string; version: string }>([{ $match: { systemId: { $in: ids } } }, { $sort: { day: 1, at: 1 } }, { $group: { _id: '$systemId', day: { $last: '$day' }, version: { $last: '$version' } } }]),
  ]);
  const cn = new Map(contracts.map((c) => [String(c._id), c]));
  const hn = new Map(hosts.map((a) => [String(a._id), a.number]));
  const lr = new Map(last.map((x) => [String(x._id), x]));
  return rows.map((s) => {
    const outages = open.get(String(s._id)) ?? [];
    const state = outages.length ? 'down' : 'up';
    return {
      _id: String(s._id),
      nameAr: s.nameAr,
      kindCode: s.kindCode,
      kindAr: labelOf(kinds, s.kindCode),
      ownerUserId: s.ownerUserId ? String(s.ownerUserId) : null,
      ownerName: s.ownerUserId ? (owners.get(String(s.ownerUserId)) ?? '') : '',
      contractId: s.contractId ? String(s.contractId) : null,
      contractNumber: s.contractId ? (cn.get(String(s.contractId))?.number ?? '') : '',
      contractCode: s.contractId ? (cn.get(String(s.contractId))?.code ?? null) : null,
      hosting: s.hosting ?? '',
      hostAssetId: s.hostAssetId ? String(s.hostAssetId) : null,
      hostAssetNumber: s.hostAssetId ? (hn.get(String(s.hostAssetId)) ?? '') : '',
      locations: (s.locations ?? []).map((l) => ({ branchId: String(l.branchId), siteId: l.siteId ? String(l.siteId) : null, nameAr: locationAr(asLoc(l), names) })),
      version: s.version ?? '',
      critical: !!s.critical,
      notes: s.notes ?? '',
      state,
      stateAr: IT_SYSTEM_STATE_AR[state],
      openOutages: outages,
      lastUpdate: lr.get(String(s._id)) ? { day: lr.get(String(s._id))!.day, version: lr.get(String(s._id))!.version } : null,
    };
  });
}
async function loadSystem(id: string) {
  const s = OID.test(id) ? await ItSystem.findOne({ _id: id, deletedAt: null }) : null;
  if (!s) throw notFound('النظام غير موجود');
  return s;
}

export async function listSystems(req: AuthedRequest, q: { kindCode?: string; branchId?: string; state?: 'up' | 'down' }) {
  const r = requireReader(req, 'systems');
  const filter: Record<string, unknown> = { deletedAt: null };
  if (q.kindCode) filter.kindCode = q.kindCode;
  if (q.branchId) filter['locations.branchId'] = q.branchId;
  const rows = await ItSystem.find(filter).sort({ critical: -1, nameAr: 1 }).limit(500);
  let cards = await systemCards(rows);
  const counts = { total: cards.length, down: cards.filter((c) => c.state === 'down').length, critical: cards.filter((c) => c.critical).length };
  if (q.state) cards = cards.filter((c) => c.state === q.state);
  const kinds = await codes('it.systems.kinds');
  return { canEdit: r.staff, counts, kinds: kinds.filter((k) => k.active), items: cards };
}

export async function getSystem(req: AuthedRequest, id: string) {
  const r = requireReader(req, 'systems');
  const s = await loadSystem(id);
  const [card] = await systemCards([s]);
  const since = monthStart();
  const [releases, outages] = await Promise.all([
    ItSystemRelease.find({ systemId: s._id }).sort({ day: -1, at: -1 }).lean(),
    ItOutage.find({ systemIds: s._id }).sort({ startedAt: -1 }).limit(50).lean(),
  ]);
  // Minutes it was down this month — the fact K8 «جاهزية الأنظمة» is computed from (it5).
  const now = new Date();
  const downMinutes = outages.reduce((m, o) => {
    const a = o.startedAt > since ? o.startedAt : since;
    const b = o.endedAt ?? now;
    return b > a ? m + minutes(a, b) : m;
  }, 0);
  return {
    ...card,
    releases: releases.map((x) => ({ _id: String(x._id), day: x.day, version: x.version ?? '', description: x.description, plannedDowntimeMinutes: x.plannedDowntimeMinutes ?? null, byName: x.byName ?? '', at: x.at })),
    outages: outages.map((o) => ({ _id: String(o._id), number: o.number, title: o.title, startedAt: o.startedAt, endedAt: o.endedAt, ongoing: !o.endedAt, cause: o.cause ?? '' })),
    downMinutesThisMonth: downMinutes,
    canEdit: r.staff,
  };
}

async function checkSystem(input: Partial<ItSystemInput>) {
  if (input.kindCode !== undefined) await checkCode('it.systems.kinds', input.kindCode, 'kindCode', 'نوع النظام');
  if (input.ownerUserId && !(await itUserIds()).includes(input.ownerUserId)) throw refuse([{ path: 'ownerUserId', message: 'المسؤول عن النظام من موظفي التقنية' }]);
  if (input.contractId && !(await ItContract.exists({ _id: input.contractId }))) throw refuse([{ path: 'contractId', message: 'العقد غير موجود' }]);
  if (input.hostAssetId && !(await ItAsset.exists({ _id: input.hostAssetId, retiredAt: null }))) throw refuse([{ path: 'hostAssetId', message: 'جهاز الاستضافة غير موجود في السجل أو مستبعد' }]);
  if (input.locations) await checkLocations(input.locations);
}

export async function createSystem(req: AuthedRequest, input: ItSystemInput) {
  requireInfraStaff(req);
  await checkSystem(input);
  if (await ItSystem.exists({ nameAr: input.nameAr, deletedAt: null })) throw refuse([{ path: 'nameAr', message: `النظام «${input.nameAr}» مسجل من قبل` }]);
  const id = await withTransaction(async (session) => {
    const [s] = await ItSystem.create([{ ...input, ownerUserId: input.ownerUserId ?? null, contractId: input.contractId ?? null, hostAssetId: input.hostAssetId ?? null, createdByUserId: req.auth.user._id }], { session });
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.systems', resourceId: String(s._id), after: { nameAr: input.nameAr, kindCode: input.kindCode, critical: input.critical } }, session);
    return String(s._id);
  });
  return getSystem(req, id);
}

export async function updateSystem(req: AuthedRequest, id: string, input: Partial<ItSystemInput>) {
  requireInfraStaff(req);
  const s = await loadSystem(id);
  await checkSystem(input);
  if (input.nameAr && input.nameAr !== s.nameAr && (await ItSystem.exists({ nameAr: input.nameAr, deletedAt: null }))) throw refuse([{ path: 'nameAr', message: `النظام «${input.nameAr}» مسجل من قبل` }]);
  const before = Object.fromEntries(Object.keys(input).map((k) => [k, (s.toObject() as Record<string, unknown>)[k]]));
  s.set(input);
  await withTransaction(async (session) => {
    await s.save({ session });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.systems', resourceId: id, before, after: input }, session);
  });
  return getSystem(req, id);
}

/** «التحديثات» — append-only; the system's version follows its last update. */
export async function addRelease(req: AuthedRequest, id: string, input: ItSystemReleaseInput) {
  requireInfraStaff(req);
  const s = await loadSystem(id);
  if (input.day > today()) throw refuse([{ path: 'day', message: 'تاريخ التحديث لا يكون في المستقبل' }]);
  await withTransaction(async (session) => {
    const [x] = await ItSystemRelease.create([{ ...input, version: input.version ?? '', plannedDowntimeMinutes: input.plannedDowntimeMinutes ?? null, systemId: s._id, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() }], { session });
    if (input.version) await ItSystem.updateOne({ _id: s._id }, { $set: { version: input.version } }, { session });
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.systems.releases', resourceId: String(x._id), after: { system: s.nameAr, day: input.day, version: input.version ?? '' } }, session);
  });
  return getSystem(req, id);
}

// ---- «الأعطال والانقطاعات» [IT §7.6; Q24] ----------------------------------------------------------------------
type OutageDoc = InstanceType<typeof ItOutage>;
async function outageCards(rows: OutageDoc[]) {
  const [kinds, systems, assets, contracts, names, links] = await Promise.all([
    codes('it.outages.kinds'),
    ItSystem.find({ _id: { $in: rows.flatMap((o) => o.systemIds) } }).select('nameAr').lean(),
    ItAsset.find({ _id: { $in: rows.flatMap((o) => o.assetIds) } }).select('number').lean(),
    ItContract.find({ _id: { $in: rows.map((o) => o.contractId).filter(Boolean) } }).select('number code responseHours partyId').lean(),
    locationNames(rows.map((o) => asLoc(o.location))),
    ItCase.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { outageId: { $in: rows.map((o) => o._id) } } }, { $group: { _id: '$outageId', n: { $sum: 1 } } }]),
  ]);
  const sn = new Map(systems.map((s) => [String(s._id), s.nameAr]));
  const an = new Map(assets.map((a) => [String(a._id), a.number]));
  const cn = new Map(contracts.map((c) => [String(c._id), c]));
  const ln = new Map(links.map((l) => [String(l._id), l.n]));
  const now = new Date();
  return rows.map((o) => {
    const c = o.contractId ? cn.get(String(o.contractId)) : undefined;
    const answer = o.vendorCalledAt && o.vendorAnsweredAt ? minutes(o.vendorCalledAt, o.vendorAnsweredAt) : null;
    const state = o.endedAt ? 'ended' : 'ongoing';
    return {
      _id: String(o._id),
      number: o.number,
      kindCode: o.kindCode,
      kindAr: labelOf(kinds, o.kindCode),
      title: o.title,
      systems: o.systemIds.map((id) => ({ _id: String(id), nameAr: sn.get(String(id)) ?? '' })),
      assets: o.assetIds.map((id) => ({ _id: String(id), number: an.get(String(id)) ?? '' })),
      location: o.location?.branchId ? { branchId: String(o.location.branchId), siteId: o.location.siteId ? String(o.location.siteId) : null, nameAr: locationAr(asLoc(o.location), names) } : null,
      startedAt: o.startedAt,
      endedAt: o.endedAt,
      state,
      stateAr: IT_OUTAGE_STATE_AR[state],
      durationMinutes: minutes(o.startedAt, o.endedAt ?? now),
      details: o.details ?? '',
      cause: o.cause ?? '',
      actions: o.actions ?? '',
      contract: c ? { _id: String(c._id), number: c.number, code: c.code ?? null, responseHours: c.responseHours ?? null } : null,
      vendorCalledAt: o.vendorCalledAt,
      vendorAnsweredAt: o.vendorAnsweredAt,
      vendorAnswerMinutes: answer,
      withinAgreed: answer === null || !c?.responseHours ? null : answer <= c.responseHours * 60,
      requests: ln.get(String(o._id)) ?? 0,
    };
  });
}
async function loadOutage(id: string) {
  const o = OID.test(id) ? await ItOutage.findById(id) : null;
  if (!o) throw notFound('العطل غير موجود');
  return o;
}

export async function listOutages(req: AuthedRequest, q: { state?: 'ongoing' | 'ended'; kindCode?: string; branchId?: string; systemId?: string; from?: string; to?: string }) {
  const r = requireReader(req, 'outages');
  const filter: Record<string, unknown> = {};
  if (q.state === 'ongoing') filter.endedAt = null;
  if (q.state === 'ended') filter.endedAt = { $ne: null };
  if (q.kindCode) filter.kindCode = q.kindCode;
  if (q.branchId) filter['location.branchId'] = q.branchId;
  if (q.systemId) filter.systemIds = q.systemId;
  if (q.from || q.to) filter.startedAt = { ...(q.from ? { $gte: new Date(`${q.from}T00:00:00+03:00`) } : {}), ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999+03:00`) } : {}) };
  const [rows, ongoing, thisMonth, kinds] = await Promise.all([
    ItOutage.find(filter).sort({ startedAt: -1 }).limit(500),
    ItOutage.countDocuments({ endedAt: null }),
    ItOutage.countDocuments({ startedAt: { $gte: monthStart() } }),
    codes('it.outages.kinds'),
  ]);
  return { canEdit: r.staff, counts: { ongoing, thisMonth }, kinds: kinds.filter((k) => k.active), items: await outageCards(rows) };
}

export async function getOutage(req: AuthedRequest, id: string) {
  const r = requireReader(req, 'outages');
  const o = await loadOutage(id);
  const [card] = await outageCards([o]);
  // «the tickets it produced»: IT's files linked to the outage, each under its own number (Q24).
  const cases = await ItCase.find({ outageId: o._id }).select('sourceType sourceId').lean();
  const [tickets, transfers] = await Promise.all([
    Ticket.find({ _id: { $in: cases.filter((c) => c.sourceType === 'ticket').map((c) => c.sourceId) } }).select('number subject').lean(),
    CsTransfer.find({ _id: { $in: cases.filter((c) => c.sourceType === 'cs_transfer').map((c) => c.sourceId) } }).select('number').lean(),
  ]);
  const label = new Map([...tickets.map((t) => [String(t._id), `${t.number} — ${(t as { subject?: string }).subject ?? ''}`] as const), ...transfers.map((t) => [String(t._id), t.number] as const)]);
  return {
    ...card,
    updates: (o.updates ?? []).map((u) => ({ note: u.note ?? '', byName: u.byName ?? '', at: u.at })),
    linked: cases.map((c) => ({ sourceType: c.sourceType, sourceId: String(c.sourceId), label: label.get(String(c.sourceId)) ?? String(c.sourceId), link: `/it/support/${c.sourceType}/${c.sourceId}` })),
    canEdit: r.staff,
  };
}

const SKEW_MS = 5 * 60_000;
async function checkOutageLinks(input: { kindCode?: string; systemIds?: string[]; assetIds?: string[]; location?: ItLocation | null; contractId?: string | null }) {
  if (input.kindCode !== undefined) await checkCode('it.outages.kinds', input.kindCode, 'kindCode', 'نوع العطل');
  if (input.systemIds?.length && (await ItSystem.countDocuments({ _id: { $in: [...new Set(input.systemIds)] }, deletedAt: null })) !== new Set(input.systemIds).size) throw refuse([{ path: 'systemIds', message: 'نظام غير موجود في سجل الأنظمة' }]);
  if (input.assetIds?.length && (await ItAsset.countDocuments({ _id: { $in: [...new Set(input.assetIds)] }, retiredAt: null })) !== new Set(input.assetIds).size) throw refuse([{ path: 'assetIds', message: 'جهاز غير موجود في السجل أو مستبعد' }]);
  if (input.location) await checkLocation(input.location);
  if (input.contractId && !(await ItContract.exists({ _id: input.contractId }))) throw refuse([{ path: 'contractId', message: 'العقد غير موجود' }]);
}

export async function createOutage(req: AuthedRequest, input: ItOutageInput) {
  requireInfraStaff(req);
  const started = new Date(input.startedAt);
  if (started.getTime() > Date.now() + SKEW_MS) throw refuse([{ path: 'startedAt', message: 'بداية العطل لا تكون في المستقبل' }]);
  if (input.vendorCalledAt && new Date(input.vendorCalledAt) < started) throw refuse([{ path: 'vendorCalledAt', message: 'الاتصال بالمورد بعد بداية العطل' }]);
  if (input.vendorCalledAt && !input.contractId) throw refuse([{ path: 'contractId', message: 'حدّد عقد المورد الذي اتُّصل به' }]);
  await checkOutageLinks(input);
  const { id, number } = await withTransaction(async (session) => {
    const number = await nextNumber('itOutage', session);
    const [o] = await ItOutage.create(
      [
        {
          number,
          kindCode: input.kindCode,
          title: input.title,
          systemIds: [...new Set(input.systemIds)],
          assetIds: [...new Set(input.assetIds)],
          location: input.location ?? null,
          startedAt: started,
          details: input.details ?? '',
          contractId: input.contractId ?? null,
          vendorCalledAt: input.vendorCalledAt ? new Date(input.vendorCalledAt) : null,
          updates: [{ note: 'سُجّل العطل', byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() }],
          openedByUserId: req.auth.user._id,
        },
      ],
      { session },
    );
    await recordAudit(actorFrom(req), { action: 'create', resource: 'it.outages', resourceId: String(o._id), after: { number, kindCode: input.kindCode, title: input.title, startedAt: input.startedAt } }, session);
    return { id: String(o._id), number };
  });
  const others = (await itUserIds()).filter((u) => u !== String(req.auth.user._id));
  await notify({ userIds: others, type: 'it.outage.started', bodyAr: `${number} — ${input.title}`, link: `/it/outages/${id}` });
  return getOutage(req, id);
}

/** A note on the outage, and the vendor's call and answer — append-only; each time is written once (Q19). */
export async function noteOutage(req: AuthedRequest, id: string, input: ItOutageNoteInput) {
  requireInfraStaff(req);
  const o = await loadOutage(id);
  const set: Record<string, unknown> = {};
  if (input.contractId !== undefined && String(input.contractId ?? '') !== String(o.contractId ?? '')) {
    if (o.vendorCalledAt) throw refuse([{ path: 'contractId', message: 'سُجّل الاتصال بالمورد؛ العقد لا يتغير بعده' }]);
    await checkOutageLinks({ contractId: input.contractId });
    set.contractId = input.contractId ?? null;
  }
  const contractId = (set.contractId ?? o.contractId) as unknown;
  if (input.vendorCalledAt) {
    if (o.vendorCalledAt) throw refuse([{ path: 'vendorCalledAt', message: 'وقت الاتصال بالمورد مسجل من قبل' }]);
    if (!contractId) throw refuse([{ path: 'contractId', message: 'حدّد عقد المورد الذي اتُّصل به' }]);
    if (new Date(input.vendorCalledAt) < o.startedAt) throw refuse([{ path: 'vendorCalledAt', message: 'الاتصال بالمورد بعد بداية العطل' }]);
    if (new Date(input.vendorCalledAt).getTime() > Date.now() + SKEW_MS) throw refuse([{ path: 'vendorCalledAt', message: 'الوقت لا يكون في المستقبل' }]);
    set.vendorCalledAt = new Date(input.vendorCalledAt);
  }
  if (input.vendorAnsweredAt) {
    const called = (set.vendorCalledAt ?? o.vendorCalledAt) as Date | null;
    if (o.vendorAnsweredAt) throw refuse([{ path: 'vendorAnsweredAt', message: 'وقت رد المورد مسجل من قبل' }]);
    if (!called) throw refuse([{ path: 'vendorAnsweredAt', message: 'سجّل وقت الاتصال بالمورد أولاً' }]);
    if (new Date(input.vendorAnsweredAt) < called) throw refuse([{ path: 'vendorAnsweredAt', message: 'رد المورد بعد الاتصال به' }]);
    if (new Date(input.vendorAnsweredAt).getTime() > Date.now() + SKEW_MS) throw refuse([{ path: 'vendorAnsweredAt', message: 'الوقت لا يكون في المستقبل' }]);
    set.vendorAnsweredAt = new Date(input.vendorAnsweredAt);
  }
  await withTransaction(async (session) => {
    await ItOutage.updateOne({ _id: o._id }, { ...(Object.keys(set).length ? { $set: set } : {}), $push: { updates: { note: input.note, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() } } }, { session });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'it.outages', resourceId: id, after: { note: input.note, ...set } }, session);
  });
  return getOutage(req, id);
}

/** Ending an outage needs its end and its cause (plan §4.3). */
export async function endOutage(req: AuthedRequest, id: string, input: ItOutageEndInput) {
  requireInfraStaff(req);
  const o = await loadOutage(id);
  if (o.endedAt) throw refuse([{ path: 'endedAt', message: `انتهى العطل ${o.number} من قبل` }]);
  const ended = new Date(input.endedAt);
  if (ended < o.startedAt) throw refuse([{ path: 'endedAt', message: 'نهاية العطل بعد بدايته' }]);
  if (ended.getTime() > Date.now() + SKEW_MS) throw refuse([{ path: 'endedAt', message: 'نهاية العطل لا تكون في المستقبل' }]);
  const res = await withTransaction(async (session) => {
    const u = await ItOutage.updateOne(
      { _id: o._id, endedAt: null },
      {
        $set: { endedAt: ended, cause: input.cause, actions: input.actions ?? '', endedByUserId: req.auth.user._id },
        $push: { updates: { note: `انتهى العطل — السبب: ${input.cause}`, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() } },
      },
      { session },
    );
    if (u.modifiedCount) await recordAudit(actorFrom(req), { action: 'update', resource: 'it.outages', resourceId: id, before: { endedAt: null }, after: { endedAt: input.endedAt, cause: input.cause } }, session);
    return u.modifiedCount;
  });
  if (!res) throw refuse([{ path: 'endedAt', message: `انتهى العطل ${o.number} من قبل` }]);
  const others = (await itUserIds()).filter((u) => u !== String(req.auth.user._id));
  await notify({ userIds: others, type: 'it.outage.ended', bodyAr: `${o.number} — ${o.title}: ${input.cause}`, link: `/it/outages/${id}` });
  return getOutage(req, id);
}

// ---- «الشبكات والبنية التحتية» per branch and operating site [IT §7.6; plan §8; Q23] ---------------------------------
const NETWORK_TYPES = { router: 'network', wifi: 'wifi', camera: 'cameras', server: 'servers' } as const;
export async function infrastructure(req: AuthedRequest) {
  requireReader(req, 'infrastructure');
  const [branches, sites, types, camerasOwnedByIt, assets, systems, outages, contracts, kinds, services, alertDays] = await Promise.all([
    Branch.find({ deletedAt: null }).sort({ nameAr: 1 }).select('nameAr').lean(),
    Site.find({ deletedAt: null }).sort({ nameAr: 1 }).select('nameAr branchId').lean(),
    getSetting('it.assetTypes') as Promise<ItAssetType[]>,
    getSetting('it.infra.camerasOwnedByIt') as Promise<boolean>,
    ItAsset.find({ retiredAt: null, 'location.branchId': { $ne: null } }).select('number typeCode status location brand model').lean(),
    ItSystem.find({ deletedAt: null }).lean(),
    ItOutage.find({ $or: [{ endedAt: null }, { startedAt: { $gte: monthStart() } }] }).select('number title systemIds assetIds location startedAt endedAt').lean(),
    ItContract.find({ serviceCode: { $in: ['internet', 'maintenance'] } }).lean(),
    codes('it.systems.kinds'),
    codes('it.contracts.services'),
    renewalAlertDays(),
  ]);
  const infraTypes = new Map((types ?? []).filter((t) => t.infra).map((t) => [t.code, t.labelAr]));
  const renewed = new Set((await ItContract.find({ previousContractId: { $in: contracts.map((c) => c._id) } }).select('previousContractId').lean()).map((x) => String(x.previousContractId)));
  const open = await openOutagesBySystem(systems.map((s) => s._id));
  const assetLoc = new Map(assets.map((a) => [String(a._id), locKey(a.location)]));
  const day = today();
  const card = (key: string, nameAr: string, branchNameAr: string, branchId: string, siteId: string | null) => {
    const here = assets.filter((a) => locKey(a.location) === key && infraTypes.has(a.typeCode));
    const group = (code: 'network' | 'wifi' | 'cameras' | 'servers' | 'other') => {
      const rows = here.filter((a) => (NETWORK_TYPES[a.typeCode as keyof typeof NETWORK_TYPES] ?? 'other') === code);
      return {
        count: rows.length,
        working: rows.filter((a) => a.status === 'working').length,
        items: rows.map((a) => ({ _id: String(a._id), number: a.number, typeAr: infraTypes.get(a.typeCode) ?? a.typeCode, status: a.status, label: [a.brand, a.model].filter(Boolean).join(' ') })),
      };
    };
    const mine = systems.filter((s) => (s.locations ?? []).some((l) => locKey(l) === key));
    const sys = (s: (typeof systems)[number]) => ({ _id: String(s._id), nameAr: s.nameAr, kindAr: labelOf(kinds, s.kindCode), state: open.has(String(s._id)) ? 'down' : 'up', stateAr: IT_SYSTEM_STATE_AR[open.has(String(s._id)) ? 'down' : 'up'] });
    const mineIds = new Set(mine.map((s) => String(s._id)));
    const hits = outages.filter((o) => locKey(o.location) === key || o.systemIds.some((s) => mineIds.has(String(s))) || o.assetIds.some((a) => assetLoc.get(String(a)) === key));
    const covering = contracts.filter((c) => (c.locations ?? []).some((l) => locKey(l) === key));
    return {
      key,
      branchId,
      siteId,
      nameAr,
      branchNameAr,
      internet: mine.filter((s) => s.kindCode === 'internet').map(sys),
      network: group('network'),
      wifi: group('wifi'),
      cameras: camerasOwnedByIt ? group('cameras') : null,
      servers: group('servers'),
      otherDevices: group('other'),
      hosting: mine.filter((s) => s.kindCode === 'hosting').map(sys),
      systems: mine.filter((s) => !['internet', 'hosting'].includes(s.kindCode)).map(sys),
      outages: {
        open: hits.filter((o) => !o.endedAt).map((o) => ({ _id: String(o._id), number: o.number, title: o.title, startedAt: o.startedAt })),
        thisMonth: hits.filter((o) => o.startedAt >= monthStart()).length,
      },
      contracts: covering.map((c) => {
        const state = contractState(c, alertDays, renewed.has(String(c._id)), day);
        return { _id: String(c._id), number: c.number, code: c.code ?? null, titleAr: c.titleAr, serviceAr: labelOf(services, c.serviceCode), endDate: c.endDate, state, stateAr: IT_CONTRACT_STATE_AR[state] };
      }),
    };
  };
  const cards = branches.flatMap((b) => [
    card(`${b._id}:`, b.nameAr, b.nameAr, String(b._id), null),
    ...sites.filter((s) => String(s.branchId) === String(b._id)).map((s) => card(`${b._id}:${s._id}`, s.nameAr, b.nameAr, String(b._id), String(s._id))),
  ]);
  return { camerasShown: !!camerasOwnedByIt, cards };
}

/**
 * Finance links a request to an IT contract by its id, its record number or its official code (FIN §11; plan §3.12;
 * NUM2); the label leads with the code when it has one.
 */
export async function resolveContract(idOrNumber: string) {
  const n = idOrNumber.trim().toUpperCase();
  const c = await ItContract.findOne({ $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: n }, { code: n }] }).select('number code titleAr').lean();
  return c ? { id: String(c._id), label: `${c.code ? `${c.code} · ` : ''}${c.number} — ${c.titleAr}` } : null;
}
