#!/bin/bash
# Run crossplatformkorea.com against a throwaway local Convex server, signed in
# as a made-up member. Touches no deployment and none of the repository's files.
#
#   website-local.sh start          prints the folder, the page and a sign-in snippet
#   website-local.sh stop <folder>  stops the servers it started and deletes the folder
set -euo pipefail
# These would point the Convex command at a real deployment.
unset CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT CONVEX_DEPLOYMENT_TOKEN CONVEX_OVERRIDE_ACCESS_TOKEN CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY CONVEX_URL
REPO="$(cd "$(dirname "$0")/../../../.." && pwd)"
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"

if [ "${1:-}" = stop ]; then
  W="${2:?folder}"
  [ -f "$W/pids" ] && [ -f "$W/website-local" ] || { echo "not a folder made by this script: $W" >&2; exit 1; }
  while read -r pid; do pkill -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true; done < "$W/pids"
  sleep 1
  if [ -s "$W/ramdisk" ]; then hdiutil detach -force "$(cat "$W/ramdisk")" > /dev/null || true; fi
  rm -rf "$W"
  exit 0
fi
[ "${1:-}" = start ] || { sed -n '2,6p' "$0"; exit 2; }

for port in 3210 3211 3219 5199; do
  if nc -z 127.0.0.1 "$port" 2>/dev/null; then echo "port $port is in use" >&2; exit 1; fi
done
# A maintainer's computer may have a tool that hands out temporary folders.
DEVLOGS="$HOME/.local/bin/devlogs-dir"
if [ -x "$DEVLOGS" ]; then
  W="$("$DEVLOGS" artifacts --project crossplatformkorea.com --agent claude --label website-local | tail -1)"
  [ -d "$W" ] || { echo "no temporary folder" >&2; exit 1; }
else
  W="$(mktemp -d)"
fi
touch "$W/website-local"; : > "$W/pids"
# A start that fails leaves nothing behind.
trap 'code=$?; trap - EXIT; [ $code = 0 ] || { cp "$W/convex.log" "${TMPDIR:-/tmp}/website-local-failed.log" 2>/dev/null || true; cd /; "$SELF" stop "$W"; }; exit $code' EXIT
# The database syncs every write, which takes half a second on the SD card, so
# the site lives in memory. "$W/p" points there.
P="$W/p"; DISK="$(hdiutil attach -nomount ram://4194304 | awk '{print $1}')"; echo "$DISK" > "$W/ramdisk"
diskutil erasevolume HFS+ "website-local-$$" "$DISK" > /dev/null
mkdir "/Volumes/website-local-$$/p"; ln -s "/Volumes/website-local-$$/p" "$P"
cp -R "$REPO/convex" "$REPO/package.json" "$P/"
ln -s "$REPO/node_modules" "$P/node_modules"
cd "$P"
# Members really sign in with GitHub or an email code; only this copy has a shortcut.
cat > convex/localtest.ts <<'TS'
import { v } from 'convex/values';
import { components } from './_generated/api';
import { mutation } from './_generated/server';
import { sessionLifetime } from './members';
/** A session for this member, or for someone new. */
export const enter = mutation({
  args: { userId: v.optional(v.id('users')) },
  handler: async (ctx, args) => {
    const n = (await ctx.db.query('users').collect()).length;
    const userId = args.userId ?? (await ctx.db.insert('users', { name: `Tester${n}`, email: `tester${n}@example.com`, emailVerificationTime: Date.now() }));
    return await ctx.runMutation(components.auth.public._internal_dangerous_signIn, { claims: { method: 'local', profile: {} }, componentPath: 'local', userId, ...sessionLifetime });
  },
});
TS
export CONVEX_AGENT_MODE=anonymous
# The first push fails until the variables below exist; `dev` then retries.
nohup bunx convex dev --tail-logs disable > "$W/convex.log" 2>&1 &
echo $! >> "$W/pids"
for _ in $(seq 60); do [ -f .env.local ] && nc -z 127.0.0.1 3210 2>/dev/null && break; sleep 1; done
grep -qE '^CONVEX_DEPLOYMENT="?(anonymous|local):' .env.local || { echo "no local Convex server" >&2; exit 1; }
# A push running at the same moment can refuse a change, so try again.
setenv() { cat > "$W/value"; for _ in 1 2 3 4 5; do bunx convex env set "$1" < "$W/value" > /dev/null 2>&1 && return; sleep 1; done; echo "could not set $1" >&2; exit 1; }
openssl rand -base64 32 | setenv CHAT_KEY_SECRET
echo http://localhost:5199 | setenv SITE_URL
for name in AUTH_GITHUB_ID AUTH_GITHUB_SECRET AUTH_RESEND_KEY CPK_WORKER_TOKEN; do echo local | setenv "$name"; done
touch convex/auth.ts
for _ in $(seq 60); do grep -q "Convex functions ready" "$W/convex.log" && break; sleep 1; done
grep -q "Convex functions ready" "$W/convex.log" || { tail -20 "$W/convex.log" >&2; exit 1; }

# The site derives the address of its HTTP routes from a .convex.cloud name, so
# serve both local ports from one.
cat > "$W/proxy.mjs" <<'JS'
import http from 'node:http'; import net from 'node:net';
const server = http.createServer((q, r) => {
  const up = http.request({ host: '127.0.0.1', port: q.url.startsWith('/chat-stream') ? 3211 : 3210, path: q.url, method: q.method, headers: q.headers }, (x) => { r.writeHead(x.statusCode, x.headers); x.pipe(r); });
  up.on('error', () => r.destroy()); q.pipe(up);
});
server.on('upgrade', (q, socket, head) => {
  const up = net.connect(3210, '127.0.0.1', () => {
    let text = `${q.method} ${q.url} HTTP/1.1\r\n`;
    for (let i = 0; i < q.rawHeaders.length; i += 2) text += `${q.rawHeaders[i]}: ${q.rawHeaders[i + 1]}\r\n`;
    up.write(text + '\r\n'); up.write(head); up.pipe(socket).pipe(up);
  });
  up.on('error', () => socket.destroy()); socket.on('error', () => up.destroy());
});
server.listen(3219, '127.0.0.1');
JS
nohup node "$W/proxy.mjs" > "$W/proxy.log" 2>&1 & echo $! >> "$W/pids"
(cd "$REPO/apps/web" && VITE_CONVEX_URL=http://127.0.0.1:3219 exec nohup bunx vite --port 5199 --strictPort > "$W/vite.log" 2>&1) & echo $! >> "$W/pids"

cat > signin.mjs <<'JS'
import { ConvexHttpClient } from 'convex/browser'; import { anyApi as api } from 'convex/server';
const client = new ConvexHttpClient('http://127.0.0.1:3210');
const tokens = await client.mutation(api.localtest.enter, {});
const set = (name, value) => `localStorage.setItem('${name}_v2http1270013219', ${JSON.stringify(value)});`;
console.log(set('__convexAuthJWT', tokens.accessToken) + set('__convexAuthRefreshToken', tokens.refreshToken));
JS
node signin.mjs > "$W/signin.js"
echo "folder: $W"
echo "page:   http://localhost:5199/ (run the line in $W/signin.js in its console, then reload)"
echo "again:  (cd $P && node signin.mjs) for another member"
