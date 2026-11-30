import { registerRecordAccess } from '../../core/access/registry';
import { registerCalendarSource } from '../../core/calendar/sources';
import { registerRecordResolver } from '../../core/records/resolvers';
import { registerTaskSourceResolver } from '../../core/tasks/service';
import { OID, perm } from './access';
import { SusEntity } from './model';
import { canReadRequest, requestLabel, scheduledBetween } from './requests.service';
import { entityNames } from './service';

export { SUSTAINABILITY_EXECUTIVE_GRANTS, SUSTAINABILITY_ROLES } from './roles';
export { SUSTAINABILITY_WORKFLOWS } from './workflows';
export { ensureSustainabilityMaterials } from './service';

let registered = false;
/** Wire the Sustainability module into the platform (record access, calendar, task and event links). Idempotent. */
export function registerSustainabilityModule(): void {
  if (registered) return;
  registered = true;
  // Files of an initiative or a destruction request open for whoever may open the record (Sustainability, Operations).
  registerRecordAccess('sustainability_initiative', (req, id) => canReadRequest(req, 'initiative', id));
  registerRecordAccess('sustainability_destruction', (req, id) => canReadRequest(req, 'destruction', id));
  // «إضافة المشاركات والمبادرات والفعاليات إلى التقويم … تحديد الجهة» [SUS §8]: a calendar event or a task links to an
  // initiative, a destruction request or an entity.
  const initiative = (idOrNumber: string) => requestLabel('initiative', idOrNumber);
  const destruction = (idOrNumber: string) => requestLabel('destruction', idOrNumber);
  const entity = async (id: string) => {
    const e = OID.test(id) ? await SusEntity.findOne({ _id: id, deletedAt: null }).select('_id').lean() : null;
    return e ? { id: String(e._id), label: (await entityNames([e._id])).get(String(e._id)) ?? '' } : null;
  };
  registerRecordResolver('sustainability_initiative', initiative);
  registerTaskSourceResolver('sustainability_initiative', initiative);
  registerRecordResolver('sustainability_destruction', destruction);
  registerTaskSourceResolver('sustainability_destruction', destruction);
  registerRecordResolver('sustainability_entity', entity);
  registerRecordAccess('sustainability_entity', async (req) => !!(await perm(req, 'sustainability.entities', 'view')));
  // The appointments Operations sets show on the calendar of whoever may open the record [SUS §8, OPS §3].
  registerCalendarSource('sustainability', async (req, from, to) =>
    (await scheduledBetween(req, from, to)).map((v) => ({
      _id: `sus-${v.kind}-${v._id}`,
      title: `${v.number} — ${v.title}`,
      type: 'visit',
      status: v.state === 'done' ? 'done' : 'scheduled',
      startAt: v.scheduledAt,
      endAt: new Date(v.scheduledAt.getTime() + 3600_000),
      allDay: false,
      readOnly: true as const,
      location: v.location || undefined,
      link: { type: `sustainability_${v.kind}`, id: v._id, label: v.number },
    })),
  );
}
