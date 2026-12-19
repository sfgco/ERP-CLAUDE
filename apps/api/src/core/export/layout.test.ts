import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { toLayoutXlsx } from './service';

/** The fixed layout of the platform's export (DECISIONS §43 Q10): head lines, a two-row header, the rows, the totals. */
describe('toLayoutXlsx', () => {
  it('a group spans its children on the first header row; a plain column spans both rows', async () => {
    const buf = await toLayoutXlsx('اختبار', [
      {
        title: 'تقرير تجريبي',
        head: [['السنة', '2026']],
        columns: [
          { labelAr: 'البند' },
          { labelAr: 'تفاصيل المواد', children: ['نوع المادة', 'الوزن'] },
          { labelAr: 'ملاحظات' },
        ],
        rows: [['بند ١', 'ملابس', 100, '']],
        totals: [['الإجمالي', '', 100, '']],
      },
      { title: 'قسم ثانٍ', columns: [{ labelAr: 'البند' }, { labelAr: 'العدد' }], rows: [['أ', 1]] },
    ]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    expect(ws.views[0]).toMatchObject({ rightToLeft: true });
    expect(ws.getRow(1).getCell(1).value).toBe('تقرير تجريبي');
    expect(ws.getRow(2).values).toEqual([undefined, 'السنة', '2026']);
    // Row 3: «البند» · «تفاصيل المواد» merged over two columns · «ملاحظات»; row 4: the children.
    expect(ws.getRow(3).getCell(2).value).toBe('تفاصيل المواد');
    expect(ws.getCell('C3').isMerged).toBe(true);
    expect(ws.getCell('C3').master.address).toBe('B3');
    expect(ws.getRow(4).getCell(2).value).toBe('نوع المادة');
    expect(ws.getRow(4).getCell(3).value).toBe('الوزن');
    expect(ws.getCell('A4').master.address).toBe('A3');
    expect(ws.getRow(5).values).toEqual([undefined, 'بند ١', 'ملابس', 100, '']);
    expect(ws.getRow(6).font).toMatchObject({ bold: true });
    // The second block under an empty line.
    expect(ws.getRow(8).getCell(1).value).toBe('قسم ثانٍ');
    expect(ws.getRow(9).values).toEqual([undefined, 'البند', 'العدد']);
  });
});
