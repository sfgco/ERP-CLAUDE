import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OPS_ISSUED_REPORT_STATES, OPS_ISSUED_REPORT_STATE_AR } from '@eayni/shared';
import ar from '../locales/ar/common.json';

/**
 * NUM2, web side [POL-ADM-001; OPS §5, §6; DECISIONS §47 «NUM2: التشغيل»]: the live «التقرير الشهري» says it is a draft
 * and not the official report; «إصدار نهائي», the issued list and the issued report (its code first) are on the same
 * page, `?issued=<id>`, with no route of their own; every word in the Arabic locale.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
type Tree = Record<string, unknown>;
const at = (key: string): unknown =>
  key
    .split('.')
    .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Tree)[k] : undefined), ar as unknown);

describe('NUM2 Operations — the monthly report’s issue on the page', () => {
  it('the live view is marked as a draft, never the official report', () => {
    expect(at('ops.monthly.issue.draftBanner')).toContain('مسودة حية — ليس تقريراً رسمياً صادراً');
    expect(at('ops.monthly.issue.issue')).toBe('إصدار نهائي');
    expect(at('ops.monthly.issue.amend')).toBe('إصدار معدّل');
    expect(at('ops.monthly.issue.listTitle')).toBe('التقارير الصادرة');
    for (const k of ['code', 'issuedAt', 'issuedBy', 'reason', 'official', 'notCurrent', 'cancelledBefore'])
      expect(at(`ops.monthly.issue.${k}`), k).toBeTruthy();
    // A cancelled month may be issued again (DECISIONS §47 NUM2): the confirmation says so; the first month is named.
    expect(at('ops.monthly.issue.confirmText')).toContain('وإن أُلغي جاز إصداره من جديد');
    expect(at('ops.monthly.issue.draftBeforeStart')).toContain('{{first}}');
    // The states are the server's labels; the page shows `stateAr` as sent.
    expect(OPS_ISSUED_REPORT_STATES.map((s) => OPS_ISSUED_REPORT_STATE_AR[s])).toContain('ملغي');
  });

  it('the page calls the issue, amend and cancel endpoints and opens an issued report by `?issued=`', () => {
    const page = read('../pages/ops/MonthlyReportPage.tsx');
    expect(page).toContain("'/ops/reports/monthly/issue'");
    expect(page).toContain('/ops/reports/monthly/issued/${row._id}/${kind}');
    expect(page).toContain("sp.get('issued')");
    expect(page).toContain('/ops/monthly-report?issued=${');
    // No route was added: the issued report lives on the monthly report's own route.
    expect(read('../router.tsx')).not.toContain('monthly-report/issued');
  });
});
