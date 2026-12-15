import { Router } from 'express';
import { WORKFLOW_ACTOR_AR, WORKFLOW_FIELD_AR, workflowDefinitionSchema } from '@eayni/shared';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import { actorFrom, type AuthedRequest } from '../http/context';
import { notFound } from '../http/errors';
import { requireAuth } from '../auth/middleware';
import { authorize } from '../rbac/authorize';
import { recordAudit } from '../audit/service';
import { notifySystemAdmins } from '../notifications/alerts';
import { saveWorkflow, stageHistory } from './engine';
import { WorkflowDef } from './model';
import { Role } from '../rbac/model';

type Transition = { allow: string[]; requiredFields?: string[] };

/**
 * The definitions page shows who may fire a transition and what it requires in Arabic, not as codes (ERP-026):
 * role codes take the role's name, other actor tokens and field paths take the shared labels; an unknown token is
 * shown as itself so a new one is visible rather than hidden.
 */
async function withArabicLabels<T extends { transitions: Transition[] }>(defs: T[]) {
  const roles = await Role.find({}, { code: 1, nameAr: 1 }).lean();
  const roleAr = new Map(roles.map((r) => [r.code, r.nameAr]));
  const actor = (a: string) => roleAr.get(a) ?? WORKFLOW_ACTOR_AR[a] ?? a;
  return defs.map((d) => ({
    ...d,
    transitions: d.transitions.map((t) => ({
      ...t,
      allowAr: [...new Set(t.allow.map(actor))],
      requiredFieldsAr: (t.requiredFields ?? []).map((f) => WORKFLOW_FIELD_AR[f] ?? f),
    })),
  }));
}

export const workflowsRouter = Router();

workflowsRouter.get(
  '/',
  requireAuth(),
  authorize('workflows', 'view'),
  asyncHandler(async (_req, res) => {
    res.json({ items: await withArabicLabels(await WorkflowDef.find().sort({ type: 1 }).lean()) });
  }),
);

workflowsRouter.get(
  '/:type',
  requireAuth(),
  authorize('workflows', 'view'),
  asyncHandler(async (req, res) => {
    const doc = await WorkflowDef.findOne({ type: req.params.type }).lean();
    if (!doc) throw notFound();
    res.json((await withArabicLabels([doc]))[0]);
  }),
);

workflowsRouter.put(
  '/:type',
  requireAuth(),
  authorize('workflows', 'edit'),
  validate(workflowDefinitionSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const before = await WorkflowDef.findOne({ type: req.params.type }).lean();
    const def = await saveWorkflow(
      { ...req.body, type: req.params.type, version: (before?.version ?? 0) + 1 },
      String(req.auth.user._id),
    );
    await recordAudit(actorFrom(req), {
      action: before ? 'update' : 'create',
      resource: 'workflows',
      resourceId: req.params.type,
      before,
      after: def,
    });
    await notifySystemAdmins({
      bodyAr: `تم تعديل مسار العمل "${def.nameAr}" (${req.params.type}) بواسطة ${req.auth.user.email}`,
      link: '/admin/workflows',
      data: { kind: 'workflow', type: req.params.type, version: def.version },
    });
    res.json(def);
  }),
);

/** Stage history of any workflow record (who moved it, when, how long, late or not). */
workflowsRouter.get(
  '/history/:recordType/:recordId',
  requireAuth(),
  asyncHandler(async (req, res) => {
    res.json({ items: await stageHistory(req.params.recordType, req.params.recordId) });
  }),
);
