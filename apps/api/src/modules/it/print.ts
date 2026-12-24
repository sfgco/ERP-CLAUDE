import { badRequest } from '../../core/http/errors';
import { getSetting } from '../../core/settings/service';
import { printDate, printDateTime, printDocument, registerPrintable } from '../../core/print/service';
import { getAsset } from './assets.service';

/**
 * «نموذج عهدة الجهاز» as a PDF [IT §7.3; HR §3.9 custody; DECISIONS §32, §52 ط]: the device held by an employee, to sign
 * on handover — read through `getAsset`, so IT's readers only (the page's rule). A device nobody holds has no custody form.
 * The cost is not printed (it is Finance's and IT's figure, not the holder's).
 */
registerPrintable({
  kind: 'it.asset-custody',
  resource: 'it.assets',
  async build(req, id) {
    const a = await getAsset(req, id);
    if (!a.holderEmployeeId) throw badRequest('الجهاز غير مسلَّم لموظف: لا يوجد نموذج عهدة');
    const acknowledgment = (await getSetting('it.assets.custodyAcknowledgmentAr')) as string;
    const handovers = a.movements.filter((m) => m.kind === 'assigned' || m.kind === 'returned');
    const html = await printDocument(req, {
      title: 'نموذج عهدة جهاز',
      code: a.number,
      pairs: [
        ['الموظف المستلم', a.holderName],
        ['تاريخ الاستلام', printDate(a.holderSince)],
        ['نوع الجهاز', a.typeAr],
        ['الماركة', a.brand],
        ['الطراز', a.model],
        ['الرقم التسلسلي', a.serialNumber],
        ['الموقع', a.locationAr],
        ['حالة الجهاز', a.statusAr],
        ['الضمان حتى', printDate(a.warrantyEnd)],
      ],
      sections: [
        { title: 'ملاحظات', text: a.notes },
        {
          title: 'سجل التسليم والإرجاع',
          table: {
            head: ['التاريخ', 'الحركة', 'ملاحظة', 'بواسطة'],
            rows: handovers.map((m) => [printDateTime(m.at), m.kindAr, m.note, m.byName]),
          },
        },
        // The acknowledgment is IT's setting (our text by default, «مؤقت حتى اعتماد المالك»); empty prints none.
        { title: 'الإقرار', text: acknowledgment },
      ],
      signatures: ['الموظف المستلم', 'قسم التقنية'],
    });
    return { html, resourceId: a._id };
  },
});
