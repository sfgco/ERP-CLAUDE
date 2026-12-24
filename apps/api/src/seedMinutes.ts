import { meetingMinutesContentSchema, meetingMinutesCreateSchema } from '@eayni/shared';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { nextNumber } from './core/numbering/service';
import { CalendarEvent } from './core/calendar/model';
import { MeetingMinutes } from './core/calendar/minutes.model';
import { approveMinutes, createMinutes, saveMinutes, submitMinutes } from './core/calendar/minutes.service';
import { reqOf } from './seedLegal';
import type { Id } from './db';

/**
 * «محاضر الاجتماعات» [POL-ADM-001; EP §13; DECISIONS §40 Q22 (b), §47 NUM2 M10]. The sample data had no internal
 * department meeting, so two past ones are added — Sales' weekly meeting organized by a rep, and Operations' meeting
 * organized by its manager — each with minutes written, submitted and approved through the service, as the screens do:
 * they take real `MIN-MTG-YYYY-NNN` codes from the coding service. The second is approved by its organizer as the
 * department's manager (M4). Idempotent: once any minutes exist, nothing is added. Every text is invented.
 */
export async function seedMeetingMinutes(): Promise<{ minutes: number }> {
  if (await MeetingMinutes.exists({})) return { minutes: await MeetingMinutes.countDocuments() };
  const user = (email: string) => User.findOne({ email, status: 'active', deletedAt: null });
  const [reem, sultan, khalid, sales, ops] = await Promise.all([
    user('reem@eayni.local'),
    user('sultan@eayni.local'),
    user('khalid@eayni.local'),
    Department.findOne({ code: 'sales', deletedAt: null }),
    Department.findOne({ code: 'ops', deletedAt: null }),
  ]);
  const daysAgo = (n: number, hour: number) => {
    const day = new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    return new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+03:00`);
  };
  /** A past «اجتماع داخلي للقسم» of the organizer's department, held. */
  const meeting = async (owner: InstanceType<typeof User>, departmentId: Id, title: string, startAt: Date) =>
    CalendarEvent.create({
      number: await nextNumber('event'),
      title,
      type: 'meeting',
      status: 'done',
      startAt,
      endAt: new Date(startAt.getTime() + 3_600_000),
      location: 'قاعة الاجتماعات (تجريبي)',
      ownerId: owner._id,
      participantIds: [],
      departmentIds: [departmentId],
      departmentMeeting: true,
      reminderMinutes: [],
    });
  /** Writes the minutes as the organizer (every invitee present but the last), submits them, and has them approved. */
  const minutes = async (
    organizer: InstanceType<typeof User>,
    approver: InstanceType<typeof User>,
    eventId: string,
    content: { title: string; agenda: string[]; summary: string; decisions: string[]; actions: string[] },
  ) => {
    const author = await reqOf(organizer);
    const draft = (await createMinutes(author, eventId, meetingMinutesCreateSchema.parse({}))) as {
      _id: string;
      candidates: { userId: string }[];
    };
    const invitees = draft.candidates.map((c) => c.userId);
    const others = invitees.filter((u) => u !== String(organizer._id));
    await saveMinutes(
      author,
      draft._id,
      meetingMinutesContentSchema.parse({
        title: content.title,
        attendees: invitees.map((userId) => ({
          userId,
          present: others.length < 2 || userId !== others[others.length - 1],
        })),
        agenda: content.agenda,
        summary: content.summary,
        decisions: content.decisions,
        actionItems: content.actions.map((text, i) => ({
          text,
          ownerId: invitees[i % invitees.length] ?? null,
          dueDate: new Date(Date.now() + (7 + i * 7) * 86_400_000).toISOString().slice(0, 10),
        })),
        attachmentIds: [],
      }),
    );
    await submitMinutes(author, draft._id);
    await approveMinutes(await reqOf(approver), draft._id);
  };

  if (reem && sultan && sales) {
    const ev = await meeting(reem, sales._id, 'اجتماع فريق المبيعات الأسبوعي (تجريبي)', daysAgo(4, 10));
    await minutes(reem, sultan, String(ev._id), {
      title: 'محضر اجتماع فريق المبيعات الأسبوعي (تجريبي)',
      agenda: [
        'متابعة عروض الأسعار المفتوحة',
        'خطة زيارات العملاء للأسبوع القادم',
        'ملاحظات العملاء على مواعيد التسليم',
      ],
      summary:
        'استعرض الفريق عروض الأسعار المفتوحة وحالة كل عرض، وناقش توزيع زيارات الأسبوع القادم على المناطق، وتبادل ملاحظات العملاء على مواعيد تسليم الحاويات. (نص تجريبي)',
      decisions: [
        'متابعة العروض التي مضى عليها أكثر من أسبوع باتصال هاتفي',
        'توحيد نموذج تقرير الزيارة الميدانية',
      ],
      actions: ['إعداد قائمة العروض المفتوحة مع تاريخ آخر تواصل', 'تحديث جدول زيارات الأسبوع القادم'],
    });
  }
  if (khalid && ops) {
    const ev = await meeting(khalid, ops._id, 'اجتماع فريق التشغيل الشهري (تجريبي)', daysAgo(6, 9));
    await minutes(khalid, khalid, String(ev._id), {
      title: 'محضر اجتماع فريق التشغيل الشهري (تجريبي)',
      agenda: ['جاهزية المركبات والحاويات', 'جدول الصيانة الدورية', 'سلامة الفرق الميدانية'],
      summary:
        'راجع الفريق جاهزية المركبات والحاويات المتاحة، واتفق على جدول الصيانة الدورية للشهر القادم، وذكّر بإجراءات السلامة في الزيارات الميدانية. (نص تجريبي)',
      decisions: ['اعتماد جدول الصيانة الدورية للشهر القادم'],
      actions: ['إرسال جدول الصيانة للفرق الميدانية'],
    });
  }
  return { minutes: await MeetingMinutes.countDocuments() };
}
