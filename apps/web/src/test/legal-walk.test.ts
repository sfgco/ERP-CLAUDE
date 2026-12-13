import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { legalReplyInputSchema, legalRequestInputSchema } from '@eayni/shared';
import { keepUnfixed, snapshotOf, splitNumbers, unbrokenNumber } from '../pages/legal/_form';

/**
 * The owner's walk of Legal Affairs, 2026-12-07 [LEG; DECISIONS §33] — the findings the web answers: tables that scroll
 * inside their card and request numbers that never wrap (3), left-to-right pieces isolated and one date-time format
 * (4), field messages that go once fixed (6), and the requester's own name on «طلب قانوني جديد» (7). The web tests run
 * without a DOM, so the pages are checked on their source and the helpers on their output.
 */
const dir = join(__dirname, '..', 'pages', 'legal');
const pages = readdirSync(dir).filter((f) => f.endsWith('.tsx') && f !== '_ui.tsx');
const src = (f: string) => readFileSync(join(dir, f), 'utf8');
const ui = readFileSync(join(dir, '_ui.tsx'), 'utf8');

describe('LEG walk 3 — tables stay in their card; a request number is never cut', () => {
  it('every Legal table is the Legal table, which takes no width from its content', () => {
    for (const f of pages) expect(src(f), f).not.toMatch(/<Table\b/);
    expect(ui).toMatch(/className="w-0 min-w-full"[^>]*>\s*<Table \{\.\.\.props\} \/>/);
    for (const f of ['RequestsPages.tsx', 'MailPages.tsx', 'InboundPages.tsx', 'SummaryPages.tsx']) expect(src(f), f).toContain('<LegalTable');
  });

  it('a number is drawn by LegalNumber (left to right, nowrap); plain texts keep every number whole', () => {
    expect(ui).toMatch(/whitespace-nowrap font-mono/);
    // No page prints a request number bare any more.
    for (const f of pages) expect(src(f), f).not.toMatch(/^\s*\{(r|m|x|one\.data\.request)\.number\}\s*$/m);
    expect(src('SummaryPages.tsx')).toContain("key === 'number' ? <LegalNumber");
    expect(splitNumbers('رد: LEG-2026-00002 · رمز · عنوان')).toEqual([
      { text: 'رد: ', number: false },
      { text: 'LEG-2026-00002', number: true },
      { text: ' · رمز · عنوان', number: false },
    ]);
    expect(splitNumbers('LEG-2026-00001 و LEG-2026-00012').filter((p) => p.number).map((p) => p.text)).toEqual(['LEG-2026-00001', 'LEG-2026-00012']);
    expect(splitNumbers('بلا رقم')).toEqual([{ text: 'بلا رقم', number: false }]);
    // A page title is plain text: a word joiner after each hyphen keeps the number on one line.
    expect(unbrokenNumber('LEG-2026-00002')).toBe('LEG-⁠2026-⁠00002');
    expect(src('RequestsPages.tsx')).toContain('unbrokenNumber(r.number)');
    expect(src('ResendPage.tsx')).toContain('unbrokenNumber(r.number)');
  });
});

describe('LEG walk 4 — mixed-direction lines', () => {
  it('only the Legal UI helpers format a date; each time is an isolated piece', () => {
    for (const f of pages) expect(src(f), f).not.toMatch(/formatDate(Time)?\(|usePrefs/);
    expect(ui).toMatch(/<bdi className="whitespace-nowrap">\{formatDateTime\(at\)\}<\/bdi>/);
    for (const f of ['MailPages.tsx', 'InboundPages.tsx', 'RequestsPages.tsx']) expect(src(f), f).toContain('<When at=');
  });

  it("the reply card's line isolates the sender's address, the time and «النسخة n»", () => {
    expect(src('RequestsPages.tsx')).toContain("{x.kind === 'officer_reply' ? <bdi>{x.byNameAr}</bdi> : <Ltr>{x.from}</Ltr>} — <When at={x.at} /> — <VersionTag n={x.version} />");
    // Addresses on the outbox and the unmatched replies are isolated left-to-right pieces, not dir on a whole cell.
    for (const f of ['MailPages.tsx', 'InboundPages.tsx']) {
      expect(src(f), f).toContain('<Ltr');
      expect(src(f), f).not.toMatch(/<span dir="ltr"/);
    }
  });
});

describe('LEG walk 6 — a field message goes once its field is valid; the banner once none is left', () => {
  const value = { type: 'contract_review', title: 'x', details: '', priority: 'normal', attachmentIds: [] as string[] };
  const errors = { title: 'عنوان الطلب قصير: 3 أحرف على الأقل', details: 'تفاصيل الطلب مطلوبة' };
  const refused = snapshotOf(errors, value);

  it('nothing goes before the user changes a field', () => {
    expect(keepUnfixed(errors, refused, value, legalRequestInputSchema)).toEqual(errors);
  });
  it('the fixed field loses its message; the other keeps its own; a still-short value keeps it', () => {
    expect(keepUnfixed(errors, refused, { ...value, title: 'مراجعة عقد' }, legalRequestInputSchema)).toEqual({ details: errors.details });
    expect(keepUnfixed(errors, refused, { ...value, title: 'xy' }, legalRequestInputSchema)).toEqual(errors);
  });
  it('all fixed: no message is left (the hook then clears the banner)', () => {
    expect(keepUnfixed(errors, refused, { ...value, title: 'مراجعة عقد', details: 'بنود العقد' }, legalRequestInputSchema)).toEqual({});
    expect(ui).toContain("if (!Object.keys(left).length) setRefusal('');");
  });
  it('a server-only message (the size of a file) stays until its field changes', () => {
    const big = { attachmentIds: 'الملف أكبر من الحد' };
    const v = { body: 'نص الرد', outcome: 'none', attachmentIds: ['a'.repeat(24)] };
    const snap = snapshotOf(big, v);
    expect(keepUnfixed(big, snap, { ...v, body: 'نص آخر' }, legalReplyInputSchema)).toEqual(big);
    expect(keepUnfixed(big, snap, { ...v, attachmentIds: [] }, legalReplyInputSchema)).toEqual({});
  });
  it('every Legal form uses it', () => {
    for (const f of ['RequestsPages.tsx', 'ResendPage.tsx', 'RequestActions.tsx', 'InboundPages.tsx']) {
      expect(src(f), f).toContain('useLegalRefusal(');
      expect(src(f), f).not.toMatch(/fieldErrorsFrom|setErrors\(/);
    }
  });
});

describe('LEG walk 7 — «اسم مقدم الطلب» is the signed-in user', () => {
  it('the new-request page shows the name the server gives, read-only', () => {
    const page = src('RequestsPages.tsx');
    expect(page).toContain('<bdi data-legal-requester>{m.userNameAr}</bdi>');
    expect(page).not.toContain('requesterAuto');
    // A read-only line, not a field the user could type in.
    expect(page).not.toMatch(/requesterNameAr['"]?\s*[:,]\s*form/);
    const locale = JSON.parse(readFileSync(join(__dirname, '..', 'locales', 'ar', 'common.json'), 'utf8'));
    expect(locale.legal.new.requesterAuto).toBeUndefined();
  });
});

describe('LEG — «الإدارة التنفيذية» is not a sending department (DECISIONS §38.2)', () => {
  it('the settings page offers only the server\'s departments, and names a code saved before it left the options', () => {
    const settings = src('SettingsPage.tsx');
    // The boxes are the server's list (which leaves «الإدارة التنفيذية» out); the page adds none of its own.
    expect(settings).toMatch(/<DepartmentChecks options=\{departments\}/);
    expect(settings).not.toMatch(/'executive'/);
    // A saved code that is no longer offered is named from the platform's department names, then leaves on save.
    expect(settings).toMatch(/LEGAL_SENDER_DEFAULT_NAMES_AR\[c\] \?\? \(DEPARTMENT_NAMES_AR as Record<string, string>\)\[c\]/);
    // Its words fit a department that exists but is not offered, as well as one that left the org chart.
    const ar = JSON.parse(readFileSync(join(__dirname, '..', 'locales', 'ar', 'common.json'), 'utf8'));
    expect(ar.legal.settings.missingDepartments).toBe('محفوظة وليست بين الإدارات التي يمكن اختيارها: {{names}} — تُزال عند الحفظ');
  });
});
