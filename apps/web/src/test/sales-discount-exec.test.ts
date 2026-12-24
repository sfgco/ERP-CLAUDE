import { describe, expect, it } from 'vitest';
import { DISCOUNT_APPROVAL_STATES, QUOTE_APPROVAL_LEVELS } from '@eayni/shared';
import ar from '../locales/ar/common.json';
import {
  DISCOUNT_STATE_TONE,
  approverLine,
  draftsHaveDiscount,
  needsDiscountReason,
  quoteLacksReason,
  type DiscountApproval,
} from '../pages/sales/pricing/_discount';

/**
 * «كل الخصومات تمر على الإدارة التنفيذية» on the web side [SAL §7.2, §7.3; DECISIONS §52 أ]: the quote form and the
 * direct sale ask for «سبب الخصم» as soon as a line carries a discount, and «الخصم والاعتماد» names who approved it.
 * The summaries are invented; the rule itself is the API's (`quotes.discount.ts`).
 */
const summary = (o: Partial<DiscountApproval> = {}): DiscountApproval => ({
  hasDiscount: true,
  maxDiscountBp: 100,
  discountTotalHalalas: 5_00,
  reason: 'سبب تجريبي',
  state: 'awaiting_executive',
  requiredLevel: 'executive',
  requestedAt: '2026-12-20T07:00:00.000Z',
  approvedByName: null,
  approvedLevel: null,
  approvedAt: null,
  note: null,
  refused: null,
  ...o,
});
const label = (key: string) =>
  key
    .split('.')
    .reduce<unknown>(
      (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
      ar,
    );

describe('the discount reason in the quote form and the direct sale', () => {
  it('appears with any discount above zero, however small, and holds the save until it is written', () => {
    expect(draftsHaveDiscount([{ discountPercent: '' }, { discountPercent: '0' }])).toBe(false);
    expect(draftsHaveDiscount([{ discountPercent: '' }, { discountPercent: '0.1' }])).toBe(true);
    // The same rounding as the payload (basis points): what is sent as 0 asks for no reason, 0.01% does.
    expect(draftsHaveDiscount([{ discountPercent: '0.004' }])).toBe(false);
    expect(draftsHaveDiscount([{ discountPercent: '0.01' }])).toBe(true);
    expect(needsDiscountReason([{ discountPercent: '1' }], '   ')).toBe(true);
    expect(needsDiscountReason([{ discountPercent: '1' }], 'كمية كبيرة')).toBe(false);
    // No discount: no reason is asked and nothing waits.
    expect(needsDiscountReason([{ discountPercent: '' }], '')).toBe(false);
  });

  it('ignores a discount typed on a line with no item yet — the payload drops that line', () => {
    expect(draftsHaveDiscount([{ itemId: '', discountPercent: '5' }])).toBe(false);
    expect(needsDiscountReason([{ itemId: '', discountPercent: '5' }], '')).toBe(false);
    expect(draftsHaveDiscount([{ itemId: 'x', discountPercent: '5' }])).toBe(true);
  });

  it('asks the reason on the quote page for a discount priced before the rule, never for one that has it', () => {
    expect(quoteLacksReason({ hasDiscount: true, reason: null })).toBe(true);
    expect(quoteLacksReason({ hasDiscount: true, reason: '  ' })).toBe(true);
    expect(quoteLacksReason({ hasDiscount: true, reason: 'كمية كبيرة' })).toBe(false);
    expect(quoteLacksReason({ hasDiscount: false, reason: null })).toBe(false);
    expect(quoteLacksReason(undefined)).toBe(false);
    expect(ar.sales.discountApproval.reasonMissing).toBeTruthy();
  });
});

describe('«الخصم والاعتماد»', () => {
  it('names the approver, the level and the time once approved; nobody while it waits for the executive', () => {
    expect(approverLine(summary())).toBeNull();
    expect(
      approverLine(
        summary({
          state: 'approved',
          approvedByName: 'المعتمد التجريبي',
          approvedLevel: 'executive',
          approvedAt: '2026-12-21T07:00:00.000Z',
        }),
      ),
    ).toEqual({
      kind: 'approved',
      name: 'المعتمد التجريبي',
      level: 'executive',
      at: '2026-12-21T07:00:00.000Z',
    });
    // A discount approved within the rep's limit before the owner's rule has no approver to name.
    expect(approverLine(summary({ state: 'approved', approvedAt: '2026-11-01T07:00:00.000Z' }))).toEqual({
      kind: 'legacyAuto',
      at: '2026-11-01T07:00:00.000Z',
    });
    expect(approverLine(summary({ hasDiscount: false, state: 'none' }))).toBeNull();
  });

  it('has Arabic for every state and level, and says that every discount needs the executive management', () => {
    for (const s of DISCOUNT_APPROVAL_STATES) {
      expect(label(`sales.discountApproval.states.${s}`), s).toEqual(expect.any(String));
      expect(DISCOUNT_STATE_TONE[s], s).toBeTruthy();
    }
    for (const l of QUOTE_APPROVAL_LEVELS)
      expect(label(`sales.discountApproval.levels.${l}`), l).toEqual(expect.any(String));
    expect(label('sales.discountApproval.rule')).toContain('الإدارة التنفيذية');
    expect(label('sales.discountApproval.states.awaiting_executive')).toBe(
      'بانتظار اعتماد الإدارة التنفيذية',
    );
  });
});
