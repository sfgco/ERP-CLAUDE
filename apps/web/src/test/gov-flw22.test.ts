import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GOV_LETTER_NOTES, GOV_LETTER_TEXT_FIELDS, GOV_LETTER_TRANSITIONS } from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import { LetterNotes } from '@/pages/governance/LettersPages';

/**
 * QA owner FLW-22 (2026-12-24) [GOV §1.7; DECISIONS §34 L7, L9 as amended by §50 FLW-22]: «اللي عدّل نص الخطاب ما يراجعه
 * ولا يرفعه ولا يعيده. ومسودة الخطاب ما يلغيها إلا كاتبها أو مدير الحوكمة.» The rule is the API's
 * (`letters.service.ts`, `gov-flw22.test.ts`); the letter's page offers a step only when the API's `can` says so and says
 * why from the API's `notes`.
 */
const page = readFileSync(join(__dirname, '..', 'pages', 'governance', 'LettersPages.tsx'), 'utf8');
const copy = ar.gov.letters.flw22;

describe('FLW-22 — the letter page follows the API', () => {
  it('the text is the subject and the body; the cancel is the creator’s (or the Governance manager’s), the review Governance’s', () => {
    expect([...GOV_LETTER_TEXT_FIELDS]).toEqual(['subject', 'body']);
    const by = Object.fromEntries(GOV_LETTER_TRANSITIONS.map((t) => [t.code, t.by]));
    expect(by).toMatchObject({ cancel: 'creator', forward: 'governance', return: 'governance' });
  });

  it('every step button is shown only when the API offers it, and the page shows the API’s notes', () => {
    for (const s of ['edit', 'submit', 'forward', 'approve', 'return', 'cancel'])
      expect(page, s).toContain(`{l.can.${s} && (`);
    expect(page).toContain('<LetterNotes notes={l.notes} />');
    expect(page).toContain("t('gov.letters.flw22.writers')");
  });

  it('each note the API may send is said in Arabic; no note, nothing shown', () => {
    expect(renderToStaticMarkup(h(LetterNotes, { notes: [] }))).toBe('');
    const all = renderToStaticMarkup(h(LetterNotes, { notes: [...GOV_LETTER_NOTES] }));
    expect(all).toContain(copy.writer);
    expect(all).toContain(copy.noReviewer);
    expect(all).toContain(copy.cancelByCreator);
    expect(all).not.toMatch(/gov\.letters\.flw22|no_reviewer|cancel_by_creator/);
    // Nobody may review: a warning; the writer and the cancel: information.
    expect(renderToStaticMarkup(h(LetterNotes, { notes: ['no_reviewer'] }))).toContain('bg-amber-50');
    expect(renderToStaticMarkup(h(LetterNotes, { notes: ['writer'] }))).toContain('bg-sky-50');
    for (const text of Object.values(copy)) expect(text).toMatch(/[؀-ۿ]/);
  });
});
