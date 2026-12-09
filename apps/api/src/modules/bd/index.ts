export { BD_ROLES, BD_EXECUTIVE_GRANTS } from './roles';
export { bdRouter } from './routes';
import { registerRecordAccess, registerRecordLock } from '../../core/access/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { riyadhDate } from '../../core/dates/businessDays';
import { registerBdWorkCards } from './dashboard';
import { BdProject } from './model';
import { canReadProject, resolveProject } from './projects.service';

let registered = false;
/**
 * Wire Business Development into the platform [BD; docs/BD_PLAN.md; DECISIONS §35]. Idempotent. Each slice adds its own
 * registrations here (task sources, record access, jobs, export resources, KPI definitions).
 */
export function registerBdModule(): void {
  if (registered) return;
  registered = true;
  // b3 [BD §4; Q14, Q17; ports P6, P7]: a development project is a task source and a Finance «المشروع أو العقد»; its files
  // open for BD, the executive, its responsible, the concerned department's manager and Finance; none is deleted.
  registerRecordResolver('bd_project', resolveProject);
  registerRecordAccess('bd_project', (req, id) => canReadProject(req, id));
  registerRecordLock('bd_project', async () => true);
  // b3: BD's projects on «لوحة الأداء».
  registerBdWorkCards(async () => {
    const day = riyadhDate(new Date());
    const live = { deletedAt: null };
    const [running, stalled, late, completed] = await Promise.all([
      BdProject.countDocuments({ ...live, state: { $in: ['new', 'running'] } }),
      BdProject.countDocuments({ ...live, state: 'stalled' }),
      BdProject.countDocuments({ ...live, state: { $ne: 'completed' }, endDate: { $lt: day } }),
      BdProject.countDocuments({ ...live, state: 'completed' }),
    ]);
    return [
      { key: 'projectsOpen', value: running, unit: 'count', link: '/bd/projects' },
      { key: 'projectsStalled', value: stalled, unit: 'count', link: '/bd/projects?state=stalled', ...(stalled ? { tone: 'amber' as const } : {}) },
      { key: 'projectsLate', value: late, unit: 'count', link: '/bd/projects?late=true', ...(late ? { tone: 'red' as const } : {}) },
      { key: 'projectsCompleted', value: completed, unit: 'count', link: '/bd/projects?state=completed' },
    ];
  });
}
