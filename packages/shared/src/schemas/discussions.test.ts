import { describe, expect, it } from 'vitest';
import { createDiscussionSchema, listDiscussionsQuerySchema } from './salesManagement';

/**
 * EP8 [SAL §10.3; DECISIONS §40 Q25]: a discussion is a thread on a record (unchanged, the default) or a general
 * thread («موضوع عام») with no record. The schema refuses a general thread sent with a record and a record thread
 * sent without one; the server decides who sees what.
 */
const base = {
  title: 'موضوع تجريبي',
  details: 'تفاصيل الموضوع',
  targetDepartmentId: '64b000000000000000000001',
};

describe('EP8 — the discussion schema', () => {
  it('a body without a kind is a record thread, as before EP8, and needs its record', () => {
    const ok = createDiscussionSchema.safeParse({ ...base, recordType: 'customer', recordId: 'c1' });
    expect(ok.success).toBe(true);
    expect(ok.success && ok.data.kind).toBe('record');
    const missing = createDiscussionSchema.safeParse(base);
    expect(missing.success).toBe(false);
    expect(missing.error?.issues.map((i) => i.path.join('.')).sort()).toEqual(['recordId', 'recordType']);
  });

  it('a general thread has no record; one sent with a record is refused', () => {
    const ok = createDiscussionSchema.safeParse({ ...base, kind: 'general' });
    expect(ok.success).toBe(true);
    expect(ok.success && ok.data).toMatchObject({
      kind: 'general',
      participantUserIds: [],
      attachmentIds: [],
    });
    expect(ok.success && ok.data.recordType).toBeUndefined();
    for (const extra of [{ recordType: 'customer' }, { recordId: 'c1' }])
      expect(createDiscussionSchema.safeParse({ ...base, kind: 'general', ...extra }).success).toBe(false);
    expect(createDiscussionSchema.safeParse({ ...base, kind: 'other' }).success).toBe(false);
  });

  it('the list filters by kind, both when absent', () => {
    expect(listDiscussionsQuerySchema.parse({}).kind).toBeUndefined();
    expect(listDiscussionsQuerySchema.parse({ kind: 'general' }).kind).toBe('general');
    expect(listDiscussionsQuerySchema.safeParse({ kind: 'other' }).success).toBe(false);
  });
});
