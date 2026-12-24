import { env } from '../../config';
import { registerExportResource } from '../export/service';
import { exportRegister, readerReachOf } from './register';

/**
 * «الترميز» — the coding core [POL-ADM-001; DECISIONS §47]. What the modules call (NUM2): `issueCode` inside their
 * document's final approval, `registerIncoming` for an incoming document, `cancelCode` and `issueAmendedCode` from their
 * own cancel and amendment actions, and the readers `liveCodeOf`, `codesOf`, `codesOfMany`, `getCode`.
 */
/** §52 ز: each module's check of who opens its coded document from «سجل الترميز» (access.ts). */
export {
  hasCodedDocumentAccess,
  objectIdsOf,
  openOn,
  registerCodedDocumentAccess,
  type CodedDocumentAnswer,
  type CodedDocumentOpenMany,
} from './access';
export {
  cancelCode,
  codesOf,
  codesOfMany,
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
/**
 * «سجل الترميز» in the platform export builder (Excel, PDF): the export's reach (C10 — unchanged by §52 ز), the list's
 * filters, and the list's rule for each row: its link only for one who may open the document, its content only for him
 * or a reader of the register's details.
 */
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
    query: async ({ filters, authz, userId, limit, req }) => {
      // Without the caller (an oversight run) no row has a link, and the export's reach is its details reach (C10).
      const details = req ? (await readerReachOf(req)).details : authz;
      const rows = await exportRegister(filters, { list: authz, details, userId, req }, limit);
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
