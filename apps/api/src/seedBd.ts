import { BD_DEPARTMENT_CODE, DEPARTMENT_NAMES_AR } from '@eayni/shared';
import { User } from './core/auth/model';
import { hashPassword } from './core/auth/crypto';
import { SYSTEM_ACTOR } from './core/http/context';
import { Department } from './core/org/model';
import { Employee } from './modules/hr/model';
import { createEmployee } from './modules/hr/service';

/**
 * Business Development samples [BD; docs/BD.md; DECISIONS §35]. Every name and text is invented (public repo rule). The
 * department «تطوير الأعمال» is official since bd-b1 (DEPARTMENT_CODES) — the same code Legal's seed always used, upserted
 * by code so there is never a second one; رغد (raghad@eayni.local) is its member from Legal's seed. This seed adds its
 * manager. Idempotent: nothing is added twice.
 *
 * Demo people (the seed's sample password; none needs a second factor):
 *  - nawaf@eayni.local «مدير تطوير الأعمال» · raghad@eayni.local «موظف تطوير الأعمال»
 *  - reem@eayni.local (Sales staff) receives tasks · sultan@eayni.local (Sales manager) · abdullah@eayni.local the executive
 */
export const BD_DEMO_LOGINS = [
  { email: 'nawaf@eayni.local', role: 'bd_manager (business_development)' },
  { email: 'raghad@eayni.local', role: 'bd_staff (business_development)' },
];

const day = (n: number) => new Date(Date.now() + n * 86_400_000);

async function ensureManager(password: (email: string) => string): Promise<number> {
  const dept = await Department.findOneAndUpdate(
    { code: BD_DEPARTMENT_CODE },
    { $setOnInsert: { code: BD_DEPARTMENT_CODE, nameAr: DEPARTMENT_NAMES_AR.business_development, active: true } },
    { upsert: true, returnDocument: 'after' },
  );
  const email = 'nawaf@eayni.local';
  if (await Employee.exists({ workEmail: email })) return 0;
  const { employee } = await createEmployee(
    {
      firstNameAr: 'نواف',
      lastNameAr: 'العتيبي',
      gender: 'male',
      nationality: 'سعودي',
      identity: { type: 'national_id', number: '1088000201', expiryDate: day(900) },
      workEmail: email,
      mobile: '+966558800201',
      departmentId: String(dept._id),
      employmentType: 'full_time',
      hireDate: day(-600),
      status: 'active',
      basicSalaryHalalas: 900_000,
      createAccount: true,
    } as Parameters<typeof createEmployee>[0],
    SYSTEM_ACTOR,
  );
  await User.updateOne(
    { _id: employee.userId },
    { $set: { passwordHash: await hashPassword(password(email)), mustChangePassword: false, roles: [{ role: 'employee' }, { role: 'department_manager', departmentId: String(dept._id) }] } },
  );
  await Department.updateOne({ _id: dept._id }, { $set: { managerUserId: employee.userId } });
  return 1;
}

export async function seedBd(passwordFor: string | ((email: string) => string)): Promise<Record<string, number>> {
  const password = (email: string) => (typeof passwordFor === 'string' ? passwordFor : passwordFor(email));
  const bdPeople = await ensureManager(password);
  return { bdPeople };
}
