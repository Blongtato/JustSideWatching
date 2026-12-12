#!/bin/sh
# Startup for the API container: migrate, optionally seed demo data, then serve.
set -e
cd /app

echo "[nexus] Applying database migrations…"
pnpm --filter @nexus/database exec prisma migrate deploy || echo "[nexus] prisma migrate deploy failed; using the offline migration runner"
# Idempotent verification pass: applies any migration Prisma did not record (e.g. air-gapped hosts
# where the schema engine cannot be downloaded) using the same _prisma_migrations bookkeeping.
node scripts/db-migrate.mjs

if [ "${SEED_DEMO:-true}" = "true" ]; then
  echo "[nexus] Seeding demo data (skipped automatically if users already exist)…"
  pnpm --filter @nexus/database seed
fi

exec node apps/api/dist/index.js
