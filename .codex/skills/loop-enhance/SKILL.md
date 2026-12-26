---
name: loop-enhance
description: "Go round the Cross-Platform Korea site and docs again and again, each round as a different person who uses them (first visitor, new member, two members at once, screen reader user, member with bad luck, administrator, docs reader, contributor), find what is broken, awkward or missing, check that it was not intended, fix its cause and prove it. Use when the user runs loop-enhance with or without a number, or asks to keep going round the site to repair and improve it. Default ten rounds."
---

# Loop Enhance

One round uses Cross-Platform Korea the way one real person does, notices what stops or slows
them, fixes the cause and uses it again. The maintainer should never be the first
to hit a guide that does not work or an error that explains nothing. Nor should a
round "repair" something that was built that way on purpose.

`loop-enhance 3` runs three rounds and no number runs ten, continuing after the
last round in the log. `loop-enhance 5 from 1` starts at a chosen round.
`$upgrade-game-model` is the other pass: once per new model, over versions and a
read of all the code.

## Authority

Invocation authorizes edits, tests, local runs and local commits on the skill's
own branch. Push, PR, merge and release only when the request says so, through
`$loop-review` and `$ship-release`.

These wait for the maintainer, written up as a proposal while the rounds go on:

- any write to production: posts, comments, likes, votes, profiles, emails, and Convex
  data or variables;
- entering a password or an emailed code, and changing how members sign in;
- a new feature, a removed one, or a change to the brand;
- announcements, new issues, and work that belongs to someone else's open PR.

## Prepare

1. Fetch. When the log shows an interrupted run, go on in its branch and worktree.
   Otherwise start a new `feat/<kebab-case>` branch from `origin/main`. If the checkout holds
   someone's unfinished work, leave it alone and use a separate worktree.
2. Read `AGENTS.md`, `CONTRIBUTING.md`, `docs/deployment.md` and `$project-workflows`.
3. List the open PRs and issues, so no round redoes work in flight.
4. Open the log, `tmp/loop-enhance/log.md` in the main checkout (Git ignores it;
   `git worktree list` shows the main checkout first; update an old `main` there). Read what earlier runs
   tried, left for later and asked, and the maintainer's answers.

Write to the log after every step, so an interrupted run resumes from it: branch
and worktree, round, person, what was run, each finding with its verdict, the fix
and its proof, what is left.

## Who Plays Each Round

After round 8 start again at the top, and give the person another task than last
time.

| Round | Person | What they do in one visit |
| --- | --- | --- |
| 1 | First visitor on a phone | Arrive from a search result on a post, a profile and a wrong address. Read, look around, change language and theme, find out how to join |
| 2 | New member | Sign in, land where they were going, fill in the profile, write a first post with a picture, code and a mention, save a draft, publish, edit, delete |
| 3 | Two members at once | Both comment, like, vote, edit and delete on the same post, request and showcase, with both screens open |
| 4 | Keyboard and screen reader user | The same work without a pointer, in dark mode, at 200% zoom and with reduced motion |
| 5 | Member with bad luck | Lose the network while posting, press twice, leave an old tab open across a new build, a session that ended, a picture that is too large, very long text |
| 6 | Administrator | Moderation of posts and showcases, and the `/admin` routes of `convex/http.ts` for scheduled posts, with a right, a wrong and a missing key |
| 7 | Docs reader | Follow one page and one blog post of `apps/docs` to the end in Korean and in English: links, commands, pictures, search |
| 8 | Contributor and maintainer | Set up from `CONTRIBUTING.md`, then take five leads others left behind |

Rounds 1 and 7 may read the live sites. Rounds 2 to 6 play on a throwaway local server
with made-up members, never on production:

```sh
S=.codex/skills/upgrade-game-model/scripts
$S/website-local.sh start          # prints the address, a sign-in line and its folder
$S/website-local.sh stop <folder>
```

It signs members in with a shortcut, so for the sign-in step of round 2 run
`website-auth.sh` on a fresh folder: it uses the real forms, with stand-ins for GitHub
and the mail server. For round 6 the `/admin` routes are on http://127.0.0.1:3211 and the
key is `local`. The server runs a copy of `convex`: stop and start it after a change
there, or you test the old code.

Round 8 finds its leads here. A hit is a lead, not a finding:

```sh
# Jobs that fail on main, and source files that keep getting fixed
gh run list --branch main --status failure --limit 60 --json workflowName \
  --jq 'group_by(.workflowName) | map("\(length) \(.[0].workflowName)")[]'
git log --since='6 months ago' -E --grep='^fix' --name-only --format= -- apps/web/src convex tests |
  sed '/^$/d' | sort | uniq -c | sort -rn | head -10
# Workarounds and skipped tests
git grep -nIiwE 'workarounds?|work around|FIXME|HACK|TODO|until [a-z]+ (ships|fixes|supports|lands)' -- apps/web/src convex tests
git grep -nIwE '(it|test|describe)\.(skip|todo)|@Ignore|XCTSkip' -- apps/web/src convex tests
# Dropped attempts, and issues closed without a fix
gh pr list --state closed --search 'is:unmerged -author:app/dependabot'
gh issue list --state closed --search 'reason:"not planned"'
```

## One Round

1. **Use it.** Really run the thing; reading the code is not a round. What this
   machine cannot run is unverified, never passed.
2. **Look.** Write down each place where the person had to stop, guess, search
   elsewhere, or got a wrong result. Ask:

   | Ask | It is wrong when |
   | --- | --- |
   | Do I know what to do next? | a step is missing, out of date, or two pages disagree |
   | Does the error help? | it does not name what failed and what to change |
   | Is it needed? | a setting, step, file or paragraph serves nobody |
   | Is what I wrote safe? | text, a draft or a picture is lost without a word |
   | Can the wrong person do this? | a check exists only on the screen and not in `convex` |
   | Is the other screen right? | a second member sees old or impossible data |
   | Can everybody use it? | no name, no focus, or a state shown by color alone |

3. **Ask whether it is intended**, as the next section says, before any edit that
   changes behavior or removes a fact, step or caveat from a guide. Clearer
   wording or an added test needs no such check.
4. **Fix the cause**, worst first. Ask which rule let it happen and look for the
   same fault everywhere else: posts, comments, showcases, feature requests and profiles, both languages, both themes, phone and desktop. Fix them together, and change the
   guide with the code.
5. **Prove it.** Repeat the step that failed, on what you just built and not on an
   older package or server. A code fix has a test that fails on
   the old code. Run the checks below that cover the touched paths.
6. **Teach it.** A fault no check caught gets a test or an audit. A request the
   maintainer had to repeat gets a rule in `AGENTS.md`. A limit that still stands
   gets its blocker named beside the code.
7. **Commit** that one fix with what it teaches, alone and with its reason, so it can
   be taken back alone.

A round is over when its person finished the task or was blocked, and everything
written down has a verdict. What does not fit goes to the log for the next visit.

A round with nothing to fix is a good round: log what was used and go on. Never
invent a finding, restyle working code, or undo an earlier round's fix. When two
findings conflict or a fix fails twice, leave that item and report it.

## Is It Intended?

Odd is not the same as wrong. Find out why it is that way:

```sh
git log -S'<the exact code>' --format='%h %cs %s' -- <file>   # who added it, and when
gh pr list --state all --search '<commit hash>'               # what the PR said
```

Then read the comment beside it, the tests that pin it, the guides, the release
notes, the issues that name it and the log. When the reason is an upstream bug or
a vendor's rule, read the vendor's current page or source too. Decide:

| What the search shows | What to do |
| --- | --- |
| It loses something a member wrote, or it breaks what its docs promise and a test, a release note or the vendor confirms the docs | Fix it |
| It was decided, and the reason holds | Leave the code. If the reason was hard to find, write it beside the code |
| It was decided, but the reason is gone | Run the very case it was made for without it, then fix it. If that cannot run here, ask |
| Current `main` already solves it, or the lead was wrong | Drop the lead and log why |
| Its docs and code disagree and nothing says which is right, or nobody wrote why | Leave the code. Ask: what you saw, the change you would make, and what it could break |

A question does not stop the run: log it and go on. An existing test that fails
after a fix is a sign of intent. Change what it expects only when our docs or the
vendor prove it wrong, and name it in the report.

Decided already, so do not "repair" these:

- A published post waits five minutes before Slack and Discord hear of it
  (`convex/posts/announce.ts`).
- Actions that need an account stay enabled and lead to sign-in.
- The old `authAccounts` table stays: `convex/members.ts` finds members of Convex Auth 1
  through it.
- Members' profiles are not submitted to search engines.
- `css-what` and `domutils` stay where they are: a forced major breaks Docusaurus.

## Checks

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

## Stop

Stop when the requested rounds were played. If the last one changed something,
play that person once more on what it touched. A round blocked by a missing device
or account counts only for the part that ran.

1. Correct this file where a round showed a wrong or missing step, and commit it.
2. Run every check above over the branch.
3. Have a fresh reviewer, a subagent where the host has one, read the final diff
   without your reasons and list every behavior and fact it changes, removes or
   narrows. Take back each one the log cannot justify.
4. Stop the servers, simulators and browser tabs you started, and remove temporary
   folders, but keep the log. With no commits, remove the worktree if you made one,
   then delete the branch; a checkout you switched goes back to `main`. Otherwise
   leave the branch for the maintainer, unless the request said to ship it.

Report in the language of the request: what got better for whom, one line per
round; every behavior that changed; the questions about intent; what is
unverified; the proposals that wait; and the branch name.
