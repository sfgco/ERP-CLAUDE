#!/usr/bin/env bash
# Staging smoke check after a deploy (docs/DEPLOY.md "Smoke check"). Nothing here changes data except one login.
#   scripts/smoke-staging.sh https://dxxxx.cloudfront.net https://abc123.execute-api.me-south-1.amazonaws.com [email]
# (a) /api/health through CloudFront → 200
# (b) /api/v1/auth/me through CloudFront → 401 with OUR JSON error body (not API Gateway's {"message":"Forbidden"})
# (c) the same call on the execute-api URL directly → 403 forbidden_origin
# (d) after a login, the session carries your public IP → CloudFront-Viewer-Address arrives
# (e) min(20, Lambda concurrency limit - 2) parallel requests (the dashboard's first load) → all 401 within 10 s
set -uo pipefail
CDN="${1:?distribution url}"; GW="${2:?execute-api url}"; EMAIL="${3:-}"
fail=0
check() { if [ "$1" = "$2" ]; then echo "PASS $3"; else echo "FAIL $3 (got: $1, want: $2)"; fail=1; fi; }

# Right after a deploy (a) is the first request the new code receives: its time is the cold start.
out=$(curl -s -o /dev/null --max-time 35 -w '%{http_code} %{time_total}' "${CDN}/api/health")
check "${out% *}" 200 "(a) GET ${CDN}/api/health — first request, ${out#* }s"

body=$(curl -s -w '\n%{http_code}' "${CDN}/api/v1/auth/me")
code=${body##*$'\n'}; json=${body%$'\n'*}
check "$code" 401 "(b) GET /api/v1/auth/me via CloudFront is 401"
echo "$json" | grep -q '"error"' && echo "PASS (b) body is our JSON error: $json" || { echo "FAIL (b) body is not ours: $json"; fail=1; }

body=$(curl -s -w '\n%{http_code}' "${GW}/api/v1/auth/me")
code=${body##*$'\n'}; json=${body%$'\n'*}
check "$code" 403 "(c) GET /api/v1/auth/me on execute-api directly is 403"
echo "$json" | grep -q 'forbidden_origin' && echo "PASS (c) code forbidden_origin" || { echo "FAIL (c) body: $json"; fail=1; }

# (e) the dashboard's first burst. Lambda runs at most the account's concurrent-executions limit at once (a new account
# starts at 10; above it API Gateway answers 503 at once), so the burst is min(20, limit - 2), leaving room for the
# scheduled functions. Strict: every answer must be Express's 401 within 10 s — no 503, no slow cold start.
LIMIT=$(aws lambda get-account-settings --query AccountLimit.ConcurrentExecutions --output text 2>/dev/null || true)
if [[ "$LIMIT" =~ ^[0-9]+$ ]]; then N=$(( LIMIT - 2 < 20 ? LIMIT - 2 : 20 )); else LIMIT="unknown (no AWS credentials?)"; N=20; fi
[ "$N" -ge 1 ] || N=1
burst=$(mktemp)
for _ in $(seq 1 "$N"); do
  curl -s -o /dev/null --max-time 35 -w '%{http_code} %{time_total}\n' "${CDN}/api/v1/auth/me" >>"$burst" &
done
wait
codes=$(cut -d' ' -f1 "$burst" | sort | uniq -c | awk '{printf "%s×%s ", $1, $2}')
slowest=$(sort -k2 -n "$burst" | tail -1 | cut -d' ' -f2)
bad=$(awk '$1 != 401 || $2 > 10' "$burst" | wc -l | tr -d ' ')
if [ "$bad" = 0 ] && [ "$(wc -l <"$burst" | tr -d ' ')" = "$N" ]; then
  echo "PASS (e) Lambda concurrency limit ${LIMIT} → ${N} parallel requests: ${codes}— slowest ${slowest}s"
else
  echo "FAIL (e) Lambda concurrency limit ${LIMIT} → ${N} parallel requests: ${codes}— slowest ${slowest}s (any non-401 or > 10 s fails)"; fail=1
fi
rm -f "$burst"

if [ -n "$EMAIL" ]; then
  read -r -s -p "password for ${EMAIL}: " PASS; echo
  jar=$(mktemp)
  code=$(curl -s -o /dev/null -w '%{http_code}' -c "$jar" -H 'Content-Type: application/json' \
    -d "{\"email\":\"${EMAIL}\",\"password\":\"${PASS}\"}" "${CDN}/api/v1/auth/login")
  check "$code" 200 "(d) login (use an account without an authenticator)"
  mine=$(curl -s https://checkip.amazonaws.com | tr -d '[:space:]')
  sess=$(curl -s -b "$jar" "${CDN}/api/v1/auth/sessions")
  # the current session's ip, as the API recorded it
  sip=$(echo "$sess" | python3 -c 'import sys,json
try:
  d=json.load(sys.stdin); cur=[s for s in d.get("items",[]) if s.get("current")] or d.get("items",[])
  print(cur[0].get("ip","") if cur else "")
except Exception: print("")')
  echo "     session ip = '${sip}'  checkip = '${mine}'"
  if [ "$sip" = "$mine" ]; then
    echo "PASS (d) session ip matches your public IP (CloudFront-Viewer-Address arrives)"
  elif [[ "$sip" == *:* && "$mine" != *:* ]]; then
    echo "PASS (IPv6) (d) the session carries an IPv6 address while checkip answered IPv4 — the viewer header arrives"
  elif [ -z "$sip" ]; then
    echo "FAIL (d) the session has no ip: the API is in the 'ip unknown' fallback → check the origin request policy"; fail=1
  else
    echo "FAIL (d) session ip ${sip} ≠ your ip ${mine}: X-Forwarded-For or a proxy is being used instead of the viewer header"; fail=1
  fi
  # A write with the session cookie must name the web app's origin (DECISIONS §48 «CSRF»).
  curl -s -o /dev/null -b "$jar" -H "Origin: ${CDN}" -X POST "${CDN}/api/v1/auth/logout"; rm -f "$jar"
else
  echo "SKIP (d) pass an email as the third argument to verify the viewer IP"
fi
exit $fail
