import { notify } from '../notifications/service';
import { CalendarEvent } from './model';
import { activeStaffUserIds, departmentMemberIds, sharedEventAudience } from './service';

/** Reminders before events [EP §13.10, §15.5]. Each reminder offset fires once. */
export async function runEventReminders(now = new Date()): Promise<number> {
  const windowEnd = new Date(now.getTime() + 24 * 3_600_000);
  const events = await CalendarEvent.find({
    deletedAt: null,
    status: { $in: ['scheduled', 'rescheduled'] }, // review G2: rescheduled meetings are reminded too
    startAt: { $gt: now, $lte: windowEnd },
  });
  let sent = 0;
  for (const ev of events) {
    const minutesLeft = (ev.startAt.getTime() - now.getTime()) / 60_000;
    for (const m of ev.reminderMinutes) {
      if (minutesLeft <= m && !ev.remindersSent.includes(m)) {
        // A shared event also reminds the managers of its departments [MKT §9 «إرسال إشعارات قبل موعد المناسبة»]; a
        // department's internal meeting reminds every member of the department [DECISIONS §40 Q22 (b)]; a meeting of
        // every employee reminds every active employee [DECISIONS §52 ج].
        const ids = ev.shared
          ? await sharedEventAudience(ev)
          : [
              ...new Set([
                String(ev.ownerId),
                ...ev.participantIds.map(String),
                ...(ev.allStaffMeeting
                  ? await activeStaffUserIds()
                  : ev.departmentMeeting
                    ? await departmentMemberIds(ev.departmentIds[0])
                    : []),
              ]),
            ];
        await notify({
          userIds: ids,
          type: 'meeting.reminder',
          bodyAr: ev.title,
          link: `/calendar?event=${ev._id}`,
        });
        ev.remindersSent.push(m);
        sent++;
      }
    }
    if (ev.isModified()) await ev.save();
  }
  return sent;
}

/**
 * «تاريخ بدء التجهيز» [MKT §9]: when the preparation date of a shared event arrives, the responsible department's
 * managers, the organizer and the responsible employees are told once (conditional claim on `prepNotifiedAt`).
 */
export async function runPrepReminders(now = new Date()): Promise<number> {
  const events = await CalendarEvent.find({
    deletedAt: null,
    shared: true,
    status: { $in: ['scheduled', 'rescheduled'] },
    prepStartAt: { $ne: null, $lte: now },
    prepNotifiedAt: null,
    startAt: { $gt: now },
  });
  let sent = 0;
  for (const ev of events) {
    const claimed = await CalendarEvent.updateOne({ _id: ev._id, prepNotifiedAt: null }, { $set: { prepNotifiedAt: now } });
    if (!claimed.modifiedCount) continue;
    await notify({
      userIds: await sharedEventAudience(ev, { responsibleOnly: true }),
      type: 'calendar.shared_event.prep_due',
      bodyAr: `${ev.title}${ev.prepRequirements ? ` — ${ev.prepRequirements.slice(0, 160)}` : ''}`,
      link: `/calendar?event=${ev._id}`,
    });
    sent++;
  }
  return sent;
}
