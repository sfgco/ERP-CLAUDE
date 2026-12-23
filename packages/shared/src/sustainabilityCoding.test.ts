import { describe, expect, it } from 'vitest';
import {
  SUS_AGREEMENT_CODE_TYPE,
  SUS_REPORT_CLASSIFICATION,
  cancelSusIssuedReportSchema,
  createSusAgreementSchema,
  defaultAgreementClassification,
  issueSusReportSchema,
  susAgreementClassificationSchema,
} from './index';

/** NUM2 — Sustainability's classifications and the «إصدار نهائي» input [POL-ADM-001; DECISIONS §47 NUM2]. */
describe('Sustainability coding — classifications', () => {
  it('the default by kind: «تعاون» as a whole word in the title, then in the partnership’s kind, marks cooperation', () => {
    expect(defaultAgreementClassification('agreement', 'اتفاقية تعاون لجمع الملابس')).toBe('CTR-COO');
    expect(defaultAgreementClassification('agreement', 'اتفاقية للتعاون في جمع الورق')).toBe('CTR-COO');
    expect(defaultAgreementClassification('agreement', 'اتفاقية شراكة مجتمعية')).toBe('CTR-CSP');
    expect(defaultAgreementClassification('agreement', 'اتفاقية جمع الورق', 'تعاون مؤسسي')).toBe('CTR-COO');
    expect(defaultAgreementClassification('agreement', null, null)).toBe('CTR-CSP');
    expect(defaultAgreementClassification('mou', 'مذكرة تفاهم للتوعية')).toBe('MOU-GEN');
    expect(defaultAgreementClassification('mou', 'مذكرة التعاون في الاستدامة')).toBe('MOU-COO');
    expect(SUS_AGREEMENT_CODE_TYPE).toEqual({ agreement: 'CTR', mou: 'MOU' });
    expect(SUS_REPORT_CLASSIFICATION).toEqual({ monthly: 'RPT-MON', annual: 'RPT-ANN' });
  });

  it('a word that only contains «تعاون» is not cooperation; an explicit «شراكة مجتمعية» or «تفاهم» in the title wins', () => {
    // «التعاونية» (the cooperative's own name) and «تعاوني» are other words.
    expect(defaultAgreementClassification('agreement', 'اتفاقية مع جمعية عيني التعاونية')).toBe('CTR-CSP');
    expect(defaultAgreementClassification('mou', 'مذكرة مع مجلس تعاوني')).toBe('MOU-GEN');
    // The explicit name of the other classification wins over «تعاون» in the same title.
    expect(defaultAgreementClassification('agreement', 'اتفاقية الشراكة المجتمعية للتعاون في التدوير')).toBe(
      'CTR-CSP',
    );
    expect(defaultAgreementClassification('mou', 'مذكرة تفاهم وتعاون')).toBe('MOU-GEN');
    // The partnership's kind counts only when the title says neither.
    expect(defaultAgreementClassification('agreement', 'اتفاقية شراكة مجتمعية', 'تعاون مؤسسي')).toBe(
      'CTR-CSP',
    );
    expect(defaultAgreementClassification('mou', 'مذكرة تعاون', 'تفاهم')).toBe('MOU-COO');
    expect(defaultAgreementClassification('mou', 'مذكرة جديدة', 'تفاهم')).toBe('MOU-GEN');
  });

  it('a classification is a code of CTR or MOU, never a number; the form never sends a code', () => {
    expect(susAgreementClassificationSchema.parse(' ctr-csp ')).toBe('CTR-CSP');
    for (const bad of ['QTN-GEN', 'CTR-CSP-2026-001', 'CTR', 'MOU-GE'])
      expect(susAgreementClassificationSchema.safeParse(bad).success, bad).toBe(false);
    const base = { kind: 'mou', title: 'مذكرة', fileAttachmentId: '0'.repeat(24) };
    expect(createSusAgreementSchema.safeParse({ ...base, codeClassification: 'mou-coo' }).success).toBe(true);
    expect(createSusAgreementSchema.safeParse({ ...base, code: 'MOU-GEN-2026-001' }).success).toBe(false);
  });
});

describe('Sustainability coding — «إصدار نهائي»', () => {
  it('the period by the report: a month for the monthly one, a year for the annual one; no number accepted', () => {
    expect(issueSusReportSchema.safeParse({ kind: 'monthly', period: '2026-11' }).success).toBe(true);
    expect(issueSusReportSchema.safeParse({ kind: 'annual', period: '2025' }).success).toBe(true);
    for (const bad of [
      { kind: 'monthly', period: '2026' },
      { kind: 'monthly', period: '2026-13' },
      { kind: 'annual', period: '2025-12' },
      { kind: 'weekly', period: '2026-11' },
      { kind: 'monthly', period: '2026-11', code: 'RPT-MON-2026-001' },
    ])
      expect(issueSusReportSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    expect(cancelSusIssuedReportSchema.safeParse({ reason: '' }).success).toBe(false);
    expect(cancelSusIssuedReportSchema.safeParse({}).success).toBe(false);
    expect(cancelSusIssuedReportSchema.safeParse({ reason: 'صدر بالخطأ' }).success).toBe(true);
  });
});
