#!/usr/bin/env bash
# Builds the Elastic Beanstalk source bundle (a zip) for BorrowBox.
#
#   infra/scripts/build-eb-bundle.sh [version-label]
#   -> infra/build/borrowbox-<version>.zip   (path printed on the last line)
#
# Bundle layout (what ends up in /var/app/current on the instance):
#   Procfile                 web: node dist/main.js
#   .platform/               nginx upload limit + predeploy hook (migrate + seed)
#   deploy-db.mjs            predeploy script
#   package.json             minimal; node_modules is included so EB skips npm install
#   dist/                    compiled API (TypeScript -> JS)
#   generated/prisma/        Prisma client incl. the Amazon Linux 2023 query engine
#   prisma/                  schema, migrations, compiled seed.js
#   web/                     built React app (served by the API, same origin)
#   node_modules/            production dependencies only (built on linux x86_64,
#                            same arch as t3 instances, so native modules match)
#
# Requires: `npm ci` already run at the repo root, Node 22, zip, rsync.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$ROOT/infra/build"
STAGE="$OUT/bundle"
DEPS="$OUT/deps"
VERSION="${1:-local-$(date -u +%Y%m%d%H%M%S)}"
ZIP="$OUT/borrowbox-$VERSION.zip"

cd "$ROOT"
rm -rf "$STAGE" "$DEPS"
mkdir -p "$STAGE" "$DEPS"

echo "==> Compiling API"
npm run db:generate -w @borrowbox/api >/dev/null
npm run build -w @borrowbox/api

echo "==> Building web app (same-origin API, so VITE_API_URL is empty)"
VITE_API_URL="" \
VITE_ALLOWED_EMAIL_DOMAIN="${ALLOWED_EMAIL_DOMAIN:-rub.edu.bt}" \
VITE_MAX_PHOTOS_PER_ITEM="${MAX_PHOTOS_PER_ITEM:-6}" \
  npm run build -w @borrowbox/web

echo "==> Installing production dependencies of @borrowbox/api"
# Isolated copy of the workspace manifests + lockfile, so the install is
# reproducible (npm ci) and contains only what the API needs at runtime.
cp package.json package-lock.json "$DEPS/"
for f in apps/*/package.json packages/*/package.json; do
  mkdir -p "$DEPS/$(dirname "$f")" && cp "$f" "$DEPS/$f"
done
(cd "$DEPS" && npm ci --omit=dev --workspace @borrowbox/api --no-audit --no-fund --loglevel=error)
# Prisma CLI (used by the predeploy migration) needs the schema engine for
# Amazon Linux 2023 (RHEL family, OpenSSL 3), not for this build machine.
(cd "$DEPS" && PRISMA_CLI_BINARY_TARGETS="rhel-openssl-3.0.x" node node_modules/@prisma/engines/scripts/postinstall.js)
test -f "$DEPS/node_modules/@prisma/engines/schema-engine-rhel-openssl-3.0.x" || { echo "schema engine missing" >&2; exit 1; }
rsync -a "$DEPS/node_modules/" "$STAGE/node_modules/"
# Non-hoisted (version-conflicting) deps of the api workspace win.
[ -d "$DEPS/apps/api/node_modules" ] && rsync -a "$DEPS/apps/api/node_modules/" "$STAGE/node_modules/"
# Workspace symlinks would dangle; @borrowbox/shared is types-only anyway.
rm -rf "$STAGE/node_modules/@borrowbox"

echo "==> Assembling bundle"
rsync -a apps/api/dist/ "$STAGE/dist/"
rsync -a apps/api/generated/ "$STAGE/generated/"
mkdir -p "$STAGE/prisma"
cp apps/api/prisma/schema.prisma "$STAGE/prisma/"
rsync -a apps/api/prisma/migrations/ "$STAGE/prisma/migrations/"
npx tsc apps/api/prisma/seed.ts --outDir "$STAGE/prisma" \
  --module nodenext --moduleResolution nodenext --target es2022 --skipLibCheck --types node
rsync -a --exclude '*.map' apps/web/dist/ "$STAGE/web/"   # no public source maps
rsync -a apps/api/deploy/eb/ "$STAGE/"
chmod +x "$STAGE"/.platform/hooks/*/*.sh
cat > "$STAGE/package.json" <<JSON
{
  "name": "borrowbox-api",
  "version": "$(node -p "require('./apps/api/package.json').version")",
  "private": true,
  "type": "module",
  "engines": { "node": "22.x" },
  "scripts": { "start": "node dist/main.js" }
}
JSON

echo "==> Zipping"
rm -f "$ZIP"
(cd "$STAGE" && zip -qr -y "$ZIP" .)
echo "Bundle size: $(du -h "$ZIP" | cut -f1)"
echo "$ZIP"
