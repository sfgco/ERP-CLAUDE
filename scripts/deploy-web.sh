#!/usr/bin/env bash
# Upload the web build to the stage's bucket and invalidate CloudFront (docs/DEPLOY.md).
# Hashed assets are immutable for a year and are NEVER deleted here (a tab still running the previous build can
# lazy-load its chunks); index.html is never cached. Old assets are removed later by scripts/prune-web-assets.sh
# (go-live follow-up items 3 and 4), which keeps every file named in _deploy/files.txt: the complete file list of
# the build uploaded here (not only what index.html references, since JS/CSS reference assets of their own).
# The installable app's service worker (sw.js) and manifest (manifest.webmanifest) keep fixed names, so they are
# uploaded uncached like index.html, or a new deploy would never reach an installed app (DECISIONS §46); both sit
# outside assets/, which is all prune-web-assets.sh ever removes.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/stage-env.sh" "${1:-staging}"
BUCKET="${WEB_BUCKET}"
DIST_ID="${2:-$(stack_output WebDistributionId)}"

pnpm build
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
"$HERE/web-file-list.sh" apps/web/dist > "$tmp/files.txt"
# 1. everything except index.html, the service worker and the manifest: content-hashed (the files in public/ keep
#    fixed names and are replaced under a new name — DECISIONS §39) → long-lived, immutable; no --delete (see header)
aws s3 sync apps/web/dist "s3://${BUCKET}" --exclude 'index.html' --exclude 'sw.js' --exclude 'manifest.webmanifest' \
  --cache-control 'public,max-age=31536000,immutable'
# 2. the build's complete file list, so prune keeps every file of the live build
aws s3 cp "$tmp/files.txt" "s3://${BUCKET}/_deploy/files.txt" \
  --cache-control 'no-cache' --content-type 'text/plain; charset=utf-8'
# 3. every stage except prod tells crawlers to stay out (QA ERP-032, DECISIONS §41.7); uncached, outside assets/ so
#    prune-web-assets.sh never touches it
if [ "${STAGE}" != "prod" ]; then
  printf 'User-agent: *\nDisallow: /\n' | aws s3 cp - "s3://${BUCKET}/robots.txt" \
    --cache-control 'no-cache' --content-type 'text/plain; charset=utf-8'
fi
# 4. the web app manifest, uncached; the icons it names were uploaded in step 1
aws s3 cp apps/web/dist/manifest.webmanifest "s3://${BUCKET}/manifest.webmanifest" \
  --cache-control 'no-cache' --content-type 'application/manifest+json; charset=utf-8'
# 5. index.html, uncached, so it only ever references chunks that already exist
aws s3 cp apps/web/dist/index.html "s3://${BUCKET}/index.html" \
  --cache-control 'no-cache' --content-type 'text/html; charset=utf-8'
# 6. the service worker last, uncached: the build it precaches (index.html included) is then live in full
aws s3 cp apps/web/dist/sw.js "s3://${BUCKET}/sw.js" \
  --cache-control 'no-cache' --content-type 'text/javascript; charset=utf-8'
aws cloudfront create-invalidation --distribution-id "${DIST_ID}" --paths '/index.html' '/' '/robots.txt' '/sw.js' '/manifest.webmanifest'
echo "web deployed to ${BUCKET} ($(wc -l < "$tmp/files.txt" | tr -d ' ') files); distribution ${DIST_ID} invalidated"
