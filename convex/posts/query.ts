import { v } from 'convex/values';
import { query, QueryCtx } from '../_generated/server';
import { CATEGORIES } from '../constants';
import { paginationOptsValidator } from 'convex/server';
import { getAuthUserId } from '@convex-dev/auth/server';
import { Doc, Id } from '../_generated/dataModel';
import { takeWithinBudget } from '../utils/boundedRead';
import { clampLimit } from '../validators';
import { isPublicPost, takePublicPosts } from './visibility';

const postStatusValidator = v.union(
  v.literal('draft'),
  v.literal('scheduled'),
  v.literal('published'),
);

// Define a common post object validator for consistent return types
const postObjectValidator = v.object({
  _id: v.id('posts'),
  _creationTime: v.number(),
  category: v.string(),
  title: v.string(),
  content: v.string(),
  tags: v.array(v.string()),
  updatedAt: v.string(),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  authorId: v.optional(v.id('users')),
  thumbnail: v.optional(v.string()), // 썸네일 URL
  slug: v.optional(v.string()), // SEO-friendly URL slug
  likeCount: v.optional(v.number()),
  likedBy: v.optional(v.array(v.id('users'))),
  viewCount: v.optional(v.number()),
  commentCount: v.optional(v.number()), // 댓글 수 validator 추가
  mentions: v.optional(v.array(v.id('users'))), // 멘션된 사용자들

  status: v.optional(postStatusValidator),
  publishAt: v.optional(v.string()),
  youtubeUrl: v.optional(v.string()),
  // Must stay in step with the schema. Handlers using this validator return
  // the document itself, so an undeclared field throws ReturnsValidationError
  // the moment a backfill writes it (82ea64c, #24).
  publishedAt: v.optional(v.number()),
});

export async function canSeePost(ctx: QueryCtx, post: Doc<'posts'>): Promise<boolean> {
  if (isPublicPost(post)) {
    return true;
  }
  const userId = await getAuthUserId(ctx);
  return userId !== null && (await canUserSeePost(ctx, post, userId));
}

/** As `canSeePost`, for a member other than the one asking. */
export async function canUserSeePost(
  ctx: QueryCtx,
  post: Doc<'posts'>,
  userId: Id<'users'>,
): Promise<boolean> {
  if (isPublicPost(post) || post.authorId === userId) {
    return true;
  }
  const admin = await ctx.db
    .query('admins')
    .withIndex('by_userId', (q) => q.eq('userId', userId))
    .unique();
  return admin !== null;
}

export async function canSeePostId(ctx: QueryCtx, postId: Id<'posts'>): Promise<boolean> {
  const post = await ctx.db.get(postId);
  return post !== null && (await canSeePost(ctx, post));
}

function publicOnly<T extends Doc<'posts'>>(posts: T[]): T[] {
  return posts.filter((post) => isPublicPost(post));
}

// Get all posts for sitemap generation
export const getAllPostsForSitemap = query({
  args: {},
  handler: async (ctx) => {
    // Fetch all posts, but only return necessary fields for sitemap
    const posts = await takeWithinBudget(ctx.db.query('posts').order('desc'));

    return publicOnly(posts).map((post) => ({
      _id: post._id,
      _creationTime: post._creationTime,
      updatedAt: post.updatedAt,
      slug: post.slug,
    }));
  },
});

// Get recent posts with fields needed for RSS feed generation. Returns the
// top N posts (default 30) newest-published first. Author displayName
// is resolved server-side so the feed generator doesn't need a second round
// trip per post.
export const getRecentPostsForRss = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = clampLimit(args.limit, 30, 100);
    // Publication order — see getPostsByCategory.
    const posts = await ctx.db
      .query('posts')
      .withIndex('by_published_at')
      .order('desc')
      .take(limit * 3);

    const results = [];
    for (const post of publicOnly(posts).slice(0, limit)) {
      let authorName: string | undefined;
      if (post.authorId) {
        const profile = await ctx.db
          .query('userProfiles')
          .withIndex('by_user', (q) => q.eq('userId', post.authorId!))
          .first();
        authorName = profile?.displayName || undefined;
      }

      results.push({
        _id: post._id,
        _creationTime: post._creationTime,
        title: post.title,
        content: post.content,
        category: post.category,
        tags: post.tags,
        slug: post.slug,
        thumbnail: post.thumbnail,
        updatedAt: post.updatedAt,
        publishedAt: post.publishedAt,
        authorName,
      });
    }
    return results;
  },
});

// Check if user has liked a post
export const hasLiked = query({
  args: { postId: v.id('posts') },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return false;
    }

    const post = await ctx.db.get(args.postId);
    if (!post?.likedBy) {
      return false;
    }

    return post.likedBy.some((id) => id === userId);
  },
});

// Get all categories from the shared constants file - moved from posts.ts
export const getCategories = query({
  args: {},
  returns: v.array(
    v.object({
      key: v.string(),
      icon: v.string(),
      slug: v.string(),
      order: v.number(),
    }),
  ),
  handler: async () => {
    return CATEGORIES;
  },
});

// Get posts by category key (changed from ID to key) - moved from posts.ts
export const getPostsByCategory = query({
  args: {
    paginationOpts: paginationOptsValidator,
    category: v.string(),
  },
  handler: async (ctx, args) => {
    const queryBuilder = ctx.db.query('posts');

    // Publication order, not creation order: a post scheduled weeks ahead has
    // to land at the top when it goes live. Rows that are not public yet have
    // no `publishedAt`, which sorts last descending, so they sit at the tail
    // instead of costing slots on the first page.
    const result =
      args.category !== 'all'
        ? await queryBuilder
            .withIndex('by_category_published_at', (q) => q.eq('category', args.category))
            .order('desc')
            .paginate(args.paginationOpts)
        : await queryBuilder
            .withIndex('by_published_at')
            .order('desc')
            .paginate(args.paginationOpts);

    return {
      ...result,
      page: result.page.filter((post) => isPublicPost(post)),
    };
  },
});

// Get category by slug - use shared categories constant - moved from posts.ts
export const getCategoryBySlug = query({
  args: { slug: v.string() },
  returns: v.union(
    v.object({
      key: v.string(),
      icon: v.string(),
      slug: v.string(),
      order: v.number(),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    // Find the category in the shared array
    const category = CATEGORIES.find((cat) => cat.slug === args.slug);
    return category || null;
  },
});

// Get a single post by ID
export const getById = query({
  args: { id: v.id('posts') },
  returns: v.union(postObjectValidator, v.null()),
  handler: async (ctx, args) => {
    const post = await ctx.db.get(args.id);
    if (!post) return null;
    if (!(await canSeePost(ctx, post))) return null;
    return post;
  },
});

// Get a single post by slug, falling back to Convex ID for legacy URLs.
// The route accepts `/post/:slugOrId` so this one query covers both.
export const getBySlugOrId = query({
  args: { slugOrId: v.string() },
  returns: v.union(postObjectValidator, v.null()),
  handler: async (ctx, args) => {
    // Try slug lookup first (the common, SEO-friendly path). Convex indexes
    // are not uniqueness-constrained at the DB level, so use a duplicate-
    // tolerant `.take(2)` instead of `.unique()` — returning the first match
    // keeps the page functional and logs the anomaly for follow-up.
    const bySlug = await ctx.db
      .query('posts')
      .withIndex('by_slug', (q) => q.eq('slug', args.slugOrId))
      .take(2);

    if (bySlug.length > 1) {
      console.error(`Duplicate posts found for slug: ${args.slugOrId}`);
    }
    let post: Doc<'posts'> | null = bySlug[0] ?? null;
    if (!post) {
      const normalizedId = ctx.db.normalizeId('posts', args.slugOrId);
      if (normalizedId) {
        post = await ctx.db.get(normalizedId);
      }
    }

    if (!post) return null;
    if (!(await canSeePost(ctx, post))) return null;
    return post;
  },
});

// Get most recent posts
export const getRecentPosts = query({
  args: { limit: v.number() },
  returns: v.array(postObjectValidator),
  handler: async (ctx, args) => {
    // Publication order — see getPostsByCategory.
    const posts = ctx.db.query('posts').withIndex('by_published_at').order('desc');
    return takePublicPosts(posts, args.limit);
  },
});

// Get all tags (for filtering)
export const getTags = query({
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const posts = await takeWithinBudget(ctx.db.query('posts').order('desc'));
    // Extract unique tags from all posts
    const tagsSet = new Set<string>();

    for (const post of publicOnly(posts)) {
      if (post.tags && Array.isArray(post.tags)) {
        post.tags.forEach((tag) => tagsSet.add(tag));
      }
    }

    return Array.from(tagsSet).sort();
  },
});

// Get posts by author
export const getPostsByAuthor = query({
  args: {
    authorId: v.id('users'), // Changed back to v.id('users') to match posts table schema
    limit: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      _id: v.id('posts'),
      _creationTime: v.number(),
      title: v.string(),
      content: v.string(),
      category: v.string(),
      tags: v.array(v.string()),
      authorId: v.optional(v.id('users')),
      thumbnail: v.optional(v.string()),
      commentCount: v.optional(v.number()),
      likeCount: v.optional(v.number()),
      viewCount: v.optional(v.number()),
      updatedAt: v.optional(v.string()),
      likedBy: v.optional(v.array(v.id('users'))),
      startDate: v.optional(v.string()),
      endDate: v.optional(v.string()),
      mentions: v.optional(v.array(v.id('users'))),
      slug: v.optional(v.string()),
      status: v.optional(postStatusValidator),
      publishAt: v.optional(v.string()),
      youtubeUrl: v.optional(v.string()),
      publishedAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, args) => {
    const posts = ctx.db
      .query('posts')
      .withIndex('by_author', (q) => q.eq('authorId', args.authorId))
      .order('desc');
    const limit = clampLimit(args.limit, 10, 100);

    const userId = await getAuthUserId(ctx);
    return userId === args.authorId ? await posts.take(limit) : await takePublicPosts(posts, limit);
  },
});
