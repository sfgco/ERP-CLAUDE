import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ar from '../locales/ar/common.json';
import { MONEY_STATES, STEPS, scrapPlace } from '../pages/ops/scrapBoard';

/**
 * OR9, web side [SAL §5.6; OPS §2.2; DECISIONS §44 Q38 (c); OPS_REVIEW_PLAN §3.8]: every scrap request has one place
 * on «خدمة بيع السكراب», «المتابعة المالية» among them; the board reads every page (the 100 cut); the request page
 * shows the follow-up tasks with «رفع مهمة», where the money stands without an amount, and «كجم» on the actual weight.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
type Tree = Record<string, unknown>;
const at = (key: string): unknown =>
  key
    .split('.')
    .reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Tree)[k] : undefined), ar as unknown);

/** Every state of the Sales scrap workflow (`modules/sales/workflows.ts`, v2) a request can hold once at Operations. */
const SCRAP_STATES = [
  'ops_new',
  'ops_review',
  'ops_scheduled',
  'ops_in_progress',
  'ops_postponed',
  'ops_completed',
  'ops_cancelled',
  'ops_rejected',
  'assessed',
  'price_agreed',
  'pickup_scheduled',
  'collected',
  'at_finance',
  'finance_needs_info',
  'finance_rejected',
  'transfer_approved',
  'transferred',
  'closed_success',
  'closed_incomplete',
  'suspended',
  'cancelled',
];

describe('OR9 — «خدمة بيع السكراب»: one place for every state', () => {
  it('the four steps, then «المتابعة المالية» for the money and the closed ones', () => {
    expect(STEPS.map((s) => s.key)).toEqual(['inspection', 'price', 'pickup', 'collected']);
    for (const s of SCRAP_STATES)
      expect(['inspection', 'price', 'pickup', 'collected', 'money', 'closed']).toContain(scrapPlace(s));
    expect(scrapPlace('collected')).toBe('collected');
    // «تم التحويل» left «تم الاستلام» for «المتابعة المالية».
    expect(scrapPlace('transferred')).toBe('money');
    for (const s of ['at_finance', 'finance_needs_info', 'finance_rejected', 'transfer_approved'])
      expect(scrapPlace(s)).toBe('money');
    for (const s of [
      'closed_success',
      'closed_incomplete',
      'suspended',
      'cancelled',
      'ops_cancelled',
      'ops_rejected',
    ])
      expect(scrapPlace(s)).toBe('closed');
    // No state is in two steps.
    const all = STEPS.flatMap((s) => s.states);
    expect(new Set(all).size).toBe(all.length);
    for (const s of MONEY_STATES) expect(all).not.toContain(s);
  });

  it('the board reads every page of the intake and links the older closed ones', () => {
    const page = read('../pages/ops/ScrapPage.tsx');
    expect(page).toContain('page=${page}');
    expect(page).toContain('items.length >= p.total');
    expect(page).toContain('/ops/requests?service=scrap');
    expect(at('ops.scrap.step.money')).toBe('المتابعة المالية');
    expect(at('ops.scrap.atFinance')).toBeTruthy();
    expect(at('ops.scrap.closed')).toBeTruthy();
  });
});

describe('OR9 — the request page of a scrap request', () => {
  it('shows the tasks with «رفع مهمة», the money without an amount, and «كجم» on the actual weight', () => {
    const job = read('../pages/ops/JobPage.tsx');
    expect(job).toContain('<JobScrapTasks job={j} />');
    expect(job).toContain("t('ops.job.kg'");
    expect(at('ops.job.kg')).toBe('{{n}} كجم');
    const tasks = read('../pages/ops/JobScrapTasks.tsx');
    expect(tasks).toContain('/tasks');
    expect(tasks).not.toContain('agreedPriceHalalas');
    // Operations marks «تمت / لم تتم» only; the transfer state stays on Sales' and Finance's pages.
    expect(tasks).toMatch(/\/tasks\/\$\{v\.taskId\}`, \{\s*taskStatus: v\.taskStatus,\s*\}\)/);
    expect(at('ops.scrapTasks.add')).toBe('رفع مهمة');
    expect(at('ops.scrapTasks.status.done')).toBe('تمت');
    expect(at('ops.scrapTasks.transfer.transferred')).toBe('تم التحويل');
    for (const e of ['scrap_task', 'scrap_task_done', 'scrap_task_not_done'])
      expect(at(`ops.job.event.${e}`)).toBeTruthy();
  });
});
