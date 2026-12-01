import type { RoleAssignment } from '@eayni/shared';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { logger } from './logger';
import { OpsJob, OpsJobEvent, OpsTeam } from './modules/ops/model';
import { rebuildJobs } from './modules/ops/jobs.service';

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
  const out = { jobs, teams, assigned };
  logger.info(out, 'sample Operations data');
  return out;
}
