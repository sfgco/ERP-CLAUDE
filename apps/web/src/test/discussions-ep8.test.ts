import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DISCUSSION_KINDS } from '@eayni/shared';

/**
 * EP8, web side [SAL §10.3; DECISIONS §40 Q25, Q28]: «موضوع عام جديد» on «مساحة التعاون» opens the same dialog
 * without a record and sends `kind: 'general'`; the list filters by kind and marks a general thread; the thread page
 * says who sees it. The phone pass: the date-and-time pairs of the calendar dialogs stack under the `sm` width.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const locale = JSON.parse(read('../locales/ar/common.json')) as {
  discussions: Record<string, unknown> & { kinds: Record<string, string> };
};

describe('EP8 — «موضوع عام»', () => {
  it('every label is in the ar locale, in the owner’s words', () => {
    expect(locale.discussions.title).toBe('مساحة التعاون'); // DECISIONS §35 BD-r (c)
    expect(locale.discussions.newGeneral).toBe('موضوع عام جديد');
    expect(locale.discussions.kinds.general).toBe('موضوع عام');
    expect(DISCUSSION_KINDS.filter((k) => !locale.discussions.kinds[k])).toEqual([]);
    for (const key of ['kindFilter', 'allKinds', 'generalCircle'])
      expect(typeof locale.discussions[key], key).toBe('string');
  });

  it('the page opens the dialog without a record for whoever may open a discussion, and the dialog sends a general thread', () => {
    const page = read('../pages/discussions/DiscussionsPage.tsx');
    expect(page).toContain("can('discussions', 'create') ? (");
    expect(page).toContain('<OpenDiscussionDialog onClose={() => setNewGeneral(false)} />');
    expect(page).toContain('const general = !recordType || !recordId;');
    expect(page).toContain("...(general ? { kind: 'general' } : { recordType, recordId })");
    // The record panel still opens a thread on its record.
    expect(page).toContain('recordType={recordType}\n          recordId={recordId}');
  });

  it('the list filters by kind and marks a general thread; its page shows no record link', () => {
    const page = read('../pages/discussions/DiscussionsPage.tsx');
    const data = read('../pages/discussions/_data.ts');
    expect(page).toContain('kind: kind || undefined,');
    expect(page).toContain("d.kind === 'general' && (");
    expect(page).toContain('const link = d && !general ? recordLink(d.recordType, d.recordId) : undefined;');
    // QA-c SAL-4: and a record thread links its record only for a reader who opens it.
    expect(page).toContain(
      'const href = link && d?.recordOpen !== false && canOpen(link) ? link : undefined;',
    );
    expect(data).toContain('kind: DiscussionKind;');
    expect(data).toContain('recordType?: string;');
  });
});

describe('EP8 — the 375 px pass', () => {
  it('the start and end of a new event, and the preparation start of a shared occasion, stack on a phone', () => {
    expect(read('../pages/calendar/CalendarPage.tsx')).toContain(
      '<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">\n          <Field label={t(\'calendar.start\')}',
    );
    const shared = read('../pages/marketing/SharedCalendarPage.tsx');
    expect(shared).toContain(
      '<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">\n          <Field label={t(\'mkt.shared.startAt\')}',
    );
    expect(
      shared.match(/grid-cols-1 gap-2 sm:grid-cols-2">\s*<Field label=\{t\('mkt\.shared\.prepStart'\)\}/g),
    ).toHaveLength(2);
    expect(shared).not.toMatch(
      /"grid grid-cols-2 gap-2">\s*<Field label=\{t\('mkt\.shared\.(startAt|prepStart)'\)\}/,
    );
  });

  it('the second-factor row wraps and its manual key breaks', () => {
    const security = read('../pages/me/SecurityPage.tsx');
    expect(security).toContain('<div className="flex flex-wrap items-center justify-between gap-3">');
    expect(security).toContain('className="break-all rounded bg-slate-100 px-2 py-1 text-sm"');
  });
});
