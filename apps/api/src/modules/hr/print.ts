import {
  CONTRACT_TYPE_AR,
  EMPLOYMENT_TYPE_AR,
  OFFER_STATE_AR,
  SETTLEMENT_STATE_AR,
  WAGE_PERIOD_AR,
} from '@eayni/shared';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { printDate, printDocument, printSar, registerPrintable } from '../../core/print/service';
import { Offer } from './recruitment.model';
import { offerDetail } from './recruitment.routes';
import { detail, offboardingOrThrow } from './offboarding.routes';

/**
 * HR's documents as PDF [HR §3.2, §3.10; DECISIONS §22, §52 ط], read as their pages read them and audited as sensitive
 * downloads (salaries — HR §6, golden rule 4):
 * - «عرض العمل» (HR §3.2.8), for the readers of the offer (`hr.offers` view, the department's scope); the salary and
 *   allowances only for HR, as on the page;
 * - «المخالصة النهائية» (HR §3.10), the settlement of an end of service, for those the page shows it to (HR, Finance and
 *   the employee himself — `redact`), once computed.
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
