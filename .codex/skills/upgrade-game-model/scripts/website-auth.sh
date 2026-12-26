#!/bin/bash
# Try every way to sign in to crossplatformkorea.com in a real browser, with
# stand-ins for GitHub and the mail server. Needs a fresh folder from
# `website-local.sh start`. Prints ok or FAIL per check.
#
#   website-auth.sh <folder>
set -euo pipefail
# These would point the Convex command at a real deployment.
unset CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT CONVEX_DEPLOYMENT_TOKEN CONVEX_OVERRIDE_ACCESS_TOKEN CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY CONVEX_URL
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$(dirname "$0")/../../../.." && pwd)"
# Playwright is not a dependency here; borrow the one of a cpk-ui checkout next door.
export PLAYWRIGHT="${PLAYWRIGHT:-$REPO/../cpk-ui/node_modules/playwright}"
need_playwright() { [ -d "$PLAYWRIGHT" ] || { echo "no Playwright in $PLAYWRIGHT: install cpk-ui beside this repository, or set PLAYWRIGHT" >&2; exit 1; }; }
[ $# = 1 ] && [ -f "$1/website-local" ] || { sed -n '2,6p' "$0"; exit 2; }
W="$1"; P="$W/p"; cd "$P"; export CONVEX_AGENT_MODE=anonymous
need_playwright
"$HERE/website-compare.sh" build "$W" auth
setenv() { for _ in 1 2 3 4 5; do printf %s "$2" | bunx convex env set "$1" > /dev/null 2>&1 && return; sleep 1; done; echo "could not set $1" >&2; exit 1; }
setenv RESEND_BASE_URL http://localhost:5499
setenv SITE_URL http://localhost:5198
if [ -L node_modules ]; then
  # A private copy of Convex Auth that talks to the stand-in instead of GitHub.
  N="$(pwd -P)/../modules"; mkdir -p "$N/@convex-dev"
  for f in "$REPO"/node_modules/* "$REPO/node_modules/.bin"; do [ "$(basename "$f")" = @convex-dev ] || ln -s "$f" "$N/"; done
  for f in "$REPO"/node_modules/@convex-dev/*; do [ "$(basename "$f")" = auth ] || ln -s "$f" "$N/@convex-dev/"; done
  cp -RL "$REPO/node_modules/@convex-dev/auth" "$N/@convex-dev/auth"
  A="$N/@convex-dev/auth/dist"
  sed -i '' -e 's#https://github.com#http://localhost:5500#; s#https://api.github.com#http://localhost:5500#' "$A"/components/github/constants.js
  sed -i '' 's#new URL(url).protocol !== "https:"#false#' "$A"/lib/oauth/callback.js
  grep -q localhost:5500 "$A"/components/github/constants.js || { echo "the package changed: point it at the stand-in again" >&2; exit 1; }
  # Swapped in one go: the running server rebuilds at once and must find everything.
  rm node_modules && mv "$N" node_modules
  cat >> convex/localtest.ts <<'TS'
import { internalMutation as im, internalQuery as iq } from './_generated/server';
/** Members as Convex Auth 1 left them. */
export const v1 = im({ args: {}, handler: async (ctx) => {
  for (const [provider, id, email, name] of [['github', '7001', 'octo@example.com', 'Octo'], ['github', '7002', 'moved-old@example.com', 'Moved'], ['resend-otp-ko', 'ada@example.com', 'ada@example.com', 'Ada']]) {
    const userId = await ctx.db.insert('users', { email, name, emailVerificationTime: Date.now() });
    await ctx.db.insert('authAccounts', { userId, provider, providerAccountId: id, emailVerified: email });
    await ctx.db.insert('userProfiles', { userId, email, displayName: name, displayNameLower: name.toLowerCase() } as any);
  } } });
export const members = iq({ args: {}, handler: async (ctx) => (await ctx.db.query('users').collect()).filter((u) => /^(Octo|Moved|Ada|GH 700\d)$/.test(u.name ?? '') || /octo|moved|ada/.test(u.email ?? '')).length });
TS
  for n in $(seq 60); do
    bunx convex run localtest:v1 > /dev/null 2>&1 && break
    [ "$n" = 60 ] && { echo "the local server did not take the test functions: see $W/convex.log" >&2; exit 1; }
    [ $((n % 15)) = 0 ] && echo >> convex/localtest.ts # a build that failed is tried again
    sleep 1
  done
fi
node "$HERE/website-auth.cjs" "$W/builds/auth"
