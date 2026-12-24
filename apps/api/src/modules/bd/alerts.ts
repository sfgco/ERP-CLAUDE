import { BD_ALERT_RULES, BD_ALERTS_VIA_GOVERNANCE, type BdAlertRule } from '@eayni/shared';
import { riyadhDate } from '../../core/dates/businessDays';
import { getSetting } from '../../core/settings/service';
import { notify } from '../../core/notifications/service';
import { Task } from '../../core/tasks/model';
import { Department } from '../../core/org/model';
import type { AuthedRequest } from '../../core/http/context';
import { dashboardPeriod } from '../governance/dashboards.service';
import * as ports from '../governance/ports';
import { marketingLeads } from '../crm/service';
import { rejectedRequests, visitsNotDone } from '../ops/reads';
import { complaintCount, complaintTransfersTo } from '../cs/reads';
import { approvedSupplierInvoicesHalalas } from '../finance/reads';
import { lateInitiatives } from '../sustainability/reads';
import { bdUserIds, requireReader } from './access';
import { BdAlert } from './model';
import type { Id } from '../../db';
import type { Types } from 'mongoose';

/**
 * «التنبيهات الذكية» [BD §5; plan §13; DECISIONS §35 Q27–Q33]: the daily job `bd.smartAlerts` reads each rule's figure from
 * the owning module, for the closed month (Q27), and compares it with the owner's threshold — **an empty threshold never
 * alerts** (the late-initiative rule alone runs on its own date, with optional grace days). BD's staff and manager are told
 * once per rule, period and scope (the register's unique index) and the alert stays in the register (Q28). Sales revenue
 * below target and late IT projects reach BD through Governance's own alerts (port P4).
 */
type Hit = { rule: BdAlertRule; period: string; scope: string; scopeLabel?: string; departmentId?: Id; value: number | null; threshold: number | null; unit: string; messageAr: string; link: string };
const pct = (bp: number) => `${(bp / 100).toLocaleString('ar-SA', { maximumFractionDigits: 1 })}٪`;
const sar = (h: number) => `${(h / 100).toLocaleString('ar-SA', { maximumFractionDigits: 2 })} ر.س`;
const rise = (cur: number, prev: number) => (prev > 0 ? Math.round(((cur - prev) / prev) * 10_000) : null);

/** The month that closed before `now` (Riyadh), and the one before it. */
export function closedMonths(now: Date) {
  const [y, m] = riyadhDate(now).slice(0, 7).split('-').map(Number);
  const back = (k: number) => {
    const idx = y * 12 + (m - 1) - k;
    return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
  };
  return { month: dashboardPeriod(back(1), now), before: dashboardPeriod(back(2), now) };
}

async function evaluate(now: Date): Promise<Hit[]> {
  const { month, before } = closedMonths(now);
  const P = month.period;
  const s = {
    costRise: await getSetting('bd.alert.costRiseBp'),
    marginMin: await getSetting('bd.alert.marginMinBp'),
    opsMax: await getSetting('bd.alert.opsErrorsMax'),
    conversionMin: await getSetting('bd.alert.conversionMinBp'),
    onTimeMin: await getSetting('bd.alert.onTimeMinBp'),
    attendanceMax: await getSetting('bd.alert.attendanceMaxBp'),
    grace: await getSetting('bd.alert.initiativeGraceDays'),
    complaintsRise: await getSetting('bd.alert.complaintsRiseBp'),
    supplyRise: await getSetting('bd.alert.supplyCostRiseBp'),
  };
  const hits: Hit[] = [];
  const at = `${month.periodAr}`;

  // المالية — ارتفاع التكاليف أو انخفاض الربحية (Q29).
  if (s.costRise !== null || s.marginMin !== null) {
    const [cur, prev] = await Promise.all([ports.financeFacts(month.from, month.to, now), ports.financeFacts(before.from, before.to, now)]);
    const r = rise(cur.expensesApprovedHalalas, prev.expensesApprovedHalalas);
    if (s.costRise !== null && r !== null && r >= s.costRise)
      hits.push({ rule: 'finance.cost_rise', period: P, scope: 'all', value: r, threshold: s.costRise, unit: 'bp', messageAr: `ارتفعت المصروفات المعتمدة ${pct(r)} في ${at} (${sar(cur.expensesApprovedHalalas)} مقابل ${sar(prev.expensesApprovedHalalas)})`, link: `/bd?period=${P}` });
    if (s.marginMin !== null && cur.revenueHalalas > 0) {
      const margin = Math.round(((cur.revenueHalalas - cur.expensesApprovedHalalas) / cur.revenueHalalas) * 10_000);
      if (margin < s.marginMin) hits.push({ rule: 'finance.margin', period: P, scope: 'all', value: margin, threshold: s.marginMin, unit: 'bp', messageAr: `هامش الربح ${pct(margin)} في ${at} دون الحد الأدنى ${pct(s.marginMin)}`, link: `/bd?period=${P}` });
    }
  }
  // التشغيل — ارتفاع الأخطاء التشغيلية (Q8): visits «لم تتم», requests late now, requests rejected, complaint transfers to Operations.
  if (s.opsMax !== null) {
    const [notDone, ops, rejected, complaints] = await Promise.all([visitsNotDone(month.from, month.to), ports.operationalFacts(month.from, month.to, P, now), rejectedRequests(month.from, month.to), complaintTransfersTo('ops', month.from, month.to)]);
    const late = ops.ops.late ?? 0;
    const n = notDone + late + rejected + complaints;
    if (n > s.opsMax) hits.push({ rule: 'ops.errors', period: P, scope: 'all', value: n, threshold: s.opsMax, unit: 'count', messageAr: `الأخطاء التشغيلية ${n} في ${at} (زيارات لم تتم ${notDone}، طلبات متأخرة ${late}، طلبات مرفوضة ${rejected}، شكاوى محالة للتشغيل ${complaints}) فوق الحد ${s.opsMax}`, link: '/bd/departments/ops' });
  }
  // التسويق — انخفاض معدل تحويل العملاء (Q30).
  if (s.conversionMin !== null) {
    const leads = await marketingLeads({ projectIds: null, from: new Date(`${month.from}T00:00:00+03:00`), to: new Date(`${month.to}T23:59:59.999+03:00`) });
    if (leads.length) {
      const rate = Math.round((leads.filter((l) => l.converted).length / leads.length) * 10_000);
      if (rate < s.conversionMin) hits.push({ rule: 'marketing.conversion', period: P, scope: 'all', value: rate, threshold: s.conversionMin, unit: 'bp', messageAr: `معدل تحويل العملاء المحتملين من التسويق ${pct(rate)} في ${at} دون ${pct(s.conversionMin)}`, link: '/bd/departments/marketing' });
    }
  }
  // الموارد البشرية — انخفاض مؤشرات الإنتاجية (Q32): tasks on time and attendance, per department.
  if (s.onTimeMin !== null || s.attendanceMax !== null) {
    const depts = await Department.find({ deletedAt: null }).select('nameAr').lean();
    const name = new Map(depts.map((d) => [String(d._id), d.nameAr]));
    if (s.onTimeMin !== null) {
      const rows = await Task.aggregate<{ _id: Types.ObjectId; due: number; onTime: number }>([
        { $match: { deletedAt: null, status: { $ne: 'cancelled' }, departmentId: { $ne: null }, dueAt: { $gte: new Date(`${month.from}T00:00:00+03:00`), $lte: new Date(`${month.to}T23:59:59.999+03:00`) } } },
        { $group: { _id: '$departmentId', due: { $sum: 1 }, onTime: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'done'] }, { $lte: ['$completedAt', '$dueAt'] }] }, 1, 0] } } } },
      ]);
      for (const r of rows) {
        const rate = Math.round((r.onTime / r.due) * 10_000);
        if (rate < s.onTimeMin) hits.push({ rule: 'hr.on_time', period: P, scope: String(r._id), scopeLabel: name.get(String(r._id)) ?? '', departmentId: r._id, value: rate, threshold: s.onTimeMin, unit: 'bp', messageAr: `${name.get(String(r._id)) ?? ''}: أُنجز ${pct(rate)} من المهام في موعدها في ${at} (دون ${pct(s.onTimeMin)})`, link: '/bd/tasks' });
      }
    }
    if (s.attendanceMax !== null) {
      const att = await ports.attendanceByDepartment(month.from, month.to);
      for (const [id, a] of att) {
        if (!a.days) continue;
        const rate = Math.round(((a.late + a.absent + a.missing) / a.days) * 10_000);
        if (rate > s.attendanceMax) hits.push({ rule: 'hr.attendance', period: P, scope: id, scopeLabel: name.get(id) ?? '', departmentId: id, value: rate, threshold: s.attendanceMax, unit: 'bp', messageAr: `${name.get(id) ?? ''}: مخالفات الحضور ${pct(rate)} من أيام الحضور في ${at} (فوق ${pct(s.attendanceMax)})`, link: '/bd/departments' });
      }
    }
  }
  // التنمية المستدامة — تأخر تنفيذ المبادرات: on its own date, once per initiative.
  for (const i of await lateInitiatives(riyadhDate(now), s.grace ?? 0))
    hits.push({ rule: 'sus.initiatives', period: 'late', scope: String(i._id), scopeLabel: i.number, value: null, threshold: s.grace, unit: 'days', messageAr: `المبادرة ${i.number} — ${i.nameAr} متأخرة: تاريخ الزيارة ${i.visitDate} ولم تُنجز`, link: '/bd/departments/sustainability' });
  // خدمة العملاء — ارتفاع الشكاوى.
  if (s.complaintsRise !== null) {
    const [cur, prev] = await Promise.all([complaintCount(month.from, month.to), complaintCount(before.from, before.to)]);
    const r = cur !== null && prev !== null ? rise(cur, prev) : null;
    if (r !== null && r >= s.complaintsRise) hits.push({ rule: 'cs.complaints', period: P, scope: 'all', value: r, threshold: s.complaintsRise, unit: 'bp', messageAr: `ارتفعت الشكاوى ${pct(r)} في ${at} (${cur} مقابل ${prev})`, link: '/bd/departments/cs' });
  }
  // المشتريات — ارتفاع تكلفة التوريد (Q33).
  if (s.supplyRise !== null) {
    const [cur, prev] = await Promise.all([approvedSupplierInvoicesHalalas(month.from, month.to), approvedSupplierInvoicesHalalas(before.from, before.to)]);
    const r = rise(cur, prev);
    if (r !== null && r >= s.supplyRise) hits.push({ rule: 'procurement.supply_cost', period: P, scope: 'all', value: r, threshold: s.supplyRise, unit: 'bp', messageAr: `ارتفعت فواتير الموردين المعتمدة ${pct(r)} في ${at} (${sar(cur)} مقابل ${sar(prev)})`, link: '/bd/departments/procurement' });
  }
  return hits;
}

/** The job: each new hit is stored once and told once to BD's staff and manager. Returns the number of new alerts. */
export async function runBdSmartAlerts(now = new Date()): Promise<number> {
  const hits = await evaluate(now);
  if (!hits.length) return 0;
  const people = await bdUserIds();
  let fresh = 0;
  for (const h of hits) {
    try {
      await BdAlert.create({ ...h, departmentId: h.departmentId ?? null, at: now });
    } catch (e) {
      if ((e as { code?: number }).code === 11000) continue;
      throw e;
    }
    fresh++;
    const rule = BD_ALERT_RULES.find((x) => x.code === h.rule);
    if (people.length) await notify({ userIds: people, type: 'bd.alert', bodyAr: `${rule?.departmentAr ?? ''} — ${rule?.reasonAr ?? ''}: ${h.messageAr}`, link: '/bd/alerts', data: { rule: h.rule, period: h.period, scope: h.scope } });
  }
  return fresh;
}

/** The register: BD and the executive read it (Q36); each rule with its threshold, empty or set. */
export async function listBdAlerts(req: AuthedRequest, q: { rule?: string | null; period?: string | null; page: number; limit: number }) {
  requireReader(req, 'التنبيهات الذكية');
  const f: Record<string, unknown> = {};
  if (q.rule) f.rule = q.rule;
  if (q.period) f.period = q.period;
  const [rows, total] = await Promise.all([BdAlert.find(f).sort({ at: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(), BdAlert.countDocuments(f)]);
  const rules = await Promise.all(BD_ALERT_RULES.map(async (x) => ({ code: x.code, departmentAr: x.departmentAr, reasonAr: x.reasonAr, setting: x.setting, threshold: (await getSetting(x.setting)) as number | null })));
  const byRule = new Map(BD_ALERT_RULES.map((x) => [x.code as string, x]));
  return {
    rules,
    viaGovernance: BD_ALERTS_VIA_GOVERNANCE,
    items: rows.map((a) => ({ _id: String(a._id), rule: a.rule, departmentAr: byRule.get(a.rule)?.departmentAr ?? '', reasonAr: byRule.get(a.rule)?.reasonAr ?? '', period: a.period, scopeLabel: a.scopeLabel, value: a.value, threshold: a.threshold, unit: a.unit, messageAr: a.messageAr, link: a.link, at: a.at })),
    total,
    page: q.page,
    limit: q.limit,
  };
}
