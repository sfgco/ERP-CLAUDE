import { GOV_DEPARTMENT_CODE, normalizeArabic } from '@eayni/shared';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { nextNumber } from './core/numbering/service';
import { riyadhDate } from './core/dates/businessDays';
import { GovEvent, GovTask } from './modules/governance/model';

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

export async function seedGovernance(): Promise<Record<string, number>> {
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
    people: { _id: unknown; displayNameAr: string }[];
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
