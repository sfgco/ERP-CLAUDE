import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import { govReplySchema, govReturnSchema, govTaskInputSchema, targetChangeSchema } from '@eayni/shared';
import ar from '../locales/ar/common.json';
import { ApiError } from '../lib/api';
import { fieldErrorsFrom } from '../lib/errors';
import { bannerAfter, crossedTargetBounds, keepUnfixed, snapshotOf } from '../pages/governance/_form';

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

describe('GOV approval, point 1 — the top banner follows the fields: the next one still wrong, or nothing', () => {
  /** The refusal the API sends for a body (`core/http/errors.ts`): the first Arabic field message heads it, every one in details. */
  const refusalOf = (value: Record<string, unknown>) => {
    const parsed = govTaskInputSchema.safeParse(value);
    if (parsed.success) throw new Error('the body passes');
    const details = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return new ApiError(400, 'validation_error', details.find((d) => /[؀-ۿ]/.test(d.message))!.message, details);
  };
  const empty = { title: '', departmentId: '', assigneeUserIds: [] as string[], details: '', priority: '', dueDate: '', attachmentIds: [] as string[] };

  it('«عنوان المهمة مطلوب» leaves the banner once the title is typed; the next field still wrong takes its place; none left — no banner', () => {
    const e = refusalOf(empty);
    expect(e.message).toBe('عنوان المهمة مطلوب');
    let errors = fieldErrorsFrom(e);
    const at = snapshotOf(errors, empty);
    let banner = e.message;
    const edit = (value: Record<string, unknown>) => {
      errors = keepUnfixed(errors, at, value, govTaskInputSchema);
      banner = bannerAfter(banner, errors);
    };
    const titled = { ...empty, title: 'مراجعة سجل العقود' };
    edit(titled);
    expect(errors.title).toBeUndefined();
    expect(banner).not.toBe('عنوان المهمة مطلوب');
    expect(banner).toBe(Object.values(errors)[0]);
    // Fixing a field the banner does not name leaves the banner as it is.
    const before = banner;
    expect(Object.keys(errors).find((k) => errors[k] === before)).not.toBe('details');
    edit({ ...titled, details: 'تفاصيل المهمة التجريبية' });
    expect(errors.details).toBeUndefined();
    expect(banner).toBe(before);
    edit({ ...titled, details: 'تفاصيل المهمة التجريبية', departmentId: '0123456789abcdef01234567', assigneeUserIds: ['0123456789abcdef01234568'], priority: 'normal', dueDate: '2026-12-20' });
    expect(errors).toEqual({});
    expect(banner).toBe('');
  });

  it('a headline on a line («… (البند ٢)») stays while its field is wrong', () => {
    expect(bannerAfter('اسم المرفق مطلوب (البند 2)', { attachmentIds: 'اسم المرفق مطلوب', title: 'عنوان المهمة مطلوب' })).toBe('اسم المرفق مطلوب (البند 2)');
    expect(bannerAfter('اسم المرفق مطلوب (البند 2)', { title: 'عنوان المهمة مطلوب' })).toBe('عنوان المهمة مطلوب');
    expect(bannerAfter('بيانات غير صالحة', {})).toBe('');
  });

  it('every Governance form\'s banner goes through the hook, which moves it with the fields and drops a refusal that names no field on the first edit', () => {
    const ui = readFileSync(join(dir, '_ui.tsx'), 'utf8');
    expect(ui).toMatch(/setRefusal\(\(r\) => bannerAfter\(r, left\)\)/);
    expect(ui).toMatch(/if \(refusal && key !== refusedAt\.current\) setRefusal\(''\)/);
    // The other banners belong to one-field cards and report pickers that clear on edit.
    for (const f of pages) {
      const own = src(f).match(/const \[(refusal|error), set(Refusal|Error)\] = useState\(''\)/g) ?? [];
      if (own.length) expect(src(f), f).toMatch(/set(Refusal|Error)\(''\)/);
    }
  });
});
