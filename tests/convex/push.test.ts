import { afterEach, beforeEach, describe, expect, mock, setSystemTime, test } from 'bun:test';
import { api, internal } from '../../convex/_generated/api';
import { sessionLifetime } from '../../convex/members';
import { addMember, createBackend, postFields, signIn, type Backend } from './setup';

type Sent = { endpoint: string; payload: { title: string; tag: string; data: { url: string } } };
const sent: Sent[] = [];
let failWith: number | undefined;

mock.module('web-push', () => ({
  setVapidDetails: () => undefined,
  sendNotification: async (
    { endpoint }: { endpoint: string },
    payload: string,
    { TTL }: { TTL: number },
  ) => {
    expect(TTL).toBeLessThanOrEqual(3600);
    if (failWith) throw Object.assign(new Error('gone'), { statusCode: failWith });
    sent.push({ endpoint, payload: JSON.parse(payload) });
  },
}));

const realError = console.error;
beforeEach(() => {
  sent.length = 0;
  failWith = undefined;
});
afterEach(() => {
  console.error = realError;
  setSystemTime();
});

/** Let the scheduled deliveries start and finish. */
async function deliver(t: Backend) {
  await new Promise((resolve) => setTimeout(resolve, 5));
  await t.finishInProgressScheduledFunctions();
}

async function setUp() {
  const t = createBackend();
  const ada = await addMember(t, 'Ada');
  const eve = await addMember(t, 'Eve');
  const postId = await t.run((ctx) =>
    ctx.db.insert('posts', { ...postFields, authorId: ada.userId }),
  );
  const subscribe = (as: typeof ada.as, endpoint: string) =>
    as.mutation(api.notifications.mutation.subscribeToPush, { endpoint, p256dh: 'k', auth: 's' });
  return { t, ada, eve, postId, subscribe };
}

const laptop = 'https://push.example.com/laptop';
const phone = 'https://push.example.com/phone';

describe('a new notification', () => {
  test('is pushed to every subscribed browser and opens the comment', async () => {
    const { t, ada, eve, postId, subscribe } = await setUp();
    await subscribe(ada.as, laptop);
    await subscribe(ada.as, phone);
    const commentId = await eve.as.mutation(api.comments.mutation.addComment, {
      postId,
      content: 'hi',
    });
    await deliver(t);
    expect(sent.map((push) => push.endpoint).sort()).toEqual([laptop, phone]);
    expect(sent[0].payload.data.url).toBe(`/post/${postId}#comment-${commentId}`);
    expect(sent[0].payload.title).not.toBe('');
  });

  test('is pushed once, however often a like is repeated', async () => {
    const { t, ada, eve, postId, subscribe } = await setUp();
    await subscribe(ada.as, laptop);
    for (let i = 0; i < 3; i++) {
      await eve.as.mutation(api.posts.mutation.toggleLike, { postId });
    }
    await deliver(t);
    expect(sent).toHaveLength(1);
  });

  test('schedules nothing without a subscription, or once it is turned off', async () => {
    const { t, ada, eve, postId, subscribe } = await setUp();
    await subscribe(eve.as, phone);
    await subscribe(ada.as, laptop);
    await ada.as.mutation(api.notifications.mutation.unsubscribeFromPush, { endpoint: laptop });
    await eve.as.mutation(api.comments.mutation.addComment, { postId, content: 'hi' });
    await deliver(t);
    expect(sent).toEqual([]);
    expect(await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).toEqual([]);
  });

  test('stops when the session ends and resumes with the next', async () => {
    const { t, ada, eve, postId, subscribe } = await setUp();
    await subscribe(ada.as, laptop);
    const comment = async () => {
      await eve.as.mutation(api.comments.mutation.addComment, { postId, content: 'hi' });
      await deliver(t);
      return sent.splice(0).length;
    };
    expect(await comment()).toBe(1);

    await t.mutation(api.auth.signOut, { refreshToken: ada.tokens.refreshToken });
    expect(await comment()).toBe(0);

    // Someone else signing in on that browser does not bring it back.
    await eve.as.mutation(api.notifications.mutation.resumePush, { endpoint: laptop });
    expect(await comment()).toBe(0);

    const { as: again } = await signIn(t, ada.userId);
    await again.mutation(api.notifications.mutation.resumePush, { endpoint: laptop });
    expect(await comment()).toBe(1);

    await again.mutation(api.notifications.mutation.unsubscribeFromPush, { endpoint: laptop });
    await again.mutation(api.notifications.mutation.resumePush, { endpoint: laptop });
    expect(await comment()).toBe(0);
  });

  test('skips a session that has expired, though it is still stored', async () => {
    const { t, ada, eve, postId, subscribe } = await setUp();
    await subscribe(ada.as, laptop);
    setSystemTime(Date.now() + sessionLifetime.sessionMaxLifetimeSeconds * 1000 + 1);
    await eve.as.mutation(api.comments.mutation.addComment, { postId, content: 'hi' });
    await deliver(t);
    expect(sent).toEqual([]);
    expect(await ada.as.query(api.users.query.currentUser, {})).not.toBeNull();
  });

  test('skips browsers subscribed before sessions were recorded', async () => {
    const { t, ada, eve, postId } = await setUp();
    await t.run((ctx) =>
      ctx.db.insert('pushSubscriptions', {
        userId: ada.userId,
        endpoint: laptop,
        p256dh: 'k',
        auth: 's',
        isActive: true,
      }),
    );
    await eve.as.mutation(api.posts.mutation.toggleLike, { postId });
    await deliver(t);
    expect(sent).toEqual([]);
  });

  test('reaches the page when a push fails, and a gone subscription is dropped', async () => {
    const { t, ada, eve, postId, subscribe } = await setUp();
    await subscribe(ada.as, laptop);
    failWith = 410;
    console.error = () => undefined;
    await eve.as.mutation(api.comments.mutation.addComment, { postId, content: 'hi' });
    await deliver(t);
    expect(await ada.as.query(api.notifications.query.getUnreadCount, {})).toBe(1);
    expect(
      await t.query(internal.notifications.query.getActivePushSubscriptions, {
        userId: ada.userId,
      }),
    ).toEqual([]);
  });
});

test('the subscription status can be asked for one browser', async () => {
  const { ada, subscribe } = await setUp();
  await subscribe(ada.as, laptop);
  const status = (args: { endpoint?: string }) =>
    ada.as.query(api.notifications.query.getUserPushSubscriptionStatus, args);
  expect((await status({})).hasSubscriptions).toBe(true);
  expect((await status({ endpoint: laptop })).hasSubscriptions).toBe(true);
  expect((await status({ endpoint: phone })).hasSubscriptions).toBe(false);
});
