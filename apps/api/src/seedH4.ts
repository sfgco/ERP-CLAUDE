import { User } from './core/auth/model';
import type { Actor } from './core/http/context';
import { Attachment } from './core/files/model';
import { DocumentRecord } from './core/documents/model';
import { Employee } from './modules/hr/model';
import { changeStatus, promoteEmployee } from './modules/hr/service';
import { createRequest, relationsFor, transition } from './modules/hr/requests.service';

/**
 * Sample data for the HR dashboard cards the earlier seeds leave at zero [HR §5] (H4): an approved leave covering
 * today, a promotion, a finished secondment with no report, an expired document and one expiring soon. Idempotent
 * (skipped once an employee document exists). Everything goes through the services, so history, audit and
 * notifications exist as in real use.
 */
export async function seedH4(): Promise<{ documents: number }> {
  if (await DocumentRecord.countDocuments({ ownerType: 'employee' })) return { documents: 0 };
  const byEmail = async (email: string) => {
    const u = await User.findOne({ email });
    if (!u) throw new Error(`seed: user ${email} missing`);
    return u;
  };
  const actorOf = (u: InstanceType<typeof User>): Actor => ({ userId: String(u._id), email: u.email, roleCodes: u.roles.map((r) => r.role) });
  const emp = async (email: string) => {
    const e = await Employee.findOne({ workEmail: email });
    if (!e) throw new Error(`seed: employee ${email} missing`);
    return e;
  };
  const [noura, sara, sultan, majedUser] = await Promise.all(['noura', 'sara', 'sultan', 'majed'].map((u) => byEmail(`${u}@eayni.local`)));
  const d = (days: number) => new Date(Date.now() + days * 86_400_000);
  const day = (days: number) => d(days).toISOString().slice(0, 10);

  // «عدد الموظفين في إجازة»: sick leave approved for yesterday to tomorrow (majed → sultan → sara).
  let leave = await createRequest(
    majedUser,
    { type: 'leave', details: { leaveType: 'sick', startDate: day(-1), endDate: day(1), reason: 'إجازة مرضية بتقرير طبي' }, attachmentIds: [] },
    actorOf(majedUser),
  );
  leave = await transition(leave, 'approve', { user: sultan, actor: actorOf(sultan), relations: await relationsFor(sultan, leave) });
  await transition(leave, 'approve', { user: sara, actor: actorOf(sara), relations: await relationsFor(sara, leave) });

  // «الترقيات والتغييرات الوظيفية»: a promotion this week (same position, higher grade).
  const reem = await emp('reem@eayni.local');
  if (reem.positionId)
    await promoteEmployee(String(reem._id), { positionId: String(reem.positionId), grade: 'أخصائي أول', effectiveDate: d(-3), reason: 'ترقية بعد تقييم الأداء السنوي' }, actorOf(noura));

  // «انتدابات بلا تقرير»: a secondment that ended three days ago, back on duty, report not uploaded yet.
  const fahad = await emp('fahad@eayni.local');
  await changeStatus(String(fahad._id), { status: 'seconded', effectiveDate: d(-10), reason: 'انتداب لدعم فرع جدة', secondment: { destination: 'فرع جدة — دعم تشغيل موسمي', startDate: d(-10), endDate: d(-3) } }, actorOf(noura));
  await changeStatus(String(fahad._id), { status: 'active', effectiveDate: d(-2), reason: 'انتهاء الانتداب والعودة إلى العمل' }, actorOf(noura));

  // «الوثائق التي قاربت على الانتهاء» and «المستندات التي تحتاج إلى تحديث»: one document expiring in 45 days, one expired.
  const docs = [
    { email: 'omar@eayni.local', type: 'other', titleAr: 'رخصة قيادة', issue: -750, expiry: -20 },
    { email: 'yousef@eayni.local', type: 'professional_certificate', titleAr: 'شهادة سلامة مهنية', issue: -320, expiry: 45 },
  ];
  for (const x of docs) {
    const e = await emp(x.email);
    const file = await Attachment.create({ key: `seed/${e._id}-${x.type}.pdf`, originalName: `${x.titleAr}.pdf`, mimeType: 'application/pdf', size: 2048, status: 'uploaded', uploadedBy: sara._id, uploadedAt: new Date(), ownerType: 'employee', ownerId: String(e._id) });
    await DocumentRecord.create({ ownerType: 'employee', ownerId: String(e._id), type: x.type, titleAr: x.titleAr, attachmentId: file._id, issueDate: d(x.issue), expiryDate: d(x.expiry), uploadedBy: sara._id });
  }
  return { documents: docs.length };
}
