#!/usr/bin/env bash
# Every department's demo data on a stage (docs/DEPLOY.md "Staging demo data"): calls the seedStagingDemo function
# until it answers `done` — Atlas M0 serves 100 operations a second, so the whole set takes several calls of up to
# 15 minutes — then prints the accounts with their passwords, in this terminal only.
#   AWS_PROFILE=<profile> scripts/seed-staging-demo.sh staging
# Needs only lambda:InvokeFunction on eayni-system-<stage>-seedStagingDemo (a short-lived `aws login` session is
# enough; no Serverless login, no access key). The passwords never touch the disk: each answer goes from the CLI
# through a pipe into memory, is never echoed or logged, and the table is printed once at the end.
set -euo pipefail
set +x
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/stage-env.sh" "${1:-staging}"
[ "${STAGE}" = "staging" ] || { echo "demo data is for staging only (the function refuses any other stage too)"; exit 1; }
FN="${SERVICE}-${STAGE}-seedStagingDemo"
MAX_CALLS="${MAX_CALLS:-8}"
answers=()
for call in $(seq 1 "${MAX_CALLS}"); do
  echo "call ${call}: ${FN} (up to 15 minutes)…" >&2
  # The answer goes to fd 3 → this variable; the CLI's own output to /dev/null. One attempt: never a second invocation
  # by a CLI retry (the function also refuses a call while another holds its lock).
  if ! answer=$( { AWS_MAX_ATTEMPTS=1 aws lambda invoke --function-name "${FN}" --region "${REGION}" \
      --cli-binary-format raw-in-base64-out --payload '{}' --cli-read-timeout 0 --cli-connect-timeout 30 \
      /dev/fd/3 >/dev/null; } 3>&1 ); then
    echo "the call failed (signed in? \`aws login\`; the function's log: CloudWatch /aws/lambda/${FN})" >&2
    break
  fi
  answers+=("${answer}")
  status=$(printf '%s' "${answer}" | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const r = JSON.parse(s);
      if (r.errorMessage) { console.error(`refused or failed: ${r.errorMessage}`); console.log("error"); return; }
      console.error(`ran: ${r.ran.join(", ") || "—"} · left: ${r.remaining.join(", ") || "—"} · ${Math.round(r.ms / 1000)} s · events ${JSON.stringify(r.events)}`);
      console.log(r.done ? "done" : "more");
    });')
  [ "${status}" = "more" ] || break
done
[ "${#answers[@]}" -gt 0 ] || exit 1
printf '%s\n' "${answers[@]}" | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const rs = s.split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => !r.errorMessage);
    const pw = new Map();
    for (const r of rs) for (const a of r.accounts) pw.set(a.email, a.password); // a later call that reset one wins
    const last = rs[rs.length - 1];
    if (!last || !last.done) {
      console.log(`\nNOT FINISHED — run the script again: it resumes where it stopped. Accounts set so far: ${pw.size}`);
      if (pw.size) console.log("Their passwords (keep them; a later call does not repeat them):");
      for (const [e, p] of pw) console.log(`  ${e}  ${p}`);
      process.exitCode = 1;
      return;
    }
    console.log(`\nDemo data loaded (batch ${last.batch}). ${last.roster.length} accounts — shown once, stored nowhere:\n`);
    let dept = null;
    for (const a of last.roster) {
      if (a.department !== dept) { dept = a.department; console.log(`■ ${dept}`); }
      console.log(`  ${a.email.padEnd(24)} ${(pw.get(a.email) ?? "(set by an earlier run — reset it from the users screen)").padEnd(20)} ${a.name}${a.roles.length ? ` — ${a.roles.join(", ")}` : ""}`);
    }
  });'
