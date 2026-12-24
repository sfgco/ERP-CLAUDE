import { Types } from 'mongoose';
import { Employee } from './model';

/**
 * The HR side of Finance [FIN §11 «الموارد البشرية»; DECISIONS §29 Q2, Q13]. Finance never reads HR's collections
 * itself: it asks through this port. F1 needs only who an employee is (the payee of a «عهدة» or a «تعويض»); pay and
 * bank data are not exposed here.
 */
export interface FinanceEmployeeCard {
  employeeId: string;
  userId: string | null;
  fullNameAr: string;
  employeeNumber: string;
  departmentId: string;
}
const card = (e: { _id: unknown; userId?: unknown; fullNameAr: string; employeeNumber: string; departmentId: unknown }): FinanceEmployeeCard => ({
  employeeId: String(e._id),
  userId: e.userId ? String(e.userId) : null,
  fullNameAr: e.fullNameAr,
  employeeNumber: e.employeeNumber,
  departmentId: String(e.departmentId),
});
/** Employees still in service: someone who left is not paid a new custody or claim. */
const SERVING = { $nin: ['resigned', 'terminated'] as const };

export async function financeEmployeeCards(ids: readonly unknown[]): Promise<Map<string, FinanceEmployeeCard>> {
  const valid = [...new Set(ids.filter(Boolean).map(String))].filter((i) => Types.ObjectId.isValid(i));
  if (!valid.length) return new Map();
  const rows = await Employee.find({ _id: { $in: valid }, deletedAt: null }).select('userId fullNameAr employeeNumber departmentId').lean();
  return new Map(rows.map((e) => [String(e._id), card(e)]));
}
export async function financeDepartmentEmployees(departmentId: string): Promise<FinanceEmployeeCard[]> {
  if (!Types.ObjectId.isValid(departmentId)) return [];
  const rows = await Employee.find({ departmentId, deletedAt: null, status: SERVING }).select('userId fullNameAr employeeNumber departmentId').sort({ fullNameAr: 1 }).lean();
  return rows.map(card);
}
