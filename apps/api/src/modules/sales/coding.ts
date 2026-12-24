import type { ClientSession } from 'mongoose';
import {
  SALES_CERTIFICATE_CLASSIFICATION,
  SALES_CODING_DOCUMENT_TYPES,
  SALES_CONTRACT_CODE_TYPE,
  SALES_QUOTE_CLASSIFICATION,
  defaultContractClassification,
  type SalesServiceType,
} from '@eayni/shared';
import { cancelCode, issueAmendedCode, issueCode, liveCodeOf } from '../../core/coding';
import { CodingClassification, DocumentCode } from '../../core/coding/model';
import { viewsOf } from '../../core/coding/service';
import type { Actor } from '../../core/http/context';
import { badRequest } from '../../core/http/errors';
import { SalesRequest } from './requests.model';

/**
 * NUM2 — Sales' documents in the coding policy [POL-ADM-001; DECISIONS §47 «NUM2: المبيعات»]: the contract
 * (`CTR-*`, chosen or by default), the quote (`QTN-GEN`) and the cooperation certificate (`CRT-CMP`) take their official
 * code from the coding core at their final approval, inside the approval's transaction. Sales never makes a number.
 */
const title = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 300) || 'مستند المبيعات';

/** The contract classifications a Sales user may choose: the registry's `CTR-*` (the policy's and any added), stopped ones flagged. */
export async function contractClassifications() {
  const rows = await CodingClassification.find({ type: SALES_CONTRACT_CODE_TYPE })
    .select('code nameAr nameEn active')
    .sort({ code: 1 })
    .lean();
  return rows.map((r) => ({ code: r.code, nameAr: r.nameAr, nameEn: r.nameEn, active: r.active }));
}

/** The classification a contract takes: the author's (an active `CTR-*` of the registry), else the default. */
export async function contractClassificationFor(input: {
  codeClassification?: string;
  requestId?: string | null;
  contractType?: string | null;
}): Promise<string> {
  let code = input.codeClassification;
  if (!code) {
    const request = input.requestId
      ? await SalesRequest.findById(input.requestId).select('type').lean()
      : null;
    code = defaultContractClassification(
      (request?.type as SalesServiceType | undefined) ?? null,
      input.contractType,
    );
  }
  const cls = (await contractClassifications()).find((c) => c.code === code);
  if (!cls)
    throw badRequest(`تصنيف العقد ${code} غير موجود في «سجل الترميز»`, [
      { path: 'codeClassification', message: 'تصنيف غير معروف' },
    ]);
  if (!cls.active)
    throw badRequest(`التصنيف ${code} (${cls.nameAr}) موقوف؛ اختر تصنيفاً آخر`, [
      { path: 'codeClassification', message: 'تصنيف موقوف' },
    ]);
  return code;
}

/** The classification's Arabic name for the pages, or ''. */
export async function classificationNameAr(code?: string | null): Promise<string> {
  if (!code) return '';
  return (await CodingClassification.findOne({ code }).select('nameAr').lean())?.nameAr ?? '';
}

interface Doc {
  id: string;
  departmentId: unknown;
  title: string;
}

/** A contract's code when it becomes «ساري». Returns the code (the same one again if it already has it). */
export async function issueContractCode(
  doc: Doc & { classification: string },
  actor: Actor,
  session?: ClientSession | null,
): Promise<string> {
  const r = await issueCode(
    {
      classification: doc.classification,
      documentType: SALES_CODING_DOCUMENT_TYPES.contract,
      documentId: doc.id,
      title: title(doc.title),
      departmentId: String(doc.departmentId),
      link: `/sales/contracts/${doc.id}`,
    },
    actor,
    session,
  );
  return r.code;
}

/**
 * A quote's code at its approval. A new version of a quote that has its code is «إصدار معدّل» of it (control 6): a new
 * number linked to the original, which becomes «مستبدل بإصدار معدّل». Otherwise a new `QTN-GEN` number.
 */
export async function issueQuoteCode(
  doc: Doc & { previousQuoteId?: unknown; version?: number | null },
  actor: Actor,
  session?: ClientSession | null,
): Promise<string> {
  const link = `/sales/quotes/${doc.id}`;
  const previous = doc.previousQuoteId
    ? await liveCodeOf(SALES_CODING_DOCUMENT_TYPES.quote, String(doc.previousQuoteId), session)
    : null;
  if (previous) {
    const r = await issueAmendedCode(
      {
        code: previous.code,
        documentType: SALES_CODING_DOCUMENT_TYPES.quote,
        documentId: String(doc.previousQuoteId),
      },
      {
        reason: `نسخة جديدة من عرض السعر (النسخة ${doc.version ?? 2})`,
        documentId: doc.id,
        title: title(doc.title),
        departmentId: String(doc.departmentId),
        link,
      },
      actor,
      session,
    );
    return r.code;
  }
  const r = await issueCode(
    {
      classification: SALES_QUOTE_CLASSIFICATION,
      documentType: SALES_CODING_DOCUMENT_TYPES.quote,
      documentId: doc.id,
      title: title(doc.title),
      departmentId: String(doc.departmentId),
      link,
    },
    actor,
    session,
  );
  return r.code;
}

/** A cooperation certificate's code at its issue; the link is its contract's page. */
export async function issueCertificateCode(
  doc: Doc & { contractId: string },
  actor: Actor,
  session?: ClientSession | null,
): Promise<string> {
  const r = await issueCode(
    {
      classification: SALES_CERTIFICATE_CLASSIFICATION,
      documentType: SALES_CODING_DOCUMENT_TYPES.certificate,
      documentId: doc.id,
      title: title(doc.title),
      departmentId: String(doc.departmentId),
      link: `/sales/contracts/${doc.contractId}`,
    },
    actor,
    session,
  );
  return r.code;
}

/**
 * Control 5: a document with a live code that Sales cancels (a contract ended early, a quote cancelled) keeps its code,
 * «ملغي» with the reason. Nothing when the document has no live code (a draft, or a quote whose code moved to its new
 * version).
 */
export async function cancelDocumentCode(
  documentType: (typeof SALES_CODING_DOCUMENT_TYPES)[keyof typeof SALES_CODING_DOCUMENT_TYPES],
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

/** What «مستندات العميل» lists, by the Sales document the code belongs to. */
export const CUSTOMER_CODE_KINDS = ['quote', 'contract', 'certificate'] as const;
export type CustomerCodeKind = (typeof CUSTOMER_CODE_KINDS)[number];
/** At most this many codes in the file, the newest first (a customer of many years keeps them all in «سجل الترميز»). */
export const CUSTOMER_CODES_LIMIT = 200;

/**
 * «مستندات العميل» [DECISIONS §52 ح; POL-ADM-001 controls 5–7]: every official code the customer's documents had —
 * the live one, a cancelled one with its reason, one superseded by «إصدار معدّل» with the code that replaced it — read
 * from «سجل الترميز» and never copied. The caller passes only the documents he may see on their own lists (the quotes
 * under his quote scope, the contracts and their certificates under his contract scope), so every row opens its page.
 * Null when he may see neither list.
 */
export async function customerDocumentCodes(docs: {
  quotes: { id: string; number: string }[] | null;
  contracts: { id: string; number: string }[] | null;
  certificates: { id: string; number: string; contractId: string }[] | null;
}) {
  if (docs.quotes === null && docs.contracts === null) return null;
  const T = SALES_CODING_DOCUMENT_TYPES;
  const byType: Record<
    string,
    { kind: CustomerCodeKind; rows: Map<string, { number: string; link: string }> }
  > = {
    [T.quote]: {
      kind: 'quote',
      rows: new Map(
        (docs.quotes ?? []).map((q) => [q.id, { number: q.number, link: `/sales/quotes/${q.id}` }]),
      ),
    },
    [T.contract]: {
      kind: 'contract',
      rows: new Map(
        (docs.contracts ?? []).map((c) => [c.id, { number: c.number, link: `/sales/contracts/${c.id}` }]),
      ),
    },
    [T.certificate]: {
      kind: 'certificate',
      rows: new Map(
        (docs.certificates ?? []).map((c) => [
          c.id,
          { number: c.number, link: `/sales/contracts/${c.contractId}` },
        ]),
      ),
    },
  };
  const or = Object.entries(byType)
    .filter(([, v]) => v.rows.size)
    .map(([documentType, v]) => ({ documentType, documentId: { $in: [...v.rows.keys()] } }));
  if (!or.length) return [];
  const rows = await DocumentCode.find({ $or: or })
    .sort({ issuedAt: -1, code: -1 })
    .limit(CUSTOMER_CODES_LIMIT)
    .lean();
  return (await viewsOf(rows)).map((v) => {
    const own = byType[v.documentType]!;
    const doc = own.rows.get(v.documentId)!;
    return {
      code: v.code,
      kind: own.kind,
      typeAr: v.typeAr,
      classification: v.classification,
      classificationAr: v.classificationAr,
      documentId: v.documentId,
      recordNumber: doc.number,
      title: v.title,
      link: doc.link,
      issuedAt: v.issuedAt,
      state: v.state,
      stateAr: v.stateAr,
      amendsCode: v.amendsCode,
      amendedBy: v.amendedBy,
      cancelledAt: v.cancelledAt,
      cancelReason: v.cancelReason,
    };
  });
}
