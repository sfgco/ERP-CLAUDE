import type { ClientSession } from 'mongoose';
import {
  CODE_STATE_AR,
  SUS_AGREEMENT_CODE_TYPE,
  SUS_AGREEMENT_KIND_AR,
  SUS_CERTIFICATE_CLASSIFICATION,
  SUS_CODING_DOCUMENT_TYPES,
  defaultAgreementClassification,
  type CodeState,
  type SusAgreementKind,
} from '@eayni/shared';
import { cancelCode, ensureCodingRegistry, issueAmendedCode, issueCode, liveCodeOf } from '../../core/coding';
import { CodingClassification, DocumentCode } from '../../core/coding/model';
import type { Actor } from '../../core/http/context';
import { badRequest } from '../../core/http/errors';

/**
 * NUM2 — Sustainability's documents in the coding policy [POL-ADM-001; DECISIONS §47 «NUM2: التنمية المستدامة
 * والشراكات»]: an agreement (`CTR-*`) or an MoU (`MOU-*`) at the executive's approval, the entity's certificate
 * (`CRT-CMP`) at its issue, and the issued monthly and annual reports (`RPT-MON`, `RPT-ANN` — `issuedReports.ts`). The
 * code comes from the coding core inside the approval's transaction; Sustainability never makes a number.
 */
const titleOf = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 300) || 'مستند التنمية المستدامة';
type AgreementType = typeof SUS_CODING_DOCUMENT_TYPES.agreement;

/**
 * The policy's codes are seeded on every start; this makes sure they are there before an approval's transaction reads
 * them (the tests empty the collections between cases). One read when they are.
 */
export async function readyCodingRegistry(): Promise<void> {
  await ensureCodingRegistry();
}

export interface ClassificationOption {
  code: string;
  nameAr: string;
  nameEn: string;
  active: boolean;
}
/** The classifications an author may choose, per kind: the registry's `CTR-*` and `MOU-*` (the policy's and any added). */
export async function agreementClassifications(): Promise<Record<SusAgreementKind, ClassificationOption[]>> {
  await readyCodingRegistry();
  const rows = await CodingClassification.find({ type: { $in: Object.values(SUS_AGREEMENT_CODE_TYPE) } })
    .select('code type nameAr nameEn active')
    .sort({ code: 1 })
    .lean();
  const of = (type: string) =>
    rows
      .filter((r) => r.type === type)
      .map((r) => ({ code: r.code, nameAr: r.nameAr, nameEn: r.nameEn, active: r.active }));
  return { agreement: of(SUS_AGREEMENT_CODE_TYPE.agreement), mou: of(SUS_AGREEMENT_CODE_TYPE.mou) };
}

/**
 * The classification a document takes: the author's (an active classification of its kind's type in the registry), else
 * the default by kind — the title, then the partnership's kind.
 */
export async function agreementClassificationFor(input: {
  kind: SusAgreementKind;
  codeClassification?: string | null;
  title?: string | null;
  partnershipKind?: string | null;
}): Promise<string> {
  const code =
    input.codeClassification ||
    defaultAgreementClassification(input.kind, input.title, input.partnershipKind);
  const type = SUS_AGREEMENT_CODE_TYPE[input.kind];
  if (!code.startsWith(`${type}-`))
    throw badRequest(`تصنيف ${SUS_AGREEMENT_KIND_AR[input.kind]} من تصنيفات ${type} في «سجل الترميز»`, [
      { path: 'codeClassification', message: `اختر تصنيفاً من ${type}` },
    ]);
  const cls = (await agreementClassifications())[input.kind].find((c) => c.code === code);
  if (!cls)
    throw badRequest(`التصنيف ${code} غير موجود في «سجل الترميز»`, [
      { path: 'codeClassification', message: 'تصنيف غير معروف' },
    ]);
  if (!cls.active)
    throw badRequest(`التصنيف ${code} (${cls.nameAr}) موقوف؛ اختر تصنيفاً آخر`, [
      { path: 'codeClassification', message: 'تصنيف موقوف' },
    ]);
  return code;
}

/** The classifications' Arabic names for the pages. */
export async function classificationNames(codes: readonly (string | null | undefined)[]) {
  const wanted = [...new Set(codes.filter((c): c is string => !!c))];
  if (!wanted.length) return new Map<string, string>();
  const rows = await CodingClassification.find({ code: { $in: wanted } })
    .select('code nameAr')
    .lean();
  return new Map(rows.map((r) => [r.code, r.nameAr]));
}

/** Each document's last number in the register, with its state (approved, cancelled, superseded). */
export async function codeStatesOf(documentType: string, ids: readonly unknown[]) {
  const out = new Map<
    string,
    { code: string; state: CodeState; stateAr: string; amendedBy: string | null }
  >();
  if (!ids.length) return out;
  const rows = await DocumentCode.find({ documentType, documentId: { $in: ids.map(String) } })
    .select('code documentId state amendedBy issuedAt')
    .sort({ issuedAt: 1 })
    .lean();
  for (const r of rows) {
    const state = r.state as CodeState;
    out.set(String(r.documentId), {
      code: r.code,
      state,
      stateAr: CODE_STATE_AR[state],
      amendedBy: r.amendedBy ?? null,
    });
  }
  return out;
}

/**
 * An agreement's or an MoU's code at the executive's approval [POL-ADM-001 «متى يصدر»]. A new version of a document
 * that has its code is «إصدار معدّل» of it (control 6): a new number in the original's classification, linked to it, and
 * the original becomes «مستبدل بإصدار معدّل». Otherwise a new number in the document's classification.
 */
export async function issueAgreementCode(
  doc: {
    id: string;
    kind: SusAgreementKind;
    title: string;
    version: number;
    classification: string;
    supersedesId?: unknown;
    partnershipId: string;
    departmentId: string;
  },
  actor: Actor,
  session?: ClientSession | null,
): Promise<{ code: string; classification: string }> {
  const documentType: AgreementType = SUS_CODING_DOCUMENT_TYPES.agreement;
  const link = `/sustainability/partnerships/${doc.partnershipId}`;
  const title = titleOf(`${SUS_AGREEMENT_KIND_AR[doc.kind]}: ${doc.title}`);
  const previous = doc.supersedesId
    ? await liveCodeOf(documentType, String(doc.supersedesId), session)
    : null;
  if (previous) {
    const r = await issueAmendedCode(
      { code: previous.code, documentType, documentId: String(doc.supersedesId) },
      {
        reason: `إصدار جديد من الوثيقة (الإصدار ${doc.version})`,
        documentId: doc.id,
        title,
        departmentId: doc.departmentId,
        link,
      },
      actor,
      session,
    );
    return { code: r.code, classification: r.classification };
  }
  const r = await issueCode(
    {
      classification: doc.classification,
      documentType,
      documentId: doc.id,
      title,
      departmentId: doc.departmentId,
      link,
    },
    actor,
    session,
  );
  return { code: r.code, classification: r.classification };
}

/** The entity's certificate's code at its issue; the link is its initiative's page. */
export async function issueCertificateCode(
  doc: { id: string; initiativeId: string; title: string; departmentId: string },
  actor: Actor,
  session?: ClientSession | null,
): Promise<string> {
  const r = await issueCode(
    {
      classification: SUS_CERTIFICATE_CLASSIFICATION,
      documentType: SUS_CODING_DOCUMENT_TYPES.certificate,
      documentId: doc.id,
      title: titleOf(doc.title),
      departmentId: doc.departmentId,
      link: `/sustainability/initiatives/${doc.initiativeId}`,
    },
    actor,
    session,
  );
  return r.code;
}

/**
 * Control 5: an approved document Sustainability ends (an agreement terminated) keeps its code, «ملغي» with the reason.
 * Nothing when the document has no live code (approved before the policy, or its code moved to a newer version).
 */
export async function cancelDocumentCode(
  documentType: string,
  documentId: string,
  reason: string,
  actor: Actor,
  session?: ClientSession | null,
): Promise<string | null> {
  const live = await liveCodeOf(documentType, documentId, session);
  if (!live) return null;
  await cancelCode({ code: live.code, documentType, documentId }, reason, actor, session);
  return live.code;
}
