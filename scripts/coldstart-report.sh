#!/usr/bin/env bash
# Cold-start report of the API function after a deploy (docs/DEPLOY.md "Cold starts"). Read-only: it reads the
# function's CloudWatch log group for the last 24 hours and prints one row per new container since <deploy-start>
# (epoch milliseconds): Lambda's Init Duration and first-invocation Duration (REPORT line), and the probe's phases
# (handlers/coldStart.ts): bundle load, database connect, baseline marker read, first answer, and the database commands
# started before it. Earlier bursts of the last 24 hours are summarised one line each, for comparison.
#   scripts/coldstart-report.sh staging 1765270000000
# The deploy-staging job runs it after scripts/first-deploy.sh, so the smoke check's burst (e) is measured every time;
# under GitHub Actions each burst's summary is also written as a notice annotation (readable on the run page).
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/stage-env.sh" "${1:-staging}"
DEPLOY_START="${2:?deploy start: epoch milliseconds}"
SINCE=$(( DEPLOY_START - 24 * 3600 * 1000 ))
GROUP="/aws/lambda/${SERVICE}-${STAGE}-api"
OUT=$(mktemp)
trap 'rm -f "$OUT"' EXIT

# CloudWatch makes a new log stream searchable up to ~a minute after it is written (2026-12-09: two reads 10 s apart
# agreed on 7 of the burst's containers): read every 15 s, at least four times, until three reads agree.
prev=-1; same=0; tries=0
while [ "$tries" -lt 12 ]; do
  tries=$((tries + 1))
  if ! aws logs filter-log-events --log-group-name "$GROUP" --start-time "$SINCE" \
    --filter-pattern '?"cold start" ?"Init Duration"' --query 'events[].[logStreamName,timestamp,message]' \
    --output json >"$OUT" 2>/dev/null; then
    echo "cold-start report: cannot read ${GROUP} (no AWS credentials or no such log group)"; exit 0
  fi
  n=$(python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1])) or []))' "$OUT")
  if [ "$n" = "$prev" ]; then same=$((same + 1)); else same=0; fi
  [ "$same" -ge 2 ] && [ "$tries" -ge 4 ] && break
  prev=$n; sleep 15
done

python3 - "$OUT" "$DEPLOY_START" <<'PY'
import json, os, re, statistics, sys
from datetime import datetime, timezone
events = json.load(open(sys.argv[1])) or []
deploy_start = int(sys.argv[2])
gha = os.environ.get("GITHUB_ACTIONS") == "true"
rows = {}
for stream, ts, msg in events:
    r = rows.setdefault(stream, {"ts": ts})
    r["ts"] = min(r["ts"], ts)
    m = re.search(r"Init Duration: ([\d.]+) ms", msg)
    if m and "init" not in r:
        r["init"] = float(m.group(1))
        d = re.search(r"\tDuration: ([\d.]+) ms", msg)
        r["firstDuration"] = float(d.group(1)) if d else None
        continue
    if "cold start" in msg:
        try:
            r["probe"] = json.loads(msg[msg.index("{"):])["coldStart"]
        except Exception:
            pass
rows = [r for r in sorted(rows.values(), key=lambda r: r["ts"]) if "init" in r or "probe" in r]
if not rows:
    print("cold-start report: no cold start in the log group in the last 24 hours"); sys.exit(0)

def fmt(v):
    return "-" if v is None else (f"{v:.0f}" if isinstance(v, (int, float)) else str(v))

def med_max(values):
    values = [v for v in values if isinstance(v, (int, float))]
    return f"{statistics.median(values):.0f}/{max(values):.0f}" if values else "-"

# A burst = cold starts less than 120 s apart (the smoke check's (a) and (e), or a dashboard's first load).
bursts = []
for r in rows:
    if bursts and r["ts"] - bursts[-1][-1]["ts"] < 120_000:
        bursts[-1].append(r)
    else:
        bursts.append([r])

def summary(burst):
    probes = [r["probe"] for r in burst if r.get("probe")]
    when = datetime.fromtimestamp(burst[0]["ts"] / 1000, timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    text = (f"{len(burst)} new containers — median/max ms: Init Duration {med_max([r.get('init') for r in burst])}, "
            f"first Duration {med_max([r.get('firstDuration') for r in burst])}")
    if probes:
        p = probes[-1]
        text += (f", bundle {med_max([q.get('initMs') for q in probes])}, connect {med_max([q.get('connectMs') for q in probes])}, "
                 f"baseline read done at {med_max([q.get('baselineMs') for q in probes])}, answer {med_max([q.get('requestMs') for q in probes])}, "
                 f"commands before the answer {med_max([q.get('commandsTotal') for q in probes])}; "
                 f"models {p.get('models')}, schema indexes {p.get('schemaIndexes')}, autoIndex {p.get('autoIndex')}, "
                 f"autoCreate {p.get('autoCreate')}, mongo {json.dumps(p.get('mongo'))}")
    return when, text

current = [r for r in rows if r["ts"] >= deploy_start]
print(f"cold-start report: {len(current)} new containers since the deploy (times in ms)")
head = ["#", "Init Duration", "1st Duration", "initMs", "connectMs", "baselineMs", "requestMs", "status", "commands"]
print("  ".join(f"{h:>13}" for h in head))
for i, r in enumerate(current, 1):
    p = r.get("probe") or {}
    cmds = p.get("commands") or {}
    top = ",".join(f"{k}:{v}" for k, v in sorted(cmds.items(), key=lambda kv: -kv[1])[:3])
    vals = [i, r.get("init"), r.get("firstDuration"), p.get("initMs"), p.get("connectMs"), p.get("baselineMs"),
            p.get("requestMs"), p.get("statusCode"), f"{p.get('commandsTotal', '-')} ({top})" if p else "-"]
    print("  ".join(f"{fmt(v):>13}" for v in vals))
print("bursts in the last 24 hours (newest last):")
for b in bursts[-6:]:
    when, text = summary(b)
    label = "this deploy" if b[0]["ts"] >= deploy_start else "earlier"
    print(f"  {when} ({label}): {text}")
    if gha:
        print(f"::notice title=Cold starts {when} ({label})::{text}")
PY
exit 0
