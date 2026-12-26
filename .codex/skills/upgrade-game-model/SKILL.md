---
name: upgrade-game-model
description: "Run Cross-Platform Korea's full upgrade pass after a new AI model ships: check React, Vite, Tailwind, Convex, Docusaurus and every other version, re-read the site, the backend, the docs and the workflows, prove and fix defects, repeat until two rounds are clean, then merge and deploy. Use when asked for upgrade-game-model, when a new model is out, or to go over the whole repository again."
---

# Upgrade Game Model

A stronger model finds defects the previous one missed. Run this once per new
model over the whole repository, not a diff. The name is shared with the
maintainer's other projects; there is no game or model code here to look for.

Finished means proven fixes, merged and deployed, with the repository on a
clean, up-to-date `main` and no branches left over. A list of ideas is not
finished. `$loop-enhance` is the other pass: it uses the project as its users do,
at any time.

## Authority

Invocation authorizes edits, commits, one topic branch, one PR, its squash merge
when every check is green, and the deploy that a push to `main` starts. Keep working through ordinary
choices and record them in the PR. These still need the maintainer:

- any write to production: posts, comments, likes, votes, profiles, emails, and Convex
  data or variables;
- entering a password or an emailed code, and changing how members sign in;
- a new feature, a removed one, or a change to the brand;
- announcements, new issues, and work that belongs to someone else's open PR.

## 1. Take Stock

1. `git status`, stashes and branches first. Someone may be halfway through
   something: do not delete, stash or commit work you did not make, and use a
   separate worktree when the checkout holds any. Then fetch and create a
   `feat/<kebab-case>` branch from `origin/main`.
2. Read `AGENTS.md`, `CONTRIBUTING.md`, `docs/deployment.md` and `$project-workflows`, `.github/workflows` and the last release notes. They outrank
   this file where they disagree; then correct this file.
3. Read the previous pass: merged PRs whose body names this skill, with what they
   left open. Then open issues, open PRs, security alerts and failed runs on
   `main`. A macOS job that never got a runner is not a defect.
4. Run the checks in section 6 and keep the results. Fix what already fails first.
   A check that cannot run here is unverified, not passed.

## 2. Check Versions

Read the vendors' own release notes since the version in the repository. A search
summary or memory is not a source.

| What | Declared in |
| --- | --- |
| React, Vite, Tailwind, router, editor | `apps/web/package.json` |
| Convex, `@convex-dev/auth` and other components | `package.json`, `convex/convex.config.ts` |
| Docusaurus | `apps/docs/package.json` |
| TypeScript, ESLint | root and app manifests |
| Bun, Node, GitHub Actions | `package.json`, `CONTRIBUTING.md`, `.github/workflows` |

For each: current version, latest stable, what it breaks, and one decision.

- **Take it** when users keep their minimum versions and all checks pass. Change
  the pin, lock file, CI, examples and guides together.
- **Ask first** when it raises a user's minimum version, or is a new major of
  something users see. Prepare the migration note.
- **Hold it** when something upstream blocks it, and name the blocker beside the
  pin. Check every existing hold: the blocker may be gone.

Run `bun outdated` in each workspace and `bun audit`: GitHub shows no alerts for a Bun
lock file. Fix by `overrides`, then compare the docs build with one made before. A new
major of a framework is a job of its own: finish the rest first.

## 3. Audit

Give one independent read-only auditor each area, all at once, with the commit but
not your suspicions. Where the host has no subagents, take them one after another.

| Area | Look for |
| --- | --- |
| `convex`: posts, comments, showcases, feature requests, files | Who may call this, what a private draft leaks, counts that drift, work that grows with the table |
| `convex`: members, sign-in, users, notifications, chats, HTTP routes | Identity links, rate limits, secrets in answers or logs, somebody else's data |
| `apps/web`: pages and forms | Lost input, states that never finish, old data after a live update, focus, both languages |
| `apps/web`: shell, service worker, push, caching, previews | Old tabs after a deploy, offline, what search engines and link previews see |
| `apps/docs` | Commands that fail, dead links, pages missing in one language |
| `.github`, `firebase.json`, `tests`, `docs`, `.codex` | Order of deploys, permissions, a check that cannot fail, a guide that is out of date |

Ask for defects with proof: `file:line`, the exact steps that trigger it, the wrong
result, why no other guard prevents it, the smallest fix and the test to add. "No
defects found" is a valid result. Also ask them to break the source on purpose:
tests that still pass are too weak.

Check every finding yourself. Drop what cannot be reproduced, what the docs state
as a decision, and matters of taste. A bug in one place is usually a class:
posts, comments, showcases, feature requests and profiles, both languages, both themes, phone and desktop.

## 4. Fix

- Write the test first and see it fail on the old code. For code no test reaches,
  record what you ran instead.
- Fix the cause with the smallest change that keeps the public API. Check that a
  fix does not undo something done on purpose (`git log -S`).
- Subagents leave changes uncommitted. Read the whole diff yourself; their report
  is not proof.
- Improve as well as repair: clearer errors, shorter guides, missing tests, dead
  files removed after a search proves nothing uses them. Skip a change that nobody
  would notice.

## 5. Repeat Until Clean

After each batch rerun the checks for the touched paths and audit again with fresh
auditors, since one that saw the first version defends it. Change the angle each
round:

1. each area from the files;
2. the complete diff, only for what it removed, narrowed or broke;
3. flows with two members and two tabs: sign in, write, mention, notify, edit, delete, sign out in the other tab;
4. the site that is live now against the new `convex` functions, since old tabs stay open;
5. the PR's own claims, each proven again at the head commit.

Stop after two consecutive full rounds with nothing to fix. Do not invent findings
to fill them.

## 6. Checks

```sh
bun install --frozen-lockfile
bun run test
bun run lint
bun run tsc
bun run build:web        # not at the same time as lint
bun run build:docs
git diff --check
```

For `convex` changes also run the production dry run that `$loop-review` describes.

Then use it on a throwaway local server, which touches no deployment (macOS):

```sh
S=.codex/skills/upgrade-game-model/scripts
$S/website-local.sh start                          # prints the address and its folder
$S/website-compare.sh seed <folder>                # test content, once per folder
$S/website-compare.sh build <folder> before        # on main
$S/website-compare.sh build <folder> after         # on the branch
$S/website-compare.sh styles <folder> before after # computed styles that differ
$S/website-compare.sh use <folder> after           # writes, comments, votes, deletes
$S/website-auth.sh <folder>                        # every way to sign in; needs a fresh folder
$S/website-local.sh stop <folder>
```

Commit before you switch to `main` for the "before" build, or your changes come along.
`website-compare.sh` and `website-auth.sh` need Playwright, which is not a dependency
here: they use the one in a `cpk-ui` checkout beside this repository, or the folder in
`PLAYWRIGHT`. Run `website-auth.sh` after every change to sign-in. GitHub and the mail
server are stand-ins there; a real account stays for the maintainer to try.

## 7. Ship

Before the merge, in the PR:

- A new Convex variable is set on production first, with the maintainer.
- Correct this file where the run showed a wrong or missing step. What only shows
  after the merge gets a small PR of its own.

Then:

1. Open one PR and name this skill in its body, so the next pass finds it. List the
   fixes by effect on a user, the version table, and what stays unverified.
2. When the checks are green, read the review comments and fix the real ones. If
   the review bot is rate limited, say so and read the diff once more yourself.
3. Squash merge with `--delete-branch` and `--match-head-commit <sha>`. Never skip
   hooks and never turn on auto-merge.
4. Watch the runs that this merge starts; the `paths` of each workflow say which.
   `apps/web` and `convex` deploy Convex first and then Hosting, `apps/docs` deploys the
   docs, and skills or notes alone deploy nothing.
5. Confirm it from outside: open https://crossplatformkorea.com, a post,
   https://doc.crossplatformkorea.com and the old address `crossplatformkorea.hyo.dev`,
   and look for console errors. Read only.
6. Run a data migration after the deploy, twice: the second run should find nothing.

## 8. Finish

1. Close your own or a bot's PRs that the merge replaced, and issues that the release
   fixed, each with a short comment that names the version. Somebody else's PR is the
   maintainer's decision.
2. Delete this pass's branch here and on GitHub. Delete another leftover branch only
   when its tip now is the head commit of its merged PR
   (`gh pr view <branch> --json state,headRefOid`). Leave every other one and name it
   in the report.
3. Stop the servers, simulators and browser tabs you started, and remove temporary
   folders and your worktree. Return to `main` and fast-forward it: `git status` is
   clean and `HEAD` equals `origin/main`. A checkout that held someone's work before
   you came stays exactly as it was; say so in the report.
4. Report in the language of the request: what got better and why it matters,
   what is live with its link, what was not verified, and what waits for a decision.

## Lessons

- **Old tabs stay open.** Convex deploys before the site, so a changed function must still
  accept what the previous site sends.
- **Never change or delete `CHAT_KEY_SECRET`** on production. Members' stored keys cannot be
  read without it. Keep `JWT_PRIVATE_KEY` and `JWKS` while a rollback is possible.
- **Try a Convex deploy first:** `bunx convex deploy --dry-run --yes` checks the schema
  against the real data and changes nothing.
- **The lock file must stay version 1**, which the Bun version in CI reads. Never edit it by
  hand or stop `bun install` halfway: half a `node_modules` looks like failing tests.
- **Check with two members at once.** Many bugs appear only when someone else changes the
  data.
- **A changed login needs a second reader.** All tests passed while old tabs signed new
  sessions out, and while a code sent to a stored address opened an empty account. Ask for
  each order of sign-ins, old tabs and no connection.
- **"It works for me" can be the old version, or the other address.** Count rows on
  production instead, without personal data: `bunx convex data accounts --prod --component
  authGithub`.
- **Open the built site after a build tool change.** With two copies of React installed,
  types, tests and the build passed and the page stayed empty.
- **In Tailwind 4, CSS outside a layer beats every utility class,** and a utility beats the
  `hover:` of a class in `@layer components`.
- **Do not publish more than was asked.** A sitemap change nearly submitted every member's
  profile to search engines.
