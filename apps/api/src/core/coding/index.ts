import { env } from '../../config';
import { registerExportResource } from '../export/service';
import { exportRegister } from './register';

/**
 * «الترميز» — the coding core [POL-ADM-001; DECISIONS §47]. What the modules call (NUM2): `issueCode` inside their
 * document's final approval, `registerIncoming` for an incoming document, `cancelCode` and `issueAmendedCode` from their
 * own cancel and amendment actions, and the readers `liveCodeOf`, `codesOf`, `getCode`.
 */
export {
  cancelCode,
  codesOf,
  ensureCodingRegistry,
  eventsOf,
  getCode,
  issueAmendedCode,
  issueCode,
  liveCodeOf,
  registerIncoming,
  type CodeRef,
  type CodeView,
  type IssuedCode,
} from './service';

let registered = false;
/** «سجل الترميز» in the platform export builder (Excel, PDF), with the list's own reach and filters. */
export function registerCodingCore(): void {
  if (registered) return;
  registered = true;
  const appUrl = () => String(env().APP_URL ?? '').replace(/\/+$/, '');
  registerExportResource({
    resource: 'coding.register',
    labelAr: 'سجل الترميز',
    permissionResource: 'coding.register',
    fields: [
      { key: 'code', labelAr: 'الرقم' },
      { key: 'typeAr', labelAr: 'نوع المستند' },
      { key: 'classificationAr', labelAr: 'التصنيف' },
      { key: 'title', labelAr: 'عنوان المستند' },
      { key: 'issuedAt', labelAr: 'تاريخ الإصدار', kind: 'date' },
      { key: 'departmentNameAr', labelAr: 'القسم المسؤول' },
      { key: 'stateAr', labelAr: 'الحالة' },
      { key: 'link', labelAr: 'رابط المستند', format: (v) => (v ? `${appUrl()}${String(v)}` : '') },
      { key: 'issuedByName', labelAr: 'صدر بواسطة' },
      { key: 'amendsCode', labelAr: 'إصدار معدّل من' },
      { key: 'amendedBy', labelAr: 'له إصدار معدّل' },
      { key: 'cancelReason', labelAr: 'سبب الإلغاء' },
      { key: 'originalNumber', labelAr: 'الرقم الأصلي للوارد' },
      { key: 'senderName', labelAr: 'الجهة المرسلة' },
    ],
    query: async ({ filters, authz, userId, limit }) => {
      const rows = await exportRegister(filters, authz, userId, limit);
      return rows.map((r) => ({
        ...r,
        issuedByName: r.issuedBy.nameAr,
        amendsCode: r.amendsCode ?? '',
        amendedBy: r.amendedBy ?? '',
        originalNumber: r.incoming?.originalNumber ?? '',
        senderName: r.incoming?.senderName ?? '',
      })) as unknown as Record<string, unknown>[];
    },
  });
}
