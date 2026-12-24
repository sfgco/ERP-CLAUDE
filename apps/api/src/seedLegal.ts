import type { LegalRequestInput, RoleAssignment } from '@eayni/shared';
import { LEGAL_DEMO_DEPARTMENTS_AR } from '@eayni/shared';
import { User } from './core/auth/model';
import { hashPassword } from './core/auth/crypto';
import type { AuthedRequest } from './core/http/context';
import { SYSTEM_ACTOR } from './core/http/context';
import { roleCodesOf } from './core/rbac/service';
import { Attachment } from './core/files/model';
import { storage } from './core/files/storage';
import { Department } from './core/org/model';
import { Employee } from './modules/hr/model';
import { createEmployee } from './modules/hr/service';
import { LegalRequest } from './modules/legal/model';
import { createRequest } from './modules/legal/service';
import { officerReply, startReview } from './modules/legal/states';
import { receiveInbound } from './modules/legal/inbound';
import { LegalInbound } from './modules/legal/model';
import type { Id } from './db';

/**
 * Legal Affairs sample data [LEG; DECISIONS §33 b; docs/LEGAL.md]. Every name, entity, subject and file here is invented
 * — the repository is public. No representative address is seeded: it is the owner's value (an empty setting), so the
 * sample requests' mails wait «لم يُرسل: لا يوجد عنوان للممثل القانوني» until the legal manager sets one in the walk.
 *
 * - Departments: «الشؤون القانونية» (`legal`) and «الحوكمة والرقابة» (`governance`) — official departments since
 *   2026-12-08 (DEPARTMENT_CODES), upserted here by code so there is never a second one — and, in the demo only
 *   (answer b), «تطوير الأعمال» (`business_development`); HR adds the real one in the org chart.
 * - People (the seed's sample password, none needs a second factor): ليان — manager of Legal («مدير الشؤون القانونية»);
 *   مها — legal officer; بسام — manager of «الحوكمة والرقابة»; زياد — «الحوكمة والرقابة»; رغد — «تطوير الأعمال»; هيا — «الموارد البشرية»
 *   (an employee without an HR role). «المالية» uses جواهر (an employee without a Finance role), Sales uses ريم and the
 *   executive is عبدالله — all from the HR seed.
 */
const day = (n: number) => new Date(Date.now() + n * 86_400_000);

interface Person {
  email: string;
  first: string;
  last: string;
  gender: 'male' | 'female';
  dept: string;
  manager?: boolean;
  id: string;
  mobile: string;
}
export const LEGAL_PEOPLE: Person[] = [
  { email: 'layan@eayni.local', first: 'ليان', last: 'المطيري', gender: 'female', dept: 'legal', manager: true, id: '1088000101', mobile: '+966558800101' },
  { email: 'maha@eayni.local', first: 'مها', last: 'الحربي', gender: 'female', dept: 'legal', id: '1088000102', mobile: '+966558800102' },
  { email: 'bassam@eayni.local', first: 'بسام', last: 'الغامدي', gender: 'male', dept: 'governance', manager: true, id: '1088000103', mobile: '+966558800103' },
  { email: 'ziad@eayni.local', first: 'زياد', last: 'الشهري', gender: 'male', dept: 'governance', id: '1088000104', mobile: '+966558800104' },
  { email: 'raghad@eayni.local', first: 'رغد', last: 'الزهراني', gender: 'female', dept: 'business_development', id: '1088000105', mobile: '+966558800105' },
  { email: 'haya@eayni.local', first: 'هيا', last: 'السبيعي', gender: 'female', dept: 'hr', id: '1088000106', mobile: '+966558800106' },
];

/** The walk's logins (docs/LEGAL.md), listed by the seed beside HR's. */
export const LEGAL_LOGINS = LEGAL_PEOPLE.map((p) => ({
  email: p.email,
  role: p.dept === 'legal' ? (p.manager ? 'legal_manager' : 'legal_officer') : `${p.manager ? 'department_manager' : 'employee'} (${p.dept})`,
}));

export async function reqOf(u: InstanceType<typeof User>): Promise<AuthedRequest> {
  const deptId = u.departmentId ? String(u.departmentId) : undefined;
  return {
    auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '127.0.0.1', userAgent: 'seed', requestId: 'seed', session: {} as never },
    ip: '127.0.0.1',
    headers: {},
  } as unknown as AuthedRequest;
}
export const legalUser = (email: string) => User.findOne({ email, status: 'active' });

/** A tiny PDF that says it is a sample; nothing real is in it (public repository rule). */
export function samplePdf(title: string): Buffer {
  const text = `SAMPLE ONLY - ${title}`;
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}
/** An uploaded sample file with no owner yet, as the browser leaves it before the form is sent. */
export async function sampleUpload(key: string, name: string, title: string, uploadedBy: Id): Promise<string> {
  const existing = await Attachment.findOne({ key }).select('_id').lean();
  if (existing) return String(existing._id);
  const body = samplePdf(title);
  await storage().putObject(key, body, 'application/pdf');
  const [a] = await Attachment.create([{ key, originalName: name, mimeType: 'application/pdf', size: body.length, status: 'uploaded', uploadedBy, uploadedAt: new Date() }]);
  return String(a._id);
}

async function ensureDepartments(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const [code, nameAr] of Object.entries(LEGAL_DEMO_DEPARTMENTS_AR)) {
    const d = await Department.findOneAndUpdate({ code }, { $setOnInsert: { code, nameAr, active: true } }, { upsert: true, returnDocument: 'after' });
    out.set(code, String(d._id));
  }
  for (const code of ['hr', 'finance']) {
    const d = await Department.findOne({ code });
    if (d) out.set(code, String(d._id));
  }
  return out;
}

async function ensurePeople(passwordFor: (email: string) => string, depts: Map<string, string>): Promise<number> {
  let created = 0;
  for (const p of LEGAL_PEOPLE) {
    const departmentId = depts.get(p.dept);
    if (!departmentId || (await Employee.exists({ workEmail: p.email }))) continue;
    const { employee } = await createEmployee(
      {
        firstNameAr: p.first,
        lastNameAr: p.last,
        gender: p.gender,
        nationality: 'سعودي',
        identity: { type: 'national_id', number: p.id, expiryDate: day(900) },
        workEmail: p.email,
        mobile: p.mobile,
        departmentId,
        employmentType: 'full_time',
        hireDate: day(-700),
        status: 'active',
        basicSalaryHalalas: 900_000,
        createAccount: true,
      } as Parameters<typeof createEmployee>[0],
      SYSTEM_ACTOR,
    );
    const roles: { role: string; departmentId?: string }[] = [{ role: 'employee' }];
    if (p.manager) roles.push({ role: 'department_manager', departmentId });
    await User.updateOne({ _id: employee.userId }, { $set: { passwordHash: await hashPassword(passwordFor(p.email)), mustChangePassword: false, roles } });
    if (p.manager) await Department.updateOne({ _id: departmentId }, { $set: { managerUserId: employee.userId } });
    created += 1;
  }
  return created;
}

/** l1: one request from each of the four departments and one from the governance manager, all «مرسل». */
async function seedRequests(): Promise<number> {
  if (await LegalRequest.exists({})) return 0;
  const rows: { email: string; key: string; file?: string; input: Omit<LegalRequestInput, 'attachmentIds'> }[] = [
    {
      email: 'ziad@eayni.local',
      key: 'seed/legal-supply-contract.pdf',
      file: 'مسودة-عقد-توريد-تجريبي.pdf',
      input: { type: 'contract_review', title: 'مراجعة عقد توريد حاويات مع مورد تجريبي', details: 'نرجو مراجعة بنود الضمان والغرامات في مسودة عقد التوريد المرفقة قبل توقيعها.', priority: 'normal' },
    },
    {
      email: 'raghad@eayni.local',
      key: 'seed/legal-mou.pdf',
      file: 'مذكرة-تفاهم-تجريبية.pdf',
      input: { type: 'consultation', title: 'استشارة حول مذكرة تفاهم مع جهة شريكة تجريبية', details: 'هل تكفي مذكرة التفاهم المرفقة لبدء التعاون، أم يلزم عقد مستقل؟', priority: 'urgent' },
    },
    {
      email: 'jawaher@eayni.local',
      key: 'seed/legal-claim-letter.pdf',
      file: 'خطاب-مطالبة-تجريبي.pdf',
      input: { type: 'letter_review', title: 'مراجعة خطاب مطالبة مالية لعميل تجريبي', details: 'نرجو مراجعة صياغة خطاب المطالبة بالمبالغ المتأخرة قبل إرساله.', priority: 'normal' },
    },
    {
      email: 'haya@eayni.local',
      key: 'seed/legal-remote-policy.pdf',
      file: 'مسودة-لائحة-تجريبية.pdf',
      input: { type: 'other', typeOther: 'مراجعة لائحة داخلية', title: 'مراجعة مسودة لائحة العمل عن بعد', details: 'نرجو التأكد من توافق مسودة اللائحة مع نظام العمل.', priority: 'normal' },
    },
    {
      email: 'bassam@eayni.local',
      key: 'seed/legal-nda.pdf',
      input: { type: 'contract_drafting', title: 'صياغة اتفاقية عدم إفصاح نموذجية', details: 'نحتاج نموذج اتفاقية عدم إفصاح نستخدمه مع الجهات التي نتبادل معها بيانات.', priority: 'urgent' },
    },
  ];
  let n = 0;
  for (const row of rows) {
    const u = await legalUser(row.email);
    if (!u) continue;
    const attachmentIds = row.file ? [await sampleUpload(row.key, row.file, row.input.title, u._id)] : [];
    await createRequest(await reqOf(u), { ...row.input, attachmentIds } as LegalRequestInput);
    n += 1;
  }
  return n;
}

/**
 * l2 samples [LEG §3; answer a, c]: the internal officer answers two requests («يتطلب تعديلًا» and «مكتمل») and starts
 * the review of a third; one mail from an unknown sender waits in «ردود غير مطابقة». No representative reply is seeded:
 * the representative's address is the owner's value, so the walk sets one and simulates the reply (docs/LEGAL.md).
 */
async function seedReplies(): Promise<number> {
  if (await LegalInbound.exists({})) return 0;
  const maha = await legalUser('maha@eayni.local');
  if (!maha) return 0;
  const req = await reqOf(maha);
  const byTitle = async (title: string) => LegalRequest.findOne({ title }).select('_id').lean();
  let n = 0;
  const letter = await byTitle('مراجعة خطاب مطالبة مالية لعميل تجريبي');
  if (letter) {
    await officerReply(req, String(letter._id), { body: 'يلزم تخفيف صياغة الفقرة الثانية وذكر مدة السداد بالأيام بدل عبارة «في أقرب وقت».', attachmentIds: [], outcome: 'needs_changes' });
    n += 1;
  }
  const policy = await byTitle('مراجعة مسودة لائحة العمل عن بعد');
  if (policy) {
    await officerReply(req, String(policy._id), { body: 'المسودة متوافقة مع نظام العمل، ولا مانع من اعتمادها بعد إضافة تعريف «مقر العمل».', attachmentIds: [], outcome: 'completed' });
    n += 1;
  }
  const mou = await byTitle('استشارة حول مذكرة تفاهم مع جهة شريكة تجريبية');
  if (mou) await startReview(req, String(mou._id));
  await receiveInbound({
    messageId: 'seed-unmatched-1',
    from: 'unknown.sender@example.com',
    subject: 'استفسار عن موعد الرد على طلبكم',
    bodyText: 'رسالة تجريبية من عنوان غير مسجل للممثل القانوني؛ تبقى في «ردود غير مطابقة» حتى يقرر الموظف القانوني.',
    source: 'dev_simulator',
    simulatedByUserId: String(maha._id),
  });
  return n + 1;
}

export async function seedLegal(passwordFor: string | ((email: string) => string)): Promise<Record<string, number>> {
  const password = (email: string) => (typeof passwordFor === 'string' ? passwordFor : passwordFor(email));
  const depts = await ensureDepartments();
  const legalPeople = await ensurePeople(password, depts);
  const legalRequests = await seedRequests();
  const legalReplies = await seedReplies();
  return { legalDepartments: depts.size, legalPeople, legalRequests, legalReplies };
}
