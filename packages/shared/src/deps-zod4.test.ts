import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  DATE_REQUIRED,
  INVALID_DATE,
  NOT_A_CALENDAR_DAY,
  calendarDaySchema,
  optionalAr,
  paginationSchema,
  partialAr,
  requiredAr,
  strictDateSchema,
  zodIssues,
} from './schemas/common';
import { govDay, govNeed, govTaskInputSchema } from './schemas/governance';
import { itHalalas, itNeed } from './schemas/it';
import { itAssetMoveSchema } from './schemas/itAssets';
import { legalNeed } from './schemas/legal';
import { prcOrderInputSchema, prcOrderLineInputSchema } from './schemas/procurementOrders';
import { departmentUpdateSchema } from './schemas/org';
import { updateNewsSchema } from './schemas/news';
import { bdProjectUpdateSchema, bdPlanInputSchema } from './schemas/bd';
import { setFinSettingSchema } from './schemas/finance';
import { issueOpsMonthlyReportSchema } from './schemas/opsCoding';
import { itPreventiveDaysSchema } from './schemas/itAssets';

/**
 * zod 4 (`infra-deps-zod4`, DECISIONS §48): the Arabic answers of the shared schemas, pinned word for word on zod 3
 * before the upgrade and unchanged after it. zod's own English defaults (a field with no Arabic words of its own) are
 * not pinned — zod 4 words them differently — only that they stay English, so the API headline stays «بيانات غير صالحة».
 */
const AR = /[\u0600-\u06FF]/;
/** Each issue as `path=message`, zod's English defaults as `<zod>`. */
const answers = (schema: z.ZodTypeAny, input: unknown): string[] => {
  const r = schema.safeParse(input);
  if (r.success) throw new Error(`accepted: ${JSON.stringify(r.data)}`);
  return r.error.issues.map((i) => `${i.path.join('.')}=${AR.test(i.message) ? i.message : '<zod>'}`);
};

describe('zod 4 — required and wrong-kind values answer in the field’s own Arabic words [DECISIONS §48]', () => {
  it('requiredAr / itNeed / govNeed / legalNeed: missing → the «required» words, the wrong kind → the «type» words', () => {
    for (const need of [requiredAr, itNeed, govNeed, legalNeed]) {
      const s = z.string(need('الاسم مطلوب', 'الاسم نص'));
      expect(answers(s, undefined)).toEqual(['=الاسم مطلوب']);
      expect(answers(s, null)).toEqual(['=الاسم نص']);
      expect(answers(s, 5)).toEqual(['=الاسم نص']);
      expect(answers(z.number(need('العدد مطلوب')), 'abc')).toEqual(['=العدد مطلوب']);
      expect(answers(z.array(z.string(), need('القائمة مطلوبة', 'القائمة قائمة')), 'x')).toEqual([
        '=القائمة قائمة',
      ]);
      expect(answers(z.enum(['a', 'b'], need('اختر النوع', 'النوع نص')), undefined)).toEqual(['=اختر النوع']);
      expect(answers(z.enum(['a', 'b'], need('اختر النوع', 'النوع نص')), 7)).toEqual(['=النوع نص']);
      // A value of the right kind outside the list keeps zod's own words, as it did on zod 3.
      expect(answers(z.enum(['a', 'b'], need('اختر النوع', 'النوع نص')), 'c')).toEqual(['=<zod>']);
      // The checks keep their own messages; one without words keeps zod's.
      expect(answers(z.string(need('الاسم مطلوب')).min(3, 'الاسم قصير'), 'ab')).toEqual(['=الاسم قصير']);
      expect(answers(z.string(need('الاسم مطلوب')).min(3), 'ab')).toEqual(['=<zod>']);
    }
  });

  it('an amount: missing, typed as text, a fraction of a halala', () => {
    expect(answers(itHalalas(), undefined)).toEqual(['=المبلغ مطلوب']);
    expect(answers(itHalalas(), 'مئة')).toEqual(['=المبلغ رقم']);
    expect(answers(itHalalas(), 1.5)).toEqual(['=المبلغ بالهللات عدد صحيح']);
    expect(answers(itHalalas(), -1)).toEqual(['=المبلغ لا يكون سالباً']);
  });

  it('a field with only a «wrong kind» message: the wrong kind is Arabic, the missing value keeps zod’s own words', () => {
    const line = { description: 'ورق مقوى', quantity: 2, unit: 'طن', unitPriceHalalas: 'مئة' };
    expect(answers(prcOrderLineInputSchema, line)).toEqual(['unitPriceHalalas=المبلغ رقم']);
    expect(answers(prcOrderLineInputSchema, { ...line, unitPriceHalalas: undefined })).toEqual([
      'unitPriceHalalas=<zod>',
    ]);
    // The refine of the line, on its own path.
    expect(
      answers(prcOrderLineInputSchema, {
        ...line,
        unitPriceHalalas: 100,
        quantity: 1.5,
        registryType: 'حاوية',
      }),
    ).toEqual(['quantity=عدد الحاويات عدد صحيح']);
    expect(
      answers(prcOrderInputSchema, {
        lines: [],
        vatRatePercent: 'خمسة عشر',
        expectedDeliveryDate: '2026-12-24',
      }),
    ).toEqual(expect.arrayContaining(['lines=بند واحد على الأقل', 'vatRatePercent=نسبة الضريبة رقم']));
  });
});

describe('zod 4 — the rest of the shapes: lists, refines, days, dates, defaults [DECISIONS §48]', () => {
  it('a governance task: everything missing, then each kind of mistake', () => {
    expect(answers(govTaskInputSchema, undefined)).toEqual(['=بيانات المهمة مطلوبة']);
    expect(answers(govTaskInputSchema, {})).toEqual([
      'title=عنوان المهمة مطلوب',
      'departmentId=اختر الإدارة',
      'assigneeUserIds=اختر الموظف المسؤول',
      'details=تفاصيل المهمة مطلوبة',
      'priority=اختر الأولوية: عادي أو عاجل',
      'dueDate=تاريخ التسليم مطلوب',
    ]);
    const ok = {
      title: 'مراجعة السجل',
      departmentId: '507f1f77bcf86cd799439011',
      assigneeUserIds: ['507f1f77bcf86cd799439012'],
      details: 'مراجعة سجل العملاء',
      priority: 'normal',
      dueDate: '2026-12-31',
    };
    expect(govTaskInputSchema.parse(ok)).toEqual({ ...ok, attachmentIds: [] });
    expect(answers(govTaskInputSchema, { ...ok, title: 'ab' })).toEqual([
      'title=عنوان المهمة قصير: 3 أحرف على الأقل',
    ]);
    expect(answers(govTaskInputSchema, { ...ok, title: '   ' })).toEqual(['title=عنوان المهمة مطلوب']);
    expect(answers(govTaskInputSchema, { ...ok, title: 5 })).toEqual(['title=عنوان المهمة مطلوب']);
    expect(answers(govTaskInputSchema, { ...ok, priority: 'very' })).toEqual([
      'priority=اختر الأولوية: عادي أو عاجل',
    ]);
    expect(answers(govTaskInputSchema, { ...ok, priority: 3 })).toEqual([
      'priority=اختر الأولوية: عادي أو عاجل',
    ]);
    expect(answers(govTaskInputSchema, { ...ok, assigneeUserIds: [] })).toEqual([
      'assigneeUserIds=اختر الموظف المسؤول: موظف واحد على الأقل',
    ]);
    expect(
      answers(govTaskInputSchema, { ...ok, assigneeUserIds: ['x', '507f1f77bcf86cd799439012', 'y'] }),
    ).toEqual(['assigneeUserIds.0=موظف غير صالح', 'assigneeUserIds.2=موظف غير صالح']);
    expect(answers(govTaskInputSchema, { ...ok, dueDate: '2026-02-30' })).toEqual([
      `dueDate=${NOT_A_CALENDAR_DAY}`,
    ]);
    expect(answers(govTaskInputSchema, { ...ok, dueDate: '31/12/2026' })).toEqual([
      'dueDate=تاريخ التسليم بصيغة سنة-شهر-يوم',
    ]);
    expect(answers(govTaskInputSchema, { ...ok, dueDate: '' })).toEqual(['dueDate=تاريخ التسليم مطلوب']);
    // Not a strict object: an unknown key is dropped.
    expect(govTaskInputSchema.parse({ ...ok, extra: 1 })).not.toHaveProperty('extra');
  });

  it('a discriminated union: an unknown or missing kind answers its one Arabic sentence; a known kind its fields', () => {
    const which = 'اختر الحركة: تسليم أو استرداد أو نقل أو تغيير الحالة أو استبعاد';
    expect(answers(itAssetMoveSchema, {})).toEqual([`kind=${which}`]);
    expect(answers(itAssetMoveSchema, { kind: 'lend' })).toEqual([`kind=${which}`]);
    expect(answers(itAssetMoveSchema, 'assign')).toEqual([`=${which}`]);
    expect(answers(itAssetMoveSchema, { kind: 'assign' })).toEqual(['employeeId=اختر الموظف المستلم']);
    expect(answers(itAssetMoveSchema, { kind: 'status', status: 'broken', reason: 'ab' })).toEqual([
      'status=الحالة: يعمل، يحتاج صيانة، تالف',
      'reason=اذكر السبب',
    ]);
    expect(answers(itAssetMoveSchema, { kind: 'retire', reason: 'سبب كاف', extra: true })).toEqual([
      '=<zod>',
    ]);
  });

  it('days and dates: the shape, a day the calendar does not have, a required date left out', () => {
    expect(answers(calendarDaySchema('التاريخ بصيغة سنة-شهر-يوم'), '2026/12/01')).toEqual([
      '=التاريخ بصيغة سنة-شهر-يوم',
    ]);
    expect(answers(calendarDaySchema('التاريخ بصيغة سنة-شهر-يوم'), '2026-13-01')).toEqual([
      `=${NOT_A_CALENDAR_DAY}`,
    ]);
    expect(answers(calendarDaySchema('التاريخ بصيغة سنة-شهر-يوم'), '2027-02-29')).toEqual([
      `=${NOT_A_CALENDAR_DAY}`,
    ]);
    expect(answers(calendarDaySchema('x', itNeed('تاريخ البداية مطلوب')), undefined)).toEqual([
      '=تاريخ البداية مطلوب',
    ]);
    expect(answers(govDay('موعد المعالجة'), 20261224)).toEqual(['=موعد المعالجة مطلوب']);
    expect(answers(strictDateSchema, undefined)).toEqual([`=${DATE_REQUIRED}`]);
    expect(answers(strictDateSchema, 'غداً')).toEqual([`=${INVALID_DATE}`]);
    expect(answers(strictDateSchema, '2026-02-30T10:00:00+03:00')).toEqual([`=${NOT_A_CALENDAR_DAY}`]);
    expect(answers(strictDateSchema, true)).toEqual([`=${INVALID_DATE}`]);
    expect(answers(strictDateSchema.optional(), 'x')).toEqual([`=${INVALID_DATE}`]);
    expect(strictDateSchema.optional().parse(undefined)).toBeUndefined();
    expect(strictDateSchema.parse('2026-12-24')).toEqual(new Date('2026-12-24T00:00:00.000Z'));
  });

  it('defaults fill what is left out, and the coerced numbers of a query keep their checks', () => {
    expect(paginationSchema.parse({})).toEqual({ page: 1, limit: 25 });
    expect(paginationSchema.parse({ page: '3', limit: '10' })).toEqual({ page: 3, limit: 10 });
    expect(answers(paginationSchema, { page: '0', limit: 'all' })).toEqual(['page=<zod>', 'limit=<zod>']);
    expect(prcOrderInputSchema.shape.vatRatePercent.parse(undefined)).toBe(15);
  });
});

describe('zod 4 — what zod 3 did that zod 4 does otherwise, kept as zod 3 did it [DECISIONS §48]', () => {
  it('an edit (`partialAr`, `optionalAr`) leaves out what it does not send — zod 4 alone would fill in the defaults', () => {
    expect(departmentUpdateSchema.parse({})).toEqual({});
    expect(departmentUpdateSchema.parse({ nameAr: 'التشغيل' })).toEqual({ nameAr: 'التشغيل' });
    expect(departmentUpdateSchema.parse({ active: false })).toEqual({ active: false });
    expect(updateNewsSchema.parse({})).toEqual({});
    expect(bdProjectUpdateSchema.parse({ reason: 'تعديل الموعد' })).toEqual({ reason: 'تعديل الموعد' });
  });

  it('`optionalAr` / `partialAr` refuse a check written after `.default()` — it would leave with the default', () => {
    const listed = z
      .array(z.string())
      .default([])
      .refine((v) => v.length <= 1, 'عنصر واحد بالكثير');
    expect(() => optionalAr(listed)).toThrow('a check written after a default');
    expect(() => z.object({ tags: listed }).apply(partialAr)).toThrow('a check written after a default');
    const before = z
      .array(z.string())
      .refine((v) => v.length <= 1, 'عنصر واحد بالكثير')
      .default([]);
    expect(optionalAr(before).safeParse(['a', 'b']).success).toBe(false);
    expect(optionalAr(before).parse(undefined)).toBeUndefined();
  });

  it('a setting’s value may be left out at the route; the setting’s own schema answers for it', () => {
    expect(setFinSettingSchema.parse({})).toEqual({});
  });

  it('`.apply(strictAr, …)`: an unknown key answers the object’s own words', () => {
    expect(answers(issueOpsMonthlyReportSchema, { period: '2026-11', code: 'OPS-1' })).toEqual([
      '=لا يُقبل رقم أو حقل غير معروف: النظام يحسب التقرير ويصدر رمزه',
    ]);
  });

  it('a record’s bad key answers the key’s own words', () => {
    expect(answers(itPreventiveDaysSchema, { 'Not A Type': 30 })).toEqual([
      'Not A Type=نوع الجهاز غير معروف',
    ]);
    expect(answers(itPreventiveDaysSchema, { laptop: 'شهر' })).toEqual(['laptop=عدد الأيام رقم']);
  });

  it('`zodIssues`: a wrong kind answers once; a list’s size comes before its items', () => {
    const wrong = z.object({
      name: z.string(requiredAr('الاسم مطلوب')).min(1, 'الاسم مطلوب'),
      ids: z.array(z.string()).max(2, 'اثنان على الأكثر'),
    });
    const r = wrong.safeParse({ name: [], ids: 'abc' });
    expect(r.success).toBe(false);
    const listed = zodIssues(r.error!.issues).map(
      (i) => `${i.path.join('.')}=${AR.test(i.message) ? i.message : '<zod>'}`,
    );
    expect(listed).toEqual(['name=الاسم مطلوب', 'ids=<zod>']);
    const pair = z.array(z.string().regex(/^\d+$/, 'رقم فقط')).min(3, 'ثلاثة على الأقل');
    const p = pair.safeParse(['x', '1']);
    expect(zodIssues(p.error!.issues).map((i) => `${i.path.join('.')}=${i.message}`)).toEqual([
      '=ثلاثة على الأقل',
      '0=رقم فقط',
    ]);
  });

  it('known difference: a fraction for a whole number answers «عدد صحيح» alone — zod 3 added the range after it', () => {
    expect(answers(bdPlanInputSchema, { year: 1.5, title: 'خطة التشغيل' })).toEqual(['year=السنة عدد صحيح']);
  });
});
