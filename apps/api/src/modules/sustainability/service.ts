import type { ClientSession } from 'mongoose';
import {
  SUS_LANDING_OPTIONS,
  arabicSearchRegex,
  type CreateSusEntityInput,
  type SusMaterialsInput,
  type UpdateSusEntityInput,
} from '@eayni/shared';
import { badRequest, conflict, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { getSetting } from '../../core/settings/service';
import { Party } from '../../core/parties/model';
import { addPartnerRole, ensurePartnerParty } from '../../core/parties/service';
import { withTransaction, type Id } from '../../db';
import { OID, perm, stageRelations, wide } from './access';
import { SusDestruction, SusEntity, SusEvent, SusInitiative } from './model';
import { saveMaterials } from '../ops/weights/materials';
import { aggregateReceipts, receiptExists } from '../ops/weights/receipts';

/** Sustainability — shared pieces: the log, entities on the party master, the material list, landing page and meta. */

export async function logEvent(
  req: AuthedRequest | null,
  e: { recordType: string; recordId: Id; type: string; from?: string; to?: string; note?: string; fields?: string[]; scheduledAt?: Date },
  session?: ClientSession,
): Promise<void> {
  await SusEvent.create([{ ...e, byUserId: req?.auth.user._id, byName: req?.auth.user.displayNameAr ?? 'النظام', at: new Date() }], { session });
}
export const eventsOf = async (recordType: string, id: Id) =>
  (await SusEvent.find({ recordType, recordId: id }).sort({ at: 1 }).lean()).map((e) => ({ _id: String(e._id), type: e.type, from: e.from ?? null, to: e.to ?? null, note: e.note ?? '', fields: e.fields ?? [], scheduledAt: e.scheduledAt ?? null, byName: e.byName ?? '', at: e.at }));

export async function assertListValue(key: 'sustainability.sectors' | 'sustainability.regions', value: string | undefined, path: string) {
  if (value === undefined) return;
  if (!((await getSetting(key)) as string[]).includes(value)) throw badRequest('القيمة ليست من القائمة', [{ path, message: 'اختر من القائمة' }]);
}

// ------------------------------------------------------------------------------------------------
// Sectors: the list and the values it no longer carries [SUS §1; DECISIONS §43 Q1–Q3]
// ------------------------------------------------------------------------------------------------
/** The setting `sustainability.sectors` — its value is the owner's, entered in the settings, never in the code. */
export const sectorList = async () => (await getSetting('sustainability.sectors')) as string[];

/**
 * The one-to-one moves of §43 Q3 (b): an old value whose new name is plain. Applied only while the list carries the new
 * value and no longer the old one; «غير ربحي» has two possible successors and is never guessed — the manager decides.
 */
export const SUS_SECTOR_MOVES: readonly { from: string; to: string }[] = [{ from: 'حكومي', to: 'قطاع حكومي' }];

/** The values entities carry that the list no longer has («قيمة سابقة»), each with its count, and the moves open now. */
export async function legacySectors(sectors?: string[]) {
  const list = sectors ?? (await sectorList());
  const rows = await SusEntity.aggregate<{ _id: string; n: number }>([{ $match: { deletedAt: null, sector: { $nin: list } } }, { $group: { _id: '$sector', n: { $sum: 1 } } }, { $sort: { _id: 1 } }]);
  const values = rows.map((r) => ({ value: r._id, count: r.n }));
  const moves = SUS_SECTOR_MOVES.filter((m) => list.includes(m.to) && !list.includes(m.from))
    .map((m) => ({ ...m, count: values.find((v) => v.value === m.from)?.count ?? 0 }))
    .filter((m) => m.count > 0);
  return { values, total: values.reduce((n, v) => n + v.count, 0), moves };
}

/**
 * §43 Q3 (b): one audited move of the one-to-one old values, run by the department's manager once the list carries the
 * new names. Each entity moved has its audit entry (before / after) and a line in its log. Idempotent: a second run
 * finds nothing. The entities left («غير ربحي» and any other old value) wait for the manager's choice, one by one.
 */
export async function moveLegacySectors(req: AuthedRequest) {
  const sectors = await sectorList();
  const { moves } = await legacySectors(sectors);
  let moved = 0;
  for (const m of moves) {
    const rows = await SusEntity.find({ deletedAt: null, sector: m.from }).select('_id').lean();
    for (const r of rows) {
      await withTransaction(async (session) => {
        const res = await SusEntity.updateOne({ _id: r._id, sector: m.from }, { $set: { sector: m.to } }, { session });
        if (!res.modifiedCount) return;
        moved++;
        await logEvent(req, { recordType: 'entity', recordId: r._id, type: 'edited', fields: ['sector'], from: m.from, to: m.to, note: 'نقل القطاع إلى القائمة الجديدة' }, session);
        await recordAudit(actorFrom(req), { action: 'update', resource: 'sustainability.entities', resourceId: String(r._id), before: { sector: m.from }, after: { sector: m.to }, meta: { repair: 'sectors', decision: 'DECISIONS §43 Q3' } }, session);
      });
    }
  }
  return { moved, left: (await legacySectors(sectors)).total };
}

// ------------------------------------------------------------------------------------------------
// Materials [SUS §6.1, §9, §11; DECISIONS §26 Q10]
// ------------------------------------------------------------------------------------------------
// The list moved to Operations with the weights store in O2 (DECISIONS §28 Q8): one list for every source; the
// Sustainability manager keeps editing it here.
import { assertMaterials, ensureMaterials, listMaterials, materialNames } from '../ops/weights/materials';
export { ensureMaterials as ensureSustainabilityMaterials, listMaterials, materialNames, assertMaterials };
export async function setMaterials(req: AuthedRequest, input: SusMaterialsInput) {
  return saveMaterials(req, input, 'sustainability.lists');
}

// ------------------------------------------------------------------------------------------------
// Entities: one party, one Sustainability profile [SUS §2.2, §6.1; FIN §8; DECISIONS §26 Q9]
// ------------------------------------------------------------------------------------------------
type EntityRow = { _id: unknown; partyId: unknown; sector: string; region: string; city?: string | null; contacts?: { name: string; mobile: string; altPhone?: string | null; jobTitle?: string | null }[] | null; notes?: string | null; createdAt?: Date };
async function entityCards(rows: EntityRow[], sectors?: string[]) {
  const list = sectors ?? (await sectorList());
  const parties = await Party.find({ _id: { $in: rows.map((r) => r.partyId) } }).select('legalNameAr crNumber unifiedNumber phone email roles status').lean();
  const byId = new Map(parties.map((p) => [String(p._id), p]));
  return rows.map((e) => {
    const p = byId.get(String(e.partyId));
    return {
      _id: String(e._id),
      partyId: String(e.partyId),
      nameAr: p?.legalNameAr ?? '',
      crNumber: p?.crNumber ?? null,
      unifiedNumber: p?.unifiedNumber ?? null,
      phone: p?.phone ?? null,
      email: p?.email ?? null,
      partyRoles: p?.roles ?? [],
      sector: e.sector,
      /** «قيمة سابقة»: the sector is no longer on the list (§43 Q3); editing the entity asks for one that is. */
      sectorLegacy: !list.includes(e.sector),
      region: e.region,
      city: e.city ?? '',
      contacts: (e.contacts ?? []).map((c) => ({ name: c.name, mobile: c.mobile, altPhone: c.altPhone ?? undefined, jobTitle: c.jobTitle ?? undefined })),
      notes: e.notes ?? '',
    };
  });
}
export async function entityNames(ids: readonly unknown[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (!unique.length) return new Map();
  const rows = await SusEntity.find({ _id: { $in: unique } }).select('partyId').lean();
  const parties = await Party.find({ _id: { $in: rows.map((r) => r.partyId) } }).select('legalNameAr').lean();
  const name = new Map(parties.map((p) => [String(p._id), p.legalNameAr]));
  return new Map(rows.map((r) => [String(r._id), name.get(String(r.partyId)) ?? '']));
}
/** The entity when it exists (records reference it; the caller's own permission was checked by the route). */
export async function requireEntity(id: string, path = 'entityId') {
  const e = OID.test(id) ? await SusEntity.findOne({ _id: id, deletedAt: null }).lean() : null;
  if (!e) throw badRequest('الجهة غير موجودة', [{ path, message: 'اختر جهة مسجلة' }]);
  return e;
}

export async function listEntities(_req: AuthedRequest, q: { q?: string; sector?: string; region?: string; needsSector?: string }) {
  const sectors = await sectorList();
  const filter: Record<string, unknown> = { deletedAt: null };
  if (q.sector) filter.sector = q.sector;
  // «جهات تحتاج اختيار قطاع» (§43 Q3): the entities whose sector is an old value.
  if (q.needsSector === '1') filter.sector = q.sector ? { $eq: q.sector, $nin: sectors } : { $nin: sectors };
  if (q.region) filter.region = q.region;
  if (q.q) {
    const parties = await Party.find({ deletedAt: null, $or: [{ legalNameAr: arabicSearchRegex(q.q) }, { crNumber: q.q }, { unifiedNumber: q.q }] }).select('_id').limit(500).lean();
    filter.partyId = { $in: parties.map((p) => p._id) };
  }
  const rows = await SusEntity.find(filter).sort({ createdAt: -1 }).limit(500).lean();
  const items = (await entityCards(rows, sectors)).sort((a, b) => a.nameAr.localeCompare(b.nameAr, 'ar'));
  return { items, total: items.length };
}

export async function createEntity(req: AuthedRequest, input: CreateSusEntityInput) {
  await assertListValue('sustainability.sectors', input.sector, 'sector');
  await assertListValue('sustainability.regions', input.region, 'region');
  const created = await withTransaction(async (session) => {
    let partyId: string;
    if (input.partyId) {
      const party = await addPartnerRole(input.partyId, session);
      if (!party) throw badRequest('الجهة غير موجودة في سجل الجهات', [{ path: 'partyId', message: 'اختر جهة مسجلة' }]);
      partyId = String(party._id);
    } else {
      const { party, sameName } = await ensurePartnerParty(
        { legalNameAr: input.legalNameAr as string, crNumber: input.crNumber, unifiedNumber: input.unifiedNumber, phone: input.phone, email: input.email },
        { confirmSameName: input.confirmSameName },
        session,
      );
      // FIN §8: one record per organization — a party of the same name is shown first; the user links to it or confirms.
      if (!party) throw conflict('توجد جهة بالاسم نفسه في سجل الجهات', { code: 'same_name', matches: sameName.map((m) => ({ partyId: String(m._id), legalNameAr: m.legalNameAr })) });
      partyId = String(party._id);
    }
    if (await SusEntity.exists({ partyId, deletedAt: null }).session(session ?? null)) throw conflict('هذه الجهة مسجلة لدى القسم من قبل', { code: 'entity_exists' });
    const [doc] = await SusEntity.create([{ partyId, sector: input.sector, region: input.region, city: input.city, contacts: input.contacts, notes: input.notes, createdByUserId: req.auth.user._id }], { session });
    await logEvent(req, { recordType: 'entity', recordId: doc._id, type: 'created' }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'sustainability.entities', resourceId: String(doc._id), after: { partyId, sector: input.sector, region: input.region } }, session);
    return doc;
  });
  return getEntity(req, String(created._id));
}

export async function getEntity(_req: AuthedRequest, id: string) {
  const e = OID.test(id) ? await SusEntity.findOne({ _id: id, deletedAt: null }).lean() : null;
  if (!e) throw notFound();
  const [card] = await entityCards([e]);
  const [initiatives, destruction, receipts] = await Promise.all([
    SusInitiative.countDocuments({ entityId: e._id, deletedAt: null }),
    SusDestruction.countDocuments({ entityId: e._id, deletedAt: null }),
    aggregateReceipts<{ _id: null; kg: number; n: number }>([{ $match: { entityId: e._id, supersededById: null } }, { $group: { _id: null, kg: { $sum: '$totalKg' }, n: { $sum: 1 } } }]),
  ]);
  return { ...card, counts: { initiatives, destruction, receipts: receipts[0]?.n ?? 0, receivedKg: receipts[0]?.kg ?? 0 }, history: await eventsOf('entity', e._id) };
}

export async function updateEntity(req: AuthedRequest, id: string, input: UpdateSusEntityInput) {
  const e = OID.test(id) ? await SusEntity.findOne({ _id: id, deletedAt: null }) : null;
  if (!e) throw notFound();
  await assertListValue('sustainability.sectors', input.sector, 'sector');
  await assertListValue('sustainability.regions', input.region, 'region');
  const fields = Object.keys(input);
  if (!fields.length) return getEntity(req, id);
  // §43 Q3: an entity whose sector is an old value is saved only with a sector from the list — nothing is rewritten silently.
  if (input.sector === undefined && !(await sectorList()).includes(e.sector))
    throw badRequest(`قطاع الجهة «${e.sector}» قيمة سابقة لم تعد في القائمة`, [{ path: 'sector', message: 'اختر قطاعاً من القائمة' }]);
  const before = { sector: e.sector, region: e.region, city: e.city, notes: e.notes };
  await withTransaction(async (session) => {
    await SusEntity.updateOne({ _id: e._id }, { $set: input }, { session });
    // A changed sector names its old and new value in the entity's log (§43 Q3: the manager's choice, with his name and time).
    const sectorChange = input.sector !== undefined && input.sector !== e.sector ? { from: e.sector, to: input.sector } : {};
    await logEvent(req, { recordType: 'entity', recordId: e._id, type: 'edited', fields, ...sectorChange }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'sustainability.entities', resourceId: id, before, after: input }, session);
  });
  return getEntity(req, id);
}

export async function deleteEntity(req: AuthedRequest, id: string) {
  const e = OID.test(id) ? await SusEntity.findOne({ _id: id, deletedAt: null }) : null;
  if (!e) throw notFound();
  if ((await SusInitiative.exists({ entityId: e._id, deletedAt: null })) || (await SusDestruction.exists({ entityId: e._id, deletedAt: null })) || (await receiptExists({ entityId: e._id })))
    throw badRequest('لا تُحذف جهة عليها مبادرات أو طلبات أو أوزان');
  await withTransaction(async (session) => {
    await SusEntity.updateOne({ _id: e._id }, { $set: { deletedAt: new Date() } }, { session });
    await logEvent(req, { recordType: 'entity', recordId: e._id, type: 'deleted' }, session);
    await recordAudit(actorFrom(req), { action: 'delete', resource: 'sustainability.entities', resourceId: id }, session);
  });
}

// ------------------------------------------------------------------------------------------------
// Landing page [SUS §5] and meta
// ------------------------------------------------------------------------------------------------
/** Which of the six options are built; the rest are shown as «قريباً» with the slice that brings them. */
const AVAILABLE: Record<string, boolean> = { initiatives: true, partnerships: true, volunteering: true, reports: true, plans: true, certificates: true };

export async function sustainabilityMeta(req: AuthedRequest) {
  const rel = await stageRelations(req);
  const [initiatives, destruction, entities] = await Promise.all([perm(req, 'sustainability.initiatives', 'view'), perm(req, 'sustainability.destruction', 'view'), perm(req, 'sustainability.entities', 'view')]);
  const sectors = await sectorList();
  const legacy = entities ? await legacySectors(sectors) : { values: [], total: 0, moves: [] };
  return {
    member: !!initiatives || !!entities,
    operations: rel.includes('ops_staff'),
    opsManager: rel.includes('ops_manager'),
    finance: rel.includes('finance_staff'),
    materials: await listMaterials(),
    sectors,
    // §43 Q3: the old values still on entities, shown as «قيمة سابقة» and kept as filter values while any entity has one.
    legacySectors: legacy.values,
    needsSector: legacy.total,
    sectorMoves: legacy.moves,
    regions: await getSetting('sustainability.regions'),
    can: {
      viewInitiatives: !!initiatives,
      viewDestruction: !!destruction,
      createInitiative: !!(await perm(req, 'sustainability.initiatives', 'create')),
      createDestruction: !!(await perm(req, 'sustainability.destruction', 'create')),
      viewEntities: !!entities,
      createEntity: !!(await perm(req, 'sustainability.entities', 'create')),
      // «تسجيل جديد» (SR2, DECISIONS §43 Q6) offers only the types the caller may create.
      createPartnership: !!(await perm(req, 'sustainability.partnerships', 'create')),
      createGrant: !!(await perm(req, 'sustainability.grants', 'create')),
      createVolunteering: !!(await perm(req, 'sustainability.volunteering', 'create')),
      deleteEntity: !!(await perm(req, 'sustainability.entities', 'delete')),
      editLists: await wide(req, 'sustainability.lists', 'edit'),
      viewWeights: !!(await perm(req, 'sustainability.receipts', 'view')) || rel.includes('ops_staff'),
      viewImpact: !!(await perm(req, 'sustainability.impact', 'view')),
      viewDashboard: !!(await perm(req, 'sustainability.dashboard', 'view')),
      exportReports: !!(await perm(req, 'sustainability.reports', 'export')),
      viewCertificates: !!(await perm(req, 'sustainability.certificates', 'view')),
      viewRevenue: !!(await perm(req, 'sustainability.revenue', 'view')),
      viewPartnerships: !!(await perm(req, 'sustainability.partnerships', 'view')),
      approveAgreements: !!(await perm(req, 'sustainability.agreements', 'approve')),
      viewGrants: !!(await perm(req, 'sustainability.grants', 'view')),
      viewLeads: !!(await perm(req, 'sustainability.leads', 'view')),
      viewVolunteering: !!(await perm(req, 'sustainability.volunteering', 'view')),
      viewPlans: !!(await perm(req, 'sustainability.plans', 'view')),
      viewAnnualReport: !!(await perm(req, 'sustainability.reports', 'view')),
    },
  };
}

export async function sustainabilityHome(req: AuthedRequest) {
  const open = { $nin: ['cancelled', 'done'] as const };
  const [openInitiatives, atOps, rejected, openDestruction, entities, doneThisYear] = await Promise.all([
    SusInitiative.countDocuments({ deletedAt: null, state: open }),
    SusInitiative.countDocuments({ deletedAt: null, holder: 'ops', state: open }),
    SusInitiative.countDocuments({ deletedAt: null, state: 'ops_rejected' }),
    SusDestruction.countDocuments({ deletedAt: null, state: open }),
    SusEntity.countDocuments({ deletedAt: null }),
    SusInitiative.countDocuments({ deletedAt: null, state: 'done', closedAt: { $gte: new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1, -3)) } }),
  ]);
  const upcoming = await SusInitiative.find({ deletedAt: null, state: 'ops_scheduled', 'ops.scheduledAt': { $gte: new Date() } }).sort({ 'ops.scheduledAt': 1 }).limit(5).select('number nameAr ops.scheduledAt region').lean();
  return {
    titleAr: 'التنمية المستدامة والشراكات',
    options: SUS_LANDING_OPTIONS.map((o) => ({ ...o, available: AVAILABLE[o.key] })),
    counts: { openInitiatives, atOps, rejected, openDestruction, entities, doneThisYear },
    upcoming: upcoming.map((u) => ({ _id: String(u._id), number: u.number, nameAr: u.nameAr, scheduledAt: u.ops?.scheduledAt ?? null, region: u.region })),
    can: (await sustainabilityMeta(req)).can,
  };
}
