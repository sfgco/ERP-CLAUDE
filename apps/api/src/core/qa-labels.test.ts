import { describe, expect, it } from 'vitest';
import {
  OFFBOARDING_EVENT_TYPES,
  OFFBOARDING_TRANSITIONS,
  OFFER_TRANSITIONS,
  REQUISITION_TRANSITIONS,
} from '@eayni/shared';
import { baselineDefinitions } from '../bootstrap';

/**
 * QA-b (docs/QA_SWEEP_2026-12.md, common cause 1 «أسماء ناقصة»), the API side: the stage logs of recruitment and end of
 * service record the workflow's transition codes, and the screen names them from the shared lists
 * (`apps/web/src/test/qa-labels.test.ts` checks every listed code has its Arabic word). A transition added to a default
 * workflow without its place in the list fails here, instead of showing as a raw code [HR §3.2, §3.10].
 */
describe('QA-b — the HR stage logs record only codes the screen names (HR-2, HR-3)', () => {
  const codesOf = (type: string) =>
    baselineDefinitions()
      .workflows.find((w) => w.type === type)
      ?.transitions.map((t) => t.code) ?? [];

  it('every transition of hr_requisition is in REQUISITION_TRANSITIONS', () => {
    expect(codesOf('hr_requisition').length).toBeGreaterThan(0);
    expect(
      codesOf('hr_requisition').filter((c) => !(REQUISITION_TRANSITIONS as readonly string[]).includes(c)),
    ).toEqual([]);
  });

  it('every transition of hr_offer is in OFFER_TRANSITIONS', () => {
    expect(codesOf('hr_offer').length).toBeGreaterThan(0);
    expect(codesOf('hr_offer').filter((c) => !(OFFER_TRANSITIONS as readonly string[]).includes(c))).toEqual(
      [],
    );
  });

  it('every transition of hr_offboarding is in OFFBOARDING_TRANSITIONS, and so a type of its event log', () => {
    expect(codesOf('hr_offboarding').length).toBeGreaterThan(0);
    expect(
      codesOf('hr_offboarding').filter((c) => !(OFFBOARDING_TRANSITIONS as readonly string[]).includes(c)),
    ).toEqual([]);
    for (const c of OFFBOARDING_TRANSITIONS) expect(OFFBOARDING_EVENT_TYPES).toContain(c);
  });
});
