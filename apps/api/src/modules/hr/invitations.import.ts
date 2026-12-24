import ExcelJS from 'exceljs';
import {
  GENDER_AR,
  IDENTITY_TYPE_AR,
  INVITATION_IMPORT_COLUMNS,
  createEmployeeSchema,
  normalizeArabic,
  type CreateEmployeeInput,
  zodIssues,
} from '@eayni/shared';
import { withTransaction } from '../../db';
import { badRequest } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { User } from '../../core/auth/model';
import { blindIndexCandidates } from '../../core/auth/crypto';
import { Department, Position } from '../../core/org/model';
import { Employee } from './model';
import { createEmployee } from './service';
import { inviteEmployees, type InviteResult } from './invitations.service';

/**
 * The Excel import of new employees (§49): the owner's five columns (name, email, department, title, direct manager)
 * and the five the employee file already requires (gender, nationality, identity type and number, hire date), plus the
 * optional employee number and mobile. Every row is checked first; nothing is written unless every row is valid, and
 * then every row is written in one transaction — the employee file through HR's own creation service, never a copy.
 */
const MAX_ROWS = 100;
const SHEET = 'الموظفون';
type Key = (typeof INVITATION_IMPORT_COLUMNS)[number]['key'];

const norm = (s: string) => normalizeArabic(s).replace(/\s+/g, ' ').replace(/\*/g, '').trim().toLowerCase();
const GENDER_OF = new Map<string, 'male' | 'female'>([
  ...Object.entries(GENDER_AR).map(([k, v]) => [norm(v), k as 'male' | 'female'] as const),
  ['male', 'male'],
  ['female', 'female'],
]);
const IDENTITY_OF = new Map<string, string>([
  ...Object.entries(IDENTITY_TYPE_AR).map(([k, v]) => [norm(v), k] as const),
  ...Object.keys(IDENTITY_TYPE_AR).map((k) => [k, k] as const),
]);

/** Text of a cell: numbers, dates (YYYY-MM-DD), rich text, hyperlinks (Excel turns emails into links), formulas. */
function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v)
      return v.richText
        .map((r) => r.text)
        .join('')
        .trim();
    if ('text' in v) return cellText(v.text as ExcelJS.CellValue);
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    return '';
  }
  return String(v).trim();
}

const LABEL_OF: Record<string, string> = Object.fromEntries(
  INVITATION_IMPORT_COLUMNS.map((c) => [c.key, c.labelAr]),
);
const FIELD_COLUMN: Record<string, Key> = {
  firstNameAr: 'name',
  lastNameAr: 'name',
  fullNameAr: 'name',
  workEmail: 'email',
  departmentId: 'department',
  positionId: 'position',
  directManagerId: 'manager',
  gender: 'gender',
  nationality: 'nationality',
  identity: 'identityNumber',
  hireDate: 'hireDate',
  employeeNumber: 'employeeNumber',
  mobile: 'mobile',
};

interface Row {
  row: number;
  values: Record<Key, string>;
  input?: CreateEmployeeInput;
  /** The manager: an employee on file, or another row of the same file (by its email). */
  managerId?: string;
  managerRow?: number;
  errors: string[];
}

/** The template (§49): the sheet «الموظفون» with the headers, and «تعليمات» with the accepted values. */
export async function invitationImportTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(SHEET, { views: [{ rightToLeft: true }] });
  ws.addRow(INVITATION_IMPORT_COLUMNS.map((c) => (c.required ? `${c.labelAr} *` : c.labelAr)));
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach((c) => (c.width = 20));
  const help = wb.addWorksheet('تعليمات', { views: [{ rightToLeft: true }] });
  const [departments, positions] = await Promise.all([
    Department.find({ deletedAt: null, active: true }).select('code nameAr').sort({ nameAr: 1 }).lean(),
    Position.find({ deletedAt: null }).select('code titleAr').sort({ titleAr: 1 }).lean(),
  ]);
  help.addRows([
    ['صف لكل موظف في ورقة «الموظفون». الأعمدة المعلّمة * مطلوبة.'],
    [`الحد الأقصى ${MAX_ROWS} صف في الملف. لا يُستورد شيء ما لم تصح كل الصفوف.`],
    ['الاسم: الاسم الكامل بالعربية (كلمتان على الأقل).'],
    ['البريد: البريد الوظيفي، وهو اسم الدخول إلى البوابة.'],
    ['القسم والمسمى: الاسم كما في الهيكل التنظيمي أو رمزه.'],
    ['المدير المباشر: بريده أو رقمه الوظيفي أو اسمه الكامل، ويجوز أن يكون موظفًا في الملف نفسه (ببريده).'],
    [`الجنس: ${Object.values(GENDER_AR).join(' أو ')}.`],
    [`نوع الهوية: ${Object.values(IDENTITY_TYPE_AR).join('، ')}.`],
    ['تاريخ المباشرة: بصيغة YYYY-MM-DD أو خلية تاريخ.'],
    [],
    ['الأقسام'],
    ...departments.map((d) => [d.nameAr, d.code]),
    [],
    ['المسميات الوظيفية'],
    ...positions.map((p) => [p.titleAr, p.code ?? '']),
  ]);
  help.getColumn(1).width = 70;
  help.getColumn(2).width = 24;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function readRows(fileBase64: string): Promise<Row[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(fileBase64, 'base64') as never);
  } catch {
    throw badRequest('الملف ليس ملف Excel صالحًا', [{ path: 'fileBase64', message: 'استخدم القالب' }]);
  }
  const ws = wb.getWorksheet(SHEET) ?? wb.worksheets[0];
  if (!ws) throw badRequest('الملف فارغ');
  const header = ws.getRow(1);
  const colOf = new Map<Key, number>();
  header.eachCell((cell, i) => {
    const label = norm(cellText(cell.value));
    const col = INVITATION_IMPORT_COLUMNS.find((c) => norm(c.labelAr) === label);
    if (col && !colOf.has(col.key)) colOf.set(col.key, i);
  });
  const missing = INVITATION_IMPORT_COLUMNS.filter((c) => c.required && !colOf.has(c.key)).map(
    (c) => c.labelAr,
  );
  if (missing.length)
    throw badRequest(`أعمدة مطلوبة غير موجودة: ${missing.join('، ')} — استخدم القالب`, [
      { path: 'fileBase64', message: missing.join('، ') },
    ]);
  const rows: Row[] = [];
  ws.eachRow((r, n) => {
    if (n === 1) return;
    const values = Object.fromEntries(
      INVITATION_IMPORT_COLUMNS.map((c) => [
        c.key,
        colOf.has(c.key) ? cellText(r.getCell(colOf.get(c.key)!).value) : '',
      ]),
    ) as Record<Key, string>;
    if (Object.values(values).every((v) => !v)) return;
    rows.push({ row: n, values, errors: [] });
  });
  return rows;
}

/** Check every row against the org chart, the employee files and the file itself; build the creation input. */
async function checkRows(rows: Row[]): Promise<void> {
  const [departments, positions, employees] = await Promise.all([
    Department.find({ deletedAt: null }).select('code nameAr').lean(),
    Position.find({ deletedAt: null }).select('code titleAr departmentId').lean(),
    Employee.find({ deletedAt: null, status: { $nin: ['resigned', 'terminated'] } })
      .select('fullNameAr employeeNumber workEmail')
      .lean(),
  ]);
  const deptOf = new Map<string, string>();
  for (const d of departments) {
    deptOf.set(d.code.toLowerCase(), String(d._id));
    deptOf.set(norm(d.nameAr), String(d._id));
  }
  const byEmail = new Map(employees.map((e) => [e.workEmail.toLowerCase(), String(e._id)]));
  const byNumber = new Map(employees.map((e) => [e.employeeNumber.toUpperCase(), String(e._id)]));
  const byName = new Map<string, string[]>();
  for (const e of employees)
    byName.set(norm(e.fullNameAr), [...(byName.get(norm(e.fullNameAr)) ?? []), String(e._id)]);
  const fileEmails = new Map<string, number>();
  const bad = new Map<number, Set<Key>>();
  /** One message per column of a row; the schema's own check below skips a column already reported. */
  const fail = (r: Row, col: Key, message: string) => {
    if (!bad.has(r.row)) bad.set(r.row, new Set());
    bad.get(r.row)!.add(col);
    r.errors.push(message);
  };
  for (const r of rows) {
    const email = r.values.email.toLowerCase();
    if (email && fileEmails.has(email)) fail(r, 'email', '«البريد» مكرر في الملف');
    else if (email) fileEmails.set(email, r.row);
  }
  const seenIds = new Set<string>();
  const seenNumbers = new Set<string>();

  for (const r of rows) {
    const v = r.values;
    for (const c of INVITATION_IMPORT_COLUMNS) {
      if (c.required && !v[c.key]) fail(r, c.key, `«${c.labelAr}» مطلوب`);
      // A text that starts like a formula is refused: it would run if the file is exported to Excel again (review).
      else if (/^[=@]/.test(v[c.key])) fail(r, c.key, `«${c.labelAr}» لا يبدأ بعلامة = أو @`);
    }
    const words = v.name.split(/\s+/).filter(Boolean);
    if (v.name && (words.length < 2 || words[0].length < 2 || words.slice(1).join(' ').length < 2))
      fail(r, 'name', '«الاسم»: الاسم الكامل بكلمتين على الأقل');
    const departmentId = v.department
      ? (deptOf.get(v.department.toLowerCase()) ?? deptOf.get(norm(v.department)))
      : undefined;
    if (v.department && !departmentId) fail(r, 'department', '«القسم» ليس من الهيكل التنظيمي');
    let positionId: string | undefined;
    if (v.position) {
      const matches = positions.filter(
        (p) =>
          (p.code ?? '').toLowerCase() === v.position.toLowerCase() || norm(p.titleAr) === norm(v.position),
      );
      const inDept = matches.filter((p) => departmentId && String(p.departmentId ?? '') === departmentId);
      const pick = inDept.length === 1 ? inDept : matches;
      if (!pick.length) fail(r, 'position', '«المسمى» ليس من المسميات الوظيفية');
      else if (pick.length > 1) fail(r, 'position', '«المسمى» يطابق أكثر من مسمى؛ اكتب رمزه');
      else positionId = String(pick[0]._id);
    }
    if (v.manager) {
      const m = v.manager.toLowerCase();
      if (m === v.email.toLowerCase()) fail(r, 'manager', '«المدير المباشر» لا يكون الموظف نفسه');
      else if (fileEmails.has(m)) r.managerRow = fileEmails.get(m);
      else {
        const named = byName.get(norm(v.manager)) ?? [];
        r.managerId =
          byEmail.get(m) ??
          byNumber.get(v.manager.toUpperCase()) ??
          (named.length === 1 ? named[0] : undefined);
        if (!r.managerId)
          fail(
            r,
            'manager',
            named.length > 1
              ? '«المدير المباشر» يطابق أكثر من موظف؛ اكتب بريده'
              : '«المدير المباشر» غير موجود',
          );
      }
    }
    const gender = GENDER_OF.get(norm(v.gender));
    if (v.gender && !gender) fail(r, 'gender', `«الجنس»: ${Object.values(GENDER_AR).join(' أو ')}`);
    const identityType =
      IDENTITY_OF.get(norm(v.identityType)) ?? IDENTITY_OF.get(v.identityType.toLowerCase());
    if (v.identityType && !identityType) fail(r, 'identityType', '«نوع الهوية» ليس من القائمة');
    if (v.identityNumber) {
      if (seenIds.has(v.identityNumber)) fail(r, 'identityNumber', '«رقم الهوية» مكرر في الملف');
      seenIds.add(v.identityNumber);
    }
    if (v.employeeNumber) {
      if (seenNumbers.has(v.employeeNumber.toUpperCase()))
        fail(r, 'employeeNumber', '«الرقم الوظيفي» مكرر في الملف');
      seenNumbers.add(v.employeeNumber.toUpperCase());
    }
    // The same schema the HR screen sends through: every field rule of the employee file applies (no second copy).
    const parsed = createEmployeeSchema.safeParse({
      firstNameAr: words[0] ?? '',
      lastNameAr: words.slice(1).join(' '),
      fullNameAr: words.join(' '),
      gender,
      nationality: v.nationality,
      identity: { type: identityType, number: v.identityNumber },
      workEmail: v.email,
      ...(v.mobile ? { mobile: v.mobile.replace(/\s+/g, '') } : {}),
      departmentId,
      ...(positionId ? { positionId } : {}),
      hireDate: v.hireDate,
      ...(v.employeeNumber ? { employeeNumber: v.employeeNumber } : {}),
      createAccount: false,
    });
    if (!parsed.success) {
      for (const issue of zodIssues(parsed.error.issues)) {
        const col = FIELD_COLUMN[String(issue.path[0])];
        const key: Key =
          String(issue.path[0]) === 'identity' && issue.path[1] === 'type' ? 'identityType' : (col ?? 'name');
        if (bad.get(r.row)?.has(key)) continue;
        const arabic = /[\u0600-\u06FF]/.test(issue.message);
        fail(r, key, `«${LABEL_OF[key]}»: ${arabic ? issue.message : 'قيمة غير صالحة'}`);
      }
      continue;
    }
    if (r.errors.length) continue;
    r.input = parsed.data;
  }

  // What the files already hold: emails (employee files and accounts), identity numbers, employee numbers.
  const valid = rows.filter((r) => r.input);
  const emails = valid.map((r) => r.input!.workEmail);
  const [takenEmployees, takenUsers, takenNumbers] = await Promise.all([
    Employee.find({ workEmail: { $in: emails } }).distinct('workEmail'),
    User.find({ email: { $in: emails } }).distinct('email'),
    Employee.find({
      employeeNumber: {
        $in: valid.map((r) => r.input!.employeeNumber).filter((n): n is string => Boolean(n)),
      },
    }).distinct('employeeNumber'),
  ]);
  const taken = new Set([...takenEmployees, ...takenUsers].map((e) => String(e).toLowerCase()));
  const numbers = new Set(takenNumbers.map(String));
  for (const r of valid) {
    if (taken.has(r.input!.workEmail)) r.errors.push('«البريد» مسجّل لموظف أو حساب آخر');
    if (r.input!.employeeNumber && numbers.has(r.input!.employeeNumber))
      r.errors.push('«الرقم الوظيفي» مستخدم');
    if (
      await Employee.exists({
        'identity.hash': { $in: blindIndexCandidates(r.input!.identity.number) },
        deletedAt: null,
      })
    )
      r.errors.push('«رقم الهوية» مسجّل لموظف آخر');
  }
  // A manager in the same file must be valid itself, and the references must not loop.
  const byRow = new Map(rows.map((r) => [r.row, r]));
  for (const r of rows) {
    if (r.managerRow === undefined) continue;
    const seen = new Set<number>([r.row]);
    let cur = byRow.get(r.managerRow);
    while (cur) {
      if (seen.has(cur.row)) {
        r.errors.push('«المدير المباشر» يشير إلى حلقة في الملف');
        break;
      }
      seen.add(cur.row);
      cur = cur.managerRow !== undefined ? byRow.get(cur.managerRow) : undefined;
    }
  }
  for (const r of rows)
    if (r.managerRow !== undefined && byRow.get(r.managerRow)?.errors.length && !r.errors.length)
      r.errors.push(`«المدير المباشر» في الصف ${r.managerRow} وفيه أخطاء`);
}

/** Managers first, so each row's manager exists when the row is written. */
function creationOrder(rows: Row[]): Row[] {
  const byRow = new Map(rows.map((r) => [r.row, r]));
  const out: Row[] = [];
  const done = new Set<number>();
  const visit = (r: Row) => {
    if (done.has(r.row)) return;
    done.add(r.row);
    if (r.managerRow !== undefined) visit(byRow.get(r.managerRow)!);
    out.push(r);
  };
  rows.forEach(visit);
  return out;
}

export interface ImportResult {
  rows: number;
  valid: number;
  errors: { row: number; errors: string[] }[];
  imported: number;
  employees: { employeeId: string; fullNameAr: string; employeeNumber: string }[];
  invitations?: InviteResult;
}

/** Preview (dry run) or import (§49): all or nothing. */
export async function importInvitations(
  req: AuthedRequest,
  input: { fileBase64: string; dryRun: boolean; invite: boolean },
): Promise<ImportResult> {
  const rows = await readRows(input.fileBase64);
  if (!rows.length) throw badRequest('لا توجد صفوف في الملف');
  if (rows.length > MAX_ROWS) throw badRequest(`الحد الأقصى ${MAX_ROWS} صف في الملف الواحد؛ قسّم الملف`);
  await checkRows(rows);
  const invalid = rows.filter((r) => r.errors.length);
  const preview = {
    rows: rows.length,
    valid: rows.length - invalid.length,
    errors: invalid.map((r) => ({ row: r.row, errors: r.errors })),
    employees: [],
  };
  if (input.dryRun || invalid.length) return { ...preview, imported: 0 };
  const actor = actorFrom(req);
  const created = await withTransaction(async (session) => {
    const ids = new Map<number, string>();
    const out: { employeeId: string; fullNameAr: string; employeeNumber: string }[] = [];
    for (const r of creationOrder(rows)) {
      const directManagerId = r.managerRow !== undefined ? ids.get(r.managerRow) : r.managerId;
      const { employee } = await createEmployee(
        { ...r.input!, ...(directManagerId ? { directManagerId } : {}) },
        actor,
        session,
      );
      ids.set(r.row, String(employee._id));
      out.push({
        employeeId: String(employee._id),
        fullNameAr: employee.fullNameAr,
        employeeNumber: employee.employeeNumber,
      });
    }
    await recordAudit(
      actor,
      {
        action: 'create',
        resource: 'hr.invitations',
        resourceId: 'import',
        after: { count: out.length, employeeNumbers: out.map((e) => e.employeeNumber) },
        meta: { import: true, invite: input.invite },
      },
      session,
    );
    return out;
  });
  // The invitations go out after the employees exist (each on its own, like «إرسال دعوة»).
  const invitations = input.invite
    ? await inviteEmployees(
        req,
        created.map((e) => e.employeeId),
      )
    : undefined;
  return { ...preview, imported: created.length, employees: created, invitations };
}
