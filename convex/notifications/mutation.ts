import { ConvexError, v } from 'convex/values';
import { mutation, internalMutation, type MutationCtx } from '../_generated/server';
import { internal } from '../_generated/api';
import { getAuthUserId } from '@convex-dev/auth/server';
import {
  getNotificationMessages,
  type NotificationType,
  type NotificationMessageParams,
  getNotificationTypeValidator,
} from '../utils';
import { notificationHref } from '../utils/notificationTarget';
import { Doc, Id } from '../_generated/dataModel';
import { ErrorCode } from '../constants';
import { currentSessionId, liveSubscriptions } from './subscriptions';

const LIKE_TYPES: ReadonlySet<string> = new Set<NotificationType>([
  'LIKE_ON_POST',
  'LIKE_ON_COMMENT',
  'LIKE_ON_SHOWCASE',
]);

/**
 * Liking, unliking and liking again should refresh one notification, not add a
 * second. Only the recipient's own rows are read: a like must not get slower as
 * the whole community's notifications grow.
 */
async function findLikeNotification(
  ctx: MutationCtx,
  args: {
    userId: Id<'users'>;
    type: NotificationType;
    triggeredById: Id<'users'>;
    postId?: Id<'posts'>;
    commentId?: Id<'comments'>;
    showcaseId?: Id<'showcases'>;
  },
): Promise<Doc<'notifications'> | null> {
  if (!LIKE_TYPES.has(args.type)) return null;

  return await ctx.db
    .query('notifications')
    .withIndex('by_userId_postId_type_commentId', (q) =>
      q
        .eq('userId', args.userId)
        .eq('postId', args.postId)
        .eq('type', args.type)
        .eq('commentId', args.commentId),
    )
    .filter((q) =>
      q.and(
        q.eq(q.field('triggeredById'), args.triggeredById),
        q.eq(q.field('showcaseId'), args.showcaseId),
      ),
    )
    .order('desc')
    .first();
}

/** Also deliver a new notification to the browsers the member subscribed. */
async function schedulePush(
  ctx: MutationCtx,
  notificationId: Id<'notifications'>,
  notification: Omit<Doc<'notifications'>, '_id' | '_creationTime'>,
): Promise<void> {
  // Most members have no subscription, so do not start an action for them.
  if ((await liveSubscriptions(ctx, notification.userId)).length === 0) return;

  // Scheduled, so a push service that is down cannot fail the like or comment.
  await ctx.scheduler.runAfter(0, internal.notifications.action.sendPushNotification, {
    userId: notification.userId,
    title: notification.title,
    message: notification.message,
    tag: notificationId,
    url: notificationHref(notification) ?? '/notifications',
  });
}

// 알림 생성 (내부 함수) - 다국어 지원
export const createNotification = internalMutation({
  args: {
    userId: v.id('users'),
    type: getNotificationTypeValidator(),
    postId: v.optional(v.id('posts')),
    showcaseId: v.optional(v.id('showcases')),
    commentId: v.optional(v.id('comments')),
    featureRequestId: v.optional(v.id('featureRequests')),
    triggeredById: v.id('users'),
    commenterName: v.optional(v.string()),
    likerName: v.optional(v.string()),
    mentionerName: v.optional(v.string()),
    postTitle: v.optional(v.string()),
    showcaseTitle: v.optional(v.string()),
    featureRequestTitle: v.optional(v.string()),
    commentContent: v.optional(v.string()),
    locale: v.optional(v.string()),
  },
  returns: v.id('notifications'),
  handler: async (ctx, args): Promise<Id<'notifications'>> => {
    // 자신에게는 알림을 보내지 않음
    if (args.userId === args.triggeredById) {
      throw new Error('Cannot create notification for self');
    }

    const existing = await findLikeNotification(ctx, args);
    if (existing) {
      await ctx.db.patch(existing._id, {
        isRead: false,
        updatedAt: Date.now(), // 현재 시간으로 업데이트 시간 갱신
      });
      return existing._id;
    }

    // 다국어 메시지 생성
    const params: NotificationMessageParams = {
      commenterName: args.commenterName,
      likerName: args.likerName,
      mentionerName: args.mentionerName,
      postTitle: args.postTitle,
      showcaseTitle: args.showcaseTitle,
      featureRequestTitle: args.featureRequestTitle,
      commentContent: args.commentContent,
    };

    const { title, message } = getNotificationMessages(args.type, args.locale || 'en', params);

    // 새 알림 생성
    const notification = {
      userId: args.userId,
      type: args.type,
      title,
      message,
      postId: args.postId,
      commentId: args.commentId,
      showcaseId: args.showcaseId,
      featureRequestId: args.featureRequestId,
      triggeredById: args.triggeredById,
      isRead: false,
      updatedAt: Date.now(), // 생성 시점에도 updatedAt 필드 설정
    };
    const notificationId = await ctx.db.insert('notifications', notification);
    await schedulePush(ctx, notificationId, notification);

    return notificationId;
  },
});

// 알림 읽음 처리
export const markAsRead = mutation({
  args: {
    notificationId: v.id('notifications'),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error('Authentication required');
    }

    const notification = await ctx.db.get(args.notificationId);
    if (!notification) {
      throw new Error('Notification not found');
    }

    // 본인의 알림만 읽음 처리 가능
    if (notification.userId !== userId) {
      throw new Error('Unauthorized');
    }

    await ctx.db.patch(args.notificationId, {
      isRead: true,
      readAt: new Date().toISOString(),
    });

    return null;
  },
});

// 모든 알림 읽음 처리
export const markAllAsRead = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx, _args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error('Authentication required');
    }

    const unreadNotifications = await ctx.db
      .query('notifications')
      .withIndex('by_userId_isRead', (q) => q.eq('userId', userId).eq('isRead', false))
      .collect();

    for (const notification of unreadNotifications) {
      await ctx.db.patch(notification._id, {
        isRead: true,
        readAt: new Date().toISOString(),
      });
    }

    return null;
  },
});

// 알림 삭제
export const deleteNotification = mutation({
  args: {
    notificationId: v.id('notifications'),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error('Authentication required');
    }

    const notification = await ctx.db.get(args.notificationId);
    if (!notification) {
      throw new Error('Notification not found');
    }

    // 본인의 알림만 삭제 가능
    if (notification.userId !== userId) {
      throw new Error('Unauthorized');
    }

    await ctx.db.delete(args.notificationId);
    return null;
  },
});

/** More browsers than one member uses; without a cap, one could store rows forever. */
const MAX_SUBSCRIPTIONS = 20;
const MAX_PUSH_FIELD_LENGTH = 4000;

/** Make room for one more subscription, dropping switched-off ones first, then the oldest. */
async function trimSubscriptions(ctx: MutationCtx, userId: Id<'users'>): Promise<void> {
  const stored = await ctx.db
    .query('pushSubscriptions')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .collect();
  const excess = stored.length - MAX_SUBSCRIPTIONS + 1;
  if (excess <= 0) return;
  const lastUsed = (row: Doc<'pushSubscriptions'>) => row.updatedAt ?? '';
  stored.sort(
    (a, b) => Number(a.isActive) - Number(b.isActive) || lastUsed(a).localeCompare(lastUsed(b)),
  );
  for (const row of stored.slice(0, excess)) await ctx.db.delete(row._id);
}

function isPushEndpoint(endpoint: string): boolean {
  try {
    return new URL(endpoint).protocol === 'https:';
  } catch {
    return false;
  }
}

// 푸시 구독 저장
export const subscribeToPush = mutation({
  args: {
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    userAgent: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error('Authentication required');
    }

    // The server posts to this address, so accept only what a browser's push
    // service hands out: an https URL.
    const oversized = [args.endpoint, args.p256dh, args.auth, args.userAgent ?? ''].some(
      (value) => value.length > MAX_PUSH_FIELD_LENGTH,
    );
    if (oversized || !isPushEndpoint(args.endpoint)) {
      throw new ConvexError(ErrorCode.GENERAL_ERROR);
    }

    // An endpoint identifies one browser. When a second account signs in there,
    // stop delivering the first account's notifications to that screen.
    const sameBrowser = await ctx.db
      .query('pushSubscriptions')
      .withIndex('by_endpoint', (q) => q.eq('endpoint', args.endpoint))
      .collect();
    for (const subscription of sameBrowser) {
      if (subscription.userId !== userId && subscription.isActive) {
        await ctx.db.patch(subscription._id, {
          isActive: false,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const sessionId = await currentSessionId(ctx);

    // 기존 구독이 있는지 확인
    const existingSubscription = await ctx.db
      .query('pushSubscriptions')
      .withIndex('by_userId_endpoint', (q) => q.eq('userId', userId).eq('endpoint', args.endpoint))
      .first();

    if (existingSubscription) {
      // 기존 구독 업데이트
      await ctx.db.patch(existingSubscription._id, {
        p256dh: args.p256dh,
        auth: args.auth,
        userAgent: args.userAgent,
        isActive: true,
        sessionId,
        updatedAt: new Date().toISOString(),
      });
    } else {
      // 새 구독 생성
      await trimSubscriptions(ctx, userId);
      await ctx.db.insert('pushSubscriptions', {
        userId,
        endpoint: args.endpoint,
        p256dh: args.p256dh,
        auth: args.auth,
        userAgent: args.userAgent,
        isActive: true,
        sessionId,
        updatedAt: new Date().toISOString(),
      });
    }

    return null;
  },
});

/**
 * Resume push on a browser the member subscribed and then signed in to again.
 * Does nothing where they never subscribed, have turned push off, or another
 * member has since subscribed the same browser.
 */
export const resumePush = mutation({
  args: { endpoint: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    const sessionId = await currentSessionId(ctx);
    if (!userId || !sessionId) return null;

    const subscription = await ctx.db
      .query('pushSubscriptions')
      .withIndex('by_userId_endpoint', (q) => q.eq('userId', userId).eq('endpoint', args.endpoint))
      .unique();
    if (subscription?.isActive && subscription.sessionId !== sessionId) {
      await ctx.db.patch(subscription._id, { sessionId });
    }
    return null;
  },
});

// 푸시 구독 해제
export const unsubscribeFromPush = mutation({
  args: {
    endpoint: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error('Authentication required');
    }

    // 해당 구독 찾기
    const subscription = await ctx.db
      .query('pushSubscriptions')
      .withIndex('by_userId_endpoint', (q) => q.eq('userId', userId).eq('endpoint', args.endpoint))
      .unique();

    if (subscription) {
      // 구독 비활성화 (완전 삭제 대신)
      await ctx.db.patch(subscription._id, {
        isActive: false,
        updatedAt: new Date().toISOString(),
      });
    }

    return null;
  },
});

// 구독 비활성화 (내부용 - 만료된 구독 처리)
export const deactivateSubscription = internalMutation({
  args: {
    endpoint: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    // Several accounts may have used the same browser, so there can be more
    // than one row per endpoint.
    const subscriptions = await ctx.db
      .query('pushSubscriptions')
      .withIndex('by_endpoint', (q) => q.eq('endpoint', args.endpoint))
      .collect();

    for (const subscription of subscriptions) {
      if (!subscription.isActive) continue;
      await ctx.db.patch(subscription._id, {
        isActive: false,
        updatedAt: new Date().toISOString(),
      });
    }

    return null;
  },
});

// 특정 엔티티와 관련된 모든 알림 삭제하는 내부 함수
export const deleteNotificationsByEntity = internalMutation({
  args: {
    entityType: v.union(v.literal('postId'), v.literal('commentId'), v.literal('showcaseId')),
    entityId: v.union(v.id('posts'), v.id('comments'), v.id('showcases')),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const associatedNotifications = await notificationsForEntity(ctx, args);

    for (const notification of associatedNotifications) {
      await ctx.db.delete(notification._id);
    }

    return associatedNotifications.length;
  },
});

/** Reads only the entity's own notifications; deleting a comment must not scan everyone's. */
async function notificationsForEntity(
  ctx: MutationCtx,
  args: { entityType: 'postId' | 'commentId' | 'showcaseId'; entityId: string },
): Promise<Doc<'notifications'>[]> {
  const notifications = ctx.db.query('notifications');
  switch (args.entityType) {
    case 'postId':
      return await notifications
        .withIndex('by_post', (q) => q.eq('postId', args.entityId as Id<'posts'>))
        .collect();
    case 'commentId':
      return await notifications
        .withIndex('by_comment', (q) => q.eq('commentId', args.entityId as Id<'comments'>))
        .collect();
    case 'showcaseId':
      return await notifications
        .withIndex('by_showcase', (q) => q.eq('showcaseId', args.entityId as Id<'showcases'>))
        .collect();
  }
}
