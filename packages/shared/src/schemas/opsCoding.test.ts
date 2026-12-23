import { describe, expect, it } from 'vitest';
import {
  OPS_CODING_DOCUMENT_TYPES,
  OPS_ISSUED_REPORT_STATES,
  OPS_ISSUED_REPORT_STATE_AR,
  OPS_MONTHLY_REPORT_CLASSIFICATION,
  OPS_REPORT_ISSUE_FIRST_PERIOD,
  amendOpsMonthlyReportSchema,
  cancelOpsMonthlyReportSchema,
  issueOpsMonthlyReportSchema,
  listOpsIssuedReportsQuerySchema,
  opsMonthBeforeStart,
  opsMonthEnded,
  opsMonthlyReportTitle,
} from './opsCoding';

/** NUM2 — «التقرير الشهري» of Operations in the coding policy [POL-ADM-001; DECISIONS §47 «NUM2: التشغيل»]. */
describe('NUM2 Operations — the monthly report’s issue', () => {
  it('RPT-MON for «ops.monthlyReport»; three states with their Arabic labels', () => {
    expect(OPS_MONTHLY_REPORT_CLASSIFICATION).toBe('RPT-MON');
    expect(OPS_CODING_DOCUMENT_TYPES.monthlyReport).toBe('ops.monthlyReport');
    expect(OPS_ISSUED_REPORT_STATES.map((s) => OPS_ISSUED_REPORT_STATE_AR[s])).toEqual([
      'صادر',
      'مستبدل بإصدار معدّل',
      'ملغي',
    ]);
    expect(opsMonthlyReportTitle('2026-11')).toContain('2026-11');
  });

  it('only a month before the current one has ended (a year boundary included)', () => {
    expect(opsMonthEnded('2026-11', '2026-12')).toBe(true);
    expect(opsMonthEnded('2026-12', '2027-01')).toBe(true);
    expect(opsMonthEnded('2026-12', '2026-12')).toBe(false);
    expect(opsMonthEnded('2027-01', '2026-12')).toBe(false);
  });

  it('no month before December 2026, the month the policy reached the cooperative', () => {
    expect(OPS_REPORT_ISSUE_FIRST_PERIOD).toBe('2026-12');
    expect(opsMonthBeforeStart('2026-11')).toBe(true);
    expect(opsMonthBeforeStart('1990-01')).toBe(true);
    expect(opsMonthBeforeStart('2026-12')).toBe(false);
    expect(opsMonthBeforeStart('2027-01')).toBe(false);
  });

  it('the issue takes the month alone: a number, a code or any other field is refused', () => {
    expect(issueOpsMonthlyReportSchema.safeParse({ period: '2026-11' }).success).toBe(true);
    for (const bad of [
      {},
      { period: '2026-13' },
      { period: '2026-1' },
      { period: '2026-11', code: 'RPT-MON-2026-001' },
      { period: '2026-11', seq: 1 },
    ])
      expect(issueOpsMonthlyReportSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it('an amendment and a cancellation need their reason, trimmed, at most 500 characters', () => {
    for (const schema of [amendOpsMonthlyReportSchema, cancelOpsMonthlyReportSchema]) {
      expect(schema.safeParse({ reason: '  تصحيح  ' })).toMatchObject({
        success: true,
        data: { reason: 'تصحيح' },
      });
      for (const bad of [
        {},
        { reason: '' },
        { reason: '   ' },
        { reason: 'x'.repeat(501) },
        { reason: 'تصحيح', code: 'X' },
      ])
        expect(schema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('the list filters by one month or none', () => {
    expect(listOpsIssuedReportsQuerySchema.safeParse({}).success).toBe(true);
    expect(listOpsIssuedReportsQuerySchema.safeParse({ period: '2026-11' }).success).toBe(true);
    expect(listOpsIssuedReportsQuerySchema.safeParse({ period: 'nov' }).success).toBe(false);
  });
});
