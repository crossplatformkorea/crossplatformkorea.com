# Deploying and rolling back

Production is two systems that ship in one workflow: Convex holds the backend
functions, Firebase Hosting serves the web bundle. They can be rolled back
independently, which is the part worth understanding before you need it.

## What the workflow actually does

`.github/workflows/deploy.yml` runs on `workflow_dispatch`, and on every push to
`main` touching `apps/web/**`, `convex/**`, `package.json`, `bun.lock`,
`firebase.json`, `.firebaserc`, or the workflow itself. It first runs `ci.yml`
as a gate (see below); then two steps matter:

```yaml
- name: Build and deploy Convex
  run: bunx convex deploy --cmd "bun run build:web" --cmd-url-env-var-name VITE_CONVEX_URL

- uses: FirebaseExtended/action-hosting-deploy@... # channelId: live
```

`convex deploy --cmd` runs the build **before** it pushes the functions, not
after. The order on the runner is therefore:

1. `bun run build:web` produces the bundle, with `VITE_CONVEX_URL` and
   `CONVEX_SITE_URL` injected.
2. Convex pushes the new functions to the production deployment.
3. Firebase Hosting publishes the bundle.

Building is not serving, so that order is still safe. The bundle sits on the
runner until step 3, and the job has no `continue-on-error`: if the Convex push
fails, the workflow stops and Hosting never publishes. What users experience is
old bundle → new functions → new bundle, so new functions must keep accepting
whatever the old bundle still sends.

## What the gates do and do not catch

`bun run build:web` is `vite build`, which strips types without checking them,
and Convex resolves `api.*` through runtime proxies. A call to a function that
no longer exists, or with arguments it no longer accepts, therefore bundles
happily and fails at the server.

`convex deploy`'s own typecheck is scoped to `convex/` by `convex/tsconfig.json`,
so it does not see `apps/web`. The only thing that catches a dangling backend
reference from the frontend is `bun run tsc`.

That runs in `ci.yml`, a separate workflow. `needs:` orders jobs within one
workflow and cannot reach across files, so `deploy.yml` gates itself by
_calling_ `ci.yml` as a reusable workflow (`uses: ./.github/workflows/ci.yml`)
and hanging the deploy off it with `needs: validate`. A red build now stops the
release. The cost is that a push to `main` touching the deploy paths runs
`bun run ci` twice — once standalone, once as the gate — and the deploy waits
for it.

The committed `convex/_generated/api.d.ts` is the only copy the build sees,
since the push regenerates it afterwards. A stale one is a type-level mismatch
only, caught by `bun run tsc` and nothing else.

`bunx convex deploy --dry-run -y` validates the schema against production data
and reports the config diff without changing anything. It does **not** run the
`--cmd` build: the CLI skips that under `--dry-run` and only prints
`Would have run "…"`. Build the bundle separately if that is what you need to
know.

## Why `index.html` must not be cached

A cached `index.html` turns a deploy into an outage. Every build emits
content-hashed chunk names; a reader holding yesterday's `index.html` asks for
yesterday's chunks, which the deploy removed, and the page is blank until the
cache expires. With no `headers` block, responses were observed carrying
`max-age=3600` — Firebase documents no default for static content — so the
window was an hour after every deploy.

`firebase.json` rewrites everything except `/assets/**` to `/index.html`, so a
missing chunk is a real 404. It used to be answered with the HTML shell at
**200**, which the browser then tried to execute as JavaScript. A tab that was
already open during a deploy recovers by itself: `main.tsx` listens for
`vite:preloadError` and reloads once.

The `headers` block:

- `**` → `no-cache`, so the HTML shell and anything else unhashed
  (`sw.js`, `manifest.json`) is revalidated every load.
- `/assets/**` → `max-age=31536000`, safe for build output because those names
  carry a content hash.
- `/assets/@(logo|favicon).png` → back to `no-cache`. Vite copies
  `apps/web/public/assets/` into `dist/assets/` **without** hashing, so those
  two files sit in the hashed directory under unhashed names. Anything else
  added to `public/assets/` needs the same treatment, or a year-long cache on a
  filename that never changes will pin it.

Note there is no `immutable`. Headers match the request path, not the result, so
the answer for a chunk that no longer exists also matches `/assets/**` and can be
cached under that `.js` URL.

Dropping `immutable` buys less than it looks like, so it is worth knowing what
it actually does. Firefox is the only browser it changes: Firefox revalidates
subresources on a soft reload unless they carry `immutable`, so there it is the
difference between recovering with F5 and not. Chrome, Edge and Safari do not
revalidate unexpired subresources on a soft reload at all, so there it changes
nothing either way and recovery means a hard reload — which bypasses the cache
outright and worked even with `immutable`. The cost is the mirror of the
benefit and just as narrow: Firefox soft reloads now issue a conditional
request per hashed chunk instead of none.

Order matters and is the opposite of the rest of the file: redirects and
rewrites are first-match-wins, but `headers` is **last-match-wins** for a given
header key (superstatic sets every matching rule in config order, so the last
write survives). The catch-all goes first, specific rules after it.

One thing this does not reach: `dist/sw.js` keeps hashed assets in Cache Storage,
which no HTTP header governs. It never stores HTML there and always loads pages
from the network, falling back to `/offline.html` when there is none. Bump
`CACHE_NAME` when its caching rules change; activation deletes every other cache.

## Rolling back

**Roll back Firebase Hosting first, then Convex.** It is the mirror of the
deploy order, and the reason is the same: a bundle must never be newer than the
functions it talks to.

A newer bundle against older functions fails in two shapes — arguments the old
signature does not declare, and calls to functions that did not exist yet.
Reverting only the backend produces both while the new bundle is still being
served, which is the state neither half was in before.

Practically:

1. Roll Hosting back to the previous release from the Firebase console's
   Hosting release history. This is the step that stops the bleeding, and it
   needs no build.
2. Then move Convex, from a local checkout of the last good commit:

   ```bash
   git checkout <last-good-sha>

   # Paste the production deploy key at the prompt. Passing it inline instead
   # would leave it in shell history, and it can deploy backend code.
   read -rsp 'Convex deploy key: ' CONVEX_DEPLOY_KEY && export CONVEX_DEPLOY_KEY && echo

   bunx convex deploy
   ```

   `-s` and `-p` are bash/zsh, not POSIX `sh`. `-s` hides the key as you paste
   it, `-p` is what actually prints the prompt, and the trailing `echo` puts
   back the newline `-s` swallows.

   The key is the same `CONVEX_DEPLOY_KEY` the workflow takes from repository
   secrets. It selects the deployment by itself, so no target flag is needed.

   **Check first that the last good commit is not older than a backfilled
   field** — see the one-way note below. If it is, this deploy is refused, and
   you need a forward fix instead.

   **If it predates `convex/posts/announce.ts` or #29, check the Schedules page
   as well** — see the note on scheduled functions below.

   **If it predates Convex Auth 2 (`convex/members.ts`), clear `sessionId` in
   every `pushSubscriptions` row in the Convex dashboard first.** The older schema
   refuses the new session ids. Members then sign in again, and
   `JWT_PRIVATE_KEY` and `JWKS` must still be set.

   No workflow does this for you. Dispatching `Deploy to Production` will not:
   the job is guarded by `if: github.ref == 'refs/heads/main'`, so a dispatch
   from a tag or an older branch is skipped and still reported as a successful
   run, while a dispatch from `main` deploys `main`'s current HEAD — the code
   you are trying to get rid of.

Reverting the commit on `main` and letting the workflow run is _not_ the
fast path: it re-runs the same build → Convex → Hosting order, so the old
functions go live underneath the still-served new bundle before Hosting
catches up. That window is exactly the failure above. Use it to settle the
state after the incident, not to end it.

Rolling Convex back far enough also reverts `returns` validators, which is worth
checking first. A validator has to enumerate every field the value it returns
can carry; if it omits one, the query throws `ReturnsValidationError`. The throw
is per call, not per row: one offending row fails the whole response, so a
paginated page dies entirely rather than returning the rest. What is partial is
who it reaches — only callers whose own data carries the undeclared field. That
is why these surface hours or days after the deploy that caused them, spreading
as the data does.

The same property makes some rollbacks one-way. Once a backfill has written a
field, you cannot deploy a commit whose schema predates it: the schema push is
validated against existing documents and refused, and even if it went through,
the older `returns` validators would throw on every row carrying the field. To
roll back past such a change, go _forward_ — a commit that keeps the field in
the schema and validators but reverts the behaviour. This applies today to
`userProfiles.displayNameLower` (#22), `posts.publishedAt` and
`pushSubscriptions.sessionId`.

Two in-repo examples, both times the field reached the data without reaching the
validator:

- `displayNameLower` was added to `userProfiles` by #22; the failures began when
  its backfill ran, not when it deployed. Fixed in `82ea64c`.
- `updatedAt` is written on every notification insert but was never declared on
  `getUserNotifications`, so that query failed for anyone holding a
  notification. Fixed in #24; see the comment at
  `convex/notifications/query.ts`.

Scheduled functions are in flight too. Every post published in the five minutes
before a rollback has a `posts/announce:announceIfStillPublic` job waiting to
announce it and to notify the users it mentions. A job fails for good, with no
alert, if its function is gone when it comes due or rejects the `{ postId }` it
stored. Rolling Convex back to a commit without that function does this; so does
reverting the commit that added it on `main`, renaming it, or changing its
arguments.

Rolling back past #29, which moved post mention notifications into this job,
fails nothing, but the posts published in those five minutes get no mention
notifications: their publish left that to the job, and the older job does not
create them. Holding step 2 as below avoids it. Otherwise the posts to look at
are those whose `announceIfStillPublic` job was scheduled before the push landed
(its `_creationTime`) but completed after it; later posts ran the old code
throughout. Recreate their notifications as described below.

For a rollback, waiting avoids most of this: the jobs are never more than five
minutes old, so with Hosting already rolled back, hold step 2 until the
dashboard's Schedules page shows no pending `announceIfStillPublic` jobs.

Either way — and after a revert, which deploys with no step to hold — look for
the jobs that failed once five minutes have passed since the push landed. A
check fails only when it comes due, so looking sooner misses some. The
Schedules page lists only upcoming runs, so list the failed ones from the CLI:

```bash
bunx convex data _scheduled_functions --prod --format jsonl | grep announceIfStillPublic | grep failed
```

`--format jsonl` matters: the default table pads the `args` column to the
widest row, and a Slack or Discord job carries a whole post there, so a
terminal cuts every line off before `name` and `state`.

For each of those jobs whose post is still public, run
`posts/action:sendSlackNotification` and `sendDiscordNotification` from the
dashboard with the post's `postId`, `title`, `content` and `category`. Only
those: a job that ran before the rollback landed has already announced its
post, and Slack cannot take a duplicate back.

A failed job also created none of its post's mention notifications. Recreating
one also sends it to the browsers its recipient subscribed. To recreate them
for a failed job, or for a post the #29 note above
names, skip the post unless it is still public. If
`posts/announce:notifyMentionedUsers` is deployed, run it with the post's
`postId`: it checks both that and who is already notified. Otherwise run
`notifications/mutation:createNotification` once per mentioned user other than
the author, skipping anyone who already holds a `MENTIONED` notification for
the post without a `commentId`.

## The old address

`crossplatformkorea.hyo.dev` is still connected to the same Hosting site, and
`firebase.json` cannot tell two addresses apart. So the first script in
`apps/web/index.html` sends visitors from there to the same page on
`crossplatformkorea.com`. GitHub sign-in needs this: it returns only to `SITE_URL`.

## The key that encrypts members' OpenAI keys

`apiKeys.encryptedKey` is encrypted with `CHAT_KEY_SECRET`, a variable on the
Convex deployment. Three things follow:

- Set it before this code reaches a deployment. Without it, members cannot save
  a key or chat, and see only a general error.
- Changing it makes every stored key unreadable. Members then see a message
  asking them to enter their key again; nothing else breaks.
- Keys stored before the encryption was added are plain base64 until this has
  run once. It reports counts only and is safe to repeat:

  ```bash
  bunx convex run chats/migrations:encryptApiKeys --prod
  ```

**Do not roll Convex back past the commit that added this; fix forward.** The
older `getApiKey` cannot decode an encrypted key and throws, which takes down
`/chatgpt` for everyone who has one. The same commit writes
`pushSubscriptions.sessionId`, so the older schema is refused anyway. Rolling
back Hosting alone is safe, except that the older page sends no sign-in token
and every new chat message stays unanswered until Hosting moves forward again.

## Previews

`.github/workflows/deploy-preview.yml` builds a PR bundle and publishes it to a
Firebase preview channel.

When the repository secret `CONVEX_PREVIEW_DEPLOY_KEY` is set — a **Preview**
deploy key from the Convex dashboard, not the production one — the workflow
builds against a Convex preview deployment named `pr-<number>`, so a change to
a backend function is exercised by the preview that contains it.

`--preview-name` reuses the deployment across pushes. `--preview-create` is the
variant that deletes and recreates it, which would discard whatever a reviewer
signed in and seeded on the previous commit.

**The workflow checks the key's shape itself, and has to.** The CLI guards only
`--preview-create`: given `--preview-name` and a key that is not a preview key,
it ignores the flag and deploys to whatever that key points at. A production
key in `CONVEX_PREVIEW_DEPLOY_KEY` — the secret's name is the only thing
claiming otherwise — would push an unmerged PR's functions and schema to
production, from a `pull_request` event, with a green job and no error. The
detection step rejects anything whose prefix is not `preview:<team>:<project>`.

Two things to expect before turning it on:

- The deployment starts empty, so the preview stops showing real content. That
  is the trade for it no longer lying about the backend.
- It also starts with no environment variables beyond the project's preview
  defaults. The backend reads `AUTH_RESEND_KEY`, `VAPID_PRIVATE_KEY`,
  `VITE_VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`, `CHAT_KEY_SECRET` and `SITE_URL`; `convex deploy` succeeds without them
  and the features that need them then fail at runtime. Without `AUTH_GITHUB_ID`
  and `AUTH_GITHUB_SECRET` the deploy itself fails. Set preview defaults in the
  Convex dashboard first. GitHub sign-in returns only to `SITE_URL`, so in a
  preview use an emailed code.

Convex deletes preview deployments a few days after they are created — five on
the free plan — so no cleanup job is needed. It is age-based, not idleness:
a long-lived PR loses its preview mid-review and the next push recreates it
empty.

With the secret unset the workflow falls back to building against
`VITE_CONVEX_URL`, the previous behaviour. In that mode a preview runs new
client code against functions that are already deployed, so a PR adding an
argument to a query shows that call failing in its own preview until it merges.
That is expected, not a defect in the change.
