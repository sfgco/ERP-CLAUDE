import { type Types } from 'mongoose';
import type { AuthedRequest } from '../../core/http/context';
import { forbidden } from '../../core/http/errors';
import { dayEnd, dayStart, perm, riyadhDay, userNames } from './access';
import { containerCounts } from './containers.service';
import { jobFilter, syncJobs } from './jobs.service';
import { OpsJob, OpsTeam, OpsVehicle, OpsVisit } from './model';
import { vehicleCards } from './vehicles.service';
import { summarize } from './weights/service';
import { WeightReceipt } from './weights/model';

/**
 * «لوحة تحكم قسم التشغيل» [OPS §5, §8.8; DECISIONS §28 Q15] and the Finance notices [§4; Q9]. Every card is counted with
 * the filter of the list it opens (the intake, the visits, the containers); performance is counts and times only — no
 * score, ranking or target. The Operations manager and the executive read it; others see their own work on `/ops`.
 */
export const monthBounds = (now = new Date()): { from: string; to: string } => {
  const d = riyadhDay(now);
  const from = `${d.slice(0, 7)}-01`;
  const [y, m] = d.slice(0, 7).split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { from, to: riyadhDay(new Date(dayStart(next).getTime() - 1)) };
};

async function assertDashboard(req: AuthedRequest) {
  const eff = await perm(req, 'ops.dashboard', 'view');
  if (!eff) throw forbidden('لوحة التشغيل لمدير التشغيل والإدارة التنفيذية');
}

export async function dashboard(req: AuthedRequest, q: { from?: string; to?: string }) {
  await assertDashboard(req);
  await syncJobs();
  const { from, to } = q.from && q.to ? { from: q.from, to: q.to } : monthBounds();
  const me = String(req.auth.user._id);
  const count = (f: Record<string, unknown>) => OpsJob.countDocuments(jobFilter(f, me));
  const period = { from, to };
  const window = { $gte: dayStart(from), $lt: dayEnd(to) };
  const [incoming, fresh, open, late, completed, waiting] = await Promise.all([
    count(period),
    count({ phase: 'new' }),
    count({ open: 'true' }),
    count({ late: 'true' }),
    count({ ...period, phase: 'completed' }),
    count({ phase: 'waiting' }),
  ]);
  const visits = await OpsVisit.aggregate<{ _id: { state: string; type: string }; n: number }>([{ $match: { deletedAt: null, scheduledStart: window } }, { $group: { _id: { state: '$state', type: '$type' }, n: { $sum: 1 } } }]);
  const sum = (pred: (k: { state: string; type: string }) => boolean) => visits.filter((v) => pred(v._id)).reduce((s, v) => s + v.n, 0);
  const weights = await summarize({ from, to, groupBy: 'material' }, 'ops');
  const containers = await containerCounts();
  const vehicles = await vehicleCards(await OpsVehicle.find({ deletedAt: null }).lean());
  const byRegion = await OpsJob.aggregate<{ _id: { region: string; city: string }; n: number }>([{ $match: jobFilter({ open: 'true' }, me) }, { $group: { _id: { region: '$site.region', city: '$site.city' }, n: { $sum: 1 } } }, { $sort: { n: -1 } }]);
  const vehiclesByRegion = new Map<string, { available: number; busy: number }>();
  for (const v of vehicles) {
    const g = vehiclesByRegion.get(v.homeRegion) ?? { available: 0, busy: 0 };
    if (v.status === 'available') g.available++;
    if (v.status === 'on_mission') g.busy++;
    vehiclesByRegion.set(v.homeRegion, g);
  }
  return {
    period,
    cards: {
      // «إجمالي الطلبات الواردة» and «الطلبات الجديدة والمعلقة والمتأخرة والمكتملة» — each opens the intake with its filter.
      incoming: { value: incoming, link: `/ops/requests?from=${from}&to=${to}` },
      new: { value: fresh, link: '/ops/requests?phase=new' },
      open: { value: open, link: '/ops/requests?open=true' },
      waiting: { value: waiting, link: '/ops/requests?phase=waiting' },
      late: { value: late, link: '/ops/requests?late=true' },
      completed: { value: completed, link: `/ops/requests?phase=completed&from=${from}&to=${to}` },
      // «عدد الزيارات المجدولة والمنفذة»
      // OR1 (OPS_REVIEW_PLAN §2.4): the list it opens leaves the cancelled visits out too, so the two numbers agree.
      visitsScheduled: { value: sum((k) => k.state !== 'cancelled'), link: `/ops/visits?from=${from}&to=${to}&notCancelled=true` },
      visitsDone: { value: sum((k) => k.state === 'done'), link: `/ops/visits?from=${from}&to=${to}&state=done` },
      // «عدد عمليات الجمع والاستلام»
      collections: { value: sum((k) => k.state === 'done' && k.type === 'collect'), link: `/ops/visits?from=${from}&to=${to}&state=done&type=collect` },
      receipts: { value: sum((k) => k.state === 'done' && k.type === 'receive'), link: `/ops/visits?from=${from}&to=${to}&state=done&type=receive` },
      // «عدد الحاويات المتاحة والمستخدمة وتحت الصيانة»
      containersAvailable: { value: containers.byStatus.available ?? 0, link: '/ops/containers?status=available' },
      containersInUse: { value: (containers.byStatus.reserved ?? 0) + (containers.byStatus.delivered ?? 0), link: '/ops/containers?inUse=true' },
      containersMaintenance: { value: containers.byStatus.maintenance ?? 0, link: '/ops/containers?status=maintenance' },
      // «عدد السيارات المتاحة والمشغولة»
      vehiclesAvailable: { value: vehicles.filter((v) => v.status === 'available').length, link: '/ops/vehicles?status=available' },
      vehiclesBusy: { value: vehicles.filter((v) => v.status === 'on_mission').length, link: '/ops/vehicles?status=on_mission' },
    },
    // «إجمالي الأوزان المستلمة حسب نوع المادة»
    weights: { totalKg: weights.totalKg, byMaterial: weights.byMaterial, link: `/ops/weights?from=${from}&to=${to}` },
    // «توزيع الطلبات والموارد حسب المنطقة والمدينة»
    distribution: {
      requests: byRegion.map((r) => ({ region: r._id.region ?? '', city: r._id.city ?? '', open: r.n })),
      containers: containers.byRegion,
      vehicles: [...vehiclesByRegion.entries()].map(([region, g]) => ({ region, ...g })),
    },
    // «أداء الموظفين والفرق الميدانية» (Q15)
    performance: await performance(from, to),
  };
}

/**
 * Per employee and per team, for visits scheduled in the period: assigned, done, not done, postponed; the share done
 * on the scheduled day; average hours from referral to the first visit and from the visit's creation to its finish;
 * kilograms recorded; visits still open past their day. Counts and times only (Q15).
 */
export async function performance(from: string, to: string) {
  const rows = await OpsVisit.find({ deletedAt: null, scheduledStart: { $gte: dayStart(from), $lt: dayEnd(to) } }).select('assigneeUserIds teamId state scheduledStart finishedAt createdAt jobId').lean();
  const jobs = await OpsJob.find({ _id: { $in: [...new Set(rows.map((v) => String(v.jobId)))] } }).select('referredAt').lean();
  const referred = new Map(jobs.map((j) => [String(j._id), j.referredAt]));
  const firstVisit = new Map<string, Date>();
  for (const v of rows) {
    const k = String(v.jobId);
    if (!firstVisit.has(k) || v.createdAt < firstVisit.get(k)!) firstVisit.set(k, v.createdAt);
  }
  const kg = await WeightReceipt.aggregate<{ _id: Types.ObjectId; kg: number }>([{ $match: { supersededById: null, visitId: { $in: rows.map((v) => v._id) } } }, { $group: { _id: '$byUserId', kg: { $sum: '$totalKg' } } }]);
  const kgBy = new Map(kg.map((x) => [String(x._id), x.kg]));
  type Acc = { assigned: number; done: number; notDone: number; postponed: number; onDay: number; open: number; toFinishH: number[]; toScheduleH: number[] };
  const blank = (): Acc => ({ assigned: 0, done: 0, notDone: 0, postponed: 0, onDay: 0, open: 0, toFinishH: [], toScheduleH: [] });
  const people = new Map<string, Acc>();
  const teams = new Map<string, Acc>();
  const today = riyadhDay(new Date());
  const add = (a: Acc, v: (typeof rows)[number]) => {
    a.assigned++;
    if (v.state === 'done') {
      a.done++;
      if (v.finishedAt && riyadhDay(v.finishedAt) === riyadhDay(v.scheduledStart)) a.onDay++;
      if (v.finishedAt) a.toFinishH.push((v.finishedAt.getTime() - v.createdAt.getTime()) / 3600_000);
    }
    if (v.state === 'not_done') a.notDone++;
    if (v.state === 'postponed') a.postponed++;
    if (['scheduled', 'confirmed', 'in_progress'].includes(v.state) && riyadhDay(v.scheduledStart) < today) a.open++;
    const r = referred.get(String(v.jobId));
    const first = firstVisit.get(String(v.jobId));
    if (r && first && first.getTime() === v.createdAt.getTime()) a.toScheduleH.push((first.getTime() - new Date(r).getTime()) / 3600_000);
  };
  for (const v of rows) {
    for (const u of v.assigneeUserIds) {
      const a = people.get(String(u)) ?? blank();
      add(a, v);
      people.set(String(u), a);
    }
    if (v.teamId) {
      const a = teams.get(String(v.teamId)) ?? blank();
      add(a, v);
      teams.set(String(v.teamId), a);
    }
  }
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);
  const view = (a: Acc) => ({ assigned: a.assigned, done: a.done, notDone: a.notDone, postponed: a.postponed, onDayShareBp: a.done ? Math.round((a.onDay / a.done) * 10_000) : null, avgHoursToSchedule: avg(a.toScheduleH), avgHoursToFinish: avg(a.toFinishH), openPastDay: a.open });
  const [names, teamDocs] = await Promise.all([userNames([...people.keys()]), OpsTeam.find({ _id: { $in: [...teams.keys()] } }).select('nameAr').lean()]);
  const teamName = new Map(teamDocs.map((t) => [String(t._id), t.nameAr]));
  return {
    employees: [...people.entries()].map(([userId, a]) => ({ userId, fullNameAr: names.get(userId) ?? '', ...view(a), kgRecorded: kgBy.get(userId) ?? 0, link: `/ops/visits?assigneeUserId=${userId}&from=${from}&to=${to}` })).sort((a, b) => a.fullNameAr.localeCompare(b.fullNameAr, 'ar')),
    teams: [...teams.entries()].map(([teamId, a]) => ({ teamId, nameAr: teamName.get(teamId) ?? '', ...view(a) })),
  };
}

