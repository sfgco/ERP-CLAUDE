import { useQuery } from '@tanstack/react-query';
import { TASK_HISTORY_NOTE_CODES, type Priority, type TaskStatus } from '@eayni/shared';
import { get, type Paged } from '@/lib/api';
import { labelOf } from '@/lib/labels';

export interface Task {
  _id: string;
  number: string;
  title: string;
  description?: string;
  assigneeId?: string | null;
  assignerId: string;
  departmentId: string;
  priority: Priority;
  status: TaskStatus;
  dueAt?: string | null;
  startAt?: string | null;
  completedAt?: string | null;
  progressPercent: number;
  reviewNote?: string;
  source?: { type: string; id: string; label?: string } | null;
  attachmentIds: string[];
  createdAt: string;
}
export interface TaskEvent {
  _id: string;
  type: string;
  fromStatus?: string;
  toStatus?: string;
  note?: string;
  actorEmail?: string;
  at: string;
}
export interface TeamMember {
  _id: string;
  userId?: string;
  fullNameAr: string;
  employeeNumber: string;
  positionId?: string;
  departmentId: string;
  directReport: boolean;
  status: string;
  workEmail: string;
  openTasks: number;
  lateTasks: number;
  pendingRequests: number;
  openTickets?: number;
  awayKind?: 'on_leave' | 'seconded' | null;
  awayUntil?: string | null;
  secondment: null | {
    destination: string;
    startDate?: string;
    endDate?: string;
    reportedAt?: string;
    reportAttachmentId?: string;
  };
}

export const OPEN: readonly TaskStatus[] = ['new', 'in_progress', 'waiting_review', 'late'];

/**
 * A history row's note as the screen shows it (QA-b TSK-2): a note the system writes as a code (the reminders job's
 * `overdue`) by its Arabic name; a person's note as written.
 */
export function historyNote(note: string | null | undefined): string {
  if (!note) return '';
  return (TASK_HISTORY_NOTE_CODES as readonly string[]).includes(note)
    ? labelOf('tasks.historyNotes', note)
    : note;
}

/** Card / badge colour per MKT §11: red late, orange high priority, blue in progress, green done, grey not started. */
export type TaskTone = 'red' | 'orange' | 'blue' | 'green' | 'grey';
export function taskTone(
  task: Pick<Task, 'status' | 'priority' | 'dueAt'>,
  now: Date = new Date(),
): TaskTone {
  if (task.status === 'done') return 'green';
  if (task.status === 'cancelled') return 'grey';
  if (task.status === 'late' || (task.dueAt && new Date(task.dueAt) < now)) return 'red';
  if (task.priority === 'high' || task.priority === 'urgent') return 'orange';
  if (task.status === 'in_progress' || task.status === 'waiting_review') return 'blue';
  return 'grey';
}
export const TONE_CLASS: Record<TaskTone, string> = {
  red: 'border-s-red-500',
  orange: 'border-s-orange-500',
  blue: 'border-s-sky-500',
  green: 'border-s-emerald-500',
  grey: 'border-s-slate-300',
};
export const TONE_BADGE: Record<TaskTone, 'red' | 'amber' | 'blue' | 'green' | 'slate'> = {
  red: 'red',
  orange: 'amber',
  blue: 'blue',
  green: 'green',
  grey: 'slate',
};

/** My team / department members (manager view), shared by the team page, the board and the assign dialog. */
export const useTeam = (enabled = true) =>
  useQuery({
    queryKey: ['team'],
    queryFn: () => get<{ items: TeamMember[]; scope: string }>('/hr/team'),
    enabled,
    staleTime: 60_000,
  });

/**
 * One person of a task board's lists — its «الموظف» filter, «إسناد مهمة» and «إعادة الإسناد» [EP §16]: nothing personal.
 */
export type Assignee = Pick<
  TeamMember,
  | '_id'
  | 'userId'
  | 'fullNameAr'
  | 'employeeNumber'
  | 'positionId'
  | 'departmentId'
  | 'directReport'
  | 'status'
  | 'awayKind'
  | 'awayUntil'
  | 'openTasks'
  | 'lateTasks'
>;
/**
 * Whom the caller's board lists and may assign [DECISIONS §35 BD-r (a)]: `scope: 'organization'` — a member of Business
 * Development or Governance and Oversight who assigns tasks, every active employee of the organisation; otherwise the
 * people of «فريقي», as before. The API decides; the list only shows its answer.
 */
export const useAssignees = (enabled = true) =>
  useQuery({
    queryKey: ['team', 'assignees'],
    queryFn: () => get<{ items: Assignee[]; scope: string }>('/hr/team/assignees'),
    enabled,
    staleTime: 60_000,
  });

/** An organisation-wide list grouped by department, departments and people in Arabic order; the rest under ''. */
export function groupByDepartment(
  people: Assignee[],
  departments: { _id: string; nameAr?: string }[] | undefined,
): { departmentId: string; nameAr: string; people: Assignee[] }[] {
  const nameOf = new Map((departments ?? []).map((d) => [d._id, d.nameAr ?? '']));
  const groups = new Map<string, Assignee[]>();
  for (const p of people) {
    const key = p.departmentId && nameOf.has(p.departmentId) ? p.departmentId : '';
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.entries()]
    .map(([departmentId, list]) => ({ departmentId, nameAr: nameOf.get(departmentId) ?? '', people: list }))
    .sort((a, b) => (!a.departmentId ? 1 : !b.departmentId ? -1 : a.nameAr.localeCompare(b.nameAr, 'ar')));
}

export const useTasks = (params: Record<string, string | number | boolean | undefined>, enabled = true) => {
  const qs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '' && v !== false)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
  return useQuery({ queryKey: ['tasks', params], queryFn: () => get<Paged<Task>>(`/tasks?${qs}`), enabled });
};

/** Away notice for the assign dialog (follow-up 3): on leave / seconded until a date — assigning stays allowed with confirmation. */
export function awayNotice(
  m: Pick<TeamMember, 'status' | 'awayKind' | 'awayUntil'>,
): { kind: 'on_leave' | 'seconded'; until: string | null } | null {
  const kind = m.awayKind ?? (m.status === 'on_leave' || m.status === 'seconded' ? m.status : null);
  if (!kind) return null;
  return { kind, until: m.awayUntil ?? null };
}
