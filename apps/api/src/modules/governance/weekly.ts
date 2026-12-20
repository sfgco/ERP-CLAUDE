import type { KpiDayRange } from '@eayni/shared';
import { dayRangeBounds } from '../../core/kpi/compare';
import type { SummaryFigureInput } from '../../core/insights/weeklySummary';
import { GovNote, GovNotice, GovTask } from './model';
import { GOV_NOTICE_DESK, ofDesk } from './notices.service';

/**
 * «الملخص الأسبوعي» of Governance [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30, «I9 built — part 3b»]: Governance's own work in
 * the week, counted on its own records — the tasks it assigned and those completed, the notices and circulars it sent
 * (its desk's, not Business Development's), the oversight notes recorded and closed, and the corrective actions requested
 * and closed. Counts only: no person, no department's name, no record's text.
 *
 * Not read here: the other departments' figures of the performance board (each is in its own department's summary), the
 * targets by department (a target has a month, a quarter or a year, never a week), anything of Legal (DECISIONS §33 d) and
 * attendance (Governance reads none — §34 GOV-r ب). No figure reports a KPI, so every change is grey (Q20).
 */
export async function weeklyFigures(days: KpiDayRange): Promise<SummaryFigureInput[]> {
  const { from, to } = dayRangeBounds(days);
  const during = { $gte: from, $lt: to };
  const actions = async (match: Record<string, unknown>) => {
    const [r] = await GovNote.aggregate<{ n: number }>([
      { $unwind: '$actions' },
      { $match: match },
      { $count: 'n' },
    ]);
    return r?.n ?? 0;
  };
  const [assigned, completed, notices, notesRecorded, notesClosed, actionsRequested, actionsClosed] =
    await Promise.all([
      GovTask.countDocuments({ assignedAt: during }),
      GovTask.countDocuments({ stage: 'completed', completedAt: during }),
      GovNotice.countDocuments({ ...ofDesk(GOV_NOTICE_DESK), sentAt: during }),
      GovNote.countDocuments({ createdAt: during }),
      GovNote.countDocuments({ state: 'closed', closedAt: during }),
      actions({ 'actions.requestedAt': during }),
      actions({ 'actions.state': 'closed', 'actions.closedAt': during }),
    ]);
  const count = (key: string, labelAr: string, value: number, link: string): SummaryFigureInput => ({
    key,
    labelAr,
    unit: 'count',
    value,
    link,
  });
  return [
    count('tasksAssigned', 'المهام المسندة', assigned, `/governance/tasks?from=${days.from}&to=${days.to}`),
    count('tasksCompleted', 'المهام المنجزة', completed, '/governance/tasks?status=completed'),
    count('noticesSent', 'الإشعارات والتعاميم المرسلة', notices, '/governance/notices'),
    count('notesRecorded', 'الملاحظات الرقابية المسجلة', notesRecorded, '/governance/notes'),
    count('notesClosed', 'الملاحظات الرقابية المغلقة', notesClosed, '/governance/notes?state=closed'),
    count(
      'actionsRequested',
      'الإجراءات التصحيحية المطلوبة',
      actionsRequested,
      '/governance/log?type=action',
    ),
    count('actionsClosed', 'الإجراءات التصحيحية المغلقة', actionsClosed, '/governance/log?type=action'),
  ];
}
