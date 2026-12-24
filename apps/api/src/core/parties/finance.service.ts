import { PARTY_BANK_CHANGE_STATE_AR, normalizeArabic, type PartyBankChangeInput, type PartyCreateInput, type PartyUpdateInput } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../http/context';
import { badRequest, conflict, forbidden, notFound } from '../http/errors';
import { recordAudit } from '../audit/service';
import { decrypt, encrypt } from '../auth/crypto';
import { User } from '../auth/model';
import { claimAttachments } from '../files/service';
import { notify } from '../notifications/service';
import { can } from '../rbac/authorize';
import { withTransaction } from '../../db';
import { Party, PartyBankChange, type PartyDoc } from './model';
import { findPartiesByName } from './service';
import type { Types } from 'mongoose';

/**
 * The write side of the party master [FIN §8; DECISIONS §29 Q9]. «منع تكرار إنشاء المورد أو العميل»: official numbers
 * are unique, a same-name party is a warning to answer. Tax and bank data are edited by the Finance roles only (the
 * `parties:edit` grant); bank data is never returned to anyone else, and a bank change takes two Finance users.
 */
type P = PartyDoc & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date };
const OID = /^[0-9a-f]{24}$/i;
export const PARTY_BANK_OWNER = 'party_bank_change';
const NUMBER_FIELDS = ['crNumber', 'unifiedNumber', 'vatNumber'] as const;
const NUMBER_AR = { crNumber: 'السجل التجاري', unifiedNumber: 'الرقم الموحد', vatNumber: 'الرقم الضريبي' } as const;

export const mayEditParties = (req: AuthedRequest) => can(req.auth.user, 'parties', 'edit');

/** What a caller sees of a party: the bank block (masked) only for those who edit parties — the Finance roles. */
export function partyView(p: P, finance: boolean) {
  return {
    _id: String(p._id),
    legalNameAr: p.legalNameAr,
    legalNameEn: p.legalNameEn ?? '',
    roles: p.roles,
    crNumber: p.crNumber ?? null,
    unifiedNumber: p.unifiedNumber ?? null,
    vatNumber: p.vatNumber ?? null,
    nationalAddress: p.nationalAddress ?? '',
    email: p.email ?? null,
    phone: p.phone ?? null,
    status: p.status,
    notes: finance ? (p.notes ?? '') : undefined,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    ...(finance ? { bank: p.bank?.ibanLast4 ? { bankName: p.bank.bankName ?? '', accountName: p.bank.accountName ?? '', ibanMasked: `SA••••••••••••••••••${p.bank.ibanLast4}`, approvedAt: p.bank.approvedAt ?? null } : null } : {}),
  };
}

async function assertNumbersFree(input: Partial<Record<(typeof NUMBER_FIELDS)[number], string | null | undefined>>, exceptId?: unknown) {
  for (const f of NUMBER_FIELDS) {
    const v = input[f];
    if (!v) continue;
    const other = await Party.findOne({ [f]: v, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }).select('legalNameAr deletedAt').lean();
    if (other) throw conflict(`${NUMBER_AR[f]} مسجل للجهة «${other.legalNameAr}»`, { kind: 'duplicate_number', field: f, partyId: String(other._id), details: [{ path: f, message: 'مسجل لجهة أخرى' }] });
  }
}
const duplicateKey = (err: unknown) => (err as { code?: number }).code === 11000;

export async function createParty(req: AuthedRequest, input: PartyCreateInput) {
  await assertNumbersFree(input);
  if (!input.confirmSameName) {
    const sameName = await findPartiesByName(input.legalNameAr);
    if (sameName.length) throw conflict('توجد جهة بالاسم نفسه؛ راجعها أو أكّد أنها جهة أخرى', { kind: 'same_name', matches: sameName.map((m) => ({ _id: String(m._id), legalNameAr: m.legalNameAr, crNumber: m.crNumber ?? null })) });
  }
  const { confirmSameName: _c, ...fields } = input;
  const doc: Record<string, unknown> = { ...fields, normalizedName: normalizeArabic(input.legalNameAr) };
  // The unique indexes are partial on strings: an empty number is absent, never null.
  for (const f of [...NUMBER_FIELDS, 'email', 'phone'] as const) if (!doc[f]) delete doc[f];
  try {
    const made = await withTransaction(async (session) => {
      const [p] = await Party.create([doc], { session });
      await recordAudit(actorFrom(req), { action: 'create', resource: 'parties', resourceId: String(p._id), after: doc }, session);
      return p;
    });
    return partyView(made.toObject() as P, true);
  } catch (err) {
    if (duplicateKey(err)) throw conflict('رقم السجل أو الرقم الموحد أو الرقم الضريبي مسجل لجهة أخرى', { kind: 'duplicate_number' });
    throw err;
  }
}

export async function updateParty(req: AuthedRequest, id: string, input: PartyUpdateInput) {
  if (!OID.test(id)) throw notFound();
  const before = (await Party.findOne({ _id: id, deletedAt: null }).lean()) as P | null;
  if (!before) throw notFound();
  await assertNumbersFree(input, before._id);
  // A role another department gave the party (its customer file, its partnership) is not Finance's to remove.
  if (input.roles) {
    const lost = before.roles.filter((r) => r !== 'supplier' && !input.roles!.includes(r as never));
    if (lost.length) throw badRequest('لا تُزال صفة «عميل» أو «شريك» من هنا؛ هي من ملف القسم المعني', [{ path: 'roles', message: 'الصفة مرتبطة بسجل قسم آخر' }]);
  }
  const set: Record<string, unknown> = {};
  const unset: Record<string, ''> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined) continue;
    if (v === null || v === '') {
      if (k === 'legalNameAr') continue;
      unset[k] = '';
    } else set[k] = v;
  }
  if (input.legalNameAr) set.normalizedName = normalizeArabic(input.legalNameAr);
  if (!Object.keys(set).length && !Object.keys(unset).length) return partyView(before, true);
  try {
    await withTransaction(async (session) => {
      await Party.updateOne({ _id: id }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { session });
      await recordAudit(actorFrom(req), { action: 'update', resource: 'parties', resourceId: id, before: Object.fromEntries(Object.keys({ ...set, ...unset }).map((k) => [k, (before as unknown as Record<string, unknown>)[k]])), after: { ...set, ...Object.fromEntries(Object.keys(unset).map((k) => [k, null])) } }, session);
    });
  } catch (err) {
    if (duplicateKey(err)) throw conflict('رقم السجل أو الرقم الموحد أو الرقم الضريبي مسجل لجهة أخرى', { kind: 'duplicate_number' });
    throw err;
  }
  return getParty(req, id);
}

/** «حالة الجهة: نشطة أو غير نشطة» [FIN §8] — the Finance manager's step (`parties:approve`). */
export async function setPartyStatus(req: AuthedRequest, id: string, status: 'active' | 'inactive', reason?: string) {
  if (!OID.test(id)) throw notFound();
  const before = await Party.findOne({ _id: id, deletedAt: null }).select('status').lean();
  if (!before) throw notFound();
  if (status === 'inactive' && !reason?.trim()) throw badRequest('سبب إيقاف الجهة مطلوب', [{ path: 'reason', message: 'السبب مطلوب' }]);
  if (before.status !== status)
    await withTransaction(async (session) => {
      await Party.updateOne({ _id: id }, { $set: { status } }, { session });
      await recordAudit(actorFrom(req), { action: 'update', resource: 'parties', resourceId: id, before: { status: before.status }, after: { status, reason: reason ?? null } }, session);
    });
  return getParty(req, id);
}

export async function getParty(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound();
  const p = (await Party.findOne({ _id: id, deletedAt: null }).lean()) as P | null;
  if (!p) throw notFound();
  const finance = await mayEditParties(req);
  return { ...partyView(p, finance), canEdit: finance, canApprove: await can(req.auth.user, 'parties', 'approve') };
}

// ---- Bank data -----------------------------------------------------------------------------------------
const mask = (last4: string) => `SA••••••••••••••••••${last4}`;
async function names(ids: unknown[]) {
  const rows = await User.find({ _id: { $in: ids.filter(Boolean) } }).select('displayNameAr').lean();
  return new Map(rows.map((u) => [String(u._id), u.displayNameAr]));
}
async function financeUserIds(exceptId: string): Promise<string[]> {
  const rows = await User.find({ status: 'active', deletedAt: null, 'roles.role': { $in: ['finance_staff', 'finance_manager'] } }).select('_id').lean();
  return rows.map((u) => String(u._id)).filter((u) => u !== exceptId);
}

export async function listBankChanges(req: AuthedRequest, partyId: string) {
  if (!OID.test(partyId)) throw notFound();
  const rows = await PartyBankChange.find({ partyId }).sort({ proposedAt: -1 }).lean();
  const who = await names(rows.flatMap((c) => [c.proposedByUserId, c.decidedByUserId]));
  const me = String(req.auth.user._id);
  const approver = await can(req.auth.user, 'parties', 'approve');
  await recordAudit(actorFrom(req), { action: 'view', resource: 'parties.bank', resourceId: partyId, sensitive: true });
  return {
    items: await Promise.all(
      rows.map(async (c) => {
        const proposerApproves = c.state === 'pending' ? await userMayApprove(String(c.proposedByUserId)) : false;
        return {
          _id: String(c._id),
          bankName: c.bankName,
          accountName: c.accountName,
          ibanMasked: mask(c.ibanLast4),
          proofAttachmentId: String(c.proofAttachmentId),
          note: c.note ?? '',
          state: c.state,
          stateAr: PARTY_BANK_CHANGE_STATE_AR[c.state as keyof typeof PARTY_BANK_CHANGE_STATE_AR],
          proposedByName: who.get(String(c.proposedByUserId)) ?? '',
          proposedAt: c.proposedAt,
          decidedByName: c.decidedByUserId ? (who.get(String(c.decidedByUserId)) ?? '') : '',
          decidedAt: c.decidedAt ?? null,
          decisionReason: c.decisionReason ?? '',
          // Two Finance users, one of them the Finance manager: the proposer never decides their own proposal.
          canDecide: c.state === 'pending' && String(c.proposedByUserId) !== me && (approver || proposerApproves),
        };
      }),
    ),
  };
}
async function userMayApprove(userId: string): Promise<boolean> {
  const u = await User.findById(userId);
  return !!u && can(u as never, 'parties', 'approve');
}

export async function proposeBankChange(req: AuthedRequest, partyId: string, input: PartyBankChangeInput) {
  if (!OID.test(partyId)) throw notFound();
  const party = await Party.findOne({ _id: partyId, deletedAt: null }).select('legalNameAr').lean();
  if (!party) throw notFound();
  if (await PartyBankChange.exists({ partyId, state: 'pending' })) throw conflict('يوجد تغيير بنكي بانتظار الاعتماد لهذه الجهة');
  try {
    const id = await withTransaction(async (session) => {
      const [made] = await PartyBankChange.create(
        [{ partyId, bankName: input.bankName, accountName: input.accountName, ibanEnc: encrypt(input.iban), ibanLast4: input.iban.slice(-4), proofAttachmentId: input.proofAttachmentId, note: input.note, state: 'pending', proposedByUserId: req.auth.user._id, proposedAt: new Date() }],
        { session },
      );
      await claimAttachments([input.proofAttachmentId], PARTY_BANK_OWNER, String(made._id), req.auth.user._id, session);
      // The audit row never carries the IBAN — only that it changed and its last four digits.
      await recordAudit(actorFrom(req), { action: 'create', resource: 'parties.bank', resourceId: String(made._id), after: { partyId, bankName: input.bankName, accountName: input.accountName, ibanLast4: input.iban.slice(-4) }, sensitive: true }, session);
      return String(made._id);
    });
    await notify({ userIds: await financeUserIds(String(req.auth.user._id)), type: 'finance.party.bank_change', bodyAr: `${party.legalNameAr} — اقترحه ${req.auth.user.displayNameAr}`, link: `/finance/parties/${partyId}`, data: { partyId, changeId: id } });
  } catch (err) {
    if (duplicateKey(err)) throw conflict('يوجد تغيير بنكي بانتظار الاعتماد لهذه الجهة');
    throw err;
  }
  return listBankChanges(req, partyId);
}

export async function decideBankChange(req: AuthedRequest, partyId: string, changeId: string, decision: 'approve' | 'reject', reason?: string) {
  if (!OID.test(partyId) || !OID.test(changeId)) throw notFound();
  const c = await PartyBankChange.findOne({ _id: changeId, partyId }).lean();
  if (!c) throw notFound();
  if (c.state !== 'pending') throw badRequest('سبق البت في هذا التغيير');
  const me = String(req.auth.user._id);
  // Segregation rule 5 [FIN §12]: proposed by one Finance user, decided by another — whatever the grants say.
  if (String(c.proposedByUserId) === me) throw forbidden('لا يعتمد مقترِح التغيير اقتراحه؛ يعتمده مستخدم مالي آخر');
  if (!(await can(req.auth.user, 'parties', 'approve')) && !(await userMayApprove(String(c.proposedByUserId)))) throw forbidden('يعتمد التغييرَ البنكي مديرُ المالية');
  if (decision === 'reject' && !reason?.trim()) throw badRequest('سبب الرفض مطلوب', [{ path: 'reason', message: 'السبب مطلوب' }]);
  const now = new Date();
  await withTransaction(async (session) => {
    const res = await PartyBankChange.updateOne({ _id: changeId, state: 'pending' }, { $set: { state: decision === 'approve' ? 'approved' : 'rejected', decidedByUserId: req.auth.user._id, decidedAt: now, decisionReason: reason } }, { session });
    if (!res.modifiedCount) throw conflict('سبق البت في هذا التغيير');
    if (decision === 'approve')
      await Party.updateOne({ _id: partyId }, { $set: { bank: { bankName: c.bankName, accountName: c.accountName, ibanEnc: c.ibanEnc, ibanLast4: c.ibanLast4, changeId: c._id, approvedAt: now } } }, { session });
    await recordAudit(actorFrom(req), { action: 'approve', resource: 'parties.bank', resourceId: changeId, before: { state: 'pending' }, after: { state: decision === 'approve' ? 'approved' : 'rejected', reason: reason ?? null, ibanLast4: c.ibanLast4 }, sensitive: true }, session);
  });
  await notify({ userIds: [String(c.proposedByUserId)], type: 'finance.party.bank_change', titleAr: decision === 'approve' ? 'اعتُمد التغيير البنكي' : 'رُفض التغيير البنكي', bodyAr: reason ?? '', link: `/finance/parties/${partyId}`, data: { partyId, changeId } });
  return listBankChanges(req, partyId);
}

/** The full IBAN, for the one moment a payment is prepared: Finance only, and every look is audited. */
export async function revealPartyIban(req: AuthedRequest, partyId: string) {
  if (!OID.test(partyId)) throw notFound();
  const p = await Party.findOne({ _id: partyId, deletedAt: null }).select('bank').lean();
  if (!p) throw notFound();
  if (!p.bank?.ibanEnc) throw notFound('لا توجد بيانات بنكية معتمدة لهذه الجهة');
  await recordAudit(actorFrom(req), { action: 'view', resource: 'parties.bank', resourceId: partyId, sensitive: true, meta: { reveal: 'iban' } });
  return { bankName: p.bank.bankName ?? '', accountName: p.bank.accountName ?? '', iban: decrypt(p.bank.ibanEnc) };
}

/** Access to the proof file of a bank change: the Finance roles only. */
export const canAccessBankChange = (req: AuthedRequest) => mayEditParties(req);
