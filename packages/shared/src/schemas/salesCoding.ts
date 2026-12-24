import { z } from 'zod';
import { zodMessages } from './common';
import { normalizeArabic } from '../arabic';
import type { SalesServiceType } from './sales';

/**
 * NUM2 — Sales documents in the coding policy [POL-ADM-001; DECISIONS §47 «NUM2: المبيعات»]: which documents take an
 * official code, in which classification, and the contract's default classification. The codes themselves are issued
 * by the coding core (`issueCode`) at the document's final approval, never here.
 */
export const SALES_CODING_DOCUMENT_TYPES = {
  contract: 'sales.contract',
  quote: 'sales.quote',
  certificate: 'sales.certificate',
} as const;

/**
 * «مستندات العميل» on the customer file [DECISIONS §52 ح]: the kinds of document whose codes it lists — Sales' quote,
 * contract and cooperation certificate, and the certificate Sustainability issued to the entity of the customer's party
 * (SUS §6.2). One list for the API and the page.
 */
export const CUSTOMER_CODE_KINDS = ['quote', 'contract', 'certificate', 'sus_certificate'] as const;
export type CustomerCodeKind = (typeof CUSTOMER_CODE_KINDS)[number];

/** «عروض الأسعار — عام». */
export const SALES_QUOTE_CLASSIFICATION = 'QTN-GEN';
/** «الشهادات — إنجاز»: the cooperation certificate (SAL §6.3). */
export const SALES_CERTIFICATE_CLASSIFICATION = 'CRT-CMP';
/** The contract's classifications are the registry's `CTR-*` (the policy's eleven, and any added from «الترميز»). */
export const SALES_CONTRACT_CODE_TYPE = 'CTR';
export const SALES_CONTRACT_DEFAULT_CLASSIFICATION = 'CTR-SRV';

/** The default by the linked request's type (the owner's queue; scrap is ours — «مؤقت حتى اعتماد المالك»). */
export const SALES_CONTRACT_CLASSIFICATION_BY_REQUEST: Record<SalesServiceType, string> = {
  cleaningContract: 'CTR-CLN',
  destruction: 'CTR-DST',
  sortingContract: 'CTR-SRV',
  containerRental: 'CTR-SRV',
  materialSale: 'CTR-SRV',
  assetReturn: 'CTR-SRV',
  scrap: 'CTR-SRV',
  containerSale: 'CTR-SUP',
};

/** Words of «نوع العقد» (free text) when no request is linked, in this order; normalized like search. */
const BY_WORDS: [string[], string][] = [
  [['نظافه'], 'CTR-CLN'],
  [['اتلاف'], 'CTR-DST'],
  [['توريد', 'بيع حاويات', 'بيع الحاويات'], 'CTR-SUP'],
];

/** The classification a new contract takes when its author leaves the choice: the request's type, else the type's words. */
export function defaultContractClassification(
  requestType?: SalesServiceType | null,
  contractType?: string | null,
): string {
  if (requestType && SALES_CONTRACT_CLASSIFICATION_BY_REQUEST[requestType])
    return SALES_CONTRACT_CLASSIFICATION_BY_REQUEST[requestType];
  const text = normalizeArabic(contractType ?? '');
  if (text) for (const [words, code] of BY_WORDS) if (words.some((w) => text.includes(w))) return code;
  return SALES_CONTRACT_DEFAULT_CLASSIFICATION;
}

/** A contract classification as the form sends it: `CTR-XXX` (the registry decides whether it is known and active). */
export const contractClassificationSchema = z
  .string(zodMessages(undefined, 'تصنيف العقد غير صالح'))
  .trim()
  .toUpperCase()
  .regex(/^CTR-[A-Z]{3}$/, 'تصنيف العقد من تصنيفات العقود CTR في «سجل الترميز»');
