import { describe, expect, it } from 'vitest';
import {
  DEFAULT_IT_CONTRACT_SERVICES,
  defaultItContractClassification,
  itContractClassificationSchema,
  itContractInputSchema,
  itContractRenewSchema,
  itContractUpdateSchema,
} from './itInfra';

/**
 * NUM2 — the IT vendor contract's coding classification [POL-ADM-001; IT §7.4; DECISIONS §47 «NUM2: التقنية»]: the
 * default by the service (maintenance → CTR-MNT, transport → CTR-TRN, anything else → CTR-SUP), and the form never
 * sends an official code.
 */
describe('NUM2 IT — the contract classification', () => {
  it('by the service: maintenance by its code or its name, transport, anything else a supply contract', () => {
    const by = Object.fromEntries(
      DEFAULT_IT_CONTRACT_SERVICES.map((s) => [s.code, defaultItContractClassification(s)]),
    );
    expect(by).toEqual({
      hosting: 'CTR-SUP',
      development: 'CTR-SUP',
      maintenance: 'CTR-MNT',
      internet: 'CTR-SUP',
    });
    // A service the IT manager renamed or added: its name is read, normalized (ة/ه, أ/ا).
    expect(defaultItContractClassification({ code: 'printers', labelAr: 'صيانه الطابعات' })).toBe('CTR-MNT');
    expect(
      defaultItContractClassification({ code: 'devices_upkeep', labelAr: 'الصيانة الدورية للأجهزة' }),
    ).toBe('CTR-MNT');
    expect(defaultItContractClassification({ code: 'transport', labelAr: 'شحن' })).toBe('CTR-TRN');
    expect(defaultItContractClassification({ code: 'moving', labelAr: 'نقل الأجهزة' })).toBe('CTR-TRN');
    expect(defaultItContractClassification({ code: 'delivery', labelAr: 'خدمات النقل' })).toBe('CTR-TRN');
    // A word that only contains the letters of «نقل» is not transport.
    expect(defaultItContractClassification({ code: 'mobility', labelAr: 'التنقل بين الأنظمة' })).toBe(
      'CTR-SUP',
    );
    expect(defaultItContractClassification({ code: 'licenses', labelAr: 'تراخيص البرامج' })).toBe('CTR-SUP');
    expect(defaultItContractClassification(null)).toBe('CTR-SUP');
  });

  it('the form sends a CTR classification only, upper-cased; never a code, on create, edit or renewal', () => {
    expect(itContractClassificationSchema.parse(' ctr-mnt ')).toBe('CTR-MNT');
    for (const bad of ['QTN-GEN', 'CTR-SUP-2026-001', 'CTR', 'ctr-su', 7])
      expect(itContractClassificationSchema.safeParse(bad).success, String(bad)).toBe(false);
    expect(itContractUpdateSchema.parse({ codeClassification: 'ctr-trn' })).toEqual({
      codeClassification: 'CTR-TRN',
    });
    // The schemas are strict: an official code typed in a form is refused, never stored.
    expect(itContractUpdateSchema.safeParse({ code: 'CTR-SUP-2026-777' }).success).toBe(false);
    expect(
      itContractRenewSchema.safeParse({
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        valueHalalas: 1,
        code: 'CTR-SUP-2026-777',
      }).success,
    ).toBe(false);
    const created = itContractInputSchema.safeParse({
      partyId: '0123456789abcdef01234567',
      serviceCode: 'hosting',
      titleAr: 'استضافة تجريبية',
      contact: { name: 'مسؤول تجريبي' },
      valueHalalas: 100,
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      code: 'CTR-SUP-2026-001',
    });
    expect(created.success).toBe(false);
  });
});
