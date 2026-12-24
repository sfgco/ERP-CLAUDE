import type { AuthedRequest } from '../../core/http/context';
import { printDate, printDocument, printSar, registerPrintable } from '../../core/print/service';
import { deskNoticeSpec, myNoticeSpec } from '../governance/print';
import { getBdNotice, openMyBdNotice } from './notices';
import { getProject } from './projects.service';

/**
 * Business Development's documents as PDF [BD §3, §4; DECISIONS §35, §52 ط]: its notices (on Governance's machinery —
 * BD's desk copy and the recipient's copy, read as the screens read them) and «مشروع التطوير» (as `getProject` decides:
 * BD and the executive, the responsible and his department), with Finance's approved and paid cost read, never typed.
 */
registerPrintable({
  kind: 'bd.notice',
  resource: 'bd.notices',
  async build(req: AuthedRequest, id: string) {
    const n = await getBdNotice(req, id);
    return { html: await printDocument(req, deskNoticeSpec(n)), resourceId: n._id };
  },
});
registerPrintable({
  kind: 'bd.my-notice',
  resource: 'bd.notices',
  async build(req: AuthedRequest, id: string) {
    const n = await openMyBdNotice(req, id);
    return { html: await printDocument(req, myNoticeSpec(n)), resourceId: n._id };
  },
});

registerPrintable({
  kind: 'bd.project',
  resource: 'bd.projects',
  async build(req, id) {
    const p = await getProject(req, id);
    const html = await printDocument(req, {
      title: 'مشروع تطويري',
      code: p.number,
      ribbon: p.state === 'completed' ? null : p.stateAr,
      pairs: [
        ['اسم المشروع', p.nameAr],
        ['الإدارة المعنية', p.departmentNameAr],
        ['المسؤول', p.responsibleName],
        ['المتابع من تطوير الأعمال', p.followerName],
        ['تاريخ البداية', printDate(p.startDate)],
        ['تاريخ النهاية', printDate(p.endDate)],
        ['الحالة', p.late ? `${p.stateAr} (متأخر)` : p.stateAr],
        ['نسبة الإنجاز', `${p.progress}%`],
        ['الميزانية المخططة', printSar(p.plannedBudgetHalalas)],
        ['التكلفة المعتمدة من المالية', p.finance ? printSar(p.finance.approvedHalalas) : null],
        ['المدفوع', p.finance ? printSar(p.finance.paidHalalas) : null],
      ],
      sections: [
        { title: 'الهدف', text: p.goal },
        {
          title: 'المراحل والمهام',
          table: {
            head: ['#', 'المهمة', 'المسؤول', 'الإدارة', 'الحالة', 'الاستحقاق'],
            rows: p.tasks.map((t, i) => [
              i + 1,
              t.title,
              t.assigneeName,
              t.departmentNameAr,
              t.late ? `${t.statusAr} (متأخرة)` : t.statusAr,
              printDate(t.dueAt),
            ]),
          },
          empty: 'لا توجد مهام',
        },
        {
          title: 'العوائق',
          table: {
            head: ['#', 'العائق', 'يوقف المشروع', 'تاريخه', 'حُلّ في'],
            rows: p.obstacles.map((o) => [
              o.seq,
              o.text,
              o.stops,
              printDate(o.openedAt),
              printDate(o.resolvedAt),
            ]),
          },
        },
        { title: 'المرفقات', list: p.files.map((f) => f.fileName).filter(Boolean) },
      ],
    });
    return { html, resourceId: p._id };
  },
});
