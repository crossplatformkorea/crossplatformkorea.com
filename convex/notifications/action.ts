'use node';

import { action, internalAction, ActionCtx } from '../_generated/server';
import { internal } from '../_generated/api';
import { v } from 'convex/values';
import { sendNotification, setVapidDetails } from 'web-push';
import { getActionUserId } from '../utils/actionUserId';

// VAPID 키 설정 (환경 변수에서 가져오기)
const vapidDetails = {
  subject: process.env.VAPID_SUBJECT || 'mailto:your-email@example.com',
  publicKey: process.env.VITE_VAPID_PUBLIC_KEY || '',
  privateKey: process.env.VAPID_PRIVATE_KEY || '',
};

// 웹 푸시 설정
if (vapidDetails.publicKey && vapidDetails.privateKey) {
  setVapidDetails(vapidDetails.subject, vapidDetails.publicKey, vapidDetails.privateKey);
}

// 특정 사용자에게 푸시 알림 전송
// How long a push service keeps a message for a browser that is offline. The
// library's default is four weeks, long enough to appear after its member has
// signed out. The notification itself stays in the app either way.
const PUSH_TTL_SECONDS = 60 * 60;

export const sendPushNotification = internalAction({
  args: {
    userId: v.id('users'),
    title: v.string(),
    message: v.string(),
    url: v.optional(v.string()),
    // Browsers replace a shown notification with a new one of the same tag.
    tag: v.optional(v.string()),
  },
  returns: v.object({
    success: v.boolean(),
    sentCount: v.number(),
    errors: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    try {
      // 해당 사용자의 활성 푸시 구독들 조회
      const subscriptions = await ctx.runQuery(
        internal.notifications.query.getActivePushSubscriptions,
        {
          userId: args.userId,
        },
      );

      if (subscriptions.length === 0) {
        return {
          success: false,
          sentCount: 0,
          errors: ['No active push subscriptions found'],
        };
      }

      const payload = JSON.stringify({
        title: args.title,
        body: args.message,
        icon: '/icons/icon-192x192.png',
        badge: '/icons/icon-192x192.png',
        tag: args.tag ?? 'notification',
        requireInteraction: false,
        data: { url: args.url || '/' },
      });
      const results = await Promise.allSettled(
        subscriptions.map(async (subscription: any) => {
          const pushSubscription = {
            endpoint: subscription.endpoint,
            keys: {
              p256dh: subscription.p256dh,
              auth: subscription.auth,
            },
          };

          return sendNotification(pushSubscription, payload, { TTL: PUSH_TTL_SECONDS });
        }),
      );

      const errors: string[] = [];
      let sentCount = 0;

      for (const [index, result] of results.entries()) {
        if (result.status === 'fulfilled') {
          sentCount++;
        } else {
          errors.push(`Subscription ${index}: ${result.reason?.message || 'Unknown error'}`);

          // The push service answers 404 or 410 once a subscription is gone.
          // Await the write: work still pending when an action returns is dropped.
          if (result.reason?.statusCode === 410 || result.reason?.statusCode === 404) {
            await ctx.runMutation(internal.notifications.mutation.deactivateSubscription, {
              endpoint: subscriptions[index].endpoint,
            });
          }
        }
      }

      // Nobody reads the result of a scheduled push, so leave a trace.
      if (errors.length > 0) console.error('Push delivery failed:', errors);

      return {
        success: sentCount > 0,
        sentCount,
        errors,
      };
    } catch (error) {
      console.error('Push notification error:', error);
      return {
        success: false,
        sentCount: 0,
        errors: [error instanceof Error ? error.message : 'Unknown error'],
      };
    }
  },
});

// 테스트용 푸시 알림
export const sendTestPush = action({
  args: {
    title: v.optional(v.string()),
    message: v.optional(v.string()),
  },
  returns: v.object({
    success: v.boolean(),
    sentCount: v.number(),
    errors: v.array(v.string()),
  }),
  handler: async (
    ctx: ActionCtx,
    args: { title?: string; message?: string },
  ): Promise<{
    success: boolean;
    sentCount: number;
    errors: string[];
  }> => {
    try {
      const userId = await getActionUserId(ctx);
      if (!userId) {
        return {
          success: false,
          sentCount: 0,
          errors: ['Authentication required'],
        };
      }

      return await ctx.runAction(internal.notifications.action.sendPushNotification, {
        userId,
        title: args.title || 'Test Notification',
        message: args.message || 'This is a test push notification.',
      });
    } catch (error) {
      return {
        success: false,
        sentCount: 0,
        errors: [error instanceof Error ? error.message : 'Unknown error'],
      };
    }
  },
});
