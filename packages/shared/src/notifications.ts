/** Notification types. The first 18 are the portal list [EP §15]; others come from modules. */
export const NOTIFICATION_TYPES = [
  'task.assigned', // 1 إسناد مهمة جديدة
  'task.due_soon', // 2 اقتراب موعد مهمة
  'task.overdue', // 3 تأخر مهمة عن موعدها
  'meeting.created', // 4 إضافة اجتماع جديد
  'meeting.reminder', // 5 تذكير بموعد اجتماع
  'ticket.created', // 6 وصول طلب أو تذكرة جديدة
  'ticket.updated', // 7 تحديث حالة التذكرة
  'request.decided', // 8 الموافقة على طلب أو رفضه
  'news.published', // 9 نشر خبر أو تعميم جديد
  'contract.expiring', // 10 اقتراب انتهاء العقد
  'probation.ending', // 11 انتهاء فترة التجربة
  'employee.birthday', // 12 يوم ميلاد الموظف
  'report.requested', // 13 طلب رفع تقرير
  'secondment.report_reminder', // 14 تذكير برفع تقرير الانتداب
  'employee.manager_or_department_changed', // 15 تغيير المدير المباشر أو القسم
  'employee.promotion', // 16 اعتماد ترقية أو تغيير وظيفي
  'training.added', // 17 إضافة دورة تدريبية
  'employee.data_updated', // 18 تحديث بيانات الموظف
  // reports requested by top management [EP §14, §15.13; DECISIONS §40 Q3, Q5]
  'report.request.submitted',
  'report.request.due_soon',
  'report.request.overdue',
  // platform
  'document.expiring',
  'comment.mention',
  'auth.password_reset',
  'auth.new_login',
  'security.alert',
  // tasks distribution [EP §10, EP §16]
  'task.review_requested',
  'task.approved',
  'task.returned',
  'task.reassigned',
  'task.unassigned_reminder',
  // tickets [EP §9]
  'ticket.assigned',
  'ticket.info_requested',
  'ticket.resolved',
  'ticket.confirm_reminder',
  'ticket.auto_closed',
  'ticket.reopened',
  'ticket.closed',
  // Sales / CRM [SAL §14] — numbers are the spec's list
  'crm.lead.referred', // 1 وصول عميل جديد من خدمة العملاء
  'crm.customer.assigned', // 2 إسناد عميل إلى موظف
  'crm.followup.due', // 3 قرب موعد متابعة العميل
  'crm.owner_changed', // 16 تغيير الموظف المسؤول عن العميل أو الطلب
  'crm.lead.overdue', // the 24-hour rule [SAL §3, DECISIONS §20 Q13]
  'sales.opportunity.assigned',
  // Sales requests [SAL §14 7–10, §19, OPS §2.2]
  'sales.request.to_procurement', // 7 وصول طلب جديد إلى المشتريات
  'sales.request.finance_decided', // 8 اعتماد أو رفض الطلب من المالية
  'sales.request.procurement_updated', // 9 تحديث حالة الطلب من المشتريات
  'sales.request.operations_completed', // 10 اكتمال التنفيذ من التشغيل
  'sales.request.to_finance',
  'sales.request.to_operations',
  'sales.request.updated',
  'sales.request.closed',
  'sales.request.overdue',
  'sales.scrap.transfer',
  'sales.assetreturn.reminder',
  // Quotes, invoices, contracts [SAL §14 5, 6, 11–14]
  'sales.quote.status', // 5 تحديث حالة عرض السعر
  'sales.quote.decided', // 6 اعتماد أو رفض عرض السعر
  'sales.quote.approval_requested',
  'finance.invoice.issued', // 11 إصدار فاتورة جديدة
  'finance.invoice.overdue', // 12 تأخر سداد الفاتورة
  'finance.invoice.due_soon',
  'finance.receipt.reversed',
  'finance.note.awaiting_approval',
  'finance.note.decided',
  'finance.refund.requested',
  'sales.contract.expiring', // 13 اقتراب انتهاء عقد
  'sales.contract.renewal_due', // 14 اقتراب موعد تجديد التعاون
  // S4 [SAL §9, §10.3, §11.1, §14 (15)]
  'discussion.opened', // 15 وجود مشكلة أو استفسار من قسم آخر
  'discussion.replied',
  'discussion.state_changed',
  'sales.marketing_notice', // §9 فعالية تحتاج دعم التسويق
  'sales.target.changed',
  // HR H2 [HR §3.4 رابعاً «إشعار الموظف عند نسيان تسجيل الحضور أو الانصراف»]
  'attendance.missed_punch',
  // HR H3a [HR §3.6–3.8, HR_PLAN §5]
  'payroll.submitted',
  'payroll.returned',
  'payroll.at_finance',
  'payroll.finance_decided',
  'payroll.paid',
  'payslip.available',
  'appraisal.opened',
  'appraisal.due',
  'appraisal.submitted',
  'appraisal.returned',
  'appraisal.approved',
  'improvement.review_due',
  'discipline.pending',
  'discipline.delivered',
  'discipline.appealed',
  'discipline.appeal_rejected',
  'discipline.appeal_escalated',
  'discipline.court_objection',
  'discipline.final',
  'request.instalments_rescheduled',
  'goal.assigned',
  'training.nominated',
  'training.reminder',
  // HR H3b [HR §3.2, §3.10, HR_PLAN §5, docs/HR_H3B_LEGAL.md]
  'requisition.submitted',
  'requisition.decided',
  'requisition.posted',
  'requisition.closed',
  'interview.scheduled',
  'offer.pending',
  'offer.accepted',
  'offer.declined',
  'employee.hired',
  'gov.registration_overdue',
  'saudization.below_rate',
  'retirement.approaching',
  'contract.continuation_needed',
  'offboarding.requested',
  'offboarding.approved',
  'offboarding.it_task',
  'offboarding.it_confirmed',
  'offboarding.settlement_approved',
  'offboarding.settlement_due',
  'offboarding.completed',
  'resignation.submitted',
  'resignation.decided',
  'resignation.withdrawn',
  'resignation.deadline',
  // Marketing M1 [MKT §15.2 «نظام إشعارات للطلبات والاعتمادات والمواعيد والمهام», MARKETING_PLAN §7.3]
  'marketing.plan.awaiting_approval',
  'marketing.plan.decided',
  'marketing.project.assigned',
  'marketing.campaign.report_due',
  'marketing.campaign.report_overdue',
  'marketing.target.changed',
  'marketing.content.awaiting_approval', // MKT §2.7
  'marketing.content.decided',
  'marketing.asset.awaiting_approval', // MKT-03
  'marketing.asset.decided',
  'marketing.content.publish_due', // MKT-06: time to publish by hand
  'marketing.content.publish_failed',
  'marketing.content.auto_published',
  'marketing.request.review', // a staff request waits for the Marketing manager (Q6)
  'marketing.expense.awaiting_finance', // MKT §8.2.2
  'marketing.expense.updated', // MKT §8.2.4
  'marketing.procurement.incoming', // MKT §10.2.1
  'marketing.procurement.awaiting_finance', // MKT §10.2.3
  'marketing.procurement.updated', // MKT §10.2.4–6
  'marketing.procurement.delivered', // MKT §10.2.7
  // MKT-r (a) [MKT §14; DECISIONS §25 MKT-r]: a campaign's leads file uploaded or updated by Marketing, told to Sales.
  'marketing.campaign_file.shared',
  'sustainability.initiative.to_operations', // SUS §6.2.2
  'sustainability.initiative.scheduled', // SUS §6.2.3
  'sustainability.initiative.state_changed', // SUS §13
  'sustainability.initiative.completed', // SUS §6.2.4–6
  'sustainability.destruction.to_operations', // SUS §9
  'sustainability.destruction.state_changed', // SUS §9
  'sustainability.initiative.document_added', // SR7 — DECISIONS §43 Q22
  'sustainability.destruction.document_added', // SR7 — DECISIONS §43 Q22
  'sustainability.certificate.issued', // SUS §6.2
  'sustainability.revenue.awaiting_approval', // SUS §13, FIN §12
  'sustainability.revenue.approved', // SUS §6.2.5
  'sustainability.partnership.assigned', // SUS §2.2
  'sustainability.partnership.review_due', // SUS §2.2
  'sustainability.partnership.review_overdue', // SUS §2.2
  'sustainability.agreement.awaiting_approval', // SUS §2.2, §13
  'sustainability.agreement.decided', // SUS §2.2
  'sustainability.agreement.expiring', // SUS §2.2
  'sustainability.grant.deadline', // SUS §2.2
  'sustainability.grant.decided', // SUS §2.2
  'sustainability.lead.assigned', // CS §6.8
  // Customer Service [CS §6.12 «إشعارات تلقائية عند التحويل والتحديث والتأخير»]
  'cs.conversation.assigned', // CS §6.4 «توزيع المحادثات»
  'cs.conversation.reassigned_away', // CS §6.4 — the previous agent
  'cs.conversation.response_overdue', // CS §6.10 «الطلبات المتأخرة»
  'cs.conversation.resolution_overdue', // CS §6.10
  'cs.transfer.created', // CS §6.7 step 6 «إشعار القسم المستلم بوجود طلب جديد»
  'cs.transfer.assigned', // CS §6.12 «الأقسام المستلمة»
  'cs.transfer.updated', // CS §6.12 «عند التحديث»
  'cs.transfer.result', // CS §6.7 step 8 «استقبال نتيجة المعالجة»
  'cs.transfer.returned', // CS §6.11 «القسم الصحيح من أول مرة»
  'cs.transfer.sent_back', // CS §6.7 step 9
  'cs.transfer.overdue', // CS §6.12 «عند التأخير»
  'cs.customer.inactive', // CS §6.2 «تنبيه آلي بالعملاء غير النشطين»
  'cs.reactivation.requested', // CS §6.2 step 7 «بالتنسيق مع التسويق»
  'cs.reactivation.answered', // CS §6.2 step 7
  'ops.job.assigned', // OPS §2.1 «الموظف المسؤول عن التنفيذ», §3 «إشعارات بالتكليف»
  'ops.job.late', // OPS §5 «الطلبات … المتأخرة»; DECISIONS §28 Q10
  'ops.visit.assigned', // OPS §2.4 «إرسال إشعار للموظف المسؤول», §3 «بالتكليف»
  'ops.visit.rescheduled', // OPS §3 «إعادة جدولة الزيارات» «بالتعديل»
  'ops.visit.reminder', // OPS §3 «بالتذكير»
  'ops.visit.completed', // OPS §2.4 «تحديث نتيجة الزيارة وإشعار القسم صاحب الطلب»
  'ops.visit.not_done', // OPS §2.4 «مع توضيح سبب عدم التنفيذ»
  'ops.visit.late', // OPS §3 «عرض المهام المتأخرة»; Q10 (only when the grace is set)
  'ops.visit.moved', // OR3 (DECISIONS §44 Q11): a visit moved by the manager — told to the people it left
  'ops.visit.cancelled', // QA owner FLW-13 (DECISIONS §50): an open visit cancelled with its request — its people and the desk
  'ops.visit.finish_required', // FLW-13: a visit with weights on a request closed for good — left for the desk to finish
  'ops.job.suspended', // FLW-13: a request suspended by its source with open visits — nothing cancelled, the desk decides
  'ops.container.return_due', // OPS §2.3 خامساً 8 «عند استعادة الحاوية» — a rental past its period
  'ops.vehicle.booked', // OPS §2.3 ثالثاً «جدول المهام والحجوزات» — the driver is told
  'ops.finance.notice', // OPS §4 «المالية: إشعارها بالعمليات المنفذة والأوزان والمستندات»
  // Finance, phase 1 [FIN §13, §3 step 6; DECISIONS §29]
  'finance.request.received', // FIN §13 «إشعارات تلقائية عند وصول فاتورة جديدة»
  'finance.request.withdrawn', // Q23 «ملغي»: the sender withdrew a request Finance had received
  'finance.statement.received', // FIN §4 ب «إرسال كشف فواتير مجمع»
  'finance.delegate.named', // FIN §12 «الموظف المفوض» (Q5)
  'finance.authority.changed', // FIN §12 «مصفوفة الصلاحيات المالية» — every edit is announced (Q3)
  'finance.party.bank_change', // FIN §8 «بيانات الحساب البنكي» — a change waits for a second Finance user (Q9)
  'finance.request.needs_completion', // FIN §13 «عند طلب الاستكمال»; §15 step 4
  'finance.request.completed', // the department answered the completion request
  'finance.request.awaiting_approval', // FIN §15 step 5 «تحول الطلب إلى صاحب الصلاحية للاعتماد»
  'finance.request.decided', // FIN §5 «معتمد / مرفوض» — the department is told
  'finance.review.late', // Q17: the review target passed (silent while the target is empty)
  'finance.request.paid', // FIN §3 step 10, §15 step 6 «يسجل الدفع ويرفق الإثبات» — the department is told
  'finance.payable.due_soon', // FIN §13 «تنبيهات … قبل موعد الاستحقاق» (silent while the alert days are empty — Q17)
  'finance.payable.overdue', // FIN §13 «تنبيهات … بعد تجاوز موعد الاستحقاق»
  'finance.custody.overdue', // Q13: a custody past its settlement deadline (silent while the deadline is empty)
  // Finance phase 2 [FIN §7, §13; DECISIONS §30]
  'finance.invoice.billing_requested', // Q3 «طلب فوترة» from Sales on its own order or contract
  'finance.invoice.other_awaiting_approval', // Q3 an invoice with source «أخرى» waits for the Finance manager
  'finance.invoice.other_decided', // the preparer is told the decision
  'calendar.shared_event.created', // MKT §9 «ظهور المناسبة للأقسام المشاركة»
  'calendar.shared_event.prep_due', // MKT §9 «تاريخ بدء التجهيز»
  // «محاضر الاجتماعات» [EP §13; DECISIONS §47 NUM2 M9]: each hand-off of a meeting's minutes.
  'calendar.minutes.submitted', // minutes wait for the approval of the department's manager (its managers)
  'calendar.minutes.returned', // minutes were returned for changes with a note (the organizer)
  'calendar.minutes.approved', // minutes were approved: MIN-MTG is final (the organizer and the invitees)
  // Procurement [PRC; docs/PRC_PLAN.md §4.5; DECISIONS §31]
  'procurement.request.received', // PRC §2 «يرسل الطلب إلى المشتريات» — a new purchase request for Procurement
  'procurement.request.returned', // PRC §4 «يحتاج استكمال بيانات» — the department is asked to complete
  'procurement.request.answered', // the department answered Procurement's completion request
  'procurement.request.rejected', // a refusal by the Procurement manager, with its reason
  'procurement.request.withdrawn', // the department withdrew its request before Finance decided
  'procurement.case.assigned', // a buyer is named on a file
  'procurement.request.sent_to_finance', // PRC §4 «رفع الطلبات إلى المالية» — a purchase request awaits Finance's approval
  'procurement.request.finance_decided', // PRC §4 «معتمد / مرفوض» — Finance decided; the department and Procurement are told
  'procurement.request.finance_returned', // PRC §4 «يحتاج استكمال بيانات» — Finance returned it to Procurement
  'procurement.supplier.requested', // DECISIONS §31 Q8 «طلب إضافة مورد» — Procurement asks Finance to add a supplier party
  'procurement.supplier.decided', // Finance added the supplier or refused the request
  'procurement.request.cancelled', // P3: the Procurement manager cancelled an approved request (and its order), with a reason
  'procurement.order.issued', // PRC §5 «أمر الشراء» issued — the requesting side, and the Operations desk for registry containers
  'procurement.delivery.due_soon', // PRC §5 «تاريخ التوريد المتوقع» within `procurement.deliveryAlertDays` (empty: none)
  'procurement.delivery.late', // PRC §5 «متأخر» — once per order, after the expected day with something remaining
  'procurement.receipt.recorded', // PRC §5 «محضر الاستلام» — the requesting side confirms; Finance is told
  'procurement.receipt.confirmed', // the requesting department confirmed a receipt
  'procurement.receipt.returned', // DECISIONS §31 Q12 — goods returned to the supplier; Finance is told
  'procurement.quote.expiring', // «صلاحية العرض» ends within `procurement.quoteExpiryAlertDays` (empty: none)
  'procurement.supplier.stop_recommended', // P4 DECISIONS §31 Q16 «توصية بإيقاف التعامل» — the Finance manager owns the party's status
  'it.asset.assigned', // IT it2 [IT §7.3; DECISIONS §32 Q14] — a device handed over (to the employee)
  'it.asset.returned', // the device taken back (to the employee)
  'it.asset.received', // [Q13] a device line received through Procurement waits for registration (IT manager)
  'it.asset.warranty', // [Q16] warranty ending — only once its days are set
  'it.asset.preventive', // [Q16] preventive maintenance due — only once its days are set
  'it.subscription.renewal', // [Q21] subscription renewal — only once its days are set
  'it.contract.renewal', // IT it3 [IT §7.4; Q18] contract renewal — only once its days are set (IT manager)
  'it.outage.started', // [IT §7.6; Q24] an outage started (IT department)
  'it.outage.ended', // the outage ended, with its cause (IT department)
  'it.project.deliverable_submitted', // IT it4 [IT §7.2; Q7] a deliverable waits for the executive's approval
  'it.project.deliverable_decided', // the executive approved or returned it (the project manager)
  'it.security.critical', // IT it5 [IT §7.5; Q25] a critical vulnerability or incident opened (IT manager, system admins)
  'legal.request.received', // Legal l1 [LEG §1.6] a new legal request (every member of Legal)
  'legal.request.resent', // [LEG §1.6, §3] a request edited and sent again (Legal)
  'legal.reply.received', // [LEG §1.6] a legal reply reached the request (the requester and his department's managers)
  'legal.request.changes_requested', // [LEG §1.6] «يتطلب تعديلًا» (the requester)
  'legal.request.completed', // [LEG §1.6] «مكتمل» (the requester)
  'legal.reply.unmatched', // [DECISIONS §33 c] a reply that matched no request waits in «ردود غير مطابقة» (Legal)
  'legal.mail.not_sent', // [DECISIONS §33 c] a mail to the representative did not leave (Legal)
  'legal.request.no_reply', // [DECISIONS §33 Q20] no reply within the days the legal manager set (Legal)
  'legal.settings.changed', // [DECISIONS §33 Q14] where requests are emailed changed (Legal)
  'gov.task.assigned', // Governance g1 [GOV §1.8, §3] a task reached its responsible employees
  'gov.task.reminder', // [GOV §1.9] the due date is two working days away (the responsible)
  'gov.task.overdue', // [GOV §1.9] the due date passed (the responsible, the sender, the Governance manager)
  'gov.task.replied', // [GOV §3 «رد الموظف»] a reply with proof waits for approval (the sender)
  'gov.task.approved', // [GOV §3 «اعتماد الإنجاز»] (the responsible)
  'gov.task.returned', // [DECISIONS §34 Q7] the reply was returned with a reason (the responsible)
  'gov.task.department', // R13 [DECISIONS §42 Q46] a task to an employee of the department (its managers, for «مقروء»)
  'gov.notice', // g2 [GOV §1.7, §4] a notice or circular from Governance; its readAt is «حالة القراءة» (Q11)
  'gov.note.registered', // g3 [GOV §1.10] an oversight note on the department (its manager)
  'gov.action.requested', // g3 [GOV §2] a corrective action with its deadline (the responsible)
  'gov.action.replied', // g3 the responsible replied (the note's author)
  'gov.action.closed', // g3 Governance closed the action (the responsible)
  'gov.action.returned', // g3 returned with a reason (the responsible)
  'gov.action.reminder', // g3 [GOV §1.9] two working days before the deadline (the responsible)
  'gov.action.overdue', // g3 [Q15] past the deadline (the responsible, his manager, the note's author)
  'gov.action.department', // R13 [DECISIONS §42 Q46] a corrective action on the department (its managers, for «مقروء»)
  'target.changed', // g4 [GOV §1.4; answer a] a target changed by someone else (Governance; Business Development later)
  'gov.target.low', // g4 [GOV §1.6; Q19] a target below its minimum (Governance and the department's manager)
  'gov.late_work', // g5 [GOV §1.6; Q20] platform tasks and projects newly past their date (Governance, once each)
  // GOV-r د «الخطابات الصادرة» [DECISIONS §34 GOV-r]: each hand-off of an outgoing letter.
  'gov.letter.submitted', // a letter waits for Governance's review (Governance, its author aside)
  'gov.letter.forwarded', // Governance forwarded a letter for approval (the executive)
  'gov.letter.returned', // a letter was returned for changes with a reason (its author)
  'gov.letter.approved', // the executive approved a letter: its number is final (its author)
  // «الوارد» [POL-ADM-001 control 8; DECISIONS §47 NUM2 «الوارد» I6]: an incoming document was referred to the department.
  'gov.incoming.referred', // (the managers of the department it is referred to)
  'bd.notice', // Business Development b3 [BD §1.7 «الإشعارات»; DECISIONS §35 Q19] a notice from BD; its readAt is the read state
  'bd.project.created', // b3 [BD §4] a development project names you responsible or concerns your department
  'bd.project.obstacle', // b3 [BD §4 «المعوقات»] an obstacle stopped a project (BD, its manager)
  'bd.project.completed', // b3 [BD §4 «حالة المشروع»] the BD manager approved the completion (the responsible)
  'bd.plan.approved', // b4 [BD §1.7 «الخطط التشغيلية»; Q21] an operating plan was approved (its activities' responsible)
  'bd.recommendation.approved', // b4 [BD §1.4; Q25] a recommendation for your department was approved (its manager)
  'bd.improvement.decided', // b4 [BD §1.7 «فرص التطوير»] a development opportunity was approved or rejected (its proposer)
  'bd.risk.recorded', // b4 [BD §1.7 «المخاطر والتحديات»] a risk or challenge names you its owner
  'bd.growth.handed_over', // b5 [BD §1.7 «الفرص والشراكات»; Q22] an opportunity handed to your department (Sales or Sustainability)
  'bd.saving.to_confirm', // b6 [BD §6; Q31] a saving waits for Finance's confirmation (Finance)
  'bd.saving.decided', // b6 [Q31] Finance confirmed or rejected a saving (BD)
  'bd.alert', // b6 [BD §5] a smart alert of the closed period (BD)
  // The weekly summary [DECISIONS §45 Q14 (a); INSIGHTS_PLAN §3.6]: to each reader of a department's summary.
  'insights.weekly_summary',
  'generic',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_TITLES_AR: Record<NotificationType, string> = {
  'task.assigned': 'تم إسناد مهمة جديدة إليك',
  'task.due_soon': 'اقترب موعد استحقاق مهمة',
  'task.overdue': 'تأخرت مهمة عن موعدها',
  'meeting.created': 'تمت إضافة اجتماع جديد',
  'meeting.reminder': 'تذكير بموعد اجتماع',
  'ticket.created': 'وصلت تذكرة جديدة',
  'ticket.updated': 'تم تحديث حالة التذكرة',
  'request.decided': 'تم البت في طلبك',
  'news.published': 'نُشر خبر أو تعميم جديد',
  'contract.expiring': 'اقترب انتهاء العقد',
  'probation.ending': 'انتهاء فترة التجربة',
  'employee.birthday': 'كل عام وأنت بخير',
  'report.requested': 'مطلوب منك رفع تقرير',
  'secondment.report_reminder': 'تذكير برفع تقرير الانتداب',
  'report.request.submitted': 'وصل التقرير الذي طلبته',
  'report.request.due_soon': 'اقترب موعد تقرير مطلوب',
  'report.request.overdue': 'تأخر تقرير مطلوب عن موعده',
  'employee.manager_or_department_changed': 'تم تغيير المدير المباشر أو القسم',
  'employee.promotion': 'تم اعتماد تغيير وظيفي',
  'training.added': 'تمت إضافة دورة تدريبية',
  'employee.data_updated': 'تم تحديث بياناتك',
  'document.expiring': 'اقترب انتهاء وثيقة',
  'comment.mention': 'تمت الإشارة إليك في تعليق',
  'auth.password_reset': 'طلب إعادة تعيين كلمة المرور',
  'auth.new_login': 'تسجيل دخول جديد إلى حسابك',
  'security.alert': 'تنبيه أمني',
  'task.review_requested': 'مهمة بانتظار مراجعتك',
  'task.approved': 'تم اعتماد إنجاز مهمتك',
  'task.returned': 'أُعيدت إليك مهمة للاستكمال',
  'task.reassigned': 'أُعيد إسناد مهمة',
  'task.unassigned_reminder': 'مهام في قائمة القسم بلا مكلّف',
  'ticket.assigned': 'أُسندت إليك تذكرة',
  'ticket.info_requested': 'تذكرتك بحاجة إلى معلومات إضافية',
  'ticket.resolved': 'تم حل تذكرتك — يرجى التأكيد أو إعادة الفتح',
  'ticket.confirm_reminder': 'تذكير: تذكرتك بانتظار تأكيدك',
  'ticket.auto_closed': 'أُغلقت تذكرتك تلقائيًا',
  'ticket.reopened': 'أُعيد فتح تذكرة',
  'ticket.closed': 'أُغلقت التذكرة',
  'crm.lead.referred': 'وصول عميل جديد من خدمة العملاء',
  'crm.customer.assigned': 'إسناد عميل إلى موظف',
  'crm.followup.due': 'قرب موعد متابعة العميل',
  'crm.owner_changed': 'تغيير الموظف المسؤول عن العميل أو الطلب',
  'crm.lead.overdue': 'عميل محتمل لم يُسجَّل خلال المهلة',
  'sales.opportunity.assigned': 'إسناد فرصة بيعية إليك',
  'sales.request.to_procurement': 'وصول طلب جديد إلى المشتريات',
  'sales.request.finance_decided': 'اعتماد أو رفض الطلب من المالية',
  'sales.request.procurement_updated': 'تحديث حالة الطلب من المشتريات',
  'sales.request.operations_completed': 'اكتمال التنفيذ من التشغيل',
  'sales.request.to_finance': 'وصول طلب من المبيعات إلى المالية',
  'sales.request.to_operations': 'وصول طلب من المبيعات إلى التشغيل',
  'sales.request.updated': 'تحديث على طلب مبيعات',
  'sales.request.closed': 'إغلاق طلب مبيعات',
  'sales.request.overdue': 'طلب مبيعات تجاوز مهلة المرحلة',
  'sales.scrap.transfer': 'تحويل مبلغ سكراب',
  'sales.assetreturn.reminder': 'موعد المحادثة القادمة لفرصة رجيع أصول',
  'sales.quote.status': 'تحديث حالة عرض السعر',
  'sales.quote.decided': 'اعتماد أو رفض عرض السعر',
  'sales.quote.approval_requested': 'عرض سعر بانتظار اعتمادك',
  'finance.invoice.issued': 'إصدار فاتورة جديدة',
  'finance.invoice.overdue': 'تأخر سداد الفاتورة',
  'finance.invoice.due_soon': 'اقتراب موعد استحقاق فاتورة عميل',
  'finance.receipt.reversed': 'عُكس سند قبض',
  'finance.note.awaiting_approval': 'إشعار دائن أو مدين بانتظار اعتمادك',
  'finance.note.decided': 'قرار مدير المالية في إشعار دائن أو مدين',
  'finance.refund.requested': 'رد مبلغ لعميل بانتظار الاعتماد',
  'sales.contract.expiring': 'اقتراب انتهاء عقد',
  'sales.contract.renewal_due': 'اقتراب موعد تجديد التعاون',
  'discussion.opened': 'وجود مشكلة أو استفسار من قسم آخر',
  'discussion.replied': 'رد جديد في نقاش بين الأقسام',
  'discussion.state_changed': 'تحديث حالة نقاش بين الأقسام',
  'sales.marketing_notice': 'فعالية تحتاج دعم قسم التسويق',
  'sales.target.changed': 'تحديث مستهدفك الشهري',
  'attendance.missed_punch': 'لم تسجّل الحضور أو الانصراف',
  'payroll.submitted': 'مسير رواتب بانتظار مراجعتك',
  'payroll.returned': 'أُعيد مسير الرواتب للتعديل',
  'payroll.at_finance': 'وصول مسير رواتب إلى المالية',
  'payroll.finance_decided': 'قرار المالية في مسير الرواتب',
  'payroll.paid': 'تم صرف مسير الرواتب',
  'payslip.available': 'صدرت قسيمة راتبك',
  'appraisal.opened': 'فُتحت دورة تقييم الأداء',
  'appraisal.due': 'اقترب موعد تسليم تقييم الأداء',
  'appraisal.submitted': 'تقييم أداء بانتظار مراجعة الموارد البشرية',
  'appraisal.returned': 'أُعيد تقييم أداء إليك',
  'appraisal.approved': 'اعتُمد تقييم أدائك',
  'improvement.review_due': 'موعد مراجعة خطة تحسين الأداء',
  'discipline.pending': 'إجراء إداري بانتظار الاعتماد',
  'discipline.delivered': 'إشعار بإجراء إداري',
  'discipline.appealed': 'اعتراض على إجراء إداري',
  'discipline.appeal_rejected': 'رُفض تظلمك — لك الاعتراض أمام المحكمة',
  'discipline.appeal_escalated': 'تظلم لم يُبت فيه في مهلته',
  'discipline.court_objection': 'اعتراض أمام المحكمة على إجراء إداري',
  'discipline.final': 'البت النهائي في إجراء إداري',
  'request.instalments_rescheduled': 'أُعيد تقسيم أقساط سلفتك',
  'goal.assigned': 'حُدد لك هدف وظيفي',
  'training.nominated': 'تم ترشيحك لدورة تدريبية',
  'training.reminder': 'تذكير بموعد دورة تدريبية',
  'requisition.submitted': 'طلب توظيف بانتظار اعتمادك',
  'requisition.decided': 'تم البت في طلب التوظيف',
  'requisition.posted': 'تم الإعلان عن الوظيفة',
  'requisition.closed': 'أُغلق طلب التوظيف',
  'interview.scheduled': 'جُدولت مقابلة توظيف',
  'offer.pending': 'عرض وظيفي بانتظار اعتمادك',
  'offer.accepted': 'قبل المرشح العرض الوظيفي',
  'offer.declined': 'رفض المرشح العرض الوظيفي',
  'employee.hired': 'انضم موظف جديد إلى فريقك',
  'gov.registration_overdue': 'تأخر التسجيل في قوى أو التأمينات',
  'saudization.below_rate': 'نسبة التوطين دون النسبة المطلوبة',
  'retirement.approaching': 'اقتراب بلوغ سن التقاعد',
  'contract.continuation_needed': 'انقضى عقد محدد المدة واستمر الموظف — يلزم قرار',
  'offboarding.requested': 'طلب إنهاء خدمة بانتظار مراجعتك',
  'offboarding.approved': 'اعتُمد إنهاء الخدمة',
  'offboarding.it_task': 'مهمة إغلاق حسابات موظف منتهي الخدمة',
  'offboarding.it_confirmed': 'أكدت التقنية إغلاق الحسابات',
  'offboarding.settlement_approved': 'اعتُمدت المخالصة النهائية',
  'offboarding.settlement_due': 'استحقاق سداد مخالصة نهائية',
  'offboarding.completed': 'اكتمل إنهاء الخدمة',
  'resignation.submitted': 'استقالة مقدَّمة',
  'resignation.decided': 'قرار في استقالتك',
  'resignation.withdrawn': 'عدول عن استقالة',
  'resignation.deadline': 'استقالة تقترب من القبول الضمني',
  'marketing.plan.awaiting_approval': 'خطة تسويقية بانتظار اعتمادك',
  'marketing.plan.decided': 'قرار الإدارة العليا في خطة تسويقية',
  'marketing.project.assigned': 'أُسند إليك مشروع تسويقي',
  'marketing.campaign.report_due': 'انتهت الحملة — مطلوب التقرير التحليلي خلال المهلة',
  'marketing.campaign.report_overdue': 'تأخر التقرير التحليلي للحملة',
  'marketing.target.changed': 'تحديث مستهدف تسويقي',
  'marketing.content.awaiting_approval': 'مادة تسويقية بانتظار اعتمادك قبل النشر',
  'marketing.content.decided': 'قرار في مادة تسويقية',
  'marketing.asset.awaiting_approval': 'مادة جديدة في مكتبة المواد بانتظار الاعتماد',
  'marketing.asset.decided': 'قرار في مادة من مكتبة المواد',
  'marketing.content.publish_due': 'حان موعد نشر مادة مجدولة',
  'marketing.content.publish_failed': 'تعذّر النشر الآلي لمادة مجدولة',
  'marketing.content.auto_published': 'نُشرت مادة مجدولة آلياً',
  'marketing.request.review': 'طلب تسويقي بانتظار مراجعتك وإرساله',
  'marketing.expense.awaiting_finance': 'طلب مصروف تسويقي بانتظار المالية',
  'marketing.expense.updated': 'تحديث على طلب مصروف تسويقي',
  'marketing.procurement.incoming': 'تذكرة مشتريات جديدة من التسويق',
  'marketing.procurement.awaiting_finance': 'عروض أسعار تذكرة تسويقية بانتظار اعتماد المالية',
  'marketing.procurement.updated': 'تحديث على تذكرة مشتريات تسويقية',
  'marketing.procurement.delivered': 'تم تسليم طلب المشتريات لقسم التسويق',
  'marketing.campaign_file.shared': 'ملف عملاء محتملين من حملة تسويقية',
  'sustainability.initiative.to_operations': 'مبادرة جديدة من التنمية المستدامة بانتظار التشغيل',
  'sustainability.initiative.scheduled': 'حدّد التشغيل موعد زيارة المبادرة',
  'sustainability.initiative.state_changed': 'تحديث على حالة مبادرة',
  'sustainability.initiative.completed': 'تم إنجاز المبادرة ورُفعت الصور والأوزان',
  'sustainability.destruction.to_operations': 'طلب إتلاف مواد مجاناً بانتظار التشغيل',
  'sustainability.destruction.state_changed': 'تحديث على حالة طلب إتلاف مجاني',
  'sustainability.initiative.document_added': 'مستند جديد على مبادرة لدى التشغيل',
  'sustainability.destruction.document_added': 'مستند جديد على طلب إتلاف مجاني لدى التشغيل',
  'sustainability.certificate.issued': 'صدرت شهادة لجهة مشاركة في مبادرة',
  'sustainability.revenue.awaiting_approval': 'إيراد مبادرة بانتظار اعتماد مدير المالية',
  'sustainability.revenue.approved': 'اعتمدت المالية إيراد مبادرة',
  'sustainability.partnership.assigned': 'أُسندت إليك متابعة شراكة',
  'sustainability.partnership.review_due': 'حان موعد التقييم نصف السنوي لشراكة',
  'sustainability.partnership.review_overdue': 'تأخر التقييم نصف السنوي لشراكة',
  'sustainability.agreement.awaiting_approval': 'مذكرة تفاهم أو اتفاقية بانتظار اعتمادك',
  'sustainability.agreement.decided': 'قرار الإدارة العليا في مذكرة تفاهم أو اتفاقية',
  'sustainability.agreement.expiring': 'اقترب انتهاء اتفاقية شراكة',
  'sustainability.grant.deadline': 'اقترب موعد التقديم على منحة',
  'sustainability.grant.decided': 'نتيجة طلب منحة',
  'sustainability.lead.assigned': 'أُسند إليك عميل محتمل محال إلى التنمية المستدامة',
  'cs.conversation.assigned': 'أُسندت إليك محادثة عميل',
  'cs.conversation.reassigned_away': 'أُعيد إسناد محادثة كانت لديك',
  'cs.conversation.response_overdue': 'محادثة تجاوزت المدة المستهدفة للرد الأول',
  'cs.conversation.resolution_overdue': 'محادثة تجاوزت المدة المستهدفة للمعالجة',
  'cs.transfer.created': 'طلب جديد محال من خدمة العملاء',
  'cs.transfer.assigned': 'أُسند إليك طلب محال من خدمة العملاء',
  'cs.transfer.updated': 'تحديث على طلب محال من خدمة العملاء',
  'cs.transfer.result': 'وصلت نتيجة معالجة طلب محال',
  'cs.transfer.returned': 'أعاد القسم طلباً محالاً: ليس من اختصاصه',
  'cs.transfer.sent_back': 'أعادت خدمة العملاء الطلب المحال لاستكمال المعالجة',
  'cs.transfer.overdue': 'طلب محال تجاوز الموعد المستهدف للمعالجة',
  'cs.customer.inactive': 'عملاء تجاوزوا مدة عدم النشاط',
  'cs.reactivation.requested': 'طلب حملة لإعادة تنشيط عملاء من خدمة العملاء',
  'cs.reactivation.answered': 'ردّ التسويق على طلب إعادة التنشيط',
  'ops.job.assigned': 'أُسند إليك تنفيذ طلب تشغيلي',
  'ops.job.late': 'طلب تشغيلي تجاوز مهلة الجدولة',
  'ops.visit.assigned': 'أُسندت إليك زيارة ميدانية',
  'ops.visit.rescheduled': 'تغيّر موعد زيارة ميدانية',
  'ops.visit.reminder': 'تذكير بموعد زيارة ميدانية',
  'ops.visit.completed': 'تمت زيارة ميدانية',
  'ops.visit.not_done': 'لم تتم زيارة ميدانية',
  'ops.visit.late': 'زيارة ميدانية متأخرة',
  'ops.visit.moved': 'نُقلت زيارة ميدانية إلى غيرك',
  'ops.visit.cancelled': 'أُلغيت زيارة ميدانية مع إلغاء طلبها أو سحبه',
  'ops.visit.finish_required': 'أُغلق طلب زيارة ميدانية سُجلت عليها أوزان: أنهِها',
  'ops.job.suspended': 'أُوقف طلب عليه زيارة ميدانية مفتوحة',
  'ops.container.return_due': 'حاويات انتهت مدة تأجيرها ولم تُستعد',
  'ops.vehicle.booked': 'حُجزت مركبة لمهمة تقودها',
  'ops.finance.notice': 'عملية تشغيلية منفذة بأوزانها ومستنداتها',
  'finance.request.received': 'وصول طلب مالي جديد إلى المالية',
  'finance.request.withdrawn': 'سحب القسم طلبه المالي',
  'finance.statement.received': 'وصول كشف فواتير مجمع',
  'finance.delegate.named': 'تم تفويضك في الطلبات المالية لقسمك',
  'finance.authority.changed': 'تعديل في مصفوفة الصلاحيات المالية أو حدودها',
  'finance.party.bank_change': 'تغيير بيانات بنكية لجهة بانتظار الاعتماد',
  'finance.request.needs_completion': 'المالية تطلب استكمال طلب مالي',
  'finance.request.completed': 'القسم استكمل الطلب المالي',
  'finance.request.awaiting_approval': 'طلب مالي بانتظار اعتمادك',
  'finance.request.decided': 'قرار المالية في الطلب المالي',
  'finance.review.late': 'طلبات مالية تجاوزت مدة المراجعة',
  'finance.request.paid': 'تم سداد الطلب المالي',
  'finance.payable.due_soon': 'مستحقات يقترب موعد سدادها',
  'finance.payable.overdue': 'مستحقات تجاوزت موعد الاستحقاق',
  'finance.custody.overdue': 'عهدة تجاوزت مهلة التسوية',
  'finance.invoice.billing_requested': 'طلب فوترة من المبيعات',
  'finance.invoice.other_awaiting_approval': 'فاتورة بلا مصدر بانتظار اعتمادك',
  'finance.invoice.other_decided': 'قرار مدير المالية في فاتورة بلا مصدر',
  'calendar.shared_event.created': 'مناسبة جديدة في التقويم المشترك',
  'calendar.shared_event.prep_due': 'حان موعد بدء التجهيز لمناسبة مشتركة',
  'calendar.minutes.submitted': 'محضر اجتماع بانتظار اعتمادك',
  'calendar.minutes.returned': 'أُعيد محضر الاجتماع للتعديل',
  'calendar.minutes.approved': 'اعتُمد محضر الاجتماع',
  'procurement.request.received': 'وصول طلب شراء جديد إلى المشتريات',
  'procurement.request.returned': 'المشتريات تطلب استكمال بيانات طلب الشراء',
  'procurement.request.answered': 'القسم استكمل بيانات طلب الشراء',
  'procurement.request.rejected': 'رفض طلب الشراء',
  'procurement.request.withdrawn': 'سحب القسم طلب الشراء',
  'procurement.case.assigned': 'أُسند إليك طلب شراء',
  'procurement.request.sent_to_finance': 'طلب شراء بانتظار اعتماد المالية',
  'procurement.request.finance_decided': 'قرار المالية في طلب الشراء',
  'procurement.request.finance_returned': 'المالية تطلب استكمال طلب الشراء',
  'procurement.supplier.requested': 'طلب إضافة مورد إلى سجل الأطراف',
  'procurement.supplier.decided': 'قرار المالية في طلب إضافة مورد',
  'procurement.request.cancelled': 'إلغاء طلب الشراء',
  'procurement.order.issued': 'صدر أمر الشراء',
  'procurement.delivery.due_soon': 'قرب موعد التوريد',
  'procurement.delivery.late': 'تأخر توريد أمر الشراء',
  'procurement.receipt.recorded': 'تسجيل استلام على أمر الشراء',
  'procurement.receipt.confirmed': 'أكّد القسم الاستلام',
  'procurement.receipt.returned': 'إرجاع مواد إلى المورد',
  'procurement.quote.expiring': 'قرب انتهاء صلاحية عرض سعر',
  'procurement.supplier.stop_recommended': 'توصية بإيقاف التعامل مع مورد',
  'it.asset.assigned': 'تسليم جهاز تقني في عهدتك',
  'it.asset.returned': 'استرداد جهاز تقني من عهدتك',
  'it.asset.received': 'أجهزة مستلمة بانتظار التسجيل في سجل التقنية',
  'it.asset.warranty': 'قرب انتهاء ضمان جهاز',
  'it.asset.preventive': 'صيانة وقائية مستحقة لجهاز',
  'it.subscription.renewal': 'قرب موعد تجديد اشتراك تقني',
  'it.contract.renewal': 'عقد تقني يحتاج تجديداً',
  'it.outage.started': 'عطل أو انقطاع تقني',
  'it.outage.ended': 'انتهى عطل أو انقطاع تقني',
  'it.project.deliverable_submitted': 'مُخرج مشروع تقني بانتظار الاعتماد',
  'it.project.deliverable_decided': 'قرار على مُخرج مشروع تقني',
  'it.security.critical': 'ثغرة أو حادثة أمنية حرجة',
  'legal.request.received': 'طلب قانوني جديد',
  'legal.request.resent': 'طلب قانوني معدّل أُعيد إرساله',
  'legal.reply.received': 'وصل الرد القانوني على طلبك',
  'legal.request.changes_requested': 'الطلب القانوني يتطلب تعديلًا',
  'legal.request.completed': 'اكتمل الطلب القانوني',
  'legal.reply.unmatched': 'رد قانوني لم يُطابق أي طلب',
  'legal.mail.not_sent': 'لم يُرسل بريد الطلب القانوني إلى الممثل القانوني',
  'legal.request.no_reply': 'طلب قانوني بلا رد',
  'legal.settings.changed': 'تغيّرت إعدادات الشؤون القانونية',
  'gov.task.assigned': 'مهمة جديدة من الحوكمة والرقابة',
  'gov.task.reminder': 'اقترب موعد تسليم مهمة الحوكمة',
  'gov.task.overdue': 'تجاوزت مهمة الحوكمة موعد التسليم',
  'gov.task.replied': 'رد على مهمة الحوكمة بانتظار الاعتماد',
  'gov.task.approved': 'اعتُمد إنجازك لمهمة الحوكمة',
  'gov.task.returned': 'أُعيد ردك على مهمة الحوكمة للاستكمال',
  'gov.task.department': 'مهمة من الحوكمة والرقابة لموظف في إدارتك',
  'gov.notice': 'إشعار من الحوكمة والرقابة',
  'gov.note.registered': 'ملاحظة رقابية على إدارتك',
  'gov.action.requested': 'طُلب منك إجراء تصحيحي',
  'gov.action.replied': 'رد على إجراء تصحيحي بانتظار الإغلاق',
  'gov.action.closed': 'أُغلق الإجراء التصحيحي',
  'gov.action.returned': 'أُعيد الإجراء التصحيحي للاستكمال',
  'gov.action.reminder': 'اقترب موعد معالجة الإجراء التصحيحي',
  'gov.action.overdue': 'تجاوز الإجراء التصحيحي موعد المعالجة',
  'gov.action.department': 'إجراء تصحيحي مطلوب من إدارتك',
  'target.changed': 'تعديل على مستهدف',
  'gov.target.low': 'أداء دون المستهدف',
  'gov.late_work': 'مهام ومشاريع متأخرة',
  'gov.letter.submitted': 'خطاب صادر بانتظار مراجعة الحوكمة',
  'gov.letter.forwarded': 'خطاب صادر بانتظار اعتمادك',
  'gov.letter.returned': 'أُعيد خطاب صادر للتعديل',
  'gov.letter.approved': 'اعتُمد الخطاب الصادر',
  'gov.incoming.referred': 'مستند وارد محال إلى إدارتك',
  'bd.notice': 'إشعار من تطوير الأعمال',
  'bd.project.created': 'مشروع تطويري جديد',
  'bd.project.obstacle': 'تعثر مشروع تطويري',
  'bd.project.completed': 'اكتمل مشروع تطويري',
  'bd.plan.approved': 'اعتُمدت خطة تشغيلية',
  'bd.recommendation.approved': 'توصية معتمدة لإدارتك',
  'bd.improvement.decided': 'قرار على فرصة تطوير',
  'bd.risk.recorded': 'خطر أو تحدٍ مسند إليك',
  'bd.growth.handed_over': 'فرصة محالة من تطوير الأعمال',
  'bd.saving.to_confirm': 'وفر بانتظار تأكيد المالية',
  'bd.saving.decided': 'قرار المالية على وفر',
  'bd.alert': 'تنبيه ذكي من تطوير الأعمال',
  'insights.weekly_summary': 'الملخص الأسبوعي جاهز',
  generic: 'إشعار',
};
