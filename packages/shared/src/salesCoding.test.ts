import { describe, expect, it } from 'vitest';
import {
  SALES_CONTRACT_CLASSIFICATION_BY_REQUEST,
  SALES_SERVICE_TYPES,
  contractClassificationSchema,
  defaultContractClassification,
  updateContractSchema,
} from './index';

/** NUM2 — the Sales contract's default classification [POL-ADM-001; DECISIONS §47 «NUM2: المبيعات»]. */
describe('NUM2 Sales — the contract classification', () => {
  it('by the linked request: cleaning, destruction, container sale; the service types', () => {
    expect(defaultContractClassification('cleaningContract')).toBe('CTR-CLN');
    expect(defaultContractClassification('destruction')).toBe('CTR-DST');
    expect(defaultContractClassification('containerSale')).toBe('CTR-SUP');
    for (const t of ['sortingContract', 'containerRental', 'materialSale', 'assetReturn', 'scrap'] as const)
      expect(defaultContractClassification(t), t).toBe('CTR-SRV');
    // Every request type has one, and the request wins over the words of the type.
    expect(Object.keys(SALES_CONTRACT_CLASSIFICATION_BY_REQUEST).sort()).toEqual(
      [...SALES_SERVICE_TYPES].sort(),
    );
    expect(defaultContractClassification('destruction', 'عقد نظافة')).toBe('CTR-DST');
  });

  it('without a request, by the words of «نوع العقد» (normalized), else services', () => {
    expect(defaultContractClassification(null, 'عقد نظافة سنوي')).toBe('CTR-CLN');
    expect(defaultContractClassification(undefined, 'عقد إتلاف وثائق')).toBe('CTR-DST');
    expect(defaultContractClassification(undefined, 'توريد حاويات')).toBe('CTR-SUP');
    expect(defaultContractClassification(undefined, 'بيع الحاويات')).toBe('CTR-SUP');
    expect(defaultContractClassification(undefined, 'عقد فرز')).toBe('CTR-SRV');
    expect(defaultContractClassification()).toBe('CTR-SRV');
  });

  it('the form sends a CTR classification only; upper-cased; never a number', () => {
    expect(contractClassificationSchema.parse(' ctr-cln ')).toBe('CTR-CLN');
    for (const bad of ['QTN-GEN', 'CTR-SRV-2026-001', 'CTR', 'ctr-sr'])
      expect(contractClassificationSchema.safeParse(bad).success, bad).toBe(false);
    expect(updateContractSchema.parse({ codeClassification: 'ctr-dst' })).toEqual({
      codeClassification: 'CTR-DST',
    });
  });
});
