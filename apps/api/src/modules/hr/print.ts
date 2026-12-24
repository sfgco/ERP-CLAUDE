import {
  APPRAISAL_CYCLE_KIND_AR,
  APPRAISAL_STATE_AR,
  CONTRACT_TYPE_AR,
  DISCIPLINARY_STATE_AR,
  EMPLOYMENT_TYPE_AR,
  IMPROVEMENT_PLAN_STATE_AR,
  INVESTIGATION_MODE_AR,
  OFFER_STATE_AR,
  SETTLEMENT_STATE_AR,
  WAGE_PERIOD_AR,
  type AppraisalHrIndicator,
  type AppraisalHrIndicatorKey,
  type AppraisalHrWeightKey,
  type DisciplinaryState,
} from '@eayni/shared';
import { Department, Position } from '../../core/org/model';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import {
  printDate,
  printDateTime,
  printDocument,
  printSar,
  registerPrintable,
  type PrintSection,
} from '../../core/print/service';
import { Offer } from './recruitment.model';
import { offerDetail } from './recruitment.routes';
import { detail, offboardingOrThrow } from './offboarding.routes';
import { appraisalDetail, disciplineDetail, visibleAction, visibleAppraisal } from './performance.routes';
import { appraisalHrIndicators } from './appraisalIndicators';

/**
 * HR's documents as PDF [HR §3.2, §3.7, §3.10; DECISIONS §22, §52 ط], read as their pages read them and audited as
 * sensitive downloads (salaries, appraisals and penalties — HR §6, golden rule 4):
 * - «عرض العمل» (HR §3.2.8), for the readers of the offer (`hr.offers` view, the department's scope); the salary and
 *   allowances only for HR, as on the page;
 * - «المخالصة النهائية» (HR §3.10), the settlement of an end of service, for those the page shows it to (HR, Finance and
 *   the employee himself — `redact`), once computed;
 * - «نموذج تقييم الأداء» (HR §3.7), for the readers of the appraisal's page (`visibleAppraisal`), with «مؤشرات الموارد
 *   البشرية» exactly as that reader's card shows them (DECISIONS §52 ي: none for a reader without the card, no attendance
 *   figure for one who may not see the employee's attendance, no score while the owner's weights are empty);
 * - «خطاب الإنذار أو الجزاء» (HR §3.7), for the readers of the action's page (`visibleAction`).
 */
const label = <K extends string>(map: Record<K, string>, k: unknown) =>
  k ? (map[k as K] ?? String(k)) : null;

registerPrintable({
  kind: 'hr.offer',
  resource: 'hr.offers',
  permission: { resource: 'hr.offers', action: 'view' },
  sensitive: true,
  async build(req, id) {
    const o = await Offer.findOne({ _id: id, deletedAt: null });
    if (!o) throw notFound('العرض غير موجود');
    if (req.authz!.scope === 'department' && !req.authz!.departmentIds.includes(String(o.departmentId)))
      throw notFound('العرض غير موجود');
    const d = (await offerDetail(req, o)) as Record<string, unknown> & {
      applicant: { fullNameAr?: string } | null;
      departmentName?: string;
      positionTitle?: string;
    };
    const allowances = (d.allowances as { type?: string; amountHalalas?: number }[] | undefined) ?? [];
    const html = await printDocument(req, {
      title: 'عرض عمل',
      code: o.number,
      ribbon: ['approved', 'sent', 'accepted', 'contracted', 'onboarded'].includes(o.state)
        ? null
        : label(OFFER_STATE_AR, o.state),
      pairs: [
        ['المتقدم', d.applicant?.fullNameAr],
        ['الإدارة', d.departmentName],
        ['الوظيفة', d.positionTitle],
        ['نوع التوظيف', label(EMPLOYMENT_TYPE_AR, o.employmentType)],
        ['نوع العقد', label(CONTRACT_TYPE_AR, o.contractType)],
        ['مدة العقد (أشهر)', o.durationMonths],
        ['تاريخ المباشرة', printDate(o.startDate)],
        ['فترة التجربة (يوم)', o.probationDays || null],
        ['دورية الأجر', label(WAGE_PERIOD_AR, o.wagePeriod)],
        ['الراتب الأساسي', printSar(d.basicSalaryHalalas as number | undefined)],
        ['صلاحية العرض حتى', printDate(o.validUntil)],
        ['الحالة', label(OFFER_STATE_AR, o.state)],
      ],
      sections: [
        { title: 'وصف العمل', text: o.workDescription },
        {
          title: 'البدلات',
          table: {
            head: ['البدل', 'المبلغ'],
            rows: allowances.map((a) => [a.type, printSar(a.amountHalalas)]),
          },
        },
        { title: 'ملاحظات', text: o.notes },
      ],
      signatures: ['الموارد البشرية', 'المتقدم (القبول)'],
    });
    return { html, resourceId: String(o._id) };
  },
});

registerPrintable({
  kind: 'hr.settlement',
  resource: 'hr.offboarding',
  permission: { resource: 'hr.offboarding', action: 'view' },
  sensitive: true,
  async build(req, id) {
    const o = await offboardingOrThrow(req, id);
    const d = (await detail(req, o)) as Record<string, unknown> & {
      employee: { fullNameAr?: string; employeeNumber?: string } | null;
      departmentName?: string;
      reasonLabel?: string;
    };
    const s = d.settlement as
      | {
          state?: string;
          lines?: {
            labelAr: string;
            kind: string;
            amountHalalas: number;
            basisAr?: string;
            articleAr?: string;
          }[];
          earningsHalalas?: number;
          deductionsHalalas?: number;
          netHalalas?: number;
          serviceYears?: number;
          serviceDays?: number;
          approvedAt?: Date;
          provisional?: boolean;
        }
      | undefined;
    if (!s) throw forbidden('المخالصة يطّلع عليها الموظف والموارد البشرية والمالية');
    if (!s.lines?.length) throw badRequest('لم تُحسب المخالصة بعد');
    const html = await printDocument(req, {
      title: 'المخالصة النهائية',
      code: o.number,
      ribbon:
        s.state === 'pending' || s.state === 'computed'
          ? `${label(SETTLEMENT_STATE_AR, s.state)} — غير معتمدة`
          : null,
      pairs: [
        ['الموظف', d.employee?.fullNameAr],
        ['الرقم الوظيفي', d.employee?.employeeNumber],
        ['الإدارة', d.departmentName],
        ['سبب انتهاء الخدمة', d.reasonLabel],
        ['آخر يوم عمل', printDate(o.lastWorkingDay)],
        ['مدة الخدمة (سنة)', s.serviceYears],
        ['مدة الخدمة (يوم)', s.serviceDays],
        ['حالة المخالصة', label(SETTLEMENT_STATE_AR, s.state)],
        ['تاريخ الاعتماد', printDate(s.approvedAt)],
        ['حسابات مؤقتة', s.provisional ? 'نعم — مؤقت حتى اعتماد الموارد البشرية' : null],
      ],
      sections: [
        {
          title: 'بنود المخالصة',
          table: {
            head: ['البند', 'النوع', 'المبلغ', 'الأساس', 'المادة'],
            rows: s.lines.map((l) => [
              l.labelAr,
              l.kind === 'earning' ? 'مستحق' : 'حسم',
              printSar(l.amountHalalas),
              l.basisAr,
              l.articleAr,
            ]),
            foot: [
              ['إجمالي المستحقات', '', printSar(s.earningsHalalas), '', ''],
              ['إجمالي الحسومات', '', printSar(s.deductionsHalalas), '', ''],
              ['الصافي', '', printSar(s.netHalalas), '', ''],
            ],
          },
        },
      ],
      signatures: ['الموظف', 'الموارد البشرية', 'المالية'],
    });
    return { html, resourceId: String(o._id) };
  },
});

// ---- «نموذج تقييم الأداء» and «خطاب الإنذار أو الجزاء» [HR §3.7; DECISIONS §52 ط, ي] ----------------------------
const pct = (bp: number | null | undefined) => (typeof bp === 'number' ? `${Math.round(bp) / 100}%` : null);
/** The log's actor as the page shows it (`actorLabel`): the account's email, or «النظام». */
const actorAr = (email: string | null | undefined) => (email === 'system' ? 'النظام' : email);
type LogEvent = {
  type: string;
  toState?: string | null;
  note?: string | null;
  actorEmail?: string | null;
  at: Date;
};
const logSection = (
  events: LogEvent[],
  eventAr: Record<string, string>,
  stateAr: Record<string, string>,
): PrintSection => ({
  title: 'سجل الإجراءات',
  table: {
    head: ['التاريخ', 'الإجراء', 'الحالة بعده', 'بواسطة', 'الملاحظة'],
    rows: events.map((e) => [
      printDateTime(e.at),
      eventAr[e.type] ?? e.type,
      e.toState ? (stateAr[e.toState] ?? e.toState) : null,
      actorAr(e.actorEmail),
      e.note,
    ]),
  },
});

/** The appraisal's history labels, as its page shows them (`performance.events`). */
const APPRAISAL_EVENT_AR: Record<string, string> = {
  created: 'إنشاء',
  scored: 'تسجيل الدرجات',
  submit: 'تسليم',
  return: 'إعادة للمدير',
  approve: 'اعتماد',
  acknowledge: 'إقرار الموظف',
  cancel: 'إلغاء',
  reviewed: 'مراجعة',
  closed: 'إغلاق',
  updated: 'تعديل',
  progress: 'تحديث الإنجاز',
};
/** «مؤشرات الموارد البشرية» labels, as the card shows them (`performance.hrIndicators`). */
const INDICATOR_AR: Record<AppraisalHrIndicatorKey, string> = {
  lateDays: 'أيام التأخير',
  lateMinutes: 'دقائق التأخير',
  absentDays: 'أيام الغياب',
  missingPunchDays: 'نسيان البصمة (حضور أو انصراف)',
  correctionRequests: 'طلبات تعديل البصمة',
  workedMinutes: 'الساعات الفعلية',
  requiredMinutes: 'الساعات المطلوبة',
  disciplinaryActions: 'الإنذارات والجزاءات',
  leaveDays: 'الإجازات حسب النوع',
  trainingsCompleted: 'الدورات المكتملة',
  lateRequests: 'الطلبات المتأخرة عن مهلتها',
};
const WEIGHT_AR: Record<AppraisalHrWeightKey, string> = {
  lateDays: 'أيام التأخير',
  lateMinutes: 'دقائق التأخير',
  absentDays: 'أيام الغياب',
  missingPunchDays: 'نسيان البصمة',
  correctionRequests: 'طلبات تعديل البصمة',
  hoursShortfall: 'ساعات النقص عن المطلوب',
  disciplinaryActions: 'الإنذارات والجزاءات',
  lateRequests: 'الطلبات المتأخرة',
  trainingsCompleted: 'الدورات المكتملة',
};
const days = (n: number) => `${n} يوم`;
/** A figure as the card shows it: hours for the worked and required time, minutes, days, or the count. */
function indicatorValue(i: AppraisalHrIndicator): string {
  if (i.key === 'workedMinutes' || i.key === 'requiredMinutes') return `${Math.round(i.value / 6) / 10} ساعة`;
  if (i.unit === 'minutes') return `${i.value} دقيقة`;
  if (i.unit === 'days') return days(i.value);
  return String(i.value);
}
/** The breakdown (leaves by type, actions by kind) and the records behind the figure, as the card lists them. */
const indicatorDetail = (i: AppraisalHrIndicator) =>
  [
    ...(i.breakdown ?? []).map((b) => `${b.labelAr}: ${i.unit === 'days' ? days(b.value) : b.value}`),
    ...(i.records ?? []).map((r) => r.label),
  ].join('، ');

type TemplateShape = {
  sections: {
    titleAr: string;
    weightBp: number;
    criteria: { key: string; labelAr: string; weightBp: number }[];
  }[];
  scale: { value: number; labelAr: string }[];
};
type GoalShape = { title: string; weightBp: number; percent: number };

/**
 * The appraisal form's ribbon («مؤقت حتى اعتماد المالك»): none once approved or acknowledged (final), «ملغي» when
 * cancelled, «<الحالة> — غير معتمد» before the approval.
 */
export function appraisalRibbon(state: string): string | null {
  if (state === 'approved' || state === 'acknowledged') return null;
  if (state === 'cancelled') return APPRAISAL_STATE_AR.cancelled;
  return `${label(APPRAISAL_STATE_AR, state)} — غير معتمد`;
}

registerPrintable({
  kind: 'hr.appraisal',
  resource: 'hr.appraisals',
  permission: { resource: 'hr.appraisals', action: 'view' },
  sensitive: true,
  async build(req, id) {
    // The page's own check and read: the same readers, and what each of them sees there (DECISIONS §52 ط ruling 2).
    const a = await visibleAppraisal(req, id);
    const { body: d, reader } = await appraisalDetail(req, a);
    const [dept, pos] = await Promise.all([
      d.employee?.departmentId ? Department.findById(d.employee.departmentId).select('nameAr').lean() : null,
      d.employee?.positionId ? Position.findById(d.employee.positionId).select('titleAr').lean() : null,
    ]);
    const cycle = d.cycle;
    // «مؤشرات الموارد البشرية» only for a reader the page shows the card to, through the card's own read (§52 ي).
    const hr =
      reader && cycle
        ? await appraisalHrIndicators(a, { from: cycle.from, to: cycle.to }, req.auth.user, reader)
        : null;
    const tpl = cycle?.template as TemplateShape | undefined;
    const scores = new Map((d.scores ?? []).map((s) => [s.key, s]));
    const scaleAr = (v: number) => tpl?.scale.find((s) => s.value === v)?.labelAr;
    const goals = (d.goalsSnapshot as GoalShape[] | undefined) ?? [];
    const goalWeights = goals.reduce((s, g) => s + g.weightBp, 0);
    const goalsPct = goalWeights
      ? Math.round(goals.reduce((s, g) => s + g.percent * g.weightBp, 0) / goalWeights)
      : null;
    const tasks = d.tasksCompletion;
    const sections: PrintSection[] = [
      {
        title: 'الأهداف الوظيفية',
        table: {
          head: ['الهدف', 'الوزن', 'نسبة الإنجاز'],
          rows: goals.map((g) => [g.title, pct(g.weightBp), `${g.percent}%`]),
          foot: goalsPct === null ? [] : [['الإنجاز الموزون', '', `${goalsPct}%`]],
        },
        empty: 'لا أهداف في الفترة',
      },
      {
        title: 'المهام المسندة في الفترة',
        text: tasks?.assigned
          ? `أُنجز ${tasks.done ?? 0} من ${tasks.assigned} (${tasks.late ?? 0} متأخرة) — ${Math.round((tasks.percentBp ?? 0) / 100)}%`
          : null,
        empty: 'لا مهام مسندة في الفترة',
      },
      {
        title: 'نتائج التقييم',
        table: {
          head: ['المحور', 'المعيار', 'الدرجة', 'الملاحظة'],
          rows: (tpl?.sections ?? []).flatMap((sec) =>
            sec.criteria.map((c) => {
              const s = scores.get(c.key);
              return [
                `${sec.titleAr} (${pct(sec.weightBp)})`,
                `${c.labelAr} (${pct(c.weightBp)})`,
                typeof s?.value === 'number'
                  ? [s.value, scaleAr(s.value)].filter((x) => x !== undefined).join(' — ')
                  : null,
                s?.note,
              ];
            }),
          ),
          foot:
            typeof d.overallScoreBp === 'number'
              ? [
                  [
                    'الدرجة الإجمالية',
                    '',
                    [pct(d.overallScoreBp), d.overallRatingLabel].filter(Boolean).join(' · '),
                    '',
                  ],
                ]
              : [],
        },
      },
      { title: 'ملاحظات المدير المباشر', text: d.managerNotes },
      { title: 'ملاحظات الموارد البشرية', text: d.hrNotes },
      { title: 'تعليق الموظف', text: d.employeeComment },
    ];
    if (hr) {
      const period = `من سجلات الموارد البشرية للفترة من ${printDate(hr.period.from)} إلى ${printDate(hr.period.to)} وقت الطباعة، ولا تُنسخ إلى التقييم`;
      sections.push(
        {
          title: 'مؤشرات الموارد البشرية',
          text: hr.attendanceShown
            ? `${period} (${hr.attendanceDays ?? 0} يوم حضور محسوب)`
            : `${period}\nمؤشرات الحضور والانصراف وطلبات تعديل البصمة لا تظهر لك لهذا الموظف، ولا تدخل في الدرجة المعروضة هنا`,
          table: {
            head: ['المؤشر', 'القيمة', 'التفصيل'],
            rows: hr.indicators.map((i) => [
              INDICATOR_AR[i.key] ?? i.key,
              indicatorValue(i),
              indicatorDetail(i),
            ]),
          },
        },
        hr.score
          ? {
              title: 'درجة مؤشرات الموارد البشرية',
              pairs: [['الدرجة', `${Math.round(hr.score.scoreBp / 100)}%`]],
              table: {
                head: ['المؤشر (العدد)', 'الأثر'],
                rows: hr.score.lines.map((l) => [
                  `${WEIGHT_AR[l.key] ?? l.key} (${l.units})`,
                  // Isolated left-to-right inside the RTL cell, as the card shows it (`dir="ltr"`).
                  `\u2066${l.pointsBp > 0 ? '+' : ''}${(l.pointsBp / 100).toFixed(2)}%\u2069`,
                ]),
              },
              text: 'الصيغة مؤقتة حتى اعتماد المالك: تبدأ من 100% ويُخصم الوزن × العدد لكل مؤشر ويُضاف للدورات المكتملة، بين 0 و100%',
            }
          : {
              title: 'درجة مؤشرات الموارد البشرية',
              text: 'لا درجة: أوزان المؤشرات لم يحددها المالك بعد، فتظهر المؤشرات أرقاماً فقط',
            },
      );
    }
    if (d.plan)
      sections.push({
        title: 'خطة تحسين الأداء',
        pairs: [
          ['الحالة', label(IMPROVEMENT_PLAN_STATE_AR, d.plan.state)],
          ['حتى', printDate(d.plan.to)],
        ],
        list: (d.plan.objectives ?? []).map(
          (o) => `${o.done ? '✓ ' : ''}${o.text ?? ''}${o.measure ? ` — المقياس: ${o.measure}` : ''}`,
        ),
      });
    sections.push(logSection(d.events as LogEvent[], APPRAISAL_EVENT_AR, APPRAISAL_STATE_AR));
    const html = await printDocument(req, {
      title: 'نموذج تقييم الأداء',
      // The appraisal has no number of its own: the employee and the cycle name it.
      code: null,
      ribbon: appraisalRibbon(a.state),
      pairs: [
        ['الموظف', d.employee?.fullNameAr],
        ['الرقم الوظيفي', d.employee?.employeeNumber],
        ['الإدارة', dept?.nameAr],
        ['الوظيفة', pos?.titleAr],
        ['دورة التقييم', cycle?.nameAr],
        ['نوع التقييم', label(APPRAISAL_CYCLE_KIND_AR, cycle?.kind)],
        ['الفترة المقيَّمة', cycle ? `${printDate(cycle.from)} — ${printDate(cycle.to)}` : null],
        ['تُسلَّم قبل', printDate(cycle?.dueAt)],
        ['الحالة', label(APPRAISAL_STATE_AR, a.state)],
        ['تاريخ الاعتماد', printDate(d.approvedAt)],
        ['تاريخ إقرار الموظف', printDate(d.acknowledgedAt)],
      ],
      sections,
      signatures: ['الموظف', 'المدير المباشر', 'الموارد البشرية'],
    });
    return { html, resourceId: String(a._id) };
  },
});

/** The action's history labels, as its page shows them (`discipline.events`). */
const DISCIPLINE_EVENT_AR: Record<string, string> = {
  created: 'إنشاء',
  submit: 'رفع للاعتماد',
  approve: 'اعتماد',
  reject: 'رفض',
  deliver: 'إبلاغ',
  acknowledge: 'إقرار الموظف',
  appeal: 'تظلم',
  uphold: 'تثبيت',
  withdraw: 'سحب',
  reject_appeal: 'رفض التظلم',
  court_objection: 'اعتراض أمام المحكمة',
  court_uphold: 'حكم بتأييد الجزاء',
  court_cancel: 'حكم بإلغاء الجزاء',
  finalize: 'الجزاء نهائي بانتهاء المهلة',
  appeal_escalated: 'إحالة التظلم لمدير الموارد البشرية',
};
const APPEAL_OUTCOME_AR: Record<string, string> = {
  upheld: 'ثُبّت الإجراء بعد التظلم',
  withdrawn: 'سُحب الإجراء بعد التظلم',
  rejected: 'رُفض التظلم كتابياً',
  expired: 'فاتت مهلة البت في التظلم دون قرار',
};
const COURT_RULING_AR: Record<string, string> = { upheld: 'تأييد الجزاء', cancelled: 'إلغاء الجزاء' };
/** The payroll effect of the ladder's step: a warning has none; a fine, a suspension or a dismissal is a penalty. */
const EFFECT_AR: Record<string, string> = {
  none: 'إنذار',
  fine: 'جزاء — خصم من الأجر',
  suspension: 'جزاء — إيقاف عن العمل مع الحرمان من الأجر',
  termination: 'جزاء — فصل من الخدمة',
};
/**
 * The letter is final once approved — approved, delivered and upheld print without a ribbon («مؤقت حتى اعتماد المالك»);
 * before the approval it is not issued, during an appeal or a court objection the action is not final yet, and a
 * withdrawn action is not applied.
 */
const DISCIPLINE_RIBBON: Partial<Record<string, string>> = {
  draft: `${DISCIPLINARY_STATE_AR.draft} — غير معتمد`,
  pending_approval: `${DISCIPLINARY_STATE_AR.pending_approval} — غير معتمد`,
  appealed: `${DISCIPLINARY_STATE_AR.appealed} — الإجراء غير نهائي`,
  objection_window: `${DISCIPLINARY_STATE_AR.objection_window} — الإجراء غير نهائي`,
  court_objection: `${DISCIPLINARY_STATE_AR.court_objection} — الإجراء غير نهائي`,
  withdrawn: `${DISCIPLINARY_STATE_AR.withdrawn} — لا يُعمل به`,
};
export const disciplineRibbon = (state: string): string | null => DISCIPLINE_RIBBON[state] ?? null;
/** «خطاب إنذار» for a step with no effect on pay, «خطاب جزاء» for a deduction, a suspension or a dismissal. */
export const disciplineTitle = (effect: string): string => (effect === 'none' ? 'خطاب إنذار' : 'خطاب جزاء');
export const disciplineTypeAr = (effect: string): string => EFFECT_AR[effect] ?? effect;

registerPrintable({
  kind: 'hr.discipline',
  resource: 'hr.discipline',
  permission: { resource: 'hr.discipline', action: 'view' },
  sensitive: true,
  async build(req, id) {
    // The page's own check and read: the same readers, and what each of them sees there (DECISIONS §52 ط ruling 2).
    const { d: doc } = await visibleAction(req, id);
    const d = await disciplineDetail(req, doc);
    const dept = d.employee?.departmentId
      ? await Department.findById(d.employee.departmentId).select('nameAr').lean()
      : null;
    const state = d.state as DisciplinaryState;
    const html = await printDocument(req, {
      title: disciplineTitle(d.payrollEffect),
      code: d.number,
      ribbon: disciplineRibbon(state),
      pairs: [
        ['الموظف', d.employee?.fullNameAr],
        ['الرقم الوظيفي', d.employee?.employeeNumber],
        ['الإدارة', dept?.nameAr],
        ['النوع', disciplineTypeAr(d.payrollEffect)],
        ['تاريخ المخالفة', printDate(d.violationDate)],
        ['الحالة', label(DISCIPLINARY_STATE_AR, d.state)],
      ],
      sections: [
        {
          title: 'المخالفة',
          text: d.description,
          pairs: [
            ['تاريخ اكتشاف المخالفة', printDate(d.discoveryDate)],
            ['تاريخ انتهاء التحقيق وثبوت المخالفة', printDate(d.investigationEndDate)],
            ['طريقة التحقيق', label(INVESTIGATION_MODE_AR, d.investigationMode)],
            ['مخالفة مستقلة في يوم فيه إجراء آخر', d.separateViolation ? 'نعم' : null],
          ],
        },
        { title: 'محضر التحقيق', text: d.investigationRecordText },
        {
          title: 'القرار',
          pairs: [
            ['الإجراء المتخذ', d.kindLabelAr],
            // The snapshot taken when the step was decided — never today's ladder; none on older actions.
            ['السند النظامي', d.articleAr],
            // The deduction as the page shows it to every one of its readers: the amount and its days of wage.
            ['الخصم', d.fineHalalas ? `${printSar(d.fineHalalas)} (أجر ${d.fineDays ?? 0} يوم)` : null],
            ['أيام الإيقاف', d.suspensionDays || null],
            ['تاريخ الاعتماد', printDate(d.approvedAt)],
            ['تاريخ الإبلاغ', printDateTime(d.deliveredAt)],
            ['آخر موعد للتظلم', printDate(d.appealDeadline)],
            [
              'آخر موعد للبت في التظلم كتابياً',
              state === 'appealed' ? printDate(d.appealDecisionDueAt) : null,
            ],
            [
              'آخر موعد للاعتراض أمام المحكمة',
              state === 'objection_window' || state === 'appealed'
                ? printDate(d.courtObjectionDeadline)
                : null,
            ],
          ],
        },
        {
          title: 'التظلم',
          pairs: [
            ['نص التظلم', d.appeal?.note],
            [
              'نتيجة التظلم',
              d.appeal?.outcome ? (APPEAL_OUTCOME_AR[d.appeal.outcome] ?? d.appeal.outcome) : null,
            ],
            ['قرار التظلم', d.appeal?.decisionNote],
          ],
        },
        {
          title: 'الاعتراض أمام المحكمة',
          pairs: [
            ['تاريخ الاعتراض', printDate(d.court?.filedAt)],
            ['المرجع', d.court?.reference],
            [
              'حكم المحكمة',
              d.court?.rulingOutcome
                ? (COURT_RULING_AR[d.court.rulingOutcome] ?? d.court.rulingOutcome)
                : null,
            ],
            ['تاريخ الحكم', printDate(d.court?.rulingAt)],
            ['ملاحظة الحكم', d.court?.rulingNote],
          ],
        },
        {
          title: 'إقرار الموظف بالاستلام',
          text: d.employeeAck?.at ? `أقرّ الموظف بالاستلام في ${printDateTime(d.employeeAck.at)}` : null,
        },
        logSection(d.events as LogEvent[], DISCIPLINE_EVENT_AR, DISCIPLINARY_STATE_AR),
      ],
      signatures: ['الموارد البشرية', 'الموظف (بالاستلام)'],
    });
    return { html, resourceId: String(doc._id) };
  },
});
