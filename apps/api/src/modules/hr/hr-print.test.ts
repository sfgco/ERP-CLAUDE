import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { finApi as api, finSetup, makeEmployee } from '../../test/financeFixtures';
import { Offboarding } from './offboarding.model';
import { Offer } from './recruitment.model';

/**
 * «تنزيل PDF» for HR's documents [HR §3.2, §3.10, §6; DECISIONS §52 ط]: «عرض العمل» — HR with the salary, the
 * department's manager without it, others refused — and «المخالصة النهائية» — HR, Finance and the employee himself;
 * the department's manager and the executive read the record but not the settlement. Every print is a sensitive
 * download. Invented data only.
 */
const print = (token: string, kind: string, id: string) => api(token).get(`/print/${kind}/${id}`);

describe('«عرض العمل» as a PDF [HR §3.2.8; DECISIONS §52 ط]', () => {
  it('HR prints it with the salary, the department’s manager without it; another manager, staff and the admin cannot', async () => {
    const fx = await finSetup();
    const o = await Offer.create({
      number: 'OFR-2026-99001',
      applicantId: new Types.ObjectId(),
      requisitionId: new Types.ObjectId(),
      departmentId: fx.dept.ops._id,
      employmentType: 'full_time',
      contractType: 'fixed_term',
      durationMonths: 12,
      basicSalaryHalalas: 777_700,
      startDate: '2027-02-01',
      validUntil: '2027-01-20',
      createdBy: fx.u.huda._id,
      state: 'approved',
      stateEnteredAt: new Date(),
    });
    const id = String(o._id);
    const hr = await print(fx.t.huda, 'hr.offer', id);
    expect(hr.status, hr.text).toBe(200);
    expect(hr.text).toContain('عرض عمل');
    expect(hr.text).toContain('OFR-2026-99001');
    expect(hr.text).toContain('7,777.00');
    const mgr = await print(fx.t.khalid, 'hr.offer', id);
    expect(mgr.status, mgr.text).toBe(200);
    expect(mgr.text).not.toContain('7,777.00');
    expect((await print(fx.t.lama, 'hr.offer', id)).status).toBe(404);
    for (const who of ['turki', 'admin', 'shahad'] as const)
      expect((await print(fx.t[who], 'hr.offer', id)).status, who).toBe(403);
    const audits = await AuditLog.find({ action: 'download', resource: 'hr.offers', resourceId: id }).lean();
    expect(audits).toHaveLength(2);
    expect(audits.every((a) => a.sensitive)).toBe(true);
  });
});

describe('«المخالصة النهائية» as a PDF [HR §3.10; DECISIONS §22, §52 ط]', () => {
  it('HR, Finance and the employee print it; the manager and the executive are refused the settlement; others 403', async () => {
    const fx = await finSetup();
    const e = await makeEmployee(fx.u.turki, fx.dept.ops._id, 1);
    const o = await Offboarding.create({
      number: 'EOS-2026-99001',
      employeeId: e._id,
      departmentId: fx.dept.ops._id,
      reason: 'mutual_agreement',
      initiatedBy: 'mutual',
      requestedBy: fx.u.huda._id,
      lastWorkingDay: '2027-01-31',
      state: 'approved',
      stateEnteredAt: new Date(),
      settlement: {
        state: 'computed',
        lines: [
          {
            code: 'award',
            labelAr: 'مكافأة نهاية الخدمة (تجريبي)',
            kind: 'earning',
            amountHalalas: 1_234_500,
            computed: true,
          },
          {
            code: 'advance',
            labelAr: 'سلفة (تجريبي)',
            kind: 'deduction',
            amountHalalas: 34_500,
            computed: true,
          },
        ],
        earningsHalalas: 1_234_500,
        deductionsHalalas: 34_500,
        netHalalas: 1_200_000,
      },
    });
    const id = String(o._id);
    for (const who of ['huda', 'shahad', 'turki'] as const) {
      const res = await print(fx.t[who], 'hr.settlement', id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('المخالصة النهائية');
      expect(res.text).toContain('12,000.00');
      expect(res.text).toContain('غير معتمدة');
    }
    for (const who of ['khalid', 'ceo'] as const)
      expect((await print(fx.t[who], 'hr.settlement', id)).status, who).toBe(403);
    expect((await print(fx.t.lama, 'hr.settlement', id)).status).toBe(404);
    expect((await print(fx.t.admin, 'hr.settlement', id)).status).toBe(404);
    expect(
      await AuditLog.countDocuments({
        action: 'download',
        resource: 'hr.offboarding',
        resourceId: id,
        sensitive: true,
      }),
    ).toBe(3);
  });
});
