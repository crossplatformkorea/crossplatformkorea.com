import { QueryCtx } from '../_generated/server';
import { Id } from '../_generated/dataModel';
import { MAX_MENTIONS } from '../validators';

/**
 * Display names are GitHub-style (letters, digits, hyphens) once a member edits
 * their profile, but one created from a provider keeps the provider's name, so
 * match any letters rather than ASCII `\w`. The lookbehind keeps the domain of an
 * email address or an npm scope from reading as a mention.
 */
const MENTION_REGEX =
  /(?<![\p{L}\p{N}_./-])@([\p{L}\p{N}_](?:[\p{L}\p{N}_-]*[\p{L}\p{N}_])?)(?![\p{L}\p{N}_/])/gu;

// 텍스트에서 멘션 추출
export function extractMentions(text: string): string[] {
  const mentions = new Set<string>();
  for (const match of text.matchAll(MENTION_REGEX)) {
    mentions.add(match[1]);
  }
  return [...mentions];
}

/** The exact name first: older names can differ from another only by case. */
async function findByDisplayName(ctx: QueryCtx, displayName: string) {
  return (
    (await ctx.db
      .query('userProfiles')
      .withIndex('by_display_name', (q) => q.eq('displayName', displayName))
      .first()) ??
    (await ctx.db
      .query('userProfiles')
      .withIndex('by_display_name_lower', (q) =>
        q.eq('displayNameLower', displayName.toLowerCase()),
      )
      .first())
  );
}

// 멘션된 displayName들을 userId로 변환
export async function resolveMentions(
  ctx: QueryCtx,
  mentionedDisplayNames: string[],
): Promise<Id<'users'>[]> {
  const userIds = new Set<Id<'users'>>();

  // 이름마다 조회가 한 번씩 필요하므로 본문 길이가 조회 수를 정하게 두지 않는다.
  for (const displayName of mentionedDisplayNames.slice(0, MAX_MENTIONS)) {
    // "@hyo님"처럼 조사가 붙으면 이름 전체로는 찾을 수 없어 영문 앞부분을 다시 본다.
    const asciiPrefix = /^[A-Za-z\d_-]+/.exec(displayName)?.[0];
    const userProfile =
      (await findByDisplayName(ctx, displayName)) ??
      (asciiPrefix && asciiPrefix !== displayName
        ? await findByDisplayName(ctx, asciiPrefix)
        : null);

    if (userProfile) {
      userIds.add(userProfile.userId);
    }
  }

  return [...userIds];
}
