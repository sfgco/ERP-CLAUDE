import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  CODE_STATES,
  CODE_STATE_AR,
  addClassificationSchema,
  codingRegisterQuerySchema,
  deactivateClassificationSchema,
  renameClassificationSchema,
  type CodingRegisterQuery,
  zodMessages,
} from '@eayni/shared';
import { asyncHandler } from '../http/async';
import { validate } from '../http/validate';
import { actorFrom, type AuthedRequest, type Authz } from '../http/context';
import { AppError, forbidden, notFound } from '../http/errors';
import { requireAuth } from '../auth/middleware';
import { Department } from '../org/model';
import { CodingClassification } from './model';
import { eventsOf } from './service';
import { listRegister, readerReachOf, registerRow, type RegisterReader } from './register';
import {
  addClassification,
  isRegistryEditor,
  listRegistry,
  registryEditorsSetting,
  renameClassification,
  setClassificationActive,
  setRegistryEditors,
} from './registry';

/**
 * `/api/v1/coding` [POL-ADM-001; DECISIONS §47, §52 ز]: the register «سجل الترميز» (read and export), the registry screen
 * «الترميز» and its setting. No route issues, edits, cancels or deletes a number: a number is issued only by
 * `issueCode` inside the owning module's final approval (controls 1, 2, 4) — every write on the register is refused.
 * Every department reads the whole register (§52 ز); a row's link and content follow its document's own check.
 */
export const codingRouter = Router();

type Scoped = Pick<Authz, 'scope' | 'departmentIds'>;
interface Reach {
  /** The rows the caller reads (`coding.register:view` and a department — register.ts), or null. */
  register: Scoped | null;
  /** The rows he reads in full whatever the document's own check (`coding.register.details`: C10's readers), or null. */
  details: Scoped | null;
  /** A role of `coding.registryEditors`. */
  editor: boolean;
  /** The registry screen: an editor, or one who reads every row in full (Governance, the executive) — C10 as before. */
  registryReader: boolean;
}

async function reachOf(req: AuthedRequest): Promise<Reach> {
  const [{ view, details }, editor] = await Promise.all([
    readerReachOf(req),
    isRegistryEditor(req.auth.roleCodes ?? []),
  ]);
  return { register: view, details, editor, registryReader: editor || details?.scope === 'all' };
}

/** The reader of the register's rows, for the list and one number. */
const readerOf = (req: AuthedRequest, r: Reach): RegisterReader => ({
  list: r.register!,
  details: r.details,
  userId: String(req.auth.user._id),
  req,
});

/** «سجل الترميز»: 403 before any validation; the reach travels with the request. */
const registerReader = asyncHandler(async (req: AuthedRequest, res: Response, next: NextFunction) => {
  const r = await reachOf(req);
  if (!r.register) throw forbidden('سجل الترميز لموظفي الأقسام والإدارة التنفيذية');
  res.locals.codingReader = readerOf(req, r);
  next();
});

/** The registry screen: 403 before any validation. */
const registryReader = asyncHandler(async (req: AuthedRequest, _res: Response, next: NextFunction) => {
  if (!(await reachOf(req)).registryReader)
    throw forbidden('شاشة «الترميز» للحوكمة والرقابة والإدارة التنفيذية ومن يدير التصنيفات');
  next();
});
const editorOnly = asyncHandler(async (req: AuthedRequest, _res: Response, next: NextFunction) => {
  if (!(await isRegistryEditor(req.auth.roleCodes ?? [])))
    throw forbidden('إدارة تصنيفات الترميز لمن يحددهم إعداد «الأدوار التي تدير تصنيفات الترميز» فقط');
  next();
});

/** Controls 1, 2, 4 and 3: a number is never typed, edited, replaced or deleted — whoever asks. */
const refuseManualNumber = (_req: Request, _res: Response, next: NextFunction) =>
  next(
    new AppError(
      405,
      'manual_number_forbidden',
      'لا يُصدر رقم يدوياً ولا يُعدَّل ولا يُحذف: النظام هو المرجع الوحيد للأرقام، ويصدر الرقم عند الاعتماد النهائي للمستند فقط',
    ),
  );
const refuseRegistryDelete = (_req: Request, _res: Response, next: NextFunction) =>
  next(
    new AppError(
      405,
      'classification_delete_forbidden',
      'لا يُحذف تصنيف ولا يُستبدل رمزه؛ يُوقف التصنيف إن لم يعد يُستخدم',
    ),
  );

const codeParam = z.object({ code: z.string().trim().toUpperCase().max(40, 'رمز غير صالح') });

// ---- What the menu and the pages ask first ----------------------------------------------------------------------------
codingRouter.get(
  '/meta',
  requireAuth(),
  asyncHandler(async (req: AuthedRequest, res) => {
    const r = await reachOf(req);
    const any = !!r.register || r.registryReader;
    const departments =
      r.register?.scope === 'all'
        ? await Department.find({ deletedAt: null }).select('nameAr').sort({ nameAr: 1 }).lean()
        : r.register?.scope === 'department'
          ? await Department.find({ _id: { $in: r.register.departmentIds }, deletedAt: null })
              .select('nameAr')
              .lean()
          : [];
    const classifications = any
      ? await CodingClassification.find()
          .select('code type groupAr nameAr active')
          .sort({ type: 1, classification: 1 })
          .lean()
      : [];
    res.json({
      register: !!r.register,
      scope: r.register?.scope ?? null,
      /** The rows read in full whatever each document's check: `all` (Governance, the executive), `department`, or null. */
      details: r.details?.scope ?? null,
      registry: r.registryReader,
      editor: r.editor,
      departments: departments.map((d) => ({ id: String(d._id), nameAr: d.nameAr })),
      classifications: classifications.map((c) => ({
        code: c.code,
        type: c.type,
        groupAr: c.groupAr,
        nameAr: c.nameAr,
        active: c.active,
      })),
      states: CODE_STATES.map((code) => ({ code, labelAr: CODE_STATE_AR[code] })),
    });
  }),
);

// ---- «سجل الترميز» ---------------------------------------------------------------------------------------------------
/** Every write on the register is refused for everyone, after sign-in (a stranger gets 401). */
const REGISTER_WRITES = ['/register', '/register/:code', '/register/:code/*', '/issue'];
for (const method of ['post', 'put', 'patch', 'delete'] as const)
  codingRouter[method](REGISTER_WRITES, requireAuth(), refuseManualNumber);

codingRouter.get(
  '/register',
  requireAuth(),
  registerReader,
  validate(codingRegisterQuerySchema, 'query'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(
      await listRegister(
        req.query as unknown as CodingRegisterQuery,
        res.locals.codingReader as RegisterReader,
      ),
    );
  }),
);

codingRouter.get(
  '/register/:code',
  requireAuth(),
  registerReader,
  validate(codeParam, 'params'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const row = await registerRow(req.params.code!, res.locals.codingReader as RegisterReader);
    if (!row) throw notFound('الرقم غير موجود في سجل الترميز');
    const events = await eventsOf(row.code);
    // A restricted row's history keeps its steps and dates, never who took them or why (§52 ز).
    res.json({
      ...row,
      events: row.restricted
        ? events.map((e) => ({ ...e, by: { userId: null, nameAr: '' }, reason: '' }))
        : events,
    });
  }),
);

// ---- «الترميز»: the registry of types and classifications ---------------------------------------------------------------
codingRouter.get(
  '/registry',
  requireAuth(),
  registryReader,
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json({ canEdit: await isRegistryEditor(req.auth.roleCodes ?? []), ...(await listRegistry()) });
  }),
);

codingRouter.post(
  '/registry',
  requireAuth(),
  editorOnly,
  validate(addClassificationSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const row = await addClassification(req.body, actorFrom(req), req.auth.user.displayNameAr);
    res.status(201).json(row);
  }),
);

codingRouter.put('/registry/:code', requireAuth(), refuseRegistryDelete);
codingRouter.delete('/registry/:code', requireAuth(), refuseRegistryDelete);

codingRouter.patch(
  '/registry/:code',
  requireAuth(),
  editorOnly,
  validate(codeParam, 'params'),
  validate(renameClassificationSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await renameClassification(req.params.code!, req.body, actorFrom(req)));
  }),
);

codingRouter.post(
  '/registry/:code/deactivate',
  requireAuth(),
  editorOnly,
  validate(codeParam, 'params'),
  validate(deactivateClassificationSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await setClassificationActive(req.params.code!, false, req.body, actorFrom(req)));
  }),
);

codingRouter.post(
  '/registry/:code/activate',
  requireAuth(),
  editorOnly,
  validate(codeParam, 'params'),
  validate(deactivateClassificationSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json(await setClassificationActive(req.params.code!, true, req.body, actorFrom(req)));
  }),
);

// ---- `coding.registryEditors` -------------------------------------------------------------------------------------------
codingRouter.get(
  '/settings',
  requireAuth(),
  registryReader,
  asyncHandler(async (req: AuthedRequest, res) => {
    res.json({
      canEdit: await isRegistryEditor(req.auth.roleCodes ?? []),
      registryEditors: await registryEditorsSetting(),
    });
  }),
);

codingRouter.put(
  '/settings/registryEditors',
  requireAuth(),
  editorOnly,
  validate(z.object({ value: z.unknown().optional() }, zodMessages('القيمة مطلوبة', 'القيمة مطلوبة'))),
  asyncHandler(async (req: AuthedRequest, res) => {
    const setting = await setRegistryEditors((req.body as { value: unknown }).value, actorFrom(req));
    res.json({ canEdit: await isRegistryEditor(req.auth.roleCodes ?? []), registryEditors: setting });
  }),
);
