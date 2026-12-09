#!/usr/bin/env bash
# Creates the generated secrets of a stage in SSM when they are missing: app-secret (field encryption and signing —
# rotating it needs APP_SECRET_PREVIOUS, so this script NEVER overwrites) and origin-secret (CloudFront → API header).
# Values are random, written straight to SSM as SecureString and never printed, so no person ever copies them.
#   scripts/ensure-secrets.sh staging
set -euo pipefail
. "$(cd "$(dirname "$0")" && pwd)/stage-env.sh" "${1:-staging}"
for name in app-secret origin-secret; do
  if out=$(aws ssm get-parameter --name "${SSM_PREFIX}/${name}" --query Parameter.Name --output text 2>&1); then
    echo "${name}: present"
  elif grep -q ParameterNotFound <<<"${out}"; then
    aws ssm put-parameter --name "${SSM_PREFIX}/${name}" --type SecureString \
      --value "$(openssl rand -base64 48)" >/dev/null
    echo "${name}: created"
  else
    echo "${out}" >&2
    exit 1
  fi
done
