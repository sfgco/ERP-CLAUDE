import { registerAccessNotes } from '../../core/openapi/service';

/**
 * HR routes with a session and no permission [HR §6.1 «الموظف: الاطلاع على ملفه الشخصي وتقديم الطلبات ومتابعتها»,
 * HR §9.14]: each one reads or changes the caller's own record only, or returns a lookup every employee needs.
 * `hr-h4.test.ts` fails when an HR route has neither a permission nor a line here.
 */
const OWN = 'خدمة ذاتية: سجل الموظف صاحب الجلسة فقط.';
const LOOKUP = 'قائمة مرجعية يقرؤها كل موظف مسجّل الدخول.';
export const HR_SELF_SERVICE_ROUTES: Record<string, string> = {
  'get /api/v1/hr/me': OWN,
  'get /api/v1/hr/employees/me': OWN,
  'patch /api/v1/hr/me/contact': OWN,
  'post /api/v1/hr/me/photo': OWN,
  'get /api/v1/hr/me/change-requests': OWN,
  'post /api/v1/hr/me/change-requests/:id/cancel': OWN,
  'post /api/v1/hr/me/secondment-report': OWN,
  'get /api/v1/hr/me/secondments': OWN,
  'get /api/v1/me/offboarding': OWN,
  'post /api/v1/me/offboarding/resign': OWN,
  'post /api/v1/me/offboarding/:id/withdraw': OWN,
  'get /api/v1/hr/team': 'المدير المباشر: مرؤوسوه المباشرون من الهيكل التنظيمي، ومدير القسم: موظفو قسمه؛ لغيرهما قائمة فارغة.',
  'get /api/v1/hr/team/secondments': 'المدير المباشر: انتدابات مرؤوسيه المباشرين، ومدير القسم: انتدابات موظفي قسمه؛ لغيرهما قائمة فارغة.',
  // DECISIONS §35 BD-r (a): the people of «لوحة مهام القسم».
  'get /api/v1/hr/team/assignees':
    'من يُسند إليهم صاحب الجلسة المهام: لعضو تطوير الأعمال أو الحوكمة والرقابة الذي يُسند المهام كل موظفي المنشأة النشطين دون بياناتهم الشخصية، ولغيره موظفو «فريقي»؛ لمن لا فريق له قائمة فارغة.',
  'get /api/v1/hr/dashboard/manager': 'المدير المباشر أو مدير القسم: فريقه فقط؛ لغيرهما 403.',
  'get /api/v1/hr/employee-reports/requests': 'طلبات التقارير الموجهة إلى صاحب الجلسة ولم يُرفع تقريرها بعد.',
  'get /api/v1/hr/requests/types': LOOKUP,
  'get /api/v1/hr/employee-reports/types': LOOKUP,
  'get /api/v1/hr/attendance/policy': LOOKUP,
  'get /api/v1/hr/leave/policies': LOOKUP,
  'get /api/v1/hr/performance/kpis': LOOKUP,
  'get /api/v1/hr/discipline/policy': LOOKUP,
};
export function registerHrApiAccess(): void {
  registerAccessNotes(HR_SELF_SERVICE_ROUTES);
}
