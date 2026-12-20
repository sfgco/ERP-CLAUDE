/**
 * Arabic labels for what a workflow definition names by code, so the definitions page reads in Arabic (ERP-026).
 * Role codes are labelled from the roles collection (Role.nameAr); these are the other actor tokens — relations the
 * owning modules compute for the current user and record — and the record fields a transition requires.
 * A test walks every default workflow and fails when one of its tokens or fields has no label here.
 */
export const WORKFLOW_ACTOR_AR: Record<string, string> = {
  '*': 'أي مستخدم',
  system: 'النظام',
  cs_system: 'النظام',
  requester: 'مقدم الطلب',
  assignee: 'المكلَّف',
  owner: 'مسؤول الطلب',
  creator: 'منشئ السجل',
  preparer: 'معدّ المسير',
  issuer: 'مُصدر الإجراء',
  approver: 'المعتمِد',
  subject: 'الموظف المعني',
  direct_manager: 'المدير المباشر',
  department_staff: 'موظفو القسم المختص',
  dept_manager: 'مدير القسم الطالب',
  dept_delegate: 'مفوَّض القسم الطالب',
  fin_sender: 'مدير القسم المرسِل',
  fin_delegate: 'مفوَّض القسم لدى المالية',
  scrap_transfer: 'مسؤول نقل السكراب',
  sus_requester: 'مقدم طلب التنمية المستدامة',
  sus_manager: 'إدارة التنمية المستدامة',
  sus_owner: 'مسؤول الشراكة',
  cs_followup: 'مسؤول المتابعة في خدمة العملاء',
  receiving_staff: 'موظفو القسم المستلم',
  receiving_manager: 'مدير القسم المستلم',
};

export const WORKFLOW_FIELD_AR: Record<string, string> = {
  assigneeId: 'المكلَّف',
  resolution: 'الحل',
  result: 'النتيجة',
  scheduledAt: 'الموعد',
  scheduledVisitAt: 'موعد الزيارة',
  estimatedWeightKg: 'الوزن التقديري',
  actualWeightKg: 'الوزن الفعلي',
  agreedPriceHalalas: 'السعر المتفق عليه',
  receiptReportAttachmentIds: 'محضر الاستلام',
  deliveryReportAttachmentIds: 'محضر التسليم',
  transferProofAttachmentId: 'إثبات التحويل',
  paymentProofAttachmentId: 'إثبات السداد',
  signedAttachmentId: 'الملف الموقَّع',
  recommendedQuoteId: 'العرض الموصى به',
  approvedQuoteId: 'العرض المعتمد',
  'resignation.postponedUntil': 'تاريخ التأجيل',
};
