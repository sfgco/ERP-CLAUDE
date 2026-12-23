import { describe, expect, it } from 'vitest';
import {
  CODE_STATES,
  CODE_STATE_AR,
  CODING_CODE_PATTERN,
  CODING_INCOMING_CLASSIFICATION,
  CODING_NUMBER_PATTERN,
  CODING_SEED,
  addClassificationSchema,
  codingRegisterQuerySchema,
  codingRegistryEditorsSchema,
  formatDocumentCode,
  issueCodeInputSchema,
  renameClassificationSchema,
} from './coding';
import { SETTING_DEFINITIONS } from './settings';

/** POL-ADM-001 as written [DECISIONS §47]: the table, the format, the inputs that never take a number. */
describe('coding policy POL-ADM-001 — shared definitions', () => {
  it('holds the 26 codes of the policy table, each unique and of the form TYPE-CLASS', () => {
    expect(CODING_SEED).toHaveLength(26);
    expect(new Set(CODING_SEED.map((r) => r.code)).size).toBe(26);
    expect(
      CODING_SEED.every((r) => CODING_CODE_PATTERN.test(r.code) && r.nameAr && r.nameEn && r.groupAr),
    ).toBe(true);
    expect(CODING_SEED.filter((r) => r.groupAr === 'العقود')).toHaveLength(11);
    expect(CODING_SEED.find((r) => r.code === CODING_INCOMING_CLASSIFICATION)).toMatchObject({
      groupAr: 'الإشعارات',
      nameAr: 'استلام',
    });
    expect(CODING_SEED.find((r) => r.code === 'MAN-DOC')).toMatchObject({
      groupAr: 'المستندات',
      nameAr: 'دليل',
      nameEn: 'Manual',
    });
  });

  it('formats TYPE-CLASS-YYYY-NNN: three digits at least, longer past 999', () => {
    expect(formatDocumentCode('CTR-SRV', 2026, 1)).toBe('CTR-SRV-2026-001');
    expect(formatDocumentCode('CTR-SRV', 2026, 42)).toBe('CTR-SRV-2026-042');
    expect(formatDocumentCode('CTR-SRV', 2026, 999)).toBe('CTR-SRV-2026-999');
    expect(formatDocumentCode('CTR-SRV', 2026, 1000)).toBe('CTR-SRV-2026-1000');
    for (const ok of ['CTR-SRV-2026-001', 'NTC-REC-2027-1234'])
      expect(CODING_NUMBER_PATTERN.test(ok), ok).toBe(true);
    for (const bad of ['CTR-SRV-2026-01', 'CTR-SRV-26-001', 'ctr-srv-2026-001', 'CTRSRV-2026-001'])
      expect(CODING_NUMBER_PATTERN.test(bad), bad).toBe(false);
  });

  it('the issue input never accepts a number, a serial or a year from the caller, nor a link to another site', () => {
    const base = {
      classification: 'CTR-SRV',
      documentType: 'gov.letter',
      documentId: '65f0c0ffee00000000000001',
      title: 'عقد تجريبي',
      departmentId: '65f0c0ffee00000000000002',
      link: '/governance/letters/65f0c0ffee00000000000001',
    };
    expect(issueCodeInputSchema.safeParse(base).success).toBe(true);
    for (const extra of [{ code: 'CTR-SRV-2026-001' }, { seq: 1 }, { year: 2026 }, { number: 'X' }]) {
      const r = issueCodeInputSchema.safeParse({ ...base, ...extra });
      expect(r.success).toBe(false);
      expect(r.error!.issues[0]!.message).toMatch(/النظام هو المرجع الوحيد للأرقام/);
    }
    for (const link of ['https://elsewhere.example', '//elsewhere.example/x', 'governance/x', '/\\elsewhere'])
      expect(issueCodeInputSchema.safeParse({ ...base, link }).success, link).toBe(false);
    expect(issueCodeInputSchema.safeParse({ ...base, classification: 'CTR-SR' }).success).toBe(false);
  });

  it('a new classification is three letters each, in capitals; a rename never carries a code', () => {
    expect(
      addClassificationSchema.parse({
        type: 'ctr',
        classification: ' env ',
        nameAr: 'بيئي',
        nameEn: 'Environmental',
      }),
    ).toMatchObject({ type: 'CTR', classification: 'ENV' });
    expect(
      addClassificationSchema.safeParse({ type: 'CT', classification: 'ENV', nameAr: 'بيئي', nameEn: 'X' })
        .success,
    ).toBe(false);
    expect(
      addClassificationSchema.safeParse({ type: 'CTR', classification: 'E1V', nameAr: 'بيئي', nameEn: 'X' })
        .success,
    ).toBe(false);
    expect(renameClassificationSchema.safeParse({ code: 'CTR-ENX' }).success).toBe(false);
    expect(renameClassificationSchema.safeParse({}).success).toBe(false);
    expect(renameClassificationSchema.safeParse({ nameAr: 'اسم' }).success).toBe(true);
  });

  it('coding.registryEditors defaults to the Governance manager, is never empty, and is a provisional ruling', () => {
    const def = SETTING_DEFINITIONS['coding.registryEditors'];
    expect(def.default).toEqual(['gov_manager']);
    expect(def.group).toBe('coding');
    expect(def.provisional).toBe(true);
    expect(codingRegistryEditorsSchema.safeParse([]).success).toBe(false);
    expect(codingRegistryEditorsSchema.safeParse(['gov_manager', 'executive']).success).toBe(true);
  });

  it('the register search accepts the screen’s empty fields and refuses a bad state or date', () => {
    expect(
      codingRegisterQuerySchema.parse({
        q: '',
        type: '',
        classification: '',
        departmentId: '',
        state: '',
        from: '',
        to: '',
      }),
    ).toMatchObject({ page: 1, limit: 25 });
    expect(codingRegisterQuerySchema.safeParse({ state: 'bogus' }).success).toBe(false);
    expect(codingRegisterQuerySchema.safeParse({ from: '2026-02-30' }).success).toBe(false);
    expect(Object.keys(CODE_STATE_AR).sort()).toEqual([...CODE_STATES].sort());
  });
});
