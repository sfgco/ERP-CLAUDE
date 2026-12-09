#!/usr/bin/env bash
# Cold-start report of the API function after a deploy (docs/DEPLOY.md "Cold starts"). Read-only: it reads the
# function's CloudWatch log group since <since> (epoch milliseconds) and prints one row per new container:
# Lambda's Init Duration and first-invocation Duration (REPORT line), and the probe's phases (handlers/coldStart.ts):
# bundle load, database connect, baseline marker read, first answer, and the database commands started before it.
#   scripts/coldstart-report.sh staging 1765270000000
# The deploy-staging job runs it after scripts/first-deploy.sh, so the smoke check's burst (e) is measured every time.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/stage-env.sh" "${1:-staging}"
SINCE="${2:?since: epoch milliseconds}"
GROUP="/aws/lambda/${SERVICE}-${STAGE}-api"
OUT=$(mktemp)
trap 'rm -f "$OUT"' EXIT

# CloudWatch makes log events searchable a few seconds after they are written: read until two reads agree.
prev=-1
for _ in 1 2 3 4 5 6 7 8; do
  if ! aws logs filter-log-events --log-group-name "$GROUP" --start-time "$SINCE" \
    --filter-pattern '?"cold start" ?"Init Duration"' --query 'events[].[logStreamName,timestamp,message]' \
    --output json >"$OUT" 2>/dev/null; then
    echo "cold-start report: cannot read ${GROUP} (no AWS credentials or no such log group)"; exit 0
  fi
  n=$(python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1])) or []))' "$OUT")
  [ "$n" = "$prev" ] && [ "$n" != 0 ] && break
  prev=$n; sleep 10
done

python3 - "$OUT" <<'PY'
import json, re, statistics, sys
events = json.load(open(sys.argv[1])) or []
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
    print("cold-start report: no cold start in the log group since the deploy"); sys.exit(0)

def fmt(v):
    return "-" if v is None else (f"{v:.0f}" if isinstance(v, (int, float)) else str(v))

print(f"cold-start report: {len(rows)} new containers since the deploy (times in ms)")
head = ["#", "Init Duration", "1st Duration", "initMs", "connectMs", "baselineMs", "requestMs", "status", "commands"]
print("  ".join(f"{h:>13}" for h in head))
for i, r in enumerate(rows, 1):
    p = r.get("probe") or {}
    cmds = p.get("commands") or {}
    top = ",".join(f"{k}:{v}" for k, v in sorted(cmds.items(), key=lambda kv: -kv[1])[:3])
    vals = [i, r.get("init"), r.get("firstDuration"), p.get("initMs"), p.get("connectMs"), p.get("baselineMs"),
            p.get("requestMs"), p.get("statusCode"), f"{p.get('commandsTotal', '-')} ({top})" if p else "-"]
    print("  ".join(f"{fmt(v):>13}" for v in vals))

def stat(name, values):
    values = [v for v in values if isinstance(v, (int, float))]
    if values:
        print(f"  {name:<22} median {statistics.median(values):>8.0f}   max {max(values):>8.0f}   (n={len(values)})")
print("summary:")
stat("Init Duration", [r.get("init") for r in rows])
stat("first Duration", [r.get("firstDuration") for r in rows])
probes = [r["probe"] for r in rows if r.get("probe")]
for k in ("initMs", "connectMs", "baselineMs", "requestMs", "commandsTotal"):
    stat(k, [p.get(k) for p in probes])
if probes:
    p = probes[-1]
    print(f"  models {p.get('models')}  schema indexes {p.get('schemaIndexes')}  autoIndex {p.get('autoIndex')}  "
          f"autoCreate {p.get('autoCreate')}  mongo {json.dumps(p.get('mongo'))}")
PY
exit 0
