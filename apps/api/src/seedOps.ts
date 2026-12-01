import type { RoleAssignment } from '@eayni/shared';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { logger } from './logger';
import { OpsJob, OpsJobEvent, OpsTeam } from './modules/ops/model';
import { rebuildJobs } from './modules/ops/jobs.service';
import { OpsVisit } from './modules/ops/model';
import { createVisit, migrateLegacyVisits, recordWeights, updateVisit, visitAction } from './modules/ops/visits.service';
import { effectivePermission, roleCodesOf } from './core/rbac/service';
import { Attachment } from './core/files/model';
import type { AuthedRequest } from './core/http/context';

/**
 * Operations sample data [OPS; DECISIONS §28]. Every person, site, plate and container number here is invented.
 *
 * Roles (Q11): the sample members of Operations are field staff by membership; the site supervisor (fahad) is given
 * «موظف التشغيل» — the desk that receives referrals. This runs right after the HR seed so the Sales, Sustainability
 * and Customer Service seeds act through the desk.
 */
export async function seedOpsRoles(): Promise<{ granted: number }> {
  const fahad = await User.findOne({ email: 'fahad@eayni.local' });
  if (!fahad || (fahad.roles as RoleAssignment[]).some((r) => r.role === 'ops_staff')) return { granted: 0 };
  await User.updateOne({ _id: fahad._id }, { $push: { roles: { role: 'ops_staff' } } });
  return { granted: 1 };
}

const at = (offsetDays: number, hour: number) => {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  const day = new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
  return new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+03:00`);
};

/** O1: the intake built from every source already with Operations, one team, assignments and a corrected site. */
export async function seedOps(): Promise<Record<string, number>> {
  const ops = await Department.findOne({ code: 'ops' });
  if (!ops) return { jobs: 0 };
  const byEmail = (e: string) => User.findOne({ email: e, status: 'active' });
  const [khalid, fahad, rashed, omar, yousef] = await Promise.all(['khalid', 'fahad', 'rashed', 'omar', 'yousef'].map((n) => byEmail(`${n}@eayni.local`)));
  const jobs = await rebuildJobs();
  let teams = 0;
  if (rashed && omar && yousef && !(await OpsTeam.exists({}))) {
    await OpsTeam.create({ nameAr: 'فريق الجمع — تجريبي ١', leaderUserId: rashed._id, memberUserIds: [rashed._id, omar._id, yousef._id] });
    teams = 1;
  }
  let assigned = 0;
  if (khalid && fahad && omar && !(await OpsJobEvent.exists({}))) {
    // Two open jobs get an assignee and a proposed date; one gets a corrected site with invented coordinates.
    const open = await OpsJob.find({ phase: { $in: ['new', 'in_progress'] }, assigneeUserId: null, sourceType: { $ne: 'cs_transfer' } }).sort({ referredAt: 1 }).limit(2);
    for (const [i, j] of open.entries()) {
      const who = i === 0 ? omar : fahad;
      await OpsJob.updateOne({ _id: j._id }, { $set: { assigneeUserId: who._id, proposedAt: at(i + 2, 9), ...(i === 0 ? { 'site.lat': 24.7, 'site.lng': 46.68, 'site.address': `${j.site?.address || 'موقع تجريبي'} — بوابة ٢ (تجريبي)`, siteCorrected: true } : {}) } });
      await OpsJobEvent.create({ jobId: j._id, type: 'assigned', to: who.displayNameAr, byUserId: khalid._id, byName: khalid.displayNameAr });
      if (i === 0) await OpsJobEvent.create({ jobId: j._id, type: 'site', note: 'تصحيح الموقع — بيانات تجريبية', byUserId: khalid._id, byName: khalid.displayNameAr });
      assigned++;
    }
  }
  const visits = await seedVisits();
  const out = { jobs, teams, assigned, ...visits };
  logger.info(out, 'sample Operations data');
  return out;
}

async function reqOf(u: InstanceType<typeof User>): Promise<AuthedRequest> {
  const deptId = u.departmentId ? String(u.departmentId) : undefined;
  const eff = await effectivePermission(u.roles as RoleAssignment[], deptId, 'ops.visits', 'view', String(u._id));
  return {
    auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never },
    authz: { resource: 'ops.visits', action: 'view', scope: eff?.scope ?? 'own', departmentIds: eff?.departmentIds ?? [] },
    ip: '127.0.0.1',
    headers: {},
  } as unknown as AuthedRequest;
}
const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

/**
 * O2: the appointments the earlier seeds set through the thin stages become visits (the takeover); then visits in every
 * §2.4 state on Customer Service transfers (no source step is involved there), with invented sites and photos.
 */
async function seedVisits(): Promise<{ migrated: number; visits: number }> {
  const migrated = (await migrateLegacyVisits()).created;
  if (await OpsVisit.exists({ migratedFrom: null })) return { migrated, visits: 0 };
  const byEmail = (e: string) => User.findOne({ email: e, status: 'active' });
  const [fahad, rashed, omar, yousef] = await Promise.all(['fahad', 'rashed', 'omar', 'yousef'].map((n) => byEmail(`${n}@eayni.local`)));
  if (!fahad || !rashed || !omar || !yousef) return { migrated, visits: 0 };
  const transfers = await OpsJob.find({ sourceType: 'cs_transfer', phase: { $in: ['new', 'in_progress', 'waiting'] } }).sort({ referredAt: 1 }).lean();
  if (!transfers.length) return { migrated, visits: 0 };
  const [desk, asRashed, asOmar, asYousef] = await Promise.all([reqOf(fahad), reqOf(rashed), reqOf(omar), reqOf(yousef)]);
  const team = await OpsTeam.findOne({ deletedAt: null }).lean();
  let n = 0;
  const photo = async (u: InstanceType<typeof User>) => String((await Attachment.create({ key: `seed/ops-visit-${Date.now()}-${++n}.jpg`, originalName: `صورة-زيارة-${n}.jpg`, mimeType: 'image/jpeg', size: 2048, status: 'uploaded', uploadedBy: u._id, uploadedAt: new Date() }))._id);
  const at = (offsetDays: number, hour: number) => new Date(`${day(offsetDays)}T${String(hour).padStart(2, '0')}:00:00+03:00`).toISOString();
  const make = async (job: (typeof transfers)[number], type: 'collect' | 'inspect' | 'receive' | 'deliver', start: string, who: InstanceType<typeof User>, teamId?: unknown) =>
    (await createVisit(desk, 'cs_transfer', String(job.sourceId), { type, scheduledStart: start, assigneeUserIds: [String(who._id)], ...(teamId ? { teamId: String(teamId) } : {}), final: false })) as { _id: string };
  const job = (i: number) => transfers[i % transfers.length];
  let visits = 0;
  // مجدولة — tomorrow, the team's leader and its crew.
  await make(job(0), 'collect', at(1, 9), rashed, team?._id);
  visits++;
  // تم تأكيدها — today, later.
  const confirmed = await make(job(1), 'inspect', at(0, 15), omar);
  await visitAction(asOmar, confirmed._id, { action: 'confirm' });
  visits++;
  // قيد التنفيذ — today, started at the site (invented coordinates), a photo and weights recorded.
  const running = await make(job(2), 'collect', at(0, 8), yousef);
  await visitAction(asYousef, running._id, { action: 'start', location: { lat: 26.4, lng: 50.1, accuracyM: 15 } });
  await updateVisit(asYousef, running._id, { photosBefore: [await photo(yousef)] });
  await recordWeights(asYousef, running._id, { receivedAt: day(0), lines: [{ materialCode: 'clothes', weightKg: 85 }], photoAttachmentIds: [] });
  visits++;
  // تمت — yesterday, weights and the location refused (recorded as such).
  const done = await make(job(3), 'collect', at(-1, 10), rashed);
  await visitAction(asRashed, done._id, { action: 'start', location: { denied: true } });
  await recordWeights(asRashed, done._id, { receivedAt: day(-1), lines: [{ materialCode: 'paper', weightKg: 120 }, { materialCode: 'clothes', weightKg: 40 }], photoAttachmentIds: [await photo(rashed)] });
  await visitAction(asRashed, done._id, { action: 'finish', location: { denied: true }, notes: 'سُلّمت المواد في مستودع تجريبي', recommendations: 'زيادة عدد الأكياس في الزيارة القادمة' });
  visits++;
  // لم تتم — with its reason.
  const notDone = await make(job(0), 'receive', at(-2, 11), omar);
  await visitAction(asOmar, notDone._id, { action: 'not_done', reason: 'الجهة مغلقة في الموعد — بيانات تجريبية' });
  visits++;
  // مؤجلة — the desk postponed it.
  const postponed = await make(job(1), 'deliver', at(2, 10), yousef);
  await visitAction(desk, postponed._id, { action: 'postpone', reason: 'تعطل السيارة المخصصة — بيانات تجريبية' });
  visits++;
  // ملغاة
  const cancelled = await make(job(2), 'inspect', at(3, 12), rashed);
  await visitAction(desk, cancelled._id, { action: 'cancel', reason: 'ألغت الجهة الطلب — بيانات تجريبية' });
  visits++;
  return { migrated, visits };
}
