import { mutation } from '../_generated/server';
import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { ErrorCode, SHOWCASE_CATEGORIES } from '../constants';
import { Id } from '../_generated/dataModel';
import {
  assertLongTextSize,
  assertShortTextSize,
  assertUrlSize,
  showcaseValidator,
  hasAtLeastOneUrl,
  ensureHttpsPrefix,
} from '../validators';
import { internal } from '../_generated/api';

// 새 쇼케이스 생성
export const createShowcase = mutation({
  args: showcaseValidator,
  returns: v.id('showcases'),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError(ErrorCode.AUTH_REQUIRED);
    }

    // Validate title (required, non-empty)
    if (!args.title.trim()) {
      throw new ConvexError(ErrorCode.SHOWCASE_TITLE_REQUIRED);
    }

    // Validate category (must be valid)
    const validCategory = SHOWCASE_CATEGORIES.some((cat) => cat.key === args.category);
    if (!validCategory) {
      throw new ConvexError(ErrorCode.SHOWCASE_CATEGORY_INVALID);
    }

    // Validate image URL (required)
    if (!args.imageUrl.trim()) {
      throw new ConvexError(ErrorCode.SHOWCASE_IMAGE_REQUIRED);
    }

    // Ensure at least one URL is provided
    if (!hasAtLeastOneUrl(args.websiteUrl, args.appStoreUrl, args.playStoreUrl)) {
      throw new ConvexError(ErrorCode.SHOWCASE_LINK_REQUIRED);
    }

    // Format URLs with https:// prefix
    const websiteUrl = args.websiteUrl ? ensureHttpsPrefix(args.websiteUrl) : undefined;
    const appStoreUrl = args.appStoreUrl ? ensureHttpsPrefix(args.appStoreUrl) : undefined;
    const playStoreUrl = args.playStoreUrl ? ensureHttpsPrefix(args.playStoreUrl) : undefined;
    const imageUrl = ensureHttpsPrefix(args.imageUrl);

    // Convert otherLinks string to array before inserting
    const otherLinksArray = args.otherLinks
      ? args.otherLinks
          .split(',')
          .filter((link) => link.trim())
          .map((link) => ensureHttpsPrefix(link.trim()))
      : undefined;

    const title = args.title.trim();
    const tags = args.tags?.map((tag) => tag.trim());
    assertShortTextSize({ title, tags });
    assertLongTextSize({ description: args.description });
    assertUrlSize({
      appStoreUrl,
      playStoreUrl,
      websiteUrl,
      otherLinks: otherLinksArray,
      imageUrl,
    });

    // 새 쇼케이스 생성
    const showcaseId = await ctx.db.insert('showcases', {
      title,
      description: args.description,
      category: args.category,
      appStoreUrl,
      playStoreUrl,
      websiteUrl,
      otherLinks: otherLinksArray,
      tags,
      imageUrl,
      userId,
      featured: false,
      likeCount: 0,
      likedBy: [],
      viewCount: 0,
    });

    return showcaseId;
  },
});

// 쇼케이스 업데이트
export const updateShowcase = mutation({
  args: {
    showcaseId: v.id('showcases'),
    ...showcaseValidator,
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError(ErrorCode.AUTH_REQUIRED);
    }

    const { showcaseId, ...inputData } = args;

    // 기존 쇼케이스 조회
    const showcase = await ctx.db.get(showcaseId);
    if (!showcase) {
      throw new Error('존재하지 않는 쇼케이스입니다');
    }

    // 권한 확인 (작성자만 수정 가능)
    if (showcase.userId !== userId) {
      throw new Error('쇼케이스 수정 권한이 없습니다');
    }

    // Validate title (required, non-empty)
    if (!inputData.title.trim()) {
      throw new ConvexError(ErrorCode.SHOWCASE_TITLE_REQUIRED);
    }

    // Validate category (must be valid)
    const validCategory = SHOWCASE_CATEGORIES.some((cat) => cat.key === inputData.category);
    if (!validCategory) {
      throw new ConvexError(ErrorCode.SHOWCASE_CATEGORY_INVALID);
    }

    // Validate image URL (required)
    if (!inputData.imageUrl.trim()) {
      throw new ConvexError(ErrorCode.SHOWCASE_IMAGE_REQUIRED);
    }

    // Ensure at least one URL is provided
    if (!hasAtLeastOneUrl(inputData.websiteUrl, inputData.appStoreUrl, inputData.playStoreUrl)) {
      throw new ConvexError(ErrorCode.SHOWCASE_LINK_REQUIRED);
    }

    // Format URLs with https:// prefix
    const websiteUrl = inputData.websiteUrl ? ensureHttpsPrefix(inputData.websiteUrl) : undefined;
    const appStoreUrl = inputData.appStoreUrl
      ? ensureHttpsPrefix(inputData.appStoreUrl)
      : undefined;
    const playStoreUrl = inputData.playStoreUrl
      ? ensureHttpsPrefix(inputData.playStoreUrl)
      : undefined;
    const imageUrl = ensureHttpsPrefix(inputData.imageUrl);

    // Convert otherLinks string to array before updating
    const otherLinksArray = inputData.otherLinks
      ? inputData.otherLinks
          .split(',')
          .filter((link) => link.trim())
          .map((link) => ensureHttpsPrefix(link.trim()))
      : undefined;

    // Prepare update data with correct types and formatting
    const updateData = {
      title: inputData.title.trim(),
      description: inputData.description,
      category: inputData.category,
      appStoreUrl,
      playStoreUrl,
      websiteUrl,
      otherLinks: otherLinksArray,
      tags: inputData.tags?.map((tag) => tag.trim()),
      imageUrl,
    };

    const { title, tags, description } = updateData;
    assertShortTextSize({ title, tags }, showcase);
    assertLongTextSize({ description }, showcase);
    assertUrlSize(
      { appStoreUrl, playStoreUrl, websiteUrl, otherLinks: otherLinksArray, imageUrl },
      showcase,
    );

    // 쇼케이스 업데이트
    await ctx.db.patch(showcaseId, updateData);

    return true;
  },
});

// 쇼케이스 삭제
export const deleteShowcase = mutation({
  args: {
    showcaseId: v.id('showcases'),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError(ErrorCode.AUTH_REQUIRED);
    }

    // 기존 쇼케이스 조회
    const showcase = await ctx.db.get(args.showcaseId);
    if (!showcase) {
      throw new Error('존재하지 않는 쇼케이스입니다');
    }

    // 권한 확인 (작성자만 삭제 가능)
    if (showcase.userId !== userId) {
      throw new Error('쇼케이스 삭제 권한이 없습니다');
    }

    // 쇼케이스와 관련된 모든 알림 삭제 - 공통 함수 사용
    await ctx.runMutation(internal.notifications.mutation.deleteNotificationsByEntity, {
      entityType: 'showcaseId',
      entityId: args.showcaseId,
    });

    // 쇼케이스 삭제
    await ctx.db.delete(args.showcaseId);

    return true;
  },
});

// 쇼케이스 좋아요 토글
export const toggleLike = mutation({
  args: {
    showcaseId: v.id('showcases'),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError(ErrorCode.AUTH_REQUIRED);
    }

    // 기존 쇼케이스 조회
    const showcase = await ctx.db.get(args.showcaseId);
    if (!showcase) {
      throw new Error('존재하지 않는 쇼케이스입니다');
    }

    // 좋아요 상태 확인
    const likedBy = showcase.likedBy || [];
    const likeCount = showcase.likeCount || 0;
    const hasLiked = likedBy.some((id: Id<'users'>) => id === userId);

    if (hasLiked) {
      // 이미 좋아요를 누른 경우 제거
      await ctx.db.patch(args.showcaseId, {
        likedBy: likedBy.filter((id: Id<'users'>) => id !== userId),
        likeCount: Math.max(0, likeCount - 1),
      });
      return false; // 좋아요 취소됨
    } else {
      // 좋아요 추가
      await ctx.db.patch(args.showcaseId, {
        // 수정: 타입 단언 사용
        likedBy: [...likedBy, userId],
        likeCount: likeCount + 1,
      });

      // 쇼케이스 작성자에게 알림 생성 (자신의 쇼케이스가 아닌 경우)
      if (showcase.userId !== userId) {
        // 좋아요를 누른 사용자의 프로필 조회
        const likerProfile = await ctx.db
          .query('userProfiles')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .first();

        const likerName = likerProfile?.displayName || 'Someone';

        // 쇼케이스 작성자의 언어 설정 조회
        const authorProfile = await ctx.db
          .query('userProfiles')
          .withIndex('by_user', (q) => q.eq('userId', showcase.userId))
          .first();

        const authorLocale = authorProfile?.locale || 'en';

        // LIKE_ON_SHOWCASE 알림 생성
        await ctx.runMutation(internal.notifications.mutation.createNotification, {
          userId: showcase.userId,
          type: 'LIKE_ON_SHOWCASE',
          showcaseId: args.showcaseId,
          triggeredById: userId,
          likerName: likerName,
          showcaseTitle: showcase.title,
          locale: authorLocale,
        });
      }

      return true; // 좋아요 추가됨
    }
  },
});

// 관리자용: 쇼케이스 추천 상태 토글 (featured)
export const toggleFeatured = mutation({
  args: {
    showcaseId: v.id('showcases'),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError(ErrorCode.AUTH_REQUIRED);
    }

    // 관리자 권한 확인 (실제 구현에서는 관리자 테이블 확인 필요)
    const isAdmin = await ctx.db
      .query('admins')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .unique();

    if (!isAdmin) {
      throw new Error('관리자 권한이 필요합니다');
    }

    // 쇼케이스 조회
    const showcase = await ctx.db.get(args.showcaseId);
    if (!showcase) {
      throw new Error('존재하지 않는 쇼케이스입니다');
    }

    // featured 상태 토글
    const isFeatured = showcase.featured || false;
    await ctx.db.patch(args.showcaseId, {
      featured: !isFeatured,
    });

    return !isFeatured; // 변경된 featured 상태 반환
  },
});

// 이미지 URL 업데이트
export const updateImageUrl = mutation({
  args: {
    showcaseId: v.id('showcases'),
    imageUrl: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new ConvexError(ErrorCode.AUTH_REQUIRED);
    }

    // 쇼케이스 조회
    const showcase = await ctx.db.get(args.showcaseId);
    if (!showcase) {
      throw new Error('존재하지 않는 쇼케이스입니다');
    }

    // 권한 확인 (작성자만 수정 가능)
    if (showcase.userId !== userId) {
      throw new Error('쇼케이스 수정 권한이 없습니다');
    }

    if (!args.imageUrl.trim()) {
      throw new ConvexError(ErrorCode.SHOWCASE_IMAGE_REQUIRED);
    }

    // 이미지 URL 업데이트
    const imageUrl = ensureHttpsPrefix(args.imageUrl.trim());
    assertUrlSize({ imageUrl }, showcase);
    await ctx.db.patch(args.showcaseId, { imageUrl });

    return true;
  },
});

// 조회수 증가 뮤테이션
export const incrementViewCount = mutation({
  args: {
    showcaseId: v.id('showcases'),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const { showcaseId } = args;

    // 쇼케이스 존재 여부 확인
    const showcase = await ctx.db.get(showcaseId);
    if (!showcase) {
      return false;
    }

    // 현재 조회수 가져오기 (없으면 0으로 시작)
    const currentViewCount = showcase.viewCount ?? 0;

    // 조회수 1 증가
    await ctx.db.patch(showcaseId, {
      viewCount: currentViewCount + 1,
    });

    return true;
  },
});
