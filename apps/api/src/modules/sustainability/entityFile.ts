import {
  SUS_AGREEMENT_STATE_AR,
  SUS_PARTNERSHIP_STATE_AR,
  type SusAgreementState,
  type SusPartnershipState,
} from '@eayni/shared';
import { notFound } from '../../core/http/errors';
import type { AuthedRequest } from '../../core/http/context';
import { aggregateReceipts } from '../ops/weights/receipts';
import { OID, perm } from './access';
import { SusAgreement, SusCertificate, SusEntity, SusPartnership } from './model';
import { listGrants } from './grants.service';
import { listRequests } from './requests.service';
import { materialNames } from './service';

/**
 * «صفحة الجهة» gathers everything about the entity [SUS §2.2, §6, §9; DECISIONS §43 Q6 (c)]: its initiatives and
 * free-destruction requests, its partnerships with their agreements, the grants it funds, the weight received from it by
 * material (the one weights store) and its certificates. Each list is read from its own records, under the caller's
 * own right on that record — a list he may not read comes back null — and each line opens its record. Nothing is
 * copied: the records stay separate, with their states and their routes.
 */
const LIMIT = 100;
async function orNull<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    if ((e as { status?: number }).status === 403) return null;
    throw e;
  }
}

export async function entityRecords(req: AuthedRequest, id: string) {
  const e = OID.test(id) ? await SusEntity.findOne({ _id: id, deletedAt: null }).select('_id').lean() : null;
  if (!e) throw notFound();
  const [canPartnerships, canAgreements, canGrants, canCertificates] = await Promise.all([
    perm(req, 'sustainability.partnerships', 'view'),
    perm(req, 'sustainability.agreements', 'view'),
    perm(req, 'sustainability.grants', 'view'),
    perm(req, 'sustainability.certificates', 'view'),
  ]);
  const q = { view: 'sustainability' as const, entityId: id };
  const [initiatives, destruction, partnerships, grants, certificates, weights, names] = await Promise.all([
    orNull(() => listRequests(req, 'initiative', q)),
    orNull(() => listRequests(req, 'destruction', q)),
    canPartnerships
      ? SusPartnership.find({ entityId: e._id, deletedAt: null }).sort({ createdAt: -1 }).limit(LIMIT).lean()
      : null,
    canGrants ? orNull(() => listGrants(req, { funderEntityId: id })) : null,
    canCertificates
      ? SusCertificate.find({ entityId: e._id }).sort({ issuedAt: -1 }).limit(LIMIT).lean()
      : null,
    aggregateReceipts<{ _id: string; kg: number }>([
      { $match: { entityId: e._id, supersededById: null } },
      { $unwind: '$lines' },
      { $group: { _id: '$lines.materialCode', kg: { $sum: '$lines.weightKg' } } },
      { $sort: { kg: -1 } },
    ]),
    materialNames(),
  ]);
  const agreements =
    partnerships && canAgreements && partnerships.length
      ? await SusAgreement.find({ partnershipId: { $in: partnerships.map((p) => p._id) }, deletedAt: null })
          .sort({ number: 1, version: -1 })
          .lean()
      : [];
  return {
    initiatives:
      initiatives?.items.slice(0, LIMIT).map((r) => ({
        _id: r._id,
        number: r.number,
        nameAr: (r as { nameAr?: string }).nameAr ?? '',
        state: r.state,
        stateAr: r.stateAr,
        receivedKg: r.receivedKg,
      })) ?? null,
    destruction:
      destruction?.items.slice(0, LIMIT).map((r) => ({
        _id: r._id,
        number: r.number,
        state: r.state,
        stateAr: r.stateAr,
        receivedKg: r.receivedKg,
      })) ?? null,
    partnerships:
      partnerships?.map((p) => ({
        _id: String(p._id),
        number: p.number,
        titleAr: p.titleAr,
        state: p.state,
        stateAr: SUS_PARTNERSHIP_STATE_AR[p.state as SusPartnershipState] ?? p.state,
        // The newest version of each document (an approved one is read-only; a change is a new version).
        agreements: canAgreements
          ? agreements
              .filter((a) => String(a.partnershipId) === String(p._id))
              .filter((a, i, all) => all.findIndex((x) => x.number === a.number) === i)
              .map((a) => ({
                _id: String(a._id),
                number: a.number,
                version: a.version ?? 1,
                kind: a.kind,
                title: a.title,
                state: a.state,
                stateAr: SUS_AGREEMENT_STATE_AR[a.state as SusAgreementState] ?? a.state,
              }))
          : null,
      })) ?? null,
    grants:
      grants?.items.map((g) => ({
        _id: g._id,
        number: g.number,
        programName: g.programName,
        state: g.state,
        stateAr: g.stateAr,
        awardedHalalas: g.awardedHalalas,
      })) ?? null,
    certificates:
      certificates?.map((c) => ({
        _id: String(c._id),
        number: c.number,
        initiativeId: String(c.initiativeId),
        initiativeNumber: c.initiativeNumber ?? '',
        weightKg: c.weightKg,
        issuedAt: c.issuedAt,
        attachmentId: String(c.attachmentId),
      })) ?? null,
    weightsByMaterial: weights.map((w) => ({
      materialCode: w._id,
      materialName: names.get(w._id) ?? w._id,
      kg: w.kg,
    })),
  };
}
