import { getAuthUserId } from '@convex-dev/auth/server';
import { mutation, type MutationCtx } from '../_generated/server';
import { ConvexError, v } from 'convex/values';
import { Doc, Id } from '../_generated/dataModel';
import { ErrorCode } from '../constants';
import {
  assertLongTextSize,
  assertShortTextSize,
  assertUrlSize,
  isSupportedLocale,
  localeValidator,
  normalizeSocialLinks,
  MAX_USERNAME_LENGTH,
  normalizeUsername,
  validateUsername,
} from '../validators';

/** Upper bound on numbered suffixes tried before falling back to a random one. */
const NAME_SUFFIX_ATTEMPTS = 20;

/**
 * Profile URLs are lowercase, so names differing only by case share an address.
 * Look the name up by its normalized key, plus the exact key for rows written
 * before that field was backfilled.
 */
async function isDisplayNameTaken(
  ctx: MutationCtx,
  displayName: string,
  userId: Id<'users'>,
): Promise<boolean> {
  const byLower = await ctx.db
    .query('userProfiles')
    .withIndex('by_display_name_lower', (q) => q.eq('displayNameLower', displayName.toLowerCase()))
    .filter((q) => q.neq(q.field('userId'), userId))
    .first();
  if (byLower) return true;

  const byExact = await ctx.db
    .query('userProfiles')
    .withIndex('by_display_name', (q) => q.eq('displayName', displayName))
    .filter((q) => q.neq(q.field('userId'), userId))
    .first();
  return byExact !== null;
}

/**
 * Pick a free display name for a profile created without the user choosing one,
 * from the sign-in name when the profile form would accept it too.
 */
async function availableDisplayName(
  ctx: MutationCtx,
  signInName: string | undefined,
  userId: Id<'users'>,
): Promise<string> {
  const base = normalizeUsername(signInName ?? '');
  if (validateUsername(base).isValid) {
    if (!(await isDisplayNameTaken(ctx, base, userId))) return base;
    for (let suffix = 2; suffix <= NAME_SUFFIX_ATTEMPTS; suffix++) {
      // Room for the suffix within the length a member may choose.
      const candidate = `${base.slice(0, MAX_USERNAME_LENGTH - 3)}-${suffix}`;
      if (!(await isDisplayNameTaken(ctx, candidate, userId))) return candidate;
    }
  }
  return `User-${Math.random().toString(36).substring(2, 10)}`;
}

/**
 * The address the sign-in provider verified. Never take it from the client: the
 * companion worker resolves post authors through `by_email`, so a caller naming
 * someone else's address could attach itself to that lookup.
 */
function accountEmail(user: Doc<'users'>): string {
  return user.email ?? `user_${user._id}@example.com`;
}

function validatedDisplayName(input: string): string {
  const normalized = normalizeUsername(input);
  const validation = validateUsername(normalized);
  if (!validation.isValid) {
    throw new ConvexError(validation.error ?? ErrorCode.DISPLAY_NAME_REQUIRED);
  }
  return normalized;
}

/**
 * The display name to store. A member created before names were normalized may
 * have one the check refuses, such as a Korean name; saving the rest of the
 * profile sends it back unchanged and must keep working.
 */
function editedDisplayName(input: string, stored: string | undefined): string {
  const unchanged = stored && input.trim() === stored.trim();
  return unchanged && !validateUsername(normalizeUsername(input)).isValid
    ? stored
    : validatedDisplayName(input);
}

// Create or update a user profile after authentication
export const createOrUpdateUser = mutation({
  args: {
    // Accepted for clients that still send them, and ignored: the email comes
    // from the account and nothing reads the provider id.
    email: v.optional(v.string()),
    githubId: v.optional(v.string()),
    name: v.optional(v.string()),
    realName: v.optional(v.string()),
    displayName: v.optional(v.string()),
    organization: v.optional(v.string()),
    description: v.optional(v.string()),
    lookingFor: v.optional(v.string()),
    expectations: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    socialLinks: v.optional(v.array(v.string())),
    locale: v.optional(v.string()), // locale 필드 추가
  },
  returns: v.object({
    profileId: v.id('userProfiles'),
    success: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    const user = userId ? await ctx.db.get(userId) : null;
    if (!userId || !user) {
      throw new ConvexError(ErrorCode.AUTH_REQUIRED);
    }

    const existingProfile = await ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    const requestedName = args.displayName?.trim();
    const displayName = requestedName
      ? editedDisplayName(requestedName, existingProfile?.displayName)
      : undefined;
    // Names from before the check can differ from another member's only by case.
    // Keeping such a name must not block the rest of the profile.
    if (
      displayName &&
      displayName !== existingProfile?.displayName &&
      (await isDisplayNameTaken(ctx, displayName, userId))
    ) {
      throw new ConvexError(ErrorCode.DISPLAY_NAME_TAKEN);
    }

    const socialLinks = normalizeSocialLinks(args.socialLinks);
    const { description, lookingFor, expectations, organization, tags } = args;
    assertShortTextSize({ name: args.realName, organization, tags }, existingProfile ?? {});
    assertLongTextSize({ description, lookingFor, expectations }, existingProfile ?? {});

    if (existingProfile) {
      const updateFields: Partial<Doc<'userProfiles'>> = {};
      if (displayName) {
        updateFields.displayName = displayName;
        // The profile page looks people up by this key; a rename that leaves it
        // behind breaks the member's own URL.
        updateFields.displayNameLower = displayName.toLowerCase();
      }
      if (args.description !== undefined) updateFields.description = args.description;
      if (args.realName !== undefined) updateFields.name = args.realName;
      if (args.organization !== undefined) updateFields.organization = args.organization;
      if (args.lookingFor !== undefined) updateFields.lookingFor = args.lookingFor;
      if (args.expectations !== undefined) updateFields.expectations = args.expectations;
      if (args.tags !== undefined) updateFields.tags = args.tags;
      if (socialLinks !== undefined) updateFields.socialLinks = socialLinks;

      if (Object.keys(updateFields).length > 0) {
        await ctx.db.patch(existingProfile._id, updateFields);
      }

      return { profileId: existingProfile._id, success: true };
    }

    const newDisplayName = displayName ?? (await availableDisplayName(ctx, args.name, userId));
    const profileId = await ctx.db.insert('userProfiles', {
      userId,
      email: accountEmail(user),
      displayName: newDisplayName,
      displayNameLower: newDisplayName.toLowerCase(),
      name: args.realName, // 실명
      organization: args.organization, // 소속
      description: args.description || '',
      lookingFor: args.lookingFor,
      expectations: args.expectations,
      tags: args.tags,
      socialLinks,
      locale: isSupportedLocale(args.locale) ? args.locale : undefined,
    });

    return { profileId, success: true };
  },
});

// locale만 업데이트하는 가벼운 mutation
export const updateUserLocale = mutation({
  args: {
    locale: localeValidator,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error('Authentication required');
    }

    // 사용자 프로필 조회
    const userProfile = await ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .unique();

    if (!userProfile) {
      throw new Error('User profile not found');
    }

    // 값이 같으면 쓰지 않는다. 같은 값으로 patch 해도 이 문서를 읽는 구독이
    // 무효화되어 currentUser/getProfile이 재실행되고, 그것이 다시 이 mutation을
    // 부르는 순환이 된다.
    if (userProfile.locale === args.locale) {
      return null;
    }

    // locale만 업데이트
    await ctx.db.patch(userProfile._id, {
      locale: args.locale,
    });

    return null;
  },
});

export const updateProfile = mutation({
  args: {
    displayName: v.string(),
    description: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    githubId: v.optional(v.string()), // accepted from older clients, ignored
    socialLinks: v.optional(v.array(v.string())),
    tags: v.optional(v.array(v.string())),
    lookingFor: v.optional(v.string()),
    expectations: v.optional(v.string()),
    locale: v.optional(v.string()), // locale 필드 추가
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error('Authentication required');
    }

    // 사용자 프로필 조회
    const userProfile = await ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .unique();

    if (!userProfile) {
      throw new Error('User profile not found');
    }

    const displayName = editedDisplayName(args.displayName, userProfile.displayName);
    const { description, lookingFor, expectations, tags, avatarUrl } = args;
    assertShortTextSize({ tags }, userProfile);
    assertLongTextSize({ description, lookingFor, expectations }, userProfile);
    assertUrlSize({ avatarUrl }, userProfile);

    if (
      displayName !== userProfile.displayName &&
      (await isDisplayNameTaken(ctx, displayName, userId))
    ) {
      throw new ConvexError(ErrorCode.DISPLAY_NAME_TAKEN);
    }

    // 프로필 업데이트
    await ctx.db.patch(userProfile._id, {
      displayName,
      displayNameLower: displayName.toLowerCase(),
      description: args.description,
      avatarUrl: args.avatarUrl,
      socialLinks: normalizeSocialLinks(args.socialLinks),
      tags: args.tags,
      lookingFor: args.lookingFor,
      expectations: args.expectations,
      ...(isSupportedLocale(args.locale) ? { locale: args.locale } : {}),
    });

    return null;
  },
});

/**
 * 사용자 프로필이 없으면 자동으로 생성하는 함수
 * 사용자가 로그인한 후 프로필이 없을 때 자동 호출됨
 */
export const ensureUserProfile = mutation({
  args: {},
  returns: v.union(
    v.object({
      profileId: v.id('userProfiles'),
      success: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    // 인증된 사용자 ID 가져오기
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return null; // 인증되지 않은 경우 아무것도 하지 않음
    }

    // 사용자 정보 가져오기
    const user = await ctx.db.get(userId);
    if (!user) {
      return null; // 사용자가 없으면 아무것도 하지 않음
    }

    // 기존 프로필 확인
    const existingProfile = await ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();

    if (existingProfile) {
      return {
        profileId: existingProfile._id,
        success: true,
      };
    }

    // GitHub 이름은 이미 쓰이고 있을 수 있다. 그대로 저장하면 두 사람이 같은
    // 프로필 주소를 공유하게 되므로 비어 있는 이름을 고른다.
    const displayName = await availableDisplayName(ctx, user.name, userId);

    // 프로필 생성
    const profileId = await ctx.db.insert('userProfiles', {
      userId,
      email: accountEmail(user),
      displayName,
      displayNameLower: displayName.toLowerCase(),
      avatarUrl: user.image,
    });

    return {
      profileId,
      success: true,
    };
  },
});
