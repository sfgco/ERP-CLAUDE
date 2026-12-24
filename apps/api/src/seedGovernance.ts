import { GOV_DEPARTMENT_CODE, normalizeArabic } from '@eayni/shared';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { nextNumber } from './core/numbering/service';
import { riyadhDate } from './core/dates/businessDays';
import { GovEvent, GovNote, GovNotice, GovTask } from './modules/governance/model';
import { GovLetter } from './modules/governance/letters.model';
import { GovApprovedAttachment } from './modules/governance/attachments.model';
import { GovIncoming } from './modules/governance/incoming.model';
import { cancelIncoming, createIncoming } from './modules/governance/incoming.service';
import { createLetter, forwardLetter, approveLetter, submitLetter } from './modules/governance/letters.service';
import { createApprovedAttachment } from './modules/governance/attachments.service';
import { approvedAttachmentInputSchema, govActionInputSchema, govIncomingInputSchema, govLetterInputSchema, govNoteInputSchema, govNoticeInputSchema, targetChangeSchema, targetInputSchema } from '@eayni/shared';
import { openMyNotice, sendNotice } from './modules/governance/notices.service';
import { createNote, requestAction } from './modules/governance/notes.service';
import { changeGovTarget, createGovTarget } from './modules/governance/targets.service';
import { Target } from './core/targets/model';
import { reqOf, sampleUpload } from './seedLegal';
import type { Types } from 'mongoose';

/**
 * Governance and Oversight samples [GOV; docs/GOV.md]. Every name and text is invented (public repo rule). The
 * department «الحوكمة والرقابة» and its people come from the Legal seed (bassam manages it, ziad works in it — DECISIONS
 * §33 b, §34); the people who receive tasks are the HR sample employees. Idempotent: nothing is added twice. The
 * sample replies carry no proof file (no file exists in local storage); a reply sent from the screen needs one.
 *
 * Demo people (password: the seed's sample password):
 *  - bassam@eayni.local «مدير الحوكمة والرقابة» · ziad@eayni.local «موظف الحوكمة والرقابة»
 *  - reem@eayni.local (Sales staff) receives tasks and circulars · sultan@eayni.local (Sales manager) changes a target
 *  - abdullah@eayni.local the executive (reads only)
 */
export const GOV_DEMO_LOGINS = [
  { email: 'bassam@eayni.local', role: 'gov_manager (governance)' },
  { email: 'ziad@eayni.local', role: 'gov_staff (governance)' },
];

const dayOffset = (n: number) => riyadhDate(new Date(Date.now() + n * 86_400_000));

async function seedGovTasks(): Promise<Record<string, number>> {
  const gov = await Department.findOne({ code: GOV_DEPARTMENT_CODE, deletedAt: null }).lean();
  const sales = await Department.findOne({ code: 'sales', deletedAt: null }).lean();
  const ops = await Department.findOne({ code: 'ops', deletedAt: null }).lean();
  const sender = await User.findOne({ email: 'ziad@eayni.local' }).lean();
  const manager = await User.findOne({ email: 'bassam@eayni.local' }).lean();
  if (!gov || !sales || !sender || !manager) return { govTasks: 0 };
  if (await GovTask.exists({})) return { govTasks: await GovTask.countDocuments() };
  const salesPeople = await User.find({ departmentId: sales._id, status: 'active', deletedAt: null }).select('displayNameAr email').sort({ email: 1 }).lean();
  const opsPeople = ops ? await User.find({ departmentId: ops._id, status: 'active', deletedAt: null }).select('displayNameAr').sort({ email: 1 }).limit(2).lean() : [];
  const reem = salesPeople.find((u) => u.email === 'reem@eayni.local') ?? salesPeople[0];
  const majed = salesPeople.find((u) => u.email === 'majed@eayni.local') ?? salesPeople[1] ?? reem;
  if (!reem) return { govTasks: 0 };

  const now = new Date();
  const rows: {
    title: string;
    details: string;
    dept: typeof sales;
    people: { _id: Types.ObjectId; displayNameAr: string }[];
    priority: 'normal' | 'urgent';
    due: number;
    state?: 'in_progress' | 'replied' | 'approved';
    by: typeof sender;
  }[] = [
    { title: 'تحديث سجل العملاء المتوقفين عن التعامل', details: 'مراجعة قائمة العملاء المتوقفين خلال الربع الحالي وتحديث سبب التوقف لكل عميل', dept: sales, people: [reem], priority: 'normal', due: 7, by: sender },
    { title: 'إرفاق محاضر اجتماعات العملاء للشهر الماضي', details: 'رفع محاضر الاجتماعات الموقعة في سجلات العملاء وإرفاق ما يثبت ذلك', dept: sales, people: [reem, majed], priority: 'urgent', due: 2, state: 'in_progress', by: sender },
    { title: 'مراجعة عروض الأسعار المنتهية', details: 'حصر عروض الأسعار التي انتهت صلاحيتها دون رد وتوضيح الإجراء المتخذ', dept: sales, people: [majed], priority: 'normal', due: -3, by: manager },
    { title: 'تقرير إنجاز زيارات الأسبوع', details: 'إرسال تقرير بالزيارات المنفذة وغير المنفذة مع الأسباب', dept: ops ?? sales, people: opsPeople.length ? opsPeople.slice(0, 1) : [reem], priority: 'normal', due: 5, state: 'replied', by: sender },
    { title: 'توثيق إجراءات تسليم الحاويات', details: 'كتابة خطوات التسليم الحالية وإرفاق نموذج محضر التسليم', dept: ops ?? sales, people: opsPeople.length ? opsPeople.slice(-1) : [reem], priority: 'normal', due: 10, state: 'approved', by: manager },
  ];
  let created = 0;
  for (const r of rows) {
    const number = await nextNumber('govTask');
    const replied = r.state === 'replied' || r.state === 'approved';
    const assignees = r.people.map((p) => ({
      userId: p._id,
      nameAr: p.displayNameAr,
      state: r.state ?? 'new',
      startedAt: r.state ? now : null,
      ...(replied ? { reply: { text: 'تم التنفيذ وأرفقت ما يثبت ذلك', attachmentIds: [], at: now } } : {}),
      ...(r.state === 'approved' ? { approvedBy: manager._id, approvedByName: manager.displayNameAr, approvedAt: now } : {}),
    }));
    const t = await GovTask.create({
      number,
      title: r.title,
      departmentId: r.dept!._id,
      assignees,
      details: r.details,
      attachmentIds: [],
      priority: r.priority,
      assignedAt: new Date(now.getTime() - 3 * 86_400_000),
      dueDate: dayOffset(r.due),
      stage: r.state === 'approved' ? 'completed' : r.state ? 'in_progress' : 'new',
      completedAt: r.state === 'approved' ? now : null,
      createdBy: r.by._id,
      createdByName: r.by.displayNameAr,
      searchText: normalizeArabic([number, r.title, r.details, ...r.people.map((p) => p.displayNameAr)].join(' ')).toLowerCase(),
    });
    await GovEvent.create({ recordType: 'task', recordId: t._id, type: 'created', byUserId: r.by._id, byName: r.by.displayNameAr, at: t.assignedAt });
    if (replied) for (const p of r.people) await GovEvent.create({ recordType: 'task', recordId: t._id, type: 'replied', userId: p._id, note: 'تم التنفيذ وأرفقت ما يثبت ذلك', byUserId: p._id, byName: p.displayNameAr, at: now });
    if (r.state === 'approved') for (const p of r.people) await GovEvent.create({ recordType: 'task', recordId: t._id, type: 'approved', userId: p._id, byUserId: manager._id, byName: manager.displayNameAr, at: now });
    created++;
  }
  return { govTasks: created };
}

/** The Governance samples; each slice adds its part and every part is idempotent (a second run adds nothing). */
export async function seedGovernance(): Promise<Record<string, number>> {
  const out = await seedGovTasks();
  out.govNotices = await seedGovNotices();
  out.govNotes = await seedGovNotes();
  out.govTargets = await seedGovTargets();
  out.govLetters = await seedGovLetters();
  out.govApprovedAttachments = await seedGovApprovedAttachments();
  out.govIncoming = await seedGovIncoming();
  return out;
}

const govUser = (email: string) => User.findOne({ email, status: 'active', deletedAt: null });

/**
 * g2 [GOV §1.7, §4]: a reminder to one employee (opened, so «مقروء» with its time), an alert to Operations and a
 * «تعميم» to every employee (published in News under «الحوكمة والرقابة» — Q12). Sent through the service, as ziad.
 */
async function seedGovNotices(): Promise<number> {
  if (await GovNotice.exists({})) return GovNotice.countDocuments();
  const [ziad, reem] = await Promise.all([govUser('ziad@eayni.local'), govUser('reem@eayni.local')]);
  const ops = await Department.findOne({ code: 'ops', deletedAt: null }).lean();
  if (!ziad || !reem) return 0;
  const req = await reqOf(ziad);
  const reminder = await sendNotice(req, govNoticeInputSchema.parse({ recipientKind: 'employee', recipientUserIds: [String(reem._id)], title: 'تذكير بتحديث سجل العملاء', body: 'نذكّر بتحديث أسباب توقف العملاء في سجلاتهم قبل نهاية الأسبوع.', type: 'reminder' }));
  if (ops) await sendNotice(req, govNoticeInputSchema.parse({ recipientKind: 'department', recipientDepartmentIds: [String(ops._id)], title: 'تنبيه بشأن محاضر التسليم', body: 'لوحظ نقص في محاضر تسليم الحاويات خلال الأسبوعين الماضيين؛ يُرجى استكمالها في السجل.', type: 'alert' }));
  await sendNotice(req, govNoticeInputSchema.parse({ recipientKind: 'all', title: 'تعميم بشأن توثيق المراسلات الرسمية', body: 'تُحفظ المراسلات الرسمية مع الجهات الخارجية في سجل الطلب المعني داخل المنصة، ولا يُكتفى بالبريد الشخصي.', type: 'circular' }));
  await openMyNotice(await reqOf(reem), String((reminder as { _id: unknown })._id));
  return GovNotice.countDocuments();
}

/**
 * g3 [GOV §1.10, §2 «تسجيل الملاحظات», «طلب إجراء تصحيحي»]: a violation on Operations with one corrective action past
 * its deadline (it shows on «لوحة الالتزام»), and an administrative note on Sales with an open action. The past deadline
 * is set on the sample after the request (the screen never accepts a past date).
 */
async function seedGovNotes(): Promise<number> {
  if (await GovNote.exists({})) return GovNote.countDocuments();
  const [ziad, reem] = await Promise.all([govUser('ziad@eayni.local'), govUser('reem@eayni.local')]);
  const [sales, ops] = await Promise.all([Department.findOne({ code: 'sales', deletedAt: null }).lean(), Department.findOne({ code: 'ops', deletedAt: null }).lean()]);
  if (!ziad || !reem || !sales) return 0;
  const req = await reqOf(ziad);
  const opsPerson = ops ? await User.findOne({ departmentId: ops._id, status: 'active', deletedAt: null }).sort({ email: 1 }).lean() : null;
  if (ops && opsPerson) {
    const v = await createNote(req, govNoteInputSchema.parse({ departmentId: String(ops._id), kind: 'violation', title: 'أوزان غير مسجلة في سجل الاستلام', description: 'ثلاث عمليات استلام خلال الشهر دون تسجيل الوزن الفعلي في السجل.' }));
    const id = String((v as { _id: unknown })._id);
    await requestAction(req, id, govActionInputSchema.parse({ responsibleUserId: String(opsPerson._id), required: 'تسجيل الأوزان الناقصة وإرفاق محاضر الاستلام', deadline: dayOffset(3) }));
    await GovNote.updateOne({ _id: id }, { $set: { 'actions.0.deadline': dayOffset(-2) } });
  }
  const a = await createNote(req, govNoteInputSchema.parse({ departmentId: String(sales._id), kind: 'administrative', title: 'عروض أسعار دون متابعة', description: 'عروض أسعار مرسلة منذ أكثر من شهر دون تسجيل متابعة في سجل العميل.' }));
  await requestAction(req, String((a as { _id: unknown })._id), govActionInputSchema.parse({ responsibleUserId: String(reem._id), required: 'تسجيل متابعة لكل عرض أو إغلاقه مع السبب', deadline: dayOffset(7) }));
  return GovNote.countDocuments();
}

/**
 * g4 [GOV §1.4, §1.5; answer a]: Governance distributes a quarter's revenue to Sales (the Sales manager then changes it
 * with a reason — version 2), a year's response-time limit to Customer Service and a year's processing-days limit to
 * Procurement. Quarters and years only, so no sample cell is a module's own monthly cell. Amounts are invented.
 */
async function seedGovTargets(): Promise<number> {
  if (await Target.exists({ source: 'governance' })) return Target.countDocuments({ source: 'governance' });
  const [ziad, sultan] = await Promise.all([govUser('ziad@eayni.local'), govUser('sultan@eayni.local')]);
  const depts = new Map((await Department.find({ code: { $in: ['sales', 'cs', 'procurement'] }, deletedAt: null }).lean()).map((d) => [d.code, d]));
  if (!ziad || !depts.get('sales')) return 0;
  const req = await reqOf(ziad);
  const today = riyadhDate(new Date());
  const year = Number(today.slice(0, 4));
  const quarter = `${year}-Q${Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1}`;
  const revenue = await createGovTarget(req, targetInputSchema.parse({ year, periodKind: 'quarterly', period: quarter, departmentId: String(depts.get('sales')!._id), measure: 'finance.revenue', minValue: 30_000_000, maxValue: 45_000_000, developmentActions: 'زيارة العملاء المتوقفين وعرض عقود الفرز على المجمعات السكنية' }));
  if (sultan) {
    const id = String((revenue as { _id: unknown })._id);
    await changeGovTarget(await reqOf(sultan), id, targetChangeSchema.parse({ minValue: 27_000_000, maxValue: 45_000_000, reason: 'تأخر توقيع عقدين كبيرين إلى الربع التالي', version: 1 }));
  }
  if (depts.get('cs')) await createGovTarget(req, targetInputSchema.parse({ year, periodKind: 'yearly', period: String(year), departmentId: String(depts.get('cs')!._id), measure: 'cs.response_time', minValue: null, maxValue: 4 }));
  if (depts.get('procurement')) await createGovTarget(req, targetInputSchema.parse({ year, periodKind: 'yearly', period: String(year), departmentId: String(depts.get('procurement')!._id), measure: 'prc.processing_days', minValue: null, maxValue: 5 }));
  return Target.countDocuments({ source: 'governance' });
}

/**
 * POL-ADM-001 [DECISIONS §47 NUM2 G1–G2]: the Sales manager's outgoing letters — one approved by the executive (it takes
 * `LTR-OUT-YYYY-001` from the coding service), one under Governance's review and one draft (no number: «مسودة»). Sent
 * through the service, as the real screens do. Every text is invented.
 */
async function seedGovLetters(): Promise<number> {
  if (await GovLetter.exists({})) return GovLetter.countDocuments();
  const [sultan, ziad, executive] = await Promise.all([govUser('sultan@eayni.local'), govUser('ziad@eayni.local'), User.findOne({ 'roles.role': 'executive', status: 'active', deletedAt: null })]);
  if (!sultan || !ziad || !executive) return 0;
  const author = await reqOf(sultan);
  const write = async (subject: string, body: string) => String(((await createLetter(author, govLetterInputSchema.parse({ subject, body, attachmentsNote: '' }))) as { _id: unknown })._id);
  const approved = await write('طلب تنسيق زيارة ميدانية تجريبية', 'السلام عليكم ورحمة الله وبركاته\nنود التنسيق لزيارة ميدانية تجريبية للاطلاع على آلية فرز المواد.');
  await submitLetter(author, approved);
  await forwardLetter(await reqOf(ziad), approved);
  await approveLetter(await reqOf(executive), approved);
  const inReview = await write('إفادة تجريبية بشأن عقد فرز', 'نفيدكم بأن العقد التجريبي قيد الدراسة وسنوافيكم بالرد.');
  await submitLetter(author, inReview);
  await write('مسودة خطاب شكر تجريبي', 'نتقدم بالشكر على التعاون في المبادرة التجريبية.');
  return GovLetter.countDocuments();
}

/**
 * POL-ADM-001 [DECISIONS §47 NUM2 G6]: Governance's approved attachments in the policy's categories — a policy
 * (`POL-DOC`), a regulation (`REG-DOC`) and a procedure (`PRO-DOC`) with their codes, and the financial statements, outside
 * the policy, with none. The files are tiny invented PDFs; every name is invented.
 */
async function seedGovApprovedAttachments(): Promise<number> {
  if (await GovApprovedAttachment.exists({})) return GovApprovedAttachment.countDocuments();
  const bassam = await govUser('bassam@eayni.local');
  if (!bassam) return 0;
  const req = await reqOf(bassam);
  const items: { title: string; category: string; file: string }[] = [
    { title: 'سياسة حفظ المراسلات (نموذج تجريبي)', category: 'policies', file: 'policy.pdf' },
    { title: 'لائحة العمل الداخلية (نموذج تجريبي)', category: 'regulations', file: 'regulation.pdf' },
    { title: 'إجراء استلام الحاويات (نموذج تجريبي)', category: 'procedures', file: 'procedure.pdf' },
    { title: 'القوائم المالية (نموذج تجريبي)', category: 'financial_statements', file: 'statements.pdf' },
  ];
  for (const [i, it] of items.entries()) {
    const fileId = await sampleUpload(`sample/governance/approved-attachments/${i + 1}-${it.file}`, it.file, it.title, bassam._id);
    await createApprovedAttachment(req, approvedAttachmentInputSchema.parse({ title: it.title, category: it.category, audience: 'all', departmentIds: [], fileId }));
  }
  return GovApprovedAttachment.countDocuments();
}

/**
 * POL-ADM-001 control 8 [DECISIONS §47 NUM2 «الوارد» I10]: three incoming documents registered by ziad through the
 * service, so each takes its real `NTC-REC-YYYY-NNN` and keeps the sender's own number — one referred to Sales (its
 * manager is told), one not referred, one cancelled with its reason (it keeps its number). The entities, their numbers
 * and every text are invented; no address, signature or stamp of the cooperative.
 */
async function seedGovIncoming(): Promise<number> {
  if (await GovIncoming.exists({})) return GovIncoming.countDocuments();
  const ziad = await govUser('ziad@eayni.local');
  const sales = await Department.findOne({ code: 'sales', deletedAt: null }).lean();
  if (!ziad) return 0;
  const req = await reqOf(ziad);
  const register = async (input: Record<string, unknown>) =>
    String(((await createIncoming(req, govIncomingInputSchema.parse(input))) as { _id: unknown })._id);
  await register({
    senderName: 'جمعية الريادة البيئية (اسم تجريبي)',
    originalNumber: 'T-0147',
    originalDate: dayOffset(-5),
    receivedDate: dayOffset(-3),
    subject: 'طلب عرض خدمات فرز للمجمع السكني التجريبي',
    summary: 'تطلب الجهة عرضاً لخدمات الفرز وجدولة زيارة ميدانية.',
    ...(sales ? { referredDepartmentId: String(sales._id) } : {}),
  });
  await register({
    senderName: 'مؤسسة الواحة للخدمات (اسم تجريبي)',
    originalNumber: 'T-2210',
    receivedDate: dayOffset(-1),
    subject: 'إفادة بمواعيد الإجازة الرسمية لدى الجهة',
    notes: 'للعلم فقط.',
  });
  const cancelled = await register({
    senderName: 'شركة الأفق التجريبية',
    originalNumber: 'T-0031',
    originalDate: dayOffset(-2),
    receivedDate: dayOffset(0),
    subject: 'خطاب تعاون مقيد بالخطأ',
  });
  await cancelIncoming(req, cancelled, 'قُيّد بالخطأ: المستند ليس موجهاً إلى الجمعية');
  return GovIncoming.countDocuments();
}
