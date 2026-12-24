import { registerRecordAccess } from '../../core/access/registry';
import { registerSustainabilityStaleSources } from './stale';
import { registerCalendarSource } from '../../core/calendar/sources';
import { registerRecordResolver } from '../../core/records/resolvers';
import { registerNumberLookup, singleHit } from '../../core/records/numberSearch';
import { registerTaskSourceResolver } from '../../core/tasks/service';
import { SUS_CODING_DOCUMENT_TYPES, SUS_KPIS, SUS_REPORT_DOCUMENT_TYPE } from '@eayni/shared';
import { objectIdsOf, openOn, registerCodedDocumentAccess } from '../../core/coding';
import { openableIssuedReportIds } from './issuedReports';
import { registerKpiDefinitions } from '../../core/kpi/registry';
import { OID, perm } from './access';
import { canReadCertificateFile, initiativeRevenueOfMonth } from './outcomes.service';
import { awarenessInitiativesOf, communityEventsOf, communityPartnershipsOf } from './monthlyReport';
import { registerSustainabilityReports } from './reports';
import { canReadReceiptFiles } from './weights.service';
import { registerJob } from '../../core/jobs/registry';
import { periodBounds } from '../../core/kpi/service';
import { canReadGrant, grantLabel, grantsValue, runGrantDeadlineJob } from './grants.service';
import { kpiPeriodMonths, registerKpiProvider } from './impact.service';
import { activePartnershipsOn, canReadAgreement, canReadPartnership, openableAgreementIds, partnershipLabel, runAgreementExpiryJob, runPartnershipReviewJob } from './partnerships.service';
import { riyadhDay } from './access';
import { awarenessBeneficiaries, canReadPlanFile, canReadVolunteering, volunteeringBetween, volunteeringLabel } from './community.service';
import { SusAgreement, SusCertificate, SusEntity } from './model';
import { canReadRequest, openableRequestIds, requestLabel, scheduledBetween } from './requests.service';
import { entityNames } from './service';
import { registerSummarySource } from '../../core/insights/weeklySummary';
import { weeklyFigures } from './weekly';

export { SUSTAINABILITY_EXECUTIVE_GRANTS, SUSTAINABILITY_ROLES } from './roles';
export { SUSTAINABILITY_WORKFLOWS } from './workflows';
export { ensureSustainabilityMaterials } from './service';
export { ensureSustainabilityIndicators } from './impact.service';

let registered = false;
/** Wire the Sustainability module into the platform (record access, calendar, task and event links). Idempotent. */
export function registerSustainabilityModule(): void {
  // «الطلبات الواقفة» [DECISIONS §45 Q7, Q8; INSIGHTS_PLAN §3.5].
  registerSustainabilityStaleSources();
  if (registered) return;
  registered = true;
  // Files of an initiative or a destruction request open for whoever may open the record (Sustainability, Operations).
  registerRecordAccess('sustainability_initiative', (req, id) => canReadRequest(req, 'initiative', id));
  registerRecordAccess('sustainability_destruction', (req, id) => canReadRequest(req, 'destruction', id));
  // «إضافة المشاركات والمبادرات والفعاليات إلى التقويم … تحديد الجهة» [SUS §8]: a calendar event or a task links to an
  // initiative, a destruction request or an entity.
  const initiative = (idOrNumber: string) => requestLabel('initiative', idOrNumber);
  const destruction = (idOrNumber: string) => requestLabel('destruction', idOrNumber);
  const entity = async (id: string) => {
    const e = OID.test(id) ? await SusEntity.findOne({ _id: id, deletedAt: null }).select('_id').lean() : null;
    return e ? { id: String(e._id), label: (await entityNames([e._id])).get(String(e._id)) ?? '' } : null;
  };
  registerRecordResolver('sustainability_initiative', initiative);
  // The search by number [DECISIONS §45 Q15–Q19].
  // I2: the entity's certificate (`CRT-`) opens on its initiative, behind the initiative's check.
  registerNumberLookup('sustainability_initiative', 'sustainability', async (n) => {
    if (n.startsWith('CRT-')) {
      const c = await SusCertificate.findOne({ number: n }).select('number initiativeId').lean();
      return c ? [{ id: String(c.initiativeId), label: c.number }] : [];
    }
    const i = await initiative(n);
    return i ? [i] : [];
  });
  registerTaskSourceResolver('sustainability_initiative', initiative);
  registerRecordResolver('sustainability_destruction', destruction);
  registerNumberLookup('sustainability_destruction', 'sustainability', singleHit(destruction));
  registerTaskSourceResolver('sustainability_destruction', destruction);
  registerRecordResolver('sustainability_entity', entity);
  registerRecordAccess('sustainability_entity', async (req) => !!(await perm(req, 'sustainability.entities', 'view')));
  // SU2: photos of a receipt taken straight from an entity, and the certificate file.
  registerRecordAccess('sustainability_receipt', (req) => canReadReceiptFiles(req));
  registerRecordAccess('sustainability_certificate', (req) => canReadCertificateFile(req));
  // The KPIs of SUS §3 (and SR4's «إيرادات المبادرات») in the core registry, so an HR goal may point at one [HR §3.7].
  // Each KPI's direction is the one SUS_KPIS declares [SUS §3; DECISIONS §45; INSIGHTS_PLAN §5 C16], no longer forced here.
  registerKpiDefinitions(SUS_KPIS.map((k) => ({ code: k.code, nameAr: k.nameAr, unit: k.unit, direction: k.direction, module: 'sustainability' })));
  registerSustainabilityReports();
  // SU3 [SUS §2.2]: files, task and calendar links of partnerships and grants; reviews, expiry and deadline jobs; KPIs.
  registerRecordAccess('sustainability_partnership', (req, id) => canReadPartnership(req, id));
  registerRecordAccess('sustainability_agreement', (req, id) => canReadAgreement(req, id));
  registerRecordAccess('sustainability_grant', (req, id) => canReadGrant(req, id));
  registerRecordResolver('sustainability_partnership', partnershipLabel);
  registerNumberLookup('sustainability_partnership', 'sustainability', singleHit(partnershipLabel));
  registerTaskSourceResolver('sustainability_partnership', partnershipLabel);
  registerRecordResolver('sustainability_grant', grantLabel);
  registerNumberLookup('sustainability_grant', 'sustainability', singleHit(grantLabel));
  // I2: an agreement keeps its number across versions and opens on its partnership, behind the agreement's own check.
  registerNumberLookup('sustainability_agreement', 'sustainability', async (n) => {
    const a = await SusAgreement.findOne({ number: n }).sort({ version: -1 }).select('number title partnershipId').lean();
    return a ? [{ id: String(a._id), linkId: String(a.partnershipId), label: `${a.number} — ${a.title}` }] : [];
  });
  registerTaskSourceResolver('sustainability_grant', grantLabel);
  // «سجل الترميز» [DECISIONS §52 ز]: a number's link opens for whoever opens its document's page — the page's own checks.
  // An agreement opens on its partnership's page (both checks), a certificate on its initiative's, an issued report on
  // the report's page for the report's readers (the department and the executive).
  // One query per type for all the rows.
  registerCodedDocumentAccess(SUS_CODING_DOCUMENT_TYPES.agreement, async (req, ids) => openOn(await openableAgreementIds(req, ids)));
  registerCodedDocumentAccess(SUS_CODING_DOCUMENT_TYPES.certificate, async (req, ids) => {
    const certs = await SusCertificate.find({ _id: { $in: objectIdsOf(ids) } }).select('initiativeId').lean();
    const open = await openableRequestIds(req, 'initiative', certs.map((c) => String(c.initiativeId)));
    return openOn(certs.filter((c) => open.has(String(c.initiativeId))).map((c) => String(c._id)));
  });
  for (const kind of ['monthly', 'annual'] as const)
    registerCodedDocumentAccess(SUS_REPORT_DOCUMENT_TYPE[kind], async (req, ids) => openOn(await openableIssuedReportIds(req, kind, ids)));
  registerJob('sustainability.partnerships.reviews', (now) => runPartnershipReviewJob(now), 'daily');
  registerJob('sustainability.agreements.expiry', (now) => runAgreementExpiryJob(now), 'daily');
  registerJob('sustainability.grants.deadlines', (now) => runGrantDeadlineJob(now), 'daily');
  registerKpiProvider('sus.active_partnerships', async (period) => {
    // At the end of the quarter, or today while it is open.
    const end = riyadhDay(new Date(Math.min(Date.now(), periodBounds(kpiPeriodMonths(period).to).to.getTime() - 1)));
    return { actual: await activePartnershipsOn(end), unit: '', drill: '/sustainability/partnerships?state=active' };
  });
  // SU4 [SUS §12, §5.5, §3]: volunteering files and links, plan files, the awareness KPI, opportunities on the calendar.
  registerRecordAccess('sustainability_volunteering', (req, id) => canReadVolunteering(req, id));
  registerRecordAccess('sustainability_plan', (req) => canReadPlanFile(req));
  registerRecordResolver('sustainability_volunteering', volunteeringLabel);
  registerNumberLookup('sustainability_volunteering', 'sustainability', singleHit(volunteeringLabel));
  registerKpiProvider('sus.awareness_beneficiaries', async (period) => {
    const a = await awarenessBeneficiaries(period);
    const parts = [a.typed !== null ? `مُدخل: ${a.typed}${a.source ? ` (${a.source})` : ''}` : '', a.fromVolunteering ? `من الفرص التطوعية: ${a.fromVolunteering}` : ''].filter(Boolean);
    return { actual: a.actual, unit: '', note: parts.join(' · ') || undefined, drill: '/sustainability/plans', enteredAt: a.typedAt };
  });
  registerCalendarSource('sustainability_volunteering', async (req, from, to) =>
    (await volunteeringBetween(req, from, to)).map((v) => ({
      _id: `sus-volunteering-${v._id}`,
      title: `${v.number} — فرصة تطوعية: ${v.nameAr}`,
      type: 'event',
      status: v.state === 'completed' ? 'done' : 'scheduled',
      startAt: new Date(`${v.startDate}T00:00:00+03:00`),
      endAt: new Date(`${v.endDate}T23:59:00+03:00`),
      allDay: true,
      readOnly: true as const,
      location: v.region,
      link: { type: 'sustainability_volunteering', id: String(v._id), label: v.number },
    })),
  );
  registerKpiProvider('sus.grants_value', async (period) => ({ actual: await grantsValue(period), unit: 'halalas', note: 'حسب خطابات المنح', drill: `/sustainability/grants?state=accepted&year=${period}` }));
  // SR4 [DECISIONS §43 Q9 (a)]: «إيرادات المبادرات» is Finance's register for initiatives, read through Finance's function.
  registerKpiProvider('sus.initiative_revenue', async (period) => ({ actual: await initiativeRevenueOfMonth(period), unit: 'halalas', note: 'رقم المالية', drill: `/sustainability/revenue?period=${period}` }));
  // SR5 [DECISIONS §43 Q11–Q13]: the three counts of «التقرير الشهري», measures of the one store.
  registerKpiProvider('sus.awareness_initiatives', async (period) => ({ actual: await awarenessInitiativesOf(period), unit: '', note: 'المبادرات المنجزة في الشهر', drill: `/sustainability/monthly-report?period=${period}` }));
  registerKpiProvider('sus.community_events', async (period) => ({ actual: await communityEventsOf(period), unit: '', note: 'فعاليات التقويم المشترك التي يتولاها القسم', drill: '/calendar/shared' }));
  registerKpiProvider('sus.community_partnerships', async (period) => ({ actual: await communityPartnershipsOf(period), unit: '', note: 'مذكرات التفاهم والاتفاقيات الموقعة في الشهر', drill: `/sustainability/monthly-report?period=${period}` }));
  // I9 part 3b [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30]: «الملخص الأسبوعي» reads the KPIs whose figure has a day of its own
  // (weights, initiatives done, events, agreements signed, Finance's initiative revenue, grants accepted) for the week.
  registerSummarySource({ department: 'sustainability', figures: (week) => weeklyFigures(week) });
  // The appointments Operations sets show on the calendar of whoever may open the record [SUS §8, OPS §3].
  registerCalendarSource('sustainability', async (req, from, to) =>
    (await scheduledBetween(req, from, to)).map((v) => ({
      _id: `sus-${v.kind}-${v._id}`,
      title: `${v.number} — ${v.title}`,
      type: 'visit',
      status: v.state === 'done' ? 'done' : 'scheduled',
      startAt: v.scheduledAt,
      endAt: new Date(v.scheduledAt.getTime() + 3600_000),
      allDay: false,
      readOnly: true as const,
      location: v.location || undefined,
      link: { type: `sustainability_${v.kind}`, id: v._id, label: v.number },
    })),
  );
}
