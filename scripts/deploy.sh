#!/usr/bin/env bash
# Deploy the current commit to the Hostinger Node.js app over SSH ("go live"), without a Hostinger rebuild.
#
#   bash scripts/deploy.sh
#
# Builds locally, uploads the standalone build to hbuilds/versions/manual-<sha>, reuses the server's Linux
# node_modules (hard links from the live version), runs pending migrations, then switches hbuilds/current and
# restarts Passenger. Rollback: the previous version is written to ~/previous-version.txt on the server;
# point `current` back at it and touch its nodejs/tmp/restart.txt.
#
# Settings come from .env.deploy (not committed):
#   DEPLOY_SSH=user@host   DEPLOY_PORT=65002   DEPLOY_KEY=~/.ssh/rfs_hcm_deploy
#   DEPLOY_DIR=domains/rfstech.online/hbuilds  DEPLOY_URL=https://rfstech.online
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env.deploy ] || { echo "Missing .env.deploy (DEPLOY_SSH, DEPLOY_PORT, DEPLOY_KEY, DEPLOY_DIR, DEPLOY_URL)"; exit 1; }
# shellcheck disable=SC1091
source .env.deploy
DEPLOY_KEY="${DEPLOY_KEY/#\~/$HOME}"
SSH=(ssh -i "$DEPLOY_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -p "$DEPLOY_PORT" "$DEPLOY_SSH")

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Commit your changes first: the deployed version is named after the commit."; exit 1
fi
SHA=$(git rev-parse --short=7 HEAD)
echo "==> Deploying $SHA"

echo "==> Building"
npm run build

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/nodejs"
cp -r .next/standalone/.next "$STAGE/nodejs/.next"
cp .next/standalone/server.js .next/standalone/package.json "$STAGE/nodejs/"
cp -r .next/static "$STAGE/nodejs/.next/static"
cp -r public "$STAGE/nodejs/public"
cp -r prisma "$STAGE/nodejs/prisma"   # schema + migrations, for migrate deploy on the server
# Never upload the standalone node_modules (Windows binaries) or the local .env.

# The live Prisma client is a Linux build. If the data model changed, build a new one here for Linux
# (the server's trimmed @prisma/client cannot run `prisma generate`) and ship it with this version.
norm() { tr -d '\r' | grep -v binaryTargets | sed 's/[[:space:]]\+/ /g; s/^ //; s/ $//' | grep -v '^$' | sort; }
LIVE_SCHEMA=$("${SSH[@]}" "cat $DEPLOY_DIR/current/nodejs/node_modules/.prisma/client/schema.prisma")
if [ "$(norm < prisma/schema.prisma)" != "$(printf '%s\n' "$LIVE_SCHEMA" | norm)" ]; then
  echo "==> Prisma schema changed: generating a Linux client"
  sed 's/^\([[:space:]]*\)provider *= *"prisma-client-js"/&\n\1binaryTargets = ["native", "debian-openssl-1.1.x"]/' prisma/schema.prisma > "$STAGE/schema.linux.prisma"
  npx prisma generate --schema "$STAGE/schema.linux.prisma"
  cp -r node_modules/.prisma/client "$STAGE/nodejs/prisma-client"
fi

echo "==> Uploading"
tar -C "$STAGE" -czf - nodejs | "${SSH[@]}" "set -e; cd $DEPLOY_DIR; rm -rf versions/.incoming-$SHA; mkdir -p versions/.incoming-$SHA; tar -xzf - -C versions/.incoming-$SHA"

# Migrations run from this PC through an SSH tunnel: the shared host may not execute Prisma's engine binaries.
echo "==> Applying database migrations (SSH tunnel)"
REMOTE_DB_URL=$("${SSH[@]}" "grep '^DATABASE_URL=' $DEPLOY_DIR/config/.env" | sed "s/^DATABASE_URL=//; s/\r\$//; s/^[\"']//; s/[\"']\$//")
TUNNEL_PORT=3308
"${SSH[@]}" -N -o ExitOnForwardFailure=yes -L "$TUNNEL_PORT:127.0.0.1:3306" &
TUNNEL_PID=$!
trap 'kill $TUNNEL_PID 2>/dev/null; rm -rf "$STAGE"' EXIT
for i in $(seq 1 20); do (exec 3<>"/dev/tcp/127.0.0.1/$TUNNEL_PORT") 2>/dev/null && break; sleep 1; done
DATABASE_URL=$(printf '%s' "$REMOTE_DB_URL" | sed "s#@[^/@]*/#@127.0.0.1:$TUNNEL_PORT/#") npx prisma migrate deploy
kill $TUNNEL_PID 2>/dev/null || true

echo "==> Activating on the server"
"${SSH[@]}" "bash -s" <<REMOTE
set -euo pipefail
cd $DEPLOY_DIR
NEW=versions/manual-$SHA
IN=versions/.incoming-$SHA
CUR=\$(readlink current)
CURN=\$CUR/nodejs
# Redeploying the live commit: never replace the folder that is serving traffic.
[ "\$NEW" = "\$CUR" ] && NEW=\$NEW-\$(date +%H%M%S)
export PATH=/opt/alt/alt-nodejs22/root/bin:\$PATH

# Dependencies must match what the live node_modules was installed for.
node -e 'const a=require(process.argv[1]),b=require(process.argv[2]);const k=o=>JSON.stringify(o.dependencies||{});if(k(a)!==k(b)){console.error("Dependencies changed: this deploy needs a full Hostinger build (push, then Redeploy in hPanel).");process.exit(1)}' "\$PWD/\$CURN/package.json" "\$PWD/\$IN/nodejs/package.json"

cp -al \$CURN/node_modules \$IN/nodejs/node_modules
mkdir -p \$IN/nodejs/tmp \$IN/public_html
cp \$CUR/.metadata.json \$IN/
cp \$CUR/public_html/.htaccess \$IN/public_html/

cd \$IN/nodejs
if [ -d prisma-client ]; then
  echo "Installing the new Prisma client (replaces the hard links, older versions keep theirs)"
  rm -rf node_modules/.prisma/client && mv prisma-client node_modules/.prisma/client
fi
cd - >/dev/null

rm -rf \$NEW
mv \$IN \$NEW
echo "\$CUR" > ~/previous-version.txt
ln -sfn \$NEW current
touch \$NEW/nodejs/tmp/restart.txt
echo "current -> \$(readlink current) (previous: \$CUR)"
# LiteSpeed keeps the old process (it resolved the symlink at start); stop only this app's old next-server,
# and the next request starts the new version. Other sites on this account are never touched.
APPROOT=\$PWD/versions/
for p in \$(pgrep -u "\$(id -u)" -f next-server || true); do
  d=\$(readlink /proc/\$p/cwd || true)
  case "\$d" in "\$APPROOT"*) [ "\$d" != "\$PWD/\$NEW/nodejs" ] && kill "\$p" && echo "stopped old process \$p (\$d)";; esac
done
rm -rf versions/.incoming-*
REMOTE

echo "==> Health check"
BUILD_ID=$(cat .next/BUILD_ID)
for i in $(seq 1 20); do
  if curl -fsS -m 20 "$DEPLOY_URL/api/health" | grep -q '"ok"' && curl -fsS -m 30 "$DEPLOY_URL/login" | grep -q -- "$BUILD_ID"; then
    echo "Live: $DEPLOY_URL ($SHA, build $BUILD_ID)"; exit 0
  fi
  sleep 3
done
echo "Health check failed: see $DEPLOY_DIR/current/nodejs/console.log on the server"; exit 1
