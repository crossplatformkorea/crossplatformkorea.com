---
name: auth-e2e
description: Verify Cross-Platform Korea email OTP and GitHub authentication, redirect behavior, and verified-email account linking without exposing credentials or identities. Use for login regressions, provider changes, OTP email changes, or account-merge verification.
---

# Authentication E2E

Test the complete flow appropriate to the change while keeping structural and
live-provider evidence distinct.

## Invariants

- A signed-in visitor opening `/sign-in` returns to a safe requested path or
  home; it does not see an "already signed in" dead end.
- External `returnTo` values, protocol-relative paths, and recursive sign-in
  destinations are rejected.
- Email OTPs are eight digits, expire after fifteen minutes, and are never
  logged, committed, quoted, or captured in screenshots.
- Ten wrong codes in an hour close an address, and a new code does not reopen it.
- GitHub's callback is `<CONVEX_SITE_URL>/api/auth/callback/github/callback`.
- OTP and GitHub identities link only when the provider supplies the same unique
  verified email. Never merge by an unverified email, display name, or guess.

## Safe verification

Read `convex/auth.ts`, `convex/members.ts` (account linking), `convex/emailCodes.ts`,
`convex/ResendOTP.ts` and the sign-in UI. Email codes call an internal function of
Convex Auth, so check that call whenever the package is updated. Run lint, TypeScript, and the web
build. Verify redirect and form states locally without sending an email.

## Live provider lane

Sending an OTP, authorizing GitHub, signing out, or changing a production user
is live account activity. Run only the lane the user authorized. The user enters
credentials and OTPs directly; never inspect browser storage or copy them into
tools.

For account linking, compare redacted before/after counts in the exact target
deployment. A pass requires one user with that verified email and one GitHub
account pointing to them, with existing profile/content ownership preserved. If the
test cannot prove the exact deployment or unique verified email, report it as
blocked rather than passed.
