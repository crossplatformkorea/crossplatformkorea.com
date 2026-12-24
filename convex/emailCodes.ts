import { HOUR, MINUTE, RateLimiter } from '@convex-dev/rate-limiter';
import { ConvexError, v } from 'convex/values';
import { components, internal } from './_generated/api';
import { action, internalMutation, mutation } from './_generated/server';
import { ErrorCode } from './constants';
import { memberForEmail, normalizeEmail, rememberEmail, sessionLifetime } from './members';
import { sendCodeEmail } from './ResendOTP';
import { randomDigits, sha256Hex } from './utils/otp';
import { localeValidator } from './validators';

// Convex Auth 2 can email a sign-in link but not a code. A link has to be opened
// in the browser that asked for it; a code also works when the mail is on a phone.

const CODE_LIFETIME = 15 * MINUTE;

const limiter = new RateLimiter(components.rateLimiter, {
  sendEmailCode: { kind: 'token bucket', rate: 10, period: HOUR },
  wrongEmailCode: { kind: 'token bucket', rate: 10, period: HOUR },
});

/** Email a sign-in code. It replaces the one sent before. */
export const sendEmailCode = action({
  args: { email: v.string(), locale: localeValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const email = normalizeEmail(args.email);
    if (email.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(email)) {
      throw new ConvexError(ErrorCode.EMAIL_INVALID);
    }
    const code = randomDigits(8);
    await ctx.runMutation(internal.emailCodes.save, { email, codeHash: await sha256Hex(code) });
    await sendCodeEmail(args.locale, email, code);
    return null;
  },
});

export const save = internalMutation({
  args: { email: v.string(), codeHash: v.string() },
  returns: v.null(),
  handler: async (ctx, { email, codeHash }) => {
    if (!(await limiter.limit(ctx, 'sendEmailCode', { key: email })).ok) {
      throw new ConvexError(ErrorCode.TOO_MANY_ATTEMPTS);
    }
    const previous = await ctx.db
      .query('emailCodes')
      .withIndex('by_email', (q) => q.eq('email', email))
      .unique();
    if (previous) await ctx.db.delete(previous._id);
    const expiresAt = Date.now() + CODE_LIFETIME;
    const id = await ctx.db.insert('emailCodes', { email, codeHash, expiresAt });
    await ctx.scheduler.runAt(expiresAt, internal.emailCodes.expire, { id });
    return null;
  },
});

export const expire = internalMutation({
  args: { id: v.id('emailCodes') },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if (await ctx.db.get(id)) await ctx.db.delete(id);
    return null;
  },
});

/**
 * Exchange a code for a session. A wrong code is returned, not thrown: an error
 * would undo counting the attempt.
 */
export const signInWithEmailCode = mutation({
  args: { email: v.string(), code: v.string() },
  returns: v.union(
    v.object({
      status: v.literal('complete'),
      tokens: v.object({
        accessToken: v.string(),
        refreshToken: v.string(),
        refreshTokenExpiresAt: v.number(),
        userId: v.string(),
      }),
    }),
    v.object({
      status: v.literal('error'),
      error: v.union(v.literal('INVALID_CODE'), v.literal('TOO_MANY_ATTEMPTS')),
    }),
  ),
  handler: async (ctx, args) => {
    const email = normalizeEmail(args.email);
    if (!(await limiter.check(ctx, 'wrongEmailCode', { key: email })).ok) {
      return { status: 'error' as const, error: 'TOO_MANY_ATTEMPTS' as const };
    }
    const sent = await ctx.db
      .query('emailCodes')
      .withIndex('by_email', (q) => q.eq('email', email))
      .unique();
    if (!sent || sent.expiresAt < Date.now() || sent.codeHash !== (await sha256Hex(args.code))) {
      await limiter.limit(ctx, 'wrongEmailCode', { key: email });
      return { status: 'error' as const, error: 'INVALID_CODE' as const };
    }
    await ctx.db.delete(sent._id);
    await limiter.reset(ctx, 'wrongEmailCode', { key: email });

    const userId = await memberForEmail(ctx, email);
    await rememberEmail(ctx, email, userId);

    // Convex Auth has no public way to add a sign-in method yet. This is what its
    // own methods call after they verify someone, so check it on every update.
    const tokens = await ctx.runMutation(components.auth.public._internal_dangerous_signIn, {
      claims: { method: 'emailCode', profile: { email } },
      componentPath: 'emailCode',
      userId,
      ...sessionLifetime,
    });
    return { status: 'complete' as const, tokens };
  },
});
