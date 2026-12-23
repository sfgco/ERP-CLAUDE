import type { ClientSession } from 'mongoose';
import {
  IT_CODING_DOCUMENT_TYPES,
  IT_CONTRACT_CODE_TYPE,
  defaultItContractClassification,
  type ItCodeItem,
} from '@eayni/shared';
import { ensureCodingRegistry, issueCode } from '../../core/coding';
import { CodingClassification } from '../../core/coding/model';
import type { Actor } from '../../core/http/context';
import { badRequest } from '../../core/http/errors';
import { getSetting } from '../../core/settings/service';
import { Department } from '../../core/org/model';
import { refuse } from './errors';

/**
 * NUM2 — IT's vendor contract in the coding policy [POL-ADM-001; IT §7.4; DECISIONS §47 «NUM2: التقنية»]. An IT
 * contract has no draft: the IT manager records it once it is agreed, so its recording is its final approval and its
 * official code `CTR-*` is issued then, inside the creation's (or the renewal's) transaction, by the coding core. IT
 * never makes a number; its record number `ITC-…` stays the internal reference (C2).
 */
const title = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 300) || 'عقد تقني';

/**
 * The policy's codes are seeded on every start (bootstrap); this makes sure they are there before the recording's
 * transaction reads them — a transaction does not see rows written after its first read, and the tests empty the
 * collections. One read when they are. Called only on the way to a transaction (create, renew), never on a read.
 */
async function readyCodingRegistry(): Promise<void> {
  await ensureCodingRegistry();
}

export interface ContractClassification {
  code: string;
  nameAr: string;
  nameEn: string;
  active: boolean;
}
/**
 * The classifications an IT contract may take: the registry's `CTR-*` (the policy's and any added), stopped ones
 * flagged. A plain read — the form's meta writes nothing.
 */
export async function contractClassifications(): Promise<ContractClassification[]> {
  const rows = await CodingClassification.find({ type: IT_CONTRACT_CODE_TYPE })
    .select('code nameAr nameEn active')
    .sort({ code: 1 })
    .lean();
  return rows.map((r) => ({ code: r.code, nameAr: r.nameAr, nameEn: r.nameEn, active: !!r.active }));
}

/** The default classification of a service of `it.contracts.services` (its code and its name are both read). */
async function defaultClassificationOf(serviceCode: string): Promise<string> {
  const services = ((await getSetting('it.contracts.services')) ?? []) as ItCodeItem[];
  const service = services.find((s) => s.code === serviceCode);
  return defaultItContractClassification(service ?? { code: serviceCode });
}

/**
 * The classification a contract takes: the author's (a known, active `CTR-*` of the registry), else the default by its
 * service. A stopped or unknown classification is refused on its field, before any write.
 */
export async function contractClassificationFor(input: {
  codeClassification?: string | null;
  serviceCode: string;
}): Promise<string> {
  const code = input.codeClassification || (await defaultClassificationOf(input.serviceCode));
  await readyCodingRegistry();
  const cls = (await contractClassifications()).find((c) => c.code === code);
  if (!cls)
    throw refuse([{ path: 'codeClassification', message: `تصنيف العقد ${code} غير موجود في «سجل الترميز»` }]);
  if (!cls.active)
    throw refuse([
      { path: 'codeClassification', message: `التصنيف ${code} (${cls.nameAr}) موقوف؛ اختر تصنيفاً آخر` },
    ]);
  return code;
}

/** The classifications' Arabic names for the pages. */
export async function classificationNames(
  codes: readonly (string | null | undefined)[],
): Promise<Map<string, string>> {
  const unique = [...new Set(codes.filter((c): c is string => !!c))];
  if (!unique.length) return new Map();
  const rows = await CodingClassification.find({ code: { $in: unique } })
    .select('code nameAr')
    .lean();
  return new Map(rows.map((r) => [r.code, r.nameAr]));
}

/**
 * The department responsible for IT's documents: «التقنية» (`it`). Read before the transaction so a missing department
 * refuses the recording with its reason instead of failing inside the core.
 */
export async function itDepartmentId(session?: ClientSession | null): Promise<string> {
  const d = await Department.findOne({ code: 'it', deletedAt: null })
    .select('_id')
    .session(session ?? null)
    .lean();
  if (!d) throw badRequest('قسم «التقنية» غير موجود في الهيكل التنظيمي؛ لا يصدر رمز العقد');
  return String(d._id);
}

/**
 * The contract's official code at its recording, in the caller's transaction. Returns the code — the same one again
 * if the contract already has it (the core issues nothing on a second call, C4).
 */
export async function issueContractCode(
  doc: { id: string; classification: string; titleAr: string; partyName: string; departmentId: string },
  actor: Actor,
  session?: ClientSession | null,
): Promise<string> {
  const r = await issueCode(
    {
      classification: doc.classification,
      documentType: IT_CODING_DOCUMENT_TYPES.contract,
      documentId: doc.id,
      title: title(doc.partyName ? `${doc.titleAr} — ${doc.partyName}` : doc.titleAr),
      departmentId: doc.departmentId,
      link: `/it/contracts/${doc.id}`,
    },
    actor,
    session,
  );
  return r.code;
}
