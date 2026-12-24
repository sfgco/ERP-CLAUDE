# قائمة الفحص الأمني قبل الإطلاق

طلب المالك في 2026-12-23 («سو المفيد»)، والقرارات في **DECISIONS §48**. القائمة مرتبة حسب **OWASP Top 10:2025**
(A01–A10). لكل بند حالته ودليله: ملف في المستودع أو اختبار يشغّله CI.

**الحالات:** **منجز** (موجود ومختبر) · **جزئي** (موجود وفيه نقص مذكور) · **تنتظر الإنتاج** (يتقرر أو يُضبط مع بيئة
الإنتاج، وما يكفيه الكود) · **لا ينطبق**.

الاختبارات تحت `apps/api/src/` إلا إذا ذُكر غير ذلك، و`security-2026-12-23` اختصار لـ
`apps/api/src/core/http/security-2026-12-23.test.ts`. فحص الـCI المطلوب هو `check`، ويحتاج `static` والأجزاء الأربعة من
`api-tests` و`security` (`.github/workflows/ci.yml`).

## A01 — التحكم في الوصول (Broken Access Control)

| البند | الحالة | الدليل |
|---|---|---|
| كل مسارات الـAPI تتطلب جلسة إلا قائمة بيضاء صريحة (تسعة مسارات)، والاختبار يفشل لو انضاف مسار مفتوح جديد | منجز | `security-2026-12-23` «every API route needs a session» (يمر على 1,040 مساراً) |
| الصلاحيات (المورد × الإجراء × النطاق) تُفرض في الخادم، والواجهة تخفي فقط | منجز | `core/rbac/authorize.ts`، `core/rbac/rbac.test.ts`، `core/rbac/rbac-sales.test.ts`، `core/qa-2026-12-14.test.ts` |
| الوصول للسجل نفسه (المالك، الفريق، القسم) والملفات الحساسة | منجز | `core/access/registry.ts`، `core/files/access.test.ts`، `modules/hr/golive-access.test.ts` |
| فصل المهام في المالية: نفس المستخدم ما ينشئ ويعتمد ويصرف نفس الطلب، ومدير النظام بلا اعتماد مالي | منجز | `modules/finance/workflows.ts`، `modules/finance/finance-f1.test.ts`، `modules/finance/finance-f2.test.ts` |
| CSRF: كل طلب كتابة تحت `/api/v1` و`/api/portal` لازم يجي من أصل الواجهة (Origin ثم Referer)، فوق كوكي SameSite | منجز | `core/http/csrf.ts`، `security-2026-12-23` «CSRF» |
| CORS على أصل الواجهة فقط، والكوكي ما يُرسل لحاوية الملفات | منجز | `apps/api/src/app.ts`، `serverless.yml` (`FilesBucket.CorsConfiguration`)، `apps/web/src/shared/files/FileUploader.tsx` |
| الواجهة الخارجية (`/api/portal`) بعزل وDTO خاص | لا ينطبق | ما فيه مسار تحتها بعد؛ حارس CSRF مركّب عليها من الآن |

## A02 — الإعدادات الأمنية (Security Misconfiguration)

| البند | الحالة | الدليل |
|---|---|---|
| ترويسات الأمان على كل رد: HSTS سنة، `nosniff`، `X-Frame-Options: DENY`، `Referrer-Policy` | منجز | `serverless.yml` (`WebSecurityHeadersPolicy`)، `core/qa-2026-12-14.test.ts` |
| سياسة المحتوى (CSP) مفعّلة على staging وReport-Only في غيرها؛ فُحصت 359 صفحة بلا مخالفة | منجز | `serverless.yml` (`custom.csp`، `custom.cspEnforcedByStage`)، `scripts/check-csp.mjs`، `security-2026-12-23` «content security policy»، DECISIONS §48 «CSP» |
| جولة على الصفحات الرئيسية والـconsole مفتوح بعد أول نشر يفعّل السياسة على staging (ما فيه مستقبِل تقارير بعد) | تنتظر الإنتاج | `docs/DEPLOY.md` «Content security policy» |
| تفعيل CSP على الإنتاج، وتشديد `style-src 'unsafe-inline'`، وخط Google من الموقع نفسه | تنتظر الإنتاج | DECISIONS §48 «CSP» (المتبقي) |
| `/.env` و`/.git/config` و`/admin` وأمثالها: 404 بلا محتوى في الـAPI، و404 فارغ من CloudFront للملفات المخفية و`/admin` المجرد ومسارات الخوادم الأخرى (صفحات `/admin/…` وملفات `/.well-known/` كما هي) | منجز | `security-2026-12-23` «sensitive paths»، `serverless.yml` (`WebSpaRewriteFunction`) |
| الـAPI ما يُستدعى إلا عبر CloudFront (ترويسة سرية) | منجز | `core/http/origin.ts`، `core/golive-followup.test.ts` |
| ما فيه `X-Powered-By`، وردود `/api/v1` ما تُخزَّن في المتصفح | منجز | `apps/api/src/app.ts`، `core/http/cache.ts`، `core/http/apiHeaders.test.ts` |
| حاويات S3 خاصة (Block Public Access) والويب عبر OAC | منجز | `serverless.yml` (`FilesBucket`، `WebBucket`، `WebBucketPolicy`) |
| `robots.txt` يمنع الفهرسة في غير الإنتاج | منجز | `scripts/deploy-web.sh`، `core/qa-2026-12-14.test.ts` |
| موقع الاستضافة وإقامة البيانات، وشبكة Atlas للإنتاج (PrivateLink أو VPC peering) | تنتظر الإنتاج | DECISIONS §1، `docs/DEPLOY.md` «MongoDB Atlas location and network access» |

## A03 — سلسلة توريد البرمجيات (Software Supply Chain Failures)

| البند | الحالة | الدليل |
|---|---|---|
| فحص المكتبات (`pnpm audit --prod --audit-level high`) يفشّل CI على العالية والحرجة | منجز | `.github/workflows/ci.yml` (`security`) |
| إصلاح الموجود بالتحديث: mongoose 8.24.15، mongodb 6.22.0، unzipper 0.12.5، vite 6.4.6، cross-spawn 7.1.2؛ ثم mongoose 9.13.6 ومشغّل mongodb 7.9.1 (`infra-deps-mongoose9`) | منجز | `apps/api/package.json`، `apps/web/package.json`، `pnpm-workspace.yaml` (`overrides`) |
| ثغرتان ما كانت تنحلّان إلا بترقية كبرى: zod 4 (GHSA-mrhx-c7xc-m3w5) وmongoose 9 (GHSA-qmhq-mh7j-xr7c) — انحلّتا بالترقيتين (`infra-deps-zod4`، `infra-deps-mongoose9`، 2026-12-24) وقائمة الاستثناء فاضية | منجز | `pnpm-workspace.yaml` (`auditConfig.ignoreGhsas`)، DECISIONS §48 «فحص المكتبات» |
| Dependabot أسبوعي للمكتبات وGitHub Actions | منجز | `.github/dependabot.yml` |
| ملف القفل ثابت في CI (`--frozen-lockfile`)، وسكربتات التثبيت لحزمتين مسمّاتين فقط | منجز | `.github/workflows/ci.yml`، `pnpm-workspace.yaml` (`allowBuilds`) |
| gitleaks مثبّت الإصدار ومتحقق من بصمته (SHA-256) قبل تشغيله | منجز | `.github/workflows/ci.yml` (`GITLEAKS_SHA256`) |

## A04 — التشفير (Cryptographic Failures)

| البند | الحالة | الدليل |
|---|---|---|
| كلمات المرور مجزّأة بـscrypt (تكلفة 17 في البيئات المنشورة) | منجز | `core/auth/crypto.ts`، `core/auth/hardening.test.ts` |
| الحقول الحساسة (الآيبان، سر المصادق…) مشفرة على مستوى الحقل بمفاتيح مشتقة من `APP_SECRET` | منجز | `core/auth/crypto.ts` (`encrypt`)، `core/auth/security.test.ts` |
| TLS 1.2 كحد أدنى، وHSTS، وكوكي `Secure` في البيئات المنشورة | منجز | `serverless.yml` (`ViewerCertificate`، `COOKIE_SECURE`) |
| روابط الرفع والتنزيل موقّعة ومحدودة المدة (15 دقيقة) | منجز | `core/files/storage.ts`، `core/files/files.test.ts` |
| **تدوير المفاتيح** (`app-secret` مع `APP_SECRET_PREVIOUS`، `origin-secret` مع السابق، مفاتيح Atlas) بجدول ومسؤول | تنتظر الإنتاج | `docs/DEPLOY.md` «Origin secret: create and rotate»، `apps/api/src/config.ts` (`APP_SECRET_PREVIOUS`) |

## A05 — الحقن (Injection)

| البند | الحالة | الدليل |
|---|---|---|
| كل مدخلات المسارات تمر بمخططات zod في الخادم | منجز | `core/http/validate.ts`، `packages/shared/src/schemas/` |
| `strictQuery` في Mongoose، والاستعلامات من قيم مفحوصة لا من كائنات العميل | منجز | `apps/api/src/db.ts` |
| HTML المولَّد في الخادم (الشهادات والتقارير) مُهرَّب وله سياسة محتوى خاصة | منجز | `core/templates/render.ts`، `core/golive-rules.test.ts` |
| خلايا CSV في ملف الفترة للمالية: الخلية اللي تبدأ بـ`=` أو `+` أو `-` أو `@` تُكتب كما هي (ملفات Excel سليمة) | جزئي | `modules/finance/ledgerExport.service.ts`؛ يتقرر مع صيغة الاستيراد لبرنامج المحاسبة (DECISIONS §29 Q1، §48) |

## A06 — التصميم غير الآمن (Insecure Design)

| البند | الحالة | الدليل |
|---|---|---|
| الخادم مصدر الحقيقة: انتقالات سير العمل وحدود الاعتماد تُفرض في الـAPI | منجز | `core/workflow/`، CLAUDE.md «Golden rules» 1 |
| السجلات التاريخية تُضاف ولا تُعدَّل، والحذف ناعم | منجز | CLAUDE.md «Golden rules» 3، `core/audit/service.ts` |
| حدود المحاولات: الدخول؛ طلب إعادة كلمة المرور (5 لكل عنوان وIP، و10 لكل عنوان من أي IP، و30 لكل IP، والعنوان مقروء مثل النموذج)؛ تأكيدها (10 محاولات فاشلة لكل IP)؛ رموز التحقق الثنائي (30 رمزاً خاطئاً لكل IP، والرمز الصحيح ما يُحسب)؛ تعطيله (5 رموز خاطئة لكل حساب)؛ وIPv6 يُحسب بالـ/64 | منجز | `core/auth/routes.ts`، `security-2026-12-23` «rate limits»، `core/golive-rules.test.ts` |
| حد المحاولات على الدعوات: 30 محاولة فاشلة لكل عنوان (وIPv6 يُحسب بالـ/64) و20 طلباً لكل رابط في 15 دقيقة، على فتح الرابط ورفع الصورة والتفعيل؛ ومساراتها العامة الثلاثة في القائمة البيضاء | منجز | `modules/hr/invitations.routes.ts` (`ipLimiter`، `tokenLimiter`)، `modules/hr/invitations.test.ts` («guessing…»، «…IPv6 address by its /64…»، «one token gets 20 calls…»)، `security-2026-12-23` «every API route needs a session»، DECISIONS §48 «Rate limits»، §49 |

## A07 — المصادقة (Authentication Failures)

| البند | الحالة | الدليل |
|---|---|---|
| قفل الحساب بعد محاولات فاشلة، ورسالة واضحة، وسجل الدخول والخروج | منجز | `core/auth/service.ts`، `core/auth/auth.test.ts`، `core/golive-rules.test.ts` |
| التحقق الثنائي (TOTP) مع قفل لكل جلسة ولكل مستخدم | منجز | `core/auth/totp.ts`، `core/auth/security.test.ts` |
| الكوكي `httpOnly` و`SameSite=Lax`، والجلسات تُلغى، ومهلة الخمول | منجز | `core/auth/session.ts`، `core/auth/auth.test.ts` |
| رابط إعادة كلمة المرور لمرة واحدة وساعة، والرد واحد سواء العنوان موجود أو لا | منجز | `core/auth/service.ts` (`requestPasswordReset`)، `core/auth/auth.test.ts` |
| سياسة كلمة المرور وتغييرها الإجباري عند أول دخول | منجز | `core/auth/service.ts` (`validatePasswordPolicy`)، `core/auth/auth.test.ts`، `core/auth/users.test.ts` |
| **التحقق الثنائي إلزامي للمدير والمالية**: الإعداد `auth.mfaRequiredRoles` يشمل اليوم مدير النظام والموارد البشرية والمالية؛ مديرو الأقسام والإدارة التنفيذية قرار المالك قبل الإنتاج | تنتظر الإنتاج | `packages/shared/src/settings.ts`، DECISIONS §2، §48 |
| الدخول الموحد (Microsoft) | تنتظر الإنتاج | DECISIONS §36 |

## A08 — سلامة البرمجيات والبيانات (Software or Data Integrity Failures)

| البند | الحالة | الدليل |
|---|---|---|
| فحص الأسرار على كامل تاريخ git (gitleaks، `--redact`) يفشّل CI عند أي تسريب؛ أول فحص لكامل التاريخ: لا سر | منجز | `.github/workflows/ci.yml` (`security`)، `.gitleaks.toml`، DECISIONS §48 |
| الدمج في `main` تقديم سريع فقط بعد `check` أخضر وموافقة المالك | منجز | `docs/WORKTREES.md`، CLAUDE.md «Worktrees and branches» |
| النشر بدون مفاتيح AWS في GitHub (OIDC)، وما فيه نشر للإنتاج من الـworkflow | منجز | `.github/workflows/ci.yml` (`deploy-staging`)، `infra/aws/github-deploy-role.yml` |
| رفع الملفات: الخادم يرفض أي نوع أو حجم غير مسموح — قائمة الأنواع والحد في `/presign`، ونوع الملف وحجمه موقّعان في رابط S3، ورابط الرفع المحلي يرفض غيرهما ولا يحفظ شيئاً | منجز | `packages/shared/src/schemas/misc.ts`، `core/files/storage.ts`، `core/files/routes.ts`، `security-2026-12-23` «uploads» |
| الـwebhooks الواردة: توقيع، حمولة خام، idempotency | لا ينطبق | ما فيه webhook وارد بعد (CLAUDE.md «Serverless rules»)؛ `CSRF_EXEMPT_PATHS` فارغة |

## A09 — السجلات والتنبيهات (Security Logging and Alerting Failures)

| البند | الحالة | الدليل |
|---|---|---|
| سجل التدقيق لكل كتابة، والاطلاع والتنزيل والإرسال للبيانات الحساسة | منجز | `core/audit/service.ts`، `core/files/files.test.ts`، `core/qa-2026-12-14.test.ts` |
| سجل الدخول (نجاح، فشل، قفل، تحقق ثنائي) | منجز | `core/auth/model.ts` (`LoginLog`) |
| كل رد يحمل `X-Request-Id`، والأخطاء غير المتوقعة تُسجَّل بتفاصيلها في السجل لا في الرد | منجز | `core/http/requestId.ts`، `core/http/errors.ts`، `core/http/apiHeaders.test.ts` |
| طلبات الكتابة المرفوضة من أصل آخر تُسجَّل بتحذير (المسار والأصل) | منجز | `core/http/csrf.ts` |
| **المراقبة والتنبيه**: تنبيهات CloudWatch على أخطاء 5xx والقفل المتكرر ورفض الأصل، ومستقبِل تقارير CSP (`report-to`) | تنتظر الإنتاج | DECISIONS §48 |
| **النسخ الاحتياطي واختبار الاسترجاع** (Atlas: الجدول والاحتفاظ وسياسة الامتثال، واسترجاع تجريبي موثّق) | تنتظر الإنتاج | `docs/DEPLOY.md` «Backups» |

## A10 — التعامل مع الحالات الاستثنائية (Mishandling of Exceptional Conditions)

| البند | الحالة | الدليل |
|---|---|---|
| رسائل الأخطاء ما تكشف stack trace ولا أسماء ملفات ولا نص الطلب، في وضع الإنتاج أيضاً | منجز | `core/http/errors.ts`، `security-2026-12-23` «error answers» |
| JSON مشوّه → 400، الجسم الكبير → 413، العنوان اللي ما ينفك ترميزه → 400 (كان 500) | منجز | `core/http/errors.ts`، `core/http/apiHeaders.test.ts`، `security-2026-12-23` |
| قائمة أطول من 5,000 عنصر في جسم JSON تُرفض قبل zod (413)، ورد التحقق يذكر أول 50 رسالة وعددها كله — يحدّ كلفة GHSA-mrhx-c7xc-m3w5 | منجز | `core/http/bodyLimits.ts`، `core/http/errors.ts`، `security-2026-12-23` «error answers» |
| حدود حجم الطلب (2 ميغابايت) وحجم الملف (25 ميغابايت، والفيديو بإعداد التسويق) | منجز | `apps/api/src/app.ts`، `packages/shared/src/schemas/misc.ts` |
| تسليم الأحداث بين الأقسام عبر outbox في نفس المعاملة، فخطوة فاشلة ما تضيّع التسليم | منجز | `core/outbox/`، CLAUDE.md «Architecture» |
