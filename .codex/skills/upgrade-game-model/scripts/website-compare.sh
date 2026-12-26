#!/bin/bash
# Compare two builds of crossplatformkorea.com on real screens. Needs a folder from
# `website-local.sh start`; everything here lives in that folder.
#
#   website-compare.sh seed <folder>          test content (run once)
#   website-compare.sh build <folder> <name>  build the checked-out code as <name>
#   website-compare.sh styles <folder> <a> <b>  what differs, plain, hovered and focused
#   website-compare.sh use <folder> <name>    use the main features of that build
set -euo pipefail
# These would point the Convex command at a real deployment.
unset CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT CONVEX_DEPLOYMENT_TOKEN CONVEX_OVERRIDE_ACCESS_TOKEN CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY CONVEX_URL
HERE="$(cd "$(dirname "$0")" && pwd)/website-compare"
REPO="$(cd "$(dirname "$0")/../../../.." && pwd)"
# Playwright is not a dependency here; borrow the one of a cpk-ui checkout next door.
export PLAYWRIGHT="${PLAYWRIGHT:-$REPO/../cpk-ui/node_modules/playwright}"
need_playwright() { [ -d "$PLAYWRIGHT" ] || { echo "no Playwright in $PLAYWRIGHT: install cpk-ui beside this repository, or set PLAYWRIGHT" >&2; exit 1; }; }
[ $# -ge 2 ] && [ -f "$2/website-local" ] || { sed -n '2,8p' "$0"; exit 2; }
W="$2"; cd "$W/p"
case "$1" in
  seed)
    grep -q 'export const say' convex/localtest.ts || cat "$HERE/localtest.ts.txt" >> convex/localtest.ts
    cp "$HERE/seed.mjs" "$HERE/compare.cjs" "$HERE/use.cjs" .
    for _ in $(seq 30); do bunx convex function-spec 2>/dev/null | grep -q 'localtest.js:say' && break; sleep 1; done
    node seed.mjs ;;
  build)
    VITE_CONVEX_URL=http://127.0.0.1:3219 bun run --cwd "$REPO/apps/web" vite build --outDir "$W/builds/$3" --emptyOutDir 2>&1 | grep -iE 'built in|error' ;;
  styles)
    need_playwright
    for state in '' hover focus,focus-visible,focus-within; do echo "== ${state:-plain}"; FORCE="$state" node compare.cjs "$W/builds/$3" "$W/builds/$4"; done ;;
  use) need_playwright; node use.cjs "$W/builds/$3" 5304 "$W/pictures" ;;
  *) sed -n '2,8p' "$0"; exit 2 ;;
esac
