import { addToStoredListOnce } from '../settings/service';

/** The audit tag of the change below; a later baseline run finds it and writes nothing again. */
export const OPS_SHARED_CALENDAR_REPAIR = 'NOTES-52-HE';

/**
 * «التقويم المشترك» — the owner's note [MKT §9; DECISIONS §52 هـ]: Operations joins the shared departments. The default
 * of `marketing.sharedCalendarDepartments` has `ops`; a database that stored the list before (an admin saved it in
 * «إعدادات النظام») gets `ops` added to its own list once, by the baseline after the deploy, with one audit row. An
 * admin who removes it afterwards keeps his choice. Returns whether it wrote.
 */
export function addOperationsToSharedCalendar(): Promise<boolean> {
  return addToStoredListOnce('marketing.sharedCalendarDepartments', 'ops', OPS_SHARED_CALENDAR_REPAIR);
}
