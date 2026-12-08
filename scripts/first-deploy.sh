#!/usr/bin/env bash
# Deploy of a stage (docs/DEPLOY.md "First deploy"); safe to re-run, and the GitHub job runs it on every staging deploy.
# APP_URL is read from SSM at deploy time but the CloudFront domain exists only after the first deploy, so:
# placeholder → deploy → read the web URL → write it → redeploy → baseline → web → smoke. Later runs find app-url
# already right and deploy once.
#   scripts/first-deploy.sh staging [admin-email-for-smoke]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/stage-env.sh" "${1:-staging}"; SMOKE_EMAIL="${2:-}"
P="${SSM_PREFIX}"
"$HERE/ensure-secrets.sh" "${STAGE}"
need() { aws ssm get-parameter --name "$1" >/dev/null 2>&1 || { echo "missing SSM parameter $1 — see docs/DEPLOY.md"; exit 1; }; }
need "${P}/mongodb-uri"; need "${P}/app-secret"; need "${P}/origin-secret"
# origin-secret-previous is optional (serverless.yml defaults it to empty); SSM cannot store an empty value.
if ! aws ssm get-parameter --name "${P}/app-url" >/dev/null 2>&1; then
  echo "app-url missing → placeholder until the distribution exists"
  aws ssm put-parameter --name "${P}/app-url" --type String --value "https://placeholder.invalid" >/dev/null
fi
pnpm dlx serverless deploy --stage "${STAGE}" --region "${REGION}"
# WebUrl is https://<web-domain> when /eayni/<stage>/web-domain is set, else the CloudFront domain (WebDistributionDomain)
WEB_URL=$(stack_output WebUrl)
GW=$(stack_output HttpApiUrl)
echo "web: ${WEB_URL}  api gateway: ${GW}"
CURRENT=$(aws ssm get-parameter --name "${P}/app-url" --query Parameter.Value --output text)
if [ "${CURRENT}" != "${WEB_URL}" ]; then
  aws ssm put-parameter --name "${P}/app-url" --type String --value "${WEB_URL}" --overwrite >/dev/null
  echo "app-url set → redeploy so CORS, cookies and the files-bucket CORS use it"
  pnpm dlx serverless deploy --stage "${STAGE}" --region "${REGION}"
fi
# Baseline before any request reaches the new code (docs/DEPLOY.md "Baseline on cold start"): the API's cold start then
# reads one marker instead of running every upsert. The CLI's 60 s read timeout would retry a long invoke: raised.
FN="${SERVICE}-${STAGE}-baseline"; OUT=$(mktemp)
ERR=$(aws lambda invoke --function-name "${FN}" --cli-binary-format raw-in-base64-out --cli-read-timeout 150 \
  --payload '{}' --query FunctionError --output text "${OUT}")
echo "baseline: $(cat "${OUT}")"; rm -f "${OUT}"
[ "${ERR}" = "None" ] || { echo "baseline function failed (${ERR}) — CloudWatch /aws/lambda/${FN}"; exit 1; }
"$HERE/deploy-web.sh" "${STAGE}"
"$HERE/smoke-staging.sh" "${WEB_URL}" "${GW}" ${SMOKE_EMAIL:+"${SMOKE_EMAIL}"}
echo "next: pnpm dlx serverless invoke -f bootstrap --stage ${STAGE} --region ${REGION} --data '{\"adminEmail\":\"you@eayni.local\"}'"
