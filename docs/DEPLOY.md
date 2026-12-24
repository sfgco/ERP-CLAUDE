# Deployment notes

The stack in `serverless.yml` (service `eayni-system`, Serverless Framework v4, org `saudjq12`) is deployed to **staging**
by the `deploy-staging` job of `.github/workflows/ci.yml` after the `check` job passes on a push to `main` (or to
`infra-deploy`, the branch that prepared the first deploy), or by hand with the same script. Never deploy to `prod`
from a workflow or a laptop. Hosting choices and the open items are in **DECISIONS §1** (status 2026-12-07).

## GitHub Actions

| Job | Runs when | Does |
|---|---|---|
| `static` | every push to `main` and the department/`infra-*` branches, every PR | `pnpm install --frozen-lockfile`, lint, typecheck, the web and shared tests, web build (~2 min) |
| `api-tests (1/4)` … `(4/4)` | same, in parallel with `static` | the API suite split by file with `vitest run --shard=<n>/4`, each shard with its own in-memory replica set (~5–9 min each) |
| `security` | same, in parallel with `static` | the secret scan of the **whole git history** of every branch with the pinned `gitleaks` release (checksum checked; `--redact`, so the log never shows a secret; allowances in `.gitleaks.toml` / `.gitleaksignore`), then `pnpm audit --prod --audit-level high` — fails on any leak and on any high or critical advisory except those listed with their reason in `pnpm-workspace.yaml` `auditConfig.ignoreGhsas` (DECISIONS §48) (~1 min) |
| `check` | after `static`, the four shards and `security`, also when one failed | green only when all of them are green — **the one required status**; branch protection and `deploy-staging` wait for it |
| `deploy-staging` | after `check`, on a **push** to `main` or `infra-deploy`, only when the variable `STAGING_DEPLOY` is `on` | signs in to AWS with GitHub's OIDC token → copies `STAGING_MONGODB_URI` to SSM when set → `scripts/first-deploy.sh staging` (generates missing secrets, `serverless deploy`, invokes the `baseline` function, web upload, smoke checks (a)–(c) and (e)) → the smoke lines and the cold-start report ("Cold starts" below) as notice annotations on the run page |

Until 2026-12-09 `check` was one job of ~30 minutes (the tests alone 28:29 on 8ea2e98); split as above it takes ~10.
The shards are cut by **measured duration**, not by vitest's hash-and-count split (which gave one shard 8.5–12 minutes
and another 4.3): `apps/api/src/test/durationSequencer.ts` reads `apps/api/test-durations.json` (seconds per test
file, plus ~4 s of setup per file that the reporter does not count; a new file weighs the median) and puts the
heaviest files first into the lightest shard. Each shard publishes
its per-file durations as a notice; when the shards drift apart, refresh the file from a green run with
`node scripts/test-durations.mjs --from-run <run id>` and commit it. When a shard nears its 25-minute timeout, add a
shard: the matrix list, the job name and the `--shard` total in `ci.yml` change together. The job log needs admin
rights to read; the annotations do not.

A newly published advisory turns `security` red on every branch, also one that changed nothing: fix it by updating the
package (an `overrides` entry in `pnpm-workspace.yaml` for a transitive one), or, when only a breaking major update
fixes it, record it in DECISIONS §48 and add its GHSA id to `auditConfig.ignoreGhsas`. Dependabot
(`.github/dependabot.yml`) opens weekly pull requests for the npm packages and the GitHub Actions; CI's `pull_request`
trigger checks them, and they reach `main` like any other change (DECISIONS §48).

**When the secret scan finds a real secret** (DECISIONS §48 «تسريب سر»): never copy the value anywhere (the log shows it
`REDACTED`); rotate it at its owner (a new value in SSM or the GitHub secret, the old one revoked); record only the file
path and the commit SHA in DECISIONS §48 under «يحتاج قرار: تدوير مفتاح»; tell the owner. Only once the rotation is
confirmed, add the finding's fingerprint (`commit:file:rule:line`, as the job prints it — no value) to `.gitleaksignore`
with a comment citing that DECISIONS line: the history keeps the old value (it is rewritten only with the owner's
word), so without that line the rotated secret keeps `security` red. A test fixture is allowed in `.gitleaks.toml`
instead, by rule, path and exact value.

Until `STAGING_DEPLOY` is `on` the deploy job is **skipped**, so CI stays green while the AWS side is being prepared.
Deploys never run in parallel (`concurrency: deploy-staging`). **No AWS access keys are stored in GitHub.**

Repository **variables** (Settings → Secrets and variables → Actions → Variables):

| Variable | Value |
|---|---|
| `STAGING_DEPLOY` | `on` to enable the deploy job; anything else (or absent) skips it |
| `AWS_DEPLOY_ROLE_ARN` | the `RoleArn` output of the stack created from `infra/aws/github-deploy-role.yml` (below) |
| `AWS_REGION` | deployment region, `eu-north-1` (also the default in `serverless.yml`, `ci.yml` and `scripts/stage-env.sh`) |

Repository **secrets** (Settings → Secrets and variables → Actions → Secrets):

| Secret | Value |
|---|---|
| `SERVERLESS_ACCESS_KEY` | Serverless Framework Dashboard access key for the owner's org `saudjq12` (app `eayni-backend`): app.serverless.com → Settings → Access Keys |
| `STAGING_MONGODB_URI` | Atlas connection string of the staging database in the **standard** form, not `mongodb+srv://` (DECISIONS §48 «فحص المكتبات», GHSA-qmhq-mh7j-xr7c — fixed since mongoose 9 / driver 7.9.1; the standard form stays until the owner decides): `mongodb://<user>:<password>@<host1>:27017,<host2>:27017,<host3>:27017/eayni_staging?replicaSet=<set>&tls=true&authSource=admin` (Atlas → Connect → Drivers gives the hosts and the replica set). The job writes it to SSM `/eayni/staging/mongodb-uri`. It can be removed after the first deploy; SSM keeps the value |

## AWS setup (once per account)

Staging runs in the owner's own AWS account (DECISIONS §1, status 2026-12-07). It was opened with the new AWS sign-up
experience on the **Free plan**, which places every project in **one Region — `eu-north-1` (Stockholm)** — and does
not offer other Regions (Bahrain, and the Saudi Arabia Region when it opens) until the account is upgraded to a Paid
plan with "advanced features" activated, which cannot be undone. The Free plan ends after six months or when its
credits run out; upgrade before then if staging must keep running.

1. **Create the deploy role.** In AWS CloudShell (region `eu-north-1`):

   ```bash
   curl -fsSLO https://raw.githubusercontent.com/sfgco/ERP-CLAUDE/infra-deploy/infra/aws/github-deploy-role.yml
   aws cloudformation deploy --template-file github-deploy-role.yml --stack-name eayni-github-deploy --capabilities CAPABILITY_NAMED_IAM \
     --parameter-overrides GitHubRepository=sfgco@<owner-id>/ERP-CLAUDE@<repo-id>
   aws cloudformation describe-stacks --stack-name eayni-github-deploy --query "Stacks[0].Outputs[?OutputKey=='RoleArn'].OutputValue" --output text
   ```

   **`GitHubRepository` must be given in the ID form.** GitHub's OIDC token for this repository names it with its
   owner and repository IDs, so its subject is `repo:<owner>@<owner-id>/<repo>@<repo-id>:ref:refs/heads/<branch>`, not
   `repo:sfgco/ERP-CLAUDE:ref:…`; a role that trusts the name form refuses the token ("Not authorized to perform
   sts:AssumeRoleWithWebIdentity"). Read both IDs from `https://api.github.com/repos/sfgco/ERP-CLAUDE` (`owner.id` and
   `id`) and pass `--parameter-overrides GitHubRepository=sfgco@<owner-id>/ERP-CLAUDE@<repo-id>` when creating the
   stack (`aws cloudformation deploy` keeps the stack's current value on a later update unless it is passed again); the
   template has no default and rejects the name form. The IDs are not written in this repository.

   Pass `--parameter-overrides CreateOidcProvider=false` when IAM → Identity providers already lists
   `token.actions.githubusercontent.com`. The role trusts only pushes to `main` and `infra-deploy` of this repository
   and may touch only resources named `eayni-system-*` (plus the framework's deployment bucket and the `/eayni/*`,
   `/serverless-framework/*` parameters). Done on 2026-12-07.
2. Copy the printed role ARN into the variable `AWS_DEPLOY_ROLE_ARN`, set `AWS_REGION = eu-north-1`, add the two
   secrets, set `STAGING_DEPLOY = on`, then push (or re-run the last `CI` run on `main`).

## Topology

```
browser ── https ──► CloudFront distribution (WebDistribution)
                        │  default behaviour  → private S3 bucket (web build, OAC)
                        │                        + CloudFront Function "spa-rewrite" (viewer-request)
                        └─ /api/*             → HTTP API (API Gateway) → Lambda (Express)
                                                 origin header x-origin-secret, origin request policy
                                                 forwards all viewer headers + CloudFront-Viewer-Address
```

Web and API share one origin, so the `SameSite=Lax` session cookie and relative `/api/v1` calls work.

## SPA routing (go-live follow-up 1)

Unknown web paths must serve `index.html` with **200**, but a CloudFront `CustomErrorResponses` rule applies
to the whole distribution, including `/api/*`: every API 403/404 would reach the browser as HTML with status
200 and the error code would be lost. So there are **no CustomErrorResponses**. Instead a CloudFront Function
(`WebSpaRewriteFunction`, runtime `cloudfront-js-2.0`) is attached to the **default behaviour only** as a
`viewer-request` handler: a path whose last segment has no file extension is rewritten to `/index.html`;
files (`/assets/app-1a2b.js`) and `/api/*` pass through unchanged. A test parses `serverless.yml` and runs the
function body (`apps/api/src/core/golive-followup.test.ts`, item 1).

Since 2026-12-23 the same function answers **404 with an empty body** for a dot-file or dot-folder anywhere in the path
(`/.env`, `/.git/config`, `/.aws/credentials`; `/.well-known/` at the root excepted, for the phone app's link files)
and for the admin pages of other servers (`/wp-admin`, `/wp-login.php`, `/server-status`, `/phpmyadmin`, `/cgi-bin`…),
instead of the app's page with 200; the app's own routes (`/admin/roles`) are unchanged
(`apps/api/src/core/http/security-2026-12-23.test.ts`; DECISIONS §48 «المسارات الحساسة»).

## Content security policy (DECISIONS §48 «CSP»)

The policy is `custom.csp` in `serverless.yml`, sent by the response headers policy on every response of the
distribution. **Enforced** (CloudFront's own `Content-Security-Policy` security header, condition `EnforceCsp`) on the
stages listed in `custom.cspEnforcedByStage` — `staging` only — and **Report-Only** (a
`Content-Security-Policy-Report-Only` custom header) on every other stage, prod included until it is decided with
production. `Override: false`: a response that sends its own policy keeps it (the API's certificate and template
pages send a stricter one). The one inline script the server writes (the Governance hub's print document, opened as a `blob:` URL that inherits the policy)
is allowed by its `sha256-…` source; `apps/api/src/core/http/security-2026-12-23.test.ts` fails when an inline script
in `apps/api/src` has no matching hash. Before a stage is added to `cspEnforcedByStage`, and after any change of the
policy, run `pnpm build && pnpm check:csp`: it loads every page of the web build under the enforced policy (a fixture
API, no database) plus the documents the app opens itself, and lists every violation (exit 1 when there is one).

The fixtures are empty lists and there is no report collector yet, so **after the first deploy that enforces the policy
on a stage** (and after a change of it): sign in on that stage with a sample account of each department, walk the main
pages with the browser's console open — each department's home and dashboard, a list and a record with its
attachments (preview, upload, download), a report opened as PDF, the Governance hub's print, the calendar, the
notifications, the phone width — and look for `Content Security Policy` / `Refused to` messages. If a page breaks,
take the stage out of `custom.cspEnforcedByStage` (Report-Only again) and redeploy, then fix the policy or the page and
run `pnpm check:csp` before enforcing it again.

## Only CloudFront may call the API (go-live follow-up 2)

The API Gateway URL is public. Reached directly, `X-Forwarded-For` is whatever the caller sends, so hop
counting (`TRUST_PROXY_HOPS`) cannot be trusted. Therefore:

1. **Origin secret.** CloudFront adds `x-origin-secret: <value>` to every `/api/*` request
   (`OriginCustomHeaders` on the `api` origin). The value comes from SSM `/eayni/<stage>/origin-secret`
   and is also given to the Lambda as `ORIGIN_SECRET`. The API (`core/http/origin.ts`) refuses any request
   without a matching header with **403 `forbidden_origin`**, using a constant-time compare. `GET /api/health`
   is exempt so uptime monitors can hit the gateway. `ORIGIN_SECRET` is **required in production**: the
   process refuses to start without it.
2. **Client IP.** Once the request is known to come from CloudFront, the client address is read from the
   `CloudFront-Viewer-Address` header (`ip:port`; IPv6 keeps its colons, the port is the last segment).
   The `/api/*` behaviour uses the **managed origin request policy `AllViewerExceptHostHeader`**
   (`b689b0a8-53d0-40ab-baf2-68738e2966ac`): it is the policy AWS built for API Gateway origins (the viewer
   `Host` must not be forwarded or API Gateway answers 403) and it forwards the CloudFront viewer headers,
   including `CloudFront-Viewer-Address`. `TRUST_PROXY_HOPS` is `0` in deployed stages; locally it stays `1`
   for the Vite proxy and no origin secret is set.
3. **Safe fallback.** If the viewer header does not arrive, the API marks the client IP as *unknown*: login
   logs and sessions carry no IP, the per-IP limits are skipped (never one shared bucket for everyone), the
   per-email login limit and the per-user lock still apply, and one warning
   (`CloudFront-Viewer-Address missing`) is logged per container. Smoke check (d) below detects this.

Login rate limits, the login log, sessions and audit rows all use this address.

### Origin secret: create and rotate

`scripts/ensure-secrets.sh <stage>` (run by `first-deploy.sh`) generates `origin-secret` and `app-secret` with
`openssl rand -base64 48` when they are missing, writes them straight to SSM as SecureString and never prints them; it
never overwrites an existing value. `origin-secret-previous` exists **only during a rotation** (SSM cannot hold an
empty value; `serverless.yml` treats a missing parameter as empty).

The API accepts `ORIGIN_SECRET` **and** `ORIGIN_SECRET_PREVIOUS`, so a rotation never produces 403s while
CloudFront propagates the new header:

1. `origin-secret-previous` ← current value; `origin-secret` ← new value.
2. `pnpm dlx serverless deploy --stage staging --region "$AWS_REGION"` (Lambda now accepts both; CloudFront starts sending the new one;
   propagation takes several minutes).
3. Wait until `aws cloudfront get-distribution --id <id>` shows `Status: Deployed`, then run the smoke check.
4. Delete `origin-secret-previous` and deploy again. Old value is now refused.

## Web upload: cache headers (follow-up 3)

`scripts/deploy-web.sh <stage>` builds and uploads: hashed assets with `Cache-Control: public,max-age=31536000,immutable`
(uploaded first, `--delete`), then `index.html` with `Cache-Control: no-cache` and a `/index.html` invalidation. Browsers
therefore always fetch a fresh `index.html` and never ask for a chunk that the sync deleted.

The installable app's service worker `sw.js` and manifest `manifest.webmanifest` keep fixed names, so they are left out
of the immutable sync and uploaded with `Cache-Control: no-cache` too (the manifest before `index.html`, the worker
last), and both are in the invalidation. An installed app checks `/sw.js` on every visit; a new build gives the worker a
new cache name, and the previous caches are deleted (DECISIONS §46).

**Retiring the worker**, if it is ever needed. Deleting `sw.js` from the bucket does **not** unregister an installed
worker: the browser's update check fails and it keeps the worker it has. Rolling back to a build from before the
worker does not unregister it either, and the old `deploy-web.sh` would leave the last `sw.js` in the bucket. Instead:

1. Remove `serviceWorkerPlugin()` from `apps/web/vite.config.ts` and the `registerServiceWorker()` call from
   `apps/web/src/main.tsx`.
2. Add `apps/web/public/sw.js` with a worker that clears its caches and unregisters itself:

   ```js
   self.addEventListener('install', () => self.skipWaiting());
   self.addEventListener('activate', (event) => {
     event.waitUntil(
       caches
         .keys()
         .then((keys) => Promise.all(keys.filter((k) => k.startsWith('eayni-shell-')).map((k) => caches.delete(k))))
         .then(() => self.registration.unregister()),
     );
   });
   ```

3. Deploy with `deploy-web.sh` (it uploads `sw.js` uncached and invalidates it). Each installed app picks it up on its
   next visit. Keep this `sw.js` in the bucket for months: a phone that has not opened the app meanwhile still has the
   old worker until it does.

## Smoke check after a staging deploy (follow-up 2)

```bash
scripts/smoke-staging.sh https://<distribution>.cloudfront.net https://<id>.execute-api.<region>.amazonaws.com you@eayni.local
```

Check (d) prints the session IP next to your public IP; an IPv6 session address with an IPv4 `checkip` answer is reported as **PASS (IPv6)**.

| Check | Expect | Proves |
|---|---|---|
| (a) `GET /api/health` via CloudFront | 200 | distribution → API Gateway → Lambda path works |
| (b) `GET /api/v1/auth/me` via CloudFront | 401 with **our** JSON `{ "error": { code, message } }` | the origin header arrives and Express answers (API Gateway's own `{"message":"Forbidden"}` would mean the origin header is missing or the policy forwards Host) |
| (c) `GET /api/v1/auth/me` on the execute-api URL | 403 `forbidden_origin` | the gateway cannot be used to bypass CloudFront |
| (d) login, then `GET /api/v1/auth/sessions` | the current session's `ip` equals your public IP | `CloudFront-Viewer-Address` is forwarded; otherwise the API is in the "ip unknown" fallback |
| (e) min(20, limit − 2) parallel `GET /api/v1/auth/me` via CloudFront, where limit = the account's Lambda concurrent executions (`aws lambda get-account-settings`) | every answer a 401 from Express within 10 s; prints the limit, the count and the slowest time | the dashboard's first burst after a deploy starts cold containers and none is cut at 29 s or slow ("Baseline on cold start"); the burst stays under the account limit so throttling is not mistaken for a cold-start failure |

Check (a) prints its own time: right after a deploy it is the first request the new code receives, i.e. a cold start.

### Lambda concurrency (staging, updated 2026-12-09)

The owner's account started with the new-account Lambda quota of 10 concurrent executions; above it Lambda throttles
and API Gateway answers **503 at once** (`{"message":"Service Unavailable"}`, CloudWatch `Throttles`). AWS approved the
increase on **2026-12-09**: the account limit is now **1000** in `eu-north-1`, so check (e) sends min(20, 1000 − 2) =
**20** requests.

The API function has a **reserved concurrency of 50** (`serverless.yml`), a free-tier guard rather than a speed
setting: at most 50 API containers run at once, each holding at most `maxPoolSize` 5 connections plus one monitoring
connection per replica-set member (3) — 50 × 8 = 400, under Atlas M0's **500** connections with room for the outbox,
jobs and baseline functions — and a runaway loop cannot spend the free credits 1000 containers at a time. Reserved
concurrency costs nothing (it is not provisioned concurrency) and leaves 950 for the other functions. Above 50 Lambda
throttles; the web client retries an idempotent `GET` refused with 429 or 503 up to 3 times with a jittered 200–800 ms
backoff (`apps/web/src/lib/api.ts`); writes are never retried.

Use an account without an authenticator for (d) (the script logs out at the end).

## SSM parameters to create before the first deploy

All under `/eayni/<stage>/` **in the deployment region**. `first-deploy.sh` generates `app-secret` and
`origin-secret` when missing (`ensure-secrets.sh`), requires `mongodb-uri` (from the secret `STAGING_MONGODB_URI` in
the GitHub job) and writes `app-url`.

| Parameter | Type | Value |
|---|---|---|
| `mongodb-uri` | SecureString | Atlas connection string in the standard form `mongodb://<user>:<password>@<host1>:27017,<host2>:27017,<host3>:27017/<db>?replicaSet=<set>&tls=true&authSource=admin` — not `mongodb+srv://` until the driver is upgraded (DECISIONS §48; a deployed API logs a warning at cold start when it is SRV) — database user with readWrite on the app database only |
| `app-secret` | SecureString | generated by `ensure-secrets.sh` (≥ 32 random chars), never overwritten; rotation uses `APP_SECRET_PREVIOUS` |
| `origin-secret` | SecureString | generated by `ensure-secrets.sh`; CloudFront → API header |
| `origin-secret-previous` | SecureString | absent unless rotating |
| `app-url` | String | the stack output `WebUrl`: `https://<web-domain>` when a custom domain is set, else `https://<distribution domain>`; placeholder on the very first deploy (see below) |
| `web-domain` | String | *optional* — custom host name for the web + API distribution, e.g. `system.eayni.info` |
| `web-certificate-arn` | String | *optional, required with `web-domain`* — ACM certificate **in us-east-1** covering the host name |
| `hosted-zone-id` | String | *optional* — Route 53 hosted zone id; when set the stack writes the A/AAAA alias records for `web-domain` |

### Custom domain (DECISIONS §1 item 3)

Without `web-domain` the app is served from `https://<id>.cloudfront.net` (staging starts there). To serve it from a
host under `eayni.info` (the `eayni.info` hosted zone and a `*.eayni.info` certificate in us-east-1 are in another AWS
account; the staging account first needs DNS for the host and its own certificate — not possible on a Free-plan
project, whose resources stay in `eu-north-1`):

```bash
P=/eayni/staging
aws ssm put-parameter --name $P/web-domain --type String --value <host>.eayni.info
aws ssm put-parameter --name $P/web-certificate-arn --type String --value <arn of the *.eayni.info certificate, us-east-1>
aws ssm put-parameter --name $P/hosted-zone-id --type String --value <eayni.info hosted zone id>
aws ssm put-parameter --name $P/app-url --type String --value https://<host>.eayni.info --overwrite
```

Then deploy. The distribution gets the alias and certificate, Route 53 gets the alias records, and the API's cookie
and CORS origin follow `app-url`. Remove the three parameters (and reset `app-url`) to go back to the CloudFront domain.

## First deploy order (staging readiness item 2)

`APP_URL` is read from SSM **at deploy time**, but the CloudFront domain exists only after the first deploy.
`scripts/first-deploy.sh <stage> [email]` resolves that; it is safe to re-run, and the GitHub job runs it on every
staging deploy (by hand: set `AWS_REGION` to the deployment region first):

1. generates the missing secrets (`ensure-secrets.sh`), verifies the SSM parameters above, writes
   `https://placeholder.invalid` to `app-url` when it is missing;
2. `pnpm dlx serverless deploy --stage <stage> --region <region>`;
3. reads `WebUrl` and `HttpApiUrl` from the stack outputs;
4. writes `WebUrl` to `app-url` and **redeploys** (CORS, cookie origin, files-bucket CORS now point at it);
5. invokes the `baseline` function (below) and stops on its failure;
6. `scripts/deploy-web.sh <stage>` then `scripts/smoke-staging.sh …`.

### Baseline on cold start

The baseline is the configuration every database needs: roles, workflow definitions, the official departments of
`DEPARTMENT_CODES`, the materials and impact indicators, the Marketing metrics and the Sales tags
(`apps/api/src/bootstrap.ts`, `ensureBaseline`). Until 2026-12-08 every new Lambda container ran all of it before
serving: ~25 s on Atlas M0 when ~20 cold containers did it at once, so the dashboard's first burst after a deploy or
an idle period answered **503** at API Gateway's 29 s limit. Now (`apps/api/src/core/baseline`):

- the collection `baseline_state` keeps a **marker** — the SHA-256 of the baseline definitions last applied in full —
  and a **lock** (holder + lease of 30 s, renewed while the apply runs);
- a cold API container reads the marker with **one findOne**. **Equal** → nothing else, and the container never looks
  again. **Different** (a new deploy changed the definitions), or **missing on a database that already has roles** (a
  database from before the marker) → exactly one container takes the lock and applies; every other container serves
  at once with the baseline already in the database and looks again after one lease. **Missing on an empty database**
  → applied before the first request is served; parallel containers wait for the lock holder;
- `scripts/first-deploy.sh` invokes the function `eayni-system-<stage>-baseline` (120 s timeout) right after the last
  `serverless deploy`. It applies under the same lock, or waits for an API container that holds it, so the marker is
  current before the smoke checks and before any user arrives;
- local dev (`pnpm dev`), `pnpm seed`, the tests and the `bootstrap` / `seedStagingDemo` functions (the latter on its first call) still call
  `ensureBaseline()` directly; it applies everything and then writes the marker;
- a department added to `DEPARTMENT_CODES` after the first bootstrap (legal, governance, …) changes the hash, so the
  next deploy creates it (its name from `DEPARTMENT_NAMES_AR`; an existing department is never renamed). When an
  `ensure*` function changes what it writes for the same data, bump `BASELINE_LOGIC_VERSION` in `bootstrap.ts`.

By hand: `aws lambda invoke --function-name eayni-system-staging-baseline --cli-binary-format raw-in-base64-out
--cli-read-timeout 150 --payload '{}' out.json && cat out.json` → `{"outcome":"current|applied","hash":…,"ms":…,
"indexes":{"models":…,"indexes":…,"ms":…,"failed":[…]}}` (collections and indexes — "Cold starts" below).

Then create the first admin (item 1):

```bash
pnpm dlx serverless invoke -f bootstrap --stage staging --region "$AWS_REGION" --data '{"adminEmail":"you@eayni.local"}'
```

It creates the ten official departments (DECISIONS §3; idempotent, no sample branches, sites, positions or
people), and one `system_admin` with a random temporary password **printed once in the invoke output**:
first login forces a password change and the authenticator enrolment (DECISIONS §2). It refuses when an active
system admin already exists, and writes an audit row.

### Cold starts

Every new API container writes one `cold start` line when it has answered its first request
(`apps/api/src/handlers/coldStart.ts`): `initMs` (process start → bundle loaded), `connectMs`, `baselineMs` (marker
read done), `requestMs` (answered), the database commands it started before answering, by name, and the Atlas
primary's region tag and round trip. After every staging deploy `scripts/coldstart-report.sh` pairs those lines with
Lambda's `REPORT` line (`Init Duration`) per log stream and prints the containers of this deploy plus one summary line
per burst of the last 24 hours; the `deploy-staging` job writes the summaries and the smoke lines as notice
annotations on the run page. By hand: `AWS_REGION=eu-north-1 scripts/coldstart-report.sh staging <epoch-ms>`.

**What it measured on 2026-12-09** (staging, 20-request burst of check (e) right after a deploy, median/max):

| | Before (run 48265573355) | After (run 48268519079) |
|---|---|---|
| Lambda `Init Duration` (bundle load) | 2.08 / 2.12 s | 2.12 / 2.15 s |
| connect (TLS + auth to Atlas M0) | 0.74 / 0.76 s | 0.38 / 0.39 s |
| baseline marker read done at | **16.0 / 16.4 s** | **0.40 / 0.42 s** |
| first invocation `Duration` | 16.2 / 16.4 s | 0.42 / 0.51 s |
| commands sent before the first answer | 210 (207 `create`, 1 `find`) | 1 (`find`) |
| Atlas primary | `EU_NORTH_1`, AWS — same Region as the Lambdas | same |
| check (a) first request after the deploy | 9.3 s | 3.1 s |
| check (e) slowest of 20 answers | **19.2 s** (19.5 s on main b5ac179) — FAIL | **3.1 s** — PASS |

What is left of a cold start is Lambda's ~2.1 s `Init Duration` (loading the 13 MB bundle at 1024 MB) plus ~0.4 s
to connect; the ~0.5 s between that and what the browser sees is CloudFront and API Gateway. The `baseline` function
now spends ~34 s per deploy creating the collections and indexes (208 models, 716 indexes), before the smoke checks.

One cold container alone read the marker at 2.6 s. **Cause:** Mongoose's `autoCreate` and `autoIndex` — on connect,
every process sends `createCollection` for each of the 207 models and then `createIndex` for each of the 716 schema
indexes. The marker `findOne` waits behind the 207 `create` commands queued first in the container's 5-connection
pool, and ~20 containers doing it at once (~4,000 `create` and ~14,000 `createIndex`) saturate the shared M0. The
Region, the connect time and the bundle were not the cause.

**Fix:** deployed stages set `MONGO_INDEXES=deploy` (`serverless.yml`), so every function connects with `autoIndex` and
`autoCreate` off (`mongooseConnectOptions` in `apps/api/src/db.ts`). The `baseline` function, which `first-deploy.sh`
invokes after the last `serverless deploy` and before the smoke checks, runs `ensureCollectionsAndIndexes()` first:
each model's collection, then its indexes, idempotent, never dropping anything; it imports the app so it sees every
model the API registers. The `bootstrap` function does the same on a fresh database. An index MongoDB refuses is
reported in the baseline output (`indexes.failed`), not thrown — autoIndex only emitted it. Local dev and the tests
keep Mongoose's default (`MONGO_INDEXES=connect`). A model or index added in a deploy exists from the moment the
`baseline` function has run, a few seconds after `serverless deploy`.

Formerly refused index (2026-12-09 → fixed 2026-12-13, DECISIONS §38.3): `PayrollRun` `period_unique_live` used `$ne` in
its `partialFilterExpression`, which partial indexes do not support, so "one live payroll run per period" was never
enforced by the database. It now filters on `state: { $in: [...live states] }` and the baseline builds it;
`indexes.failed` is expected to be empty. If it lists `PayrollRun` with `E11000 duplicate key`, the database already holds
two live runs of one period (staging: demo data only): the deploy goes on, nothing is changed, and the index is built by
the next baseline run once one of them is cancelled (DECISIONS §38.3).

### MongoDB Atlas location and network access

The staging database is the free Atlas cluster `eayni-staging` (M0) in project `eayni-staging`, on AWS `eu-north-1`
beside the Lambdas (DECISIONS §1, status 2026-12-07). Staging holds demo data only (`seedStagingDemo`), never the
cooperative's real records. The database user `eayni-app` is the application's own user; its connection string reaches
SSM through the GitHub secret `STAGING_MONGODB_URI`. Production moves to a dedicated tier (backups need M10 or above —
"Backups" below) in the data-residency Region decided before go-live.

The Lambdas run outside a VPC, so their source addresses are not fixed. **Staging** uses an Atlas IP access list
of `0.0.0.0/0` with a dedicated database user (long random password, `readWrite` on the application database
only, no admin roles) and TLS, which Atlas enforces. **Production** decides between AWS PrivateLink and VPC
peering (Lambdas inside a VPC with NAT) before go-live — DECISIONS §1.

## Staging demo data (item 3, staging only)

```bash
aws login --profile <profile>                      # the owner's short-lived session; no access key is created
AWS_PROFILE=<profile> scripts/seed-staging-demo.sh staging   # every department's demo data; accounts printed once
AWS_PROFILE=<profile> AWS_MAX_ATTEMPTS=1 aws lambda invoke --function-name eayni-system-staging-purgeDemo \
  --region eu-north-1 --cli-binary-format raw-in-base64-out --payload '{}' --cli-read-timeout 0 /dev/stdout   # remove it
```

**What it loads:** every department's sample people and records — the steps of `SAMPLE_STEPS`
(`apps/api/src/seedSample.ts`), **the same list `pnpm seed` runs**: HR (people, attendance, requests, payroll,
performance, training, recruitment, end of service), the portal (tasks, tickets, news, reports), Sales and the CRM,
Marketing, Sustainability, Customer Service, Operations, Finance phases 1 and 2, Procurement, IT, Legal Affairs,
Governance and Business Development. Until 2026-12-14 the staging demo had its own list, written on 2026-11-08, and
stopped at Sales; `seed.ts` now runs no department seed of its own, so a new department added to the list reaches both
(a test fails otherwise). Not loaded on staging: the local seed's `admin@eayni.local` with its default password —
staging's admin is the one `bootstrap` created.

**Several calls.** The whole set is ~63,000 database operations (measured 2026-12-14: attendance ~18,600, Procurement
~9,500, Finance ~5,600, IT ~4,500…) and Atlas M0 serves **100 operations a second**, throttling above that — more than
one call of Lambda's longest timeout (900 s, set for both functions). So `seedStagingDemo` runs over several calls:
each call runs the next steps, starting one only while 600 s of its time are left (`DEMO_STEP_RESERVE_MS`: the longest
step, attendance, takes 3–7 minutes on M0 at ~21 ms a round trip), delivers the domain events they published (so the notifications and hand-off rows their
subscribers write are tagged too), tags what appeared since the first call, and answers `done: false` until every step
has run. `scripts/seed-staging-demo.sh` calls it until `done` (expect 3–4 calls, 25–45 minutes; run it before the testers start) and prints the accounts
grouped by department with their roles. Progress lives in `demo_seed_state`; a lock keeps two calls from running at
once; the CLI makes one attempt per call (`AWS_MAX_ATTEMPTS=1`) so a retry never starts a second invocation. If a call
fails, run the script again: it resumes at the next step (a step cut short by the timeout is left as it is; the
purge still removes it).

**Passwords.** `seedStagingDemo` is **refused unless `STAGE=staging`** (so never prod/production, never an unnamed
production process). Every demo account gets its own random password, returned only by the call that set it — not
stored, not logged. The script keeps each answer in memory (the CLI writes it to a pipe, `/dev/fd/3`, never to a file)
and prints the table once at the end; it never writes a file. Only `lambda:InvokeFunction` on the two functions is
needed: a short-lived `aws login` session is enough, no Serverless login and no access key. A second load is refused
until `purgeDemo` has run; a database that already holds employees is refused (the HR sample would be skipped).

**Purge.** Every created document is tagged in `demo_records`; `purgeDemo` deletes exactly that set, deletes the stored
file of every tagged attachment (the sample PDFs and the generated certificates and quotes), and puts back the
previous value of each field the seed set on a document that existed before it (the managers of Legal, Governance and
Business Development, while they still hold the seeded value). Departments, roles, settings, counters, real users and
the audit and login logs stay. A test runs the whole seed over three calls and checks that after the purge every
document is as it was before (`apps/api/src/ops/stage.test.ts`). **What testers create on staging is theirs and
stays** (their tickets, requests, sessions…), pointing at demo people and records that are gone; to start again
from nothing, the staging database itself is emptied — the owner's decision.

## Web assets after a deploy (item 4)

`deploy-web.sh` never deletes: a tab still running the previous build can lazy-load its old chunks. The web app
also listens for Vite's `vite:preloadError` and reloads once (guarded per path in `sessionStorage`) so a stale tab
recovers after a deploy. With every build `deploy-web.sh` also uploads `_deploy/files.txt`, the complete file list of
that build (`scripts/web-file-list.sh apps/web/dist`), because index.html alone never names the logo, local fonts or
lazy chunks that JS/CSS reference. Old assets are removed later:

```bash
scripts/prune-web-assets.sh staging 14   # assets not in the live build's file list and older than 14 days
```

Prune stops and deletes nothing when `_deploy/files.txt` is missing (a bucket last filled by an older
`deploy-web.sh`): run `deploy-web.sh` once first.

## Other SSM parameters

| Parameter | Used by |
|---|---|
| `/eayni/<stage>/mongodb-uri` | API — MongoDB Atlas connection string |
| `/eayni/<stage>/app-secret` | API — root secret for field encryption and signing (rotate with `APP_SECRET_PREVIOUS`) |
| `/eayni/<stage>/app-url` | API — CORS origin and cookie domain; files bucket CORS |
| `/eayni/<stage>/origin-secret` | CloudFront origin header + API check (above) |
| `/eayni/<stage>/origin-secret-previous` | accepted during a rotation; absent otherwise |
| `/eayni/<stage>/csrf-allowed-origins` | optional — origins besides `app-url` that may send writes (comma-separated), e.g. the `*.cloudfront.net` name next to a custom domain (DECISIONS §48 «CSRF»); absent: `app-url` only |

## Deploy steps (staging, by hand)

The GitHub job runs `scripts/first-deploy.sh staging`, which does these steps. All scripts source `scripts/stage-env.sh` (service name, stack name, bucket,
region from `AWS_REGION`), so they follow a rename of `service:` in `serverless.yml` from one place.

```bash
export AWS_REGION=eu-north-1              # the deployment region (vars.AWS_REGION in GitHub)
pnpm dlx serverless deploy --stage staging --region "$AWS_REGION"
scripts/deploy-web.sh staging          # build, upload with the right cache headers, invalidate index.html
scripts/smoke-staging.sh https://<web url> https://<id>.execute-api.<region>.amazonaws.com you@eayni.local
```

Serverless v4 needs the `saudjq12` org on the account you are logged in with (`pnpm dlx serverless login`) or
`SERVERLESS_ACCESS_KEY` in the environment; otherwise it stops with "You are not a member of the Org".

### Lambda bundle

`build.esbuild` bundles each handler with esbuild as **ESM emitted as `.mjs`** (`outExtension`). `apps/api` is
`"type": "module"`, but the `package.json` the bundler ships next to the handler is generated from the root one, which
is not, so a `.js` bundle would be loaded as CommonJS and fail on its first `import`. Handler paths in
`serverless.yml` keep the `.handler` form; Lambda resolves the extension. Check a build locally with
`pnpm dlx serverless package --stage staging` and `unzip -Z1 .serverless/<function>.zip`.

Scheduled jobs: every 5 minutes (`cadence: frequent`) and daily at 06:00 Asia/Riyadh (`cadence: daily`),
see DECISIONS §19.

## Backups (SAL §16 «النسخ الاحتياطية», Sales S5) — configure before production data
Nothing here is code; it is the checklist for the Atlas project and the AWS account (DECISIONS §1 «Pending before staging»). Checked against the MongoDB Atlas documentation on 2026-11-14: [Dedicated Cluster Backups](https://www.mongodb.com/docs/atlas/backup/cloud-backup/dedicated-cluster-backup/), [Backup scheduling and retention](https://www.mongodb.com/docs/atlas/backup/cloud-backup/scheduling/), [Backup Compliance Policy](https://mongodb.com/docs/atlas/backup/cloud-backup/backup-compliance-policy).

**Database (MongoDB Atlas)**
1. Use a dedicated cluster tier (M10 or above); cloud backup snapshots are a dedicated-cluster feature. Shared and free tiers are for development only.
2. Turn on **Cloud Backup** and **Continuous Cloud Backup** for production. Continuous backup replays the oplog, so the cluster can be restored to any minute inside the window; on Atlas Core clusters it adds to the monthly cost, so staging can keep snapshots only.
3. Proposed policy (owner to confirm the numbers): snapshots every 6 hours kept 2 days, daily kept 14 days, weekly kept 8 weeks, monthly kept 12 months; point-in-time window 7 days.
4. Snapshots are stored in the cluster's own cloud region. Pick the region with the data-residency decision (open item: hosting region); do not add copies to another region without that decision.
5. Consider a **Backup Compliance Policy** for production, so that nobody (an admin included) can delete snapshots or shorten retention.
6. Restores need the Atlas role Project Backup Manager, Project Backup Recovery Operator or Project Owner. Give it to two named people, not to the application user.
7. **Restore drill every quarter:** restore the latest snapshot into a new temporary cluster, point a staging stack at it, sign in, open a customer file, an invoice and the Sales dashboard, then delete the temporary cluster. Record the date and the time it took.

**Files (S3)**
1. Turn on **bucket versioning** on the files bucket, so an overwritten or deleted attachment can be recovered (signed contracts, invoices, procedures in the Sales library).
2. Add a lifecycle rule that expires *noncurrent* versions after 90 days (owner to confirm); current files are never expired by the rule.
3. Block public access; the app serves files only through presigned URLs (CLAUDE.md "Serverless rules").

**Configuration**
- The SSM parameters and secrets listed above are the configuration of record. Export their names (not their values) into the runbook after each change. The deploy pipeline and `serverless.yml` in git rebuild everything else.

**What the application already guarantees**
- History is append-only: communication logs, stage logs, price entries, target versions, discussion entries and audit. A restore to an earlier point never leaves a record without its history.
- Business records use soft delete (`deletedAt`), so a mistaken delete is undone in the app without a restore.
