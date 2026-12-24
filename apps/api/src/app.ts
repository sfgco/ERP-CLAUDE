import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config';
import { requireCloudFrontOrigin } from './core/http/origin';
import { requireSameOrigin } from './core/http/csrf';
import { limitJsonArrays } from './core/http/bodyLimits';
import { REQUEST_ID_HEADER, requestId } from './core/http/requestId';
import { noStore } from './core/http/cache';
import { logger } from './logger';
import { errorHandler, notFoundHandler } from './core/http/errors';
import { authRouter } from './core/auth/routes';
import { usersRouter } from './core/auth/usersRoutes';
import { rolesRouter } from './core/rbac/routes';
import { settingsRouter } from './core/settings/routes';
import { auditRouter } from './core/audit/routes';
import { outboxRouter } from './core/outbox/routes';
import { orgRouter } from './core/org/routes';
import { holidaysRouter } from './core/dates/routes';
import { workflowsRouter } from './core/workflow/routes';
import { filesRouter } from './core/files/routes';
import { notificationsRouter } from './core/notifications/routes';
import { tasksRouter } from './core/tasks/routes';
import { calendarRouter } from './core/calendar/routes';
import { documentsRouter } from './core/documents/routes';
import { draftsRouter } from './core/drafts/routes';
import { commentsRouter } from './core/comments/routes';
import { discussionsRouter } from './core/discussions/routes';
import { recordsRouter } from './core/records/routes';
import { insightsRouter } from './core/insights/routes';
import { openApiRouter } from './core/openapi/routes';
import { exportRouter } from './core/export/routes';
import { printRouter } from './core/print/routes';
import './printables';
import { registerModules } from './bootstrap';
import { tagsRouter } from './core/tags/routes';
import { codingRouter } from './core/coding/routes';
import { partiesRouter } from './core/parties/routes';
import { crmRouter } from './modules/crm/routes';
import { salesRouter } from './modules/sales/routes';
import { salesRequestsRouter } from './modules/sales/requests.routes';
import { pricingRouter } from './modules/sales/pricing.routes';
import { quotesRouter } from './modules/sales/quotes.routes';
import { contractsRouter } from './modules/sales/contracts.routes';
import { salesManagementRouter } from './modules/sales/management.routes';
import { invoicesRouter } from './modules/finance/invoices.routes';
import { financeRouter } from './modules/finance/routes';
import { marketingRouter } from './modules/marketing/routes';
import { sustainabilityRouter } from './modules/sustainability/routes';
import { csRouter } from './modules/cs/routes';
import { opsRouter } from './modules/ops/routes';
import { procurementRouter } from './modules/procurement/routes';
import { itRouter } from './modules/it/routes';
import { legalRouter } from './modules/legal/routes';
import { governanceRouter } from './modules/governance/routes';
import { bdRouter } from './modules/bd/routes';
import { hrRouter } from './modules/hr/routes';
import { portalRouter, profileChangesRouter } from './modules/hr/portalRoutes';
import { invitationsPublicRouter, invitationsRouter } from './modules/hr/invitations.routes';
import { requestsRouter } from './modules/hr/requests.routes';
import { ticketsRouter } from './modules/tickets/routes';
import { newsRouter } from './modules/news/routes';
import { employeeReportsRouter } from './modules/hr/reports.routes';
import { dashboardRouter } from './modules/hr/dashboard.routes';
import { attendanceRouter, leaveRouter, shiftsRouter } from './modules/hr/attendance.routes';
import { financePayrollRouter, payrollRouter, payslipsRouter } from './modules/hr/payroll.routes';
import { disciplineRouter, performanceRouter } from './modules/hr/performance.routes';
import { trainingRouter } from './modules/hr/training.routes';
import { recruitmentRouter } from './modules/hr/recruitment.routes';
import {
  financeSettlementsRouter,
  itOffboardingRouter,
  myOffboardingRouter,
  offboardingRouter,
} from './modules/hr/offboarding.routes';

/**
 * Express app. Staff realm under /api/v1; the external realm (/api/portal) is added with the
 * customer app / company portal (CLAUDE.md "Two user realms").
 */
export function createApp(): Express {
  const app = express();
  app.set('trust proxy', env().TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use(requestId); // every answer carries X-Request-Id (docs/MOBILE_PLAN.md «جاهزية الـAPI»)
  // No answer of the staff realm is kept in a browser's or a phone's HTTP cache — refusals before the routes included:
  // they carry salaries, IBANs and identity numbers (DECISIONS §46). A route may still set its own header.
  app.use('/api/v1', noStore);
  app.use(requireCloudFrontOrigin); // go-live follow-up 2: CloudFront-only in deployed stages
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: env().APP_URL, credentials: true, exposedHeaders: ['X-Request-Id'] }));
  app.use(cookieParser());
  // Writes come only from the web app's own origin, on top of the SameSite cookie (DECISIONS §48 «CSRF»); before the
  // body parser, so a refused write is never parsed.
  app.use(['/api/v1', '/api/portal'], requireSameOrigin);
  // Local file PUT streams raw bodies; everything else is JSON.
  app.use((req, res, next) =>
    req.path.startsWith('/api/v1/files/local/') ? next() : express.json({ limit: '2mb' })(req, res, next),
  );
  app.use(limitJsonArrays); // no list over 5,000 items reaches zod (DECISIONS §48)
  if (env().NODE_ENV !== 'test')
    app.use(
      pinoHttp({
        logger,
        genReqId: (req) => String(req.headers[REQUEST_ID_HEADER]),
        autoLogging: { ignore: (req) => req.url === '/api/health' },
      }),
    );

  app.get('/api/health', (_req, res) =>
    res.json({ ok: true, service: 'eayni-erp-api', time: new Date().toISOString() }),
  );

  const v1 = express.Router();
  // «دعوة الموظفين لتفعيل حساباتهم» [DECISIONS §49]: the invitation link's public steps (no session; rate-limited).
  v1.use('/auth/invitations', invitationsPublicRouter);
  v1.use('/auth', authRouter);
  v1.use('/users', usersRouter);
  v1.use('/roles', rolesRouter);
  v1.use('/settings', settingsRouter);
  v1.use('/audit', auditRouter);
  v1.use('/outbox', outboxRouter);
  v1.use('/org', orgRouter);
  v1.use('/holidays', holidaysRouter);
  v1.use('/insights', insightsRouter);
  v1.use('/workflows', workflowsRouter);
  v1.use('/files', filesRouter);
  v1.use('/notifications', notificationsRouter);
  v1.use('/tasks', tasksRouter);
  v1.use('/calendar', calendarRouter);
  v1.use('/documents', documentsRouter);
  v1.use('/drafts', draftsRouter);
  v1.use('/comments', commentsRouter);
  v1.use('/discussions', discussionsRouter);
  // The search by document number in the top bar [DECISIONS §45 Q15–Q19].
  v1.use('/records', recordsRouter);
  // The API document of this app [SAL §18 (20)]; built from the mounted routes on first request.
  v1.use(openApiRouter(app));
  v1.use('/export', exportRouter);
  // «تنزيل PDF» [DECISIONS §52 ط]: the printable page of one document, registered by its module (`printables.ts`).
  v1.use('/print', printRouter);
  v1.use('/hr/invitations', invitationsRouter); // HR's side of the invitations [DECISIONS §49]
  // «الترميز» [POL-ADM-001; DECISIONS §47]: the register of official numbers and the registry of classifications.
  v1.use('/coding', codingRouter);
  v1.use('/hr', portalRouter);
  v1.use('/hr/profile-changes', profileChangesRouter);
  v1.use('/hr/requests', requestsRouter);
  v1.use('/hr/employee-reports', employeeReportsRouter);
  v1.use('/hr/dashboard', dashboardRouter);
  // H2 — attendance, schedules and leave balances [HR §3.4, §3.5.1]
  v1.use('/hr/attendance', attendanceRouter);
  v1.use('/hr/shifts', shiftsRouter);
  v1.use('/hr/leave', leaveRouter);
  // H3a — payroll (with the thin Finance stage), performance, training [HR §3.6–3.8]
  v1.use('/hr/payroll', payrollRouter);
  v1.use('/hr/payslips', payslipsRouter);
  v1.use('/finance/payroll', financePayrollRouter);
  // H3b — recruitment and end of service with the thin IT and Finance stages [HR §3.2, §3.10]
  v1.use('/hr/recruitment', recruitmentRouter);
  v1.use('/hr/offboarding', offboardingRouter);
  v1.use('/me/offboarding', myOffboardingRouter);
  v1.use('/it/offboarding', itOffboardingRouter);
  v1.use('/finance/settlements', financeSettlementsRouter);
  v1.use('/hr/performance', performanceRouter);
  v1.use('/hr/discipline', disciplineRouter);
  v1.use('/hr/training', trainingRouter);
  v1.use('/tickets', ticketsRouter);
  v1.use('/news', newsRouter);
  v1.use('/hr', hrRouter);
  v1.use('/tags', tagsRouter);
  v1.use('/parties', partiesRouter);
  v1.use('/crm', crmRouter);
  v1.use('/sales/requests', salesRequestsRouter);
  v1.use('/sales/pricelist', pricingRouter);
  v1.use('/sales/quotes', quotesRouter);
  v1.use('/sales/contracts', contractsRouter);
  v1.use('/sales/management', salesManagementRouter);
  v1.use('/finance/invoices', invoicesRouter);
  // Finance phase 1 [FIN §16 المرحلة الأولى]: department requests, statements, delegates, lists and settings.
  v1.use('/finance', financeRouter);
  v1.use('/sales', salesRouter);
  // Marketing M1 [MKT §16 المرحلة الأولى]: projects, plans, campaigns, content, analysis, KPIs, dashboard.
  v1.use('/marketing', marketingRouter);
  // Sustainability & Partnerships [SUS]: entities, initiatives, free destruction requests, thin Operations stage.
  v1.use('/sustainability', sustainabilityRouter);
  // Customer Service [CS §6]: the unified inbox with conversations entered by hand, the department's view of the customer file.
  v1.use('/cs', csRouter);
  // Operations [OPS]: the intake over the source records (Sales, Sustainability, Customer Service), visits, resources.
  v1.use('/ops', opsRouter);
  // Procurement [PRC; DECISIONS §31]: the purchase request and the inbox over Sales requests and Marketing tickets.
  v1.use('/procurement', procurementRouter);
  // IT [IT §7; DECISIONS §32]: after `/it/offboarding` (HR's thin stage, kept), so both live under `/it`.
  v1.use('/it', itRouter);
  // Legal Affairs [LEG; DECISIONS §33]: the requests of the four departments and the correspondence with the representative.
  v1.use('/legal', legalRouter);
  v1.use('/governance', governanceRouter);
  // Business Development [BD; DECISIONS §35]: its own door, records and alerts; it writes no other department's record.
  v1.use('/bd', bdRouter);
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);
  registerModules();
  return app;
}
