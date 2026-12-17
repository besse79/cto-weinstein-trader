#!/bin/sh
# Run only in a clean release directory with locked dependencies mounted.
set -eu
: "${WEINSTEIN_WEB_SHA:?Set the full Git SHA of the exported tree}"
test ! -e .next || { echo "Refusing to overwrite an existing Next build" >&2; exit 1; }
for file in .env .env.local .env.production .env.production.local; do
  test ! -e "$file" || { echo "Build requires a clean environment" >&2; exit 1; }
done
unset DATABASE_URL APP_TOKEN MKD_API_URL WEINSTEIN_RESEARCH_CACHE WEINSTEIN_PORTFOLIO_ARCHIVE
export NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
node node_modules/next/dist/bin/next build >&2
node scripts/verify-paper-web.mjs --digest
