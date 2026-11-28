#!/bin/bash
# Runs on each instance after the new bundle is extracted to /var/app/staging
# and BEFORE the app is switched over. A non-zero exit aborts the deployment
# on that instance, so the old version keeps serving traffic.
#
#  1. prisma migrate deploy: applies pending migrations. Prisma takes a
#     Postgres advisory lock, so instances deploying in parallel are safe,
#     and already-applied migrations are skipped.
#  2. seed: upserts reference data (categories, pickup locations). Idempotent.
#
# Hooks don't receive EB environment properties automatically; load them.
set -euo pipefail
cd /var/app/staging

eval "$(/opt/elasticbeanstalk/bin/get-config environment | jq -r 'to_entries[] | "export \(.key)=\(.value | @sh)"')"

node deploy-db.mjs
