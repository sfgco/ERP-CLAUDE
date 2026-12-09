import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import { govReplySchema, govReturnSchema, govTaskInputSchema, targetChangeSchema } from '@eayni/shared';
import ar from '../locales/ar/common.json';
import { crossedTargetBounds, keepUnfixed, snapshotOf } from '../pages/governance/_form';

/**
 * The owner's second walk of Governance, 2026-12-09 [GOV; DECISIONS §34] — the web's points: a field message and the banner
 * go as soon as the field is fixed (4, Legal's rule — DECISIONS §33 point 6), and «أُخفي … حقل» agrees with its number
 * (5). The web tests run without a DOM, so the pages are checked on their source and the helpers on their output.
 */
const dir = join(__dirname, '..', 'pages', 'governance');
const pages = readdirSync(dir).filter((f) => f.endsWith('.tsx') && f !== '_ui.tsx');
const src = (f: string) => readFileSync(join(dir, f), 'utf8');

describe('GOV walk 2, point 4 — a field message goes once its field is fixed; the banner once none is left', () => {
  it('«أرفق إثبات الإنجاز» goes as soon as a file is attached; the text\'s message stays while it is still short', () => {
    const schema = govReplySchema.merge(govReturnSchema);
    const errors = { attachmentIds: 'أرفق إثبات الإنجاز: ملف واحد على الأقل', text: 'نص الرد قصير: 3 أحرف على الأقل' };
    const refused = { text: 'تم', attachmentIds: [] as string[], reason: '' };
    const at = snapshotOf(errors, refused);
    expect(keepUnfixed(errors, at, refused, schema)).toEqual(errors);
    const attached = { ...refused, attachmentIds: ['0123456789abcdef01234567'] };
    expect(keepUnfixed(errors, at, attached, schema)).toEqual({ text: errors.text });
    expect(keepUnfixed(errors, at, { ...attached, text: 'تم' + 'ت' }, schema)).toEqual({});
  });

  it('an empty «تاريخ التسليم» keeps «مطلوب» until a day is chosen', () => {
    const errors = { dueDate: 'تاريخ التسليم مطلوب' };
    const value = { title: 'مهمة', dueDate: '' };
    const at = snapshotOf(errors, value);
    expect(keepUnfixed(errors, at, value, govTaskInputSchema)).toEqual(errors);
    expect(keepUnfixed(errors, at, { ...value, dueDate: '2026-12-20' }, govTaskInputSchema)).toEqual({});
  });

  it('a crossed target stays flagged while the minimum is still above the maximum, whatever else is wrong', () => {
    const errors = { maxValue: 'الحد الأقصى لا يقل عن الحد الأدنى', reason: 'اذكر سبب التعديل' };
    const value = { minValue: 500, maxValue: 100, reason: '', version: 1 };
    const at = snapshotOf(errors, value);
    expect(keepUnfixed(errors, at, { ...value, maxValue: 200 }, targetChangeSchema, crossedTargetBounds)).toEqual(errors);
    expect(keepUnfixed(errors, at, { ...value, maxValue: 600 }, targetChangeSchema, crossedTargetBounds)).toEqual({ reason: errors.reason });
  });

  it('every Governance form keeps its refusal through useGovRefusal (no message left standing after the fix)', () => {
    const ui = readFileSync(join(dir, '_ui.tsx'), 'utf8');
    expect(ui).toMatch(/export function useGovRefusal/);
    for (const f of pages) {
      expect(src(f), f).not.toMatch(/setErrors\(fieldErrorsFrom/);
      expect(src(f), f).not.toMatch(/useState<Record<string, string>>\(\{\}\)/);
    }
    for (const f of ['TasksPages.tsx', 'NoticesPages.tsx', 'NotesPages.tsx', 'TargetsPages.tsx']) expect(src(f), f).toMatch(/useGovRefusal\(/);
  });
});

describe('GOV walk 2, point 5 — «أُخفي … حقل» agrees with its number', () => {
  it('١ حقل واحد، ٢ حقلان، ٣–١٠ حقول، ١١–٩٩ حقلاً، ١٠٠ حقل', async () => {
    const i18n = i18next.createInstance();
    await i18n.init({ resources: { ar: { common: ar } }, lng: 'ar', defaultNS: 'common', interpolation: { escapeValue: false } });
    const nf = new Intl.NumberFormat('ar-SA');
    const line = (count: number) => i18n.t('gov.hub.omitted', { count, n: nf.format(count) });
    expect(line(1)).toMatch(/^أُخفي حقل واحد /);
    expect(line(2)).toMatch(/^أُخفي حقلان /);
    expect(line(3)).toMatch(/^أُخفي ٣ حقول /);
    expect(line(7)).toMatch(/^أُخفي ٧ حقول /);
    expect(line(10)).toMatch(/^أُخفي ١٠ حقول /);
    expect(line(11)).toMatch(/^أُخفي ١١ حقلاً /);
    expect(line(99)).toMatch(/^أُخفي ٩٩ حقلاً /);
    expect(line(100)).toMatch(/^أُخفي ١٠٠ حقل /);
    expect(src('HubPages.tsx')).toMatch(/t\('gov\.hub\.omitted', \{ count: /);
  });
});
