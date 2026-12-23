import { v } from 'convex/values';
import { internalMutation, internalQuery } from '../_generated/server';
import { CATEGORIES } from '../constants';
import { takeWithinBudget } from '../utils/boundedRead';
import { generateSlug } from '../utils/slug';
import {
  defaultCompanionPublishAt,
  isDueScheduledPost,
  normalizePublishAt,
  publishedAtFor,
  resolvePostStatus,
} from './visibility';
import { scheduleAnnouncement } from './announce';

const postStatusValidator = v.union(
  v.literal('draft'),
  v.literal('scheduled'),
  v.literal('published'),
);

export const getAdminByUserId = internalQuery({
  args: { userId: v.id('users') },
  returns: v.union(
    v.object({
      _id: v.id('admins'),
      userId: v.id('users'),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const admin = await ctx.db
      .query('admins')
      .withIndex('by_userId', (q) => q.eq('userId', args.userId))
      .unique();
    return admin;
  },
});

export const listCategories = internalQuery({
  args: {},
  handler: async () => {
    return CATEGORIES.map((category) => ({
      key: category.key,
      slug: category.slug,
      order: category.order,
    }));
  },
});

export const listAdminPosts = internalQuery({
  args: {
    status: v.optional(postStatusValidator),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
    const posts = args.status
      ? await ctx.db
          .query('posts')
          .withIndex('by_status', (q) => q.eq('status', args.status))
          .order('desc')
          .take(limit)
      : await ctx.db.query('posts').order('desc').take(limit);

    return posts.map((post) => ({
      _id: post._id,
      _creationTime: post._creationTime,
      title: post.title,
      category: post.category,
      slug: post.slug,
      status: post.status ?? 'published',
      publishAt: post.publishAt,
      youtubeUrl: post.youtubeUrl,
      authorId: post.authorId,
      updatedAt: post.updatedAt,
      tags: post.tags,
    }));
  },
});

function thumbnailFromYoutube(url?: string): string | undefined {
  if (!url) return undefined;
  const patterns = [
    /(?:youtube\.com\/watch\?v=)([a-zA-Z0-9_-]{11})/,
    /(?:youtu\.be\/)([a-zA-Z0-9_-]{11})/,
    /(?:youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match?.[1]) {
      return `https://img.youtube.com/vi/${match[1]}/hqdefault.jpg`;
    }
  }
  return undefined;
}

function withYoutubeLink(content: string, youtubeUrl?: string): string {
  if (!youtubeUrl) return content;
  if (content.includes(youtubeUrl)) return content;
  const trimmed = content.trim();
  return trimmed ? `${trimmed}\n\n${youtubeUrl}\n` : `${youtubeUrl}\n`;
}

export const createCompanionPost = internalMutation({
  args: {
    authorEmail: v.string(),
    category: v.optional(v.string()),
    title: v.string(),
    content: v.string(),
    tags: v.optional(v.array(v.string())),
    thumbnail: v.optional(v.string()),
    youtubeUrl: v.optional(v.string()),
    publishAt: v.optional(v.string()),
    status: v.optional(v.string()),
  },
  returns: v.object({
    postId: v.id('posts'),
    status: postStatusValidator,
    publishAt: v.optional(v.string()),
    slug: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const profile = await ctx.db
      .query('userProfiles')
      .withIndex('by_email', (q) => q.eq('email', args.authorEmail))
      .unique();

    if (!profile) {
      throw new Error(`No user profile found for email: ${args.authorEmail}`);
    }

    const youtubeUrl = args.youtubeUrl?.trim() || undefined;
    const content = withYoutubeLink(args.content, youtubeUrl);
    const publishAt = args.publishAt
      ? normalizePublishAt(args.publishAt)
      : args.status === 'draft'
        ? undefined
        : defaultCompanionPublishAt();
    const status = resolvePostStatus({ status: args.status, publishAt });
    const category = args.category || 'INFO_SHARE';
    const thumbnail =
      args.thumbnail || thumbnailFromYoutube(youtubeUrl) || thumbnailFromYoutube(content);
    const slug = generateSlug(args.title);
    const now = new Date().toISOString();

    const postId = await ctx.db.insert('posts', {
      category,
      title: args.title,
      content,
      tags: args.tags ?? [],
      updatedAt: now,
      authorId: profile.userId,
      thumbnail,
      slug,
      status,
      publishAt,
      youtubeUrl,
      publishedAt: publishedAtFor(status, publishAt, Date.now()),
    });

    if (status === 'published') {
      await scheduleAnnouncement(ctx, postId);
    }

    return { postId, status, publishAt, slug };
  },
});

/** The largest UTC offset a stored `publishAt` can carry. */
const MAX_UTC_OFFSET_MS = 14 * 60 * 60 * 1000;

export const publishDuePosts = internalMutation({
  args: {},
  returns: v.object({
    published: v.number(),
    scanned: v.number(),
  }),
  handler: async (ctx) => {
    const nowMs = Date.now();
    // Earliest first, so posts scheduled far ahead cannot hide a due one. The
    // index compares text and script posts may keep a `+09:00` date, which reads
    // up to one offset later than it is; `isDueScheduledPost` decides below.
    const latest = new Date(nowMs + MAX_UTC_OFFSET_MS).toISOString();
    const scheduled = await takeWithinBudget(
      ctx.db
        .query('posts')
        .withIndex('by_status_publish_at', (q) =>
          q.eq('status', 'scheduled').lte('publishAt', latest),
        ),
    );

    let published = 0;
    for (const post of scheduled) {
      if (!isDueScheduledPost(post, nowMs)) {
        continue;
      }
      await ctx.db.patch(post._id, {
        status: 'published',
        updatedAt: new Date(nowMs).toISOString(),
        // The scheduled time, not the cron's run time: this is what the author
        // chose and was shown as "goes live", and it keeps the key stable if
        // the cron runs late.
        publishedAt: publishedAtFor('published', post.publishAt, post._creationTime),
      });
      await scheduleAnnouncement(ctx, post._id);
      published += 1;
    }

    return { published, scanned: scheduled.length };
  },
});

export const getAuthorEmailByUserId = internalQuery({
  args: { userId: v.id('users') },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const profile = await ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .unique();
    return profile?.email ?? null;
  },
});
