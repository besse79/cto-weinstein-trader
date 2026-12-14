#!/bin/sh
set -eu
node scripts/verify-paper-web.mjs
exec node node_modules/next/dist/bin/next start -H 0.0.0.0 -p 3000
