import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { getNotificationTypeValidator } from './utils';

export default defineSchema({
  // Sessions live in the Convex Auth component, GitHub accounts in its GitHub one.
  users: defineTable({
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    // Set once the member proved the address; only then may it find them.
    emailVerificationTime: v.optional(v.number()),
  }).index('email', ['email']),
  // Whose an address is ('email', or 'resend-otp-<locale>' from Convex Auth 1) and,
  // from version 1, whose a GitHub account is; see members.ts.
  authAccounts: defineTable({
    userId: v.id('users'),
    provider: v.string(),
    providerAccountId: v.string(),
    secret: v.optional(v.string()),
    emailVerified: v.optional(v.string()),
    phoneVerified: v.optional(v.string()),
  })
    .index('userIdAndProvider', ['userId', 'provider'])
    .index('providerAndAccountId', ['provider', 'providerAccountId']),
  // Sign-in codes sent by email, one per address; see emailCodes.ts.
  emailCodes: defineTable({
    email: v.string(),
    codeHash: v.string(),
    expiresAt: v.number(),
  }).index('by_email', ['email']),
  admins: defineTable({
    userId: v.id('users'),
  }).index('by_userId', ['userId']),
  posts: defineTable({
    category: v.string(), // Instead of categoryId reference, use category key as string
    title: v.string(),
    content: v.string(),
    tags: v.array(v.string()),
    updatedAt: v.string(),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    authorId: v.optional(v.id('users')), // Add author reference
    thumbnail: v.optional(v.string()), // 썸네일 이미지 URL
    slug: v.optional(v.string()), // SEO-friendly URL slug, unique per post
    // 통계 필드 모음
    likeCount: v.optional(v.number()),
    likedBy: v.optional(v.array(v.id('users'))),
    viewCount: v.optional(v.number()),
    commentCount: v.optional(v.number()), // 댓글 수 필드 추가
    // 멘션 필드 추가
    mentions: v.optional(v.array(v.id('users'))), // 멘션된 사용자들
    // Publishing: missing status is treated as published (legacy rows).
    // startDate/endDate remain event windows and must not be reused for scheduling.
    status: v.optional(v.union(v.literal('draft'), v.literal('scheduled'), v.literal('published'))),
    publishAt: v.optional(v.string()), // UTC ISO; naive worker values are Asia/Seoul
    youtubeUrl: v.optional(v.string()),
    // When the post became public (ms), unset while draft or scheduled. Feeds
    // sort on this so a scheduled post surfaces at the top when it goes live.
    // Maintained by `publishedAtFor` in visibility.ts on every status change.
    publishedAt: v.optional(v.number()),
  })
    .index('by_category', ['category'])
    .index('by_title', ['title']) // Create a proper index for sorting by title (or any other field) that can be used for getting recent posts
    .index('by_author', ['authorId'])
    .index('by_slug', ['slug'])
    .index('by_status', ['status'])
    .index('by_status_publish_at', ['status', 'publishAt'])
    .index('by_published_at', ['publishedAt'])
    .index('by_category_published_at', ['category', 'publishedAt']),
  userProfiles: defineTable({
    userId: v.id('users'),
    email: v.string(),
    displayName: v.string(),
    name: v.optional(v.string()), // 실명
    organization: v.optional(v.string()), // 소속
    description: v.optional(v.string()),
    avatarUrl: v.optional(v.string()), // Direct URL instead of storage ID
    deletedAt: v.optional(v.string()),
    githubId: v.optional(v.string()),
    socialLinks: v.optional(v.array(v.string())), // Array of URLs
    tags: v.optional(v.array(v.string())), // Skills, interests, or status tags
    lookingFor: v.optional(v.string()), // Who they want to connect with
    expectations: v.optional(v.string()), // What they're expecting from the community
    locale: v.optional(v.string()), // 사용자 언어 설정 (en, ko, ja)
    // displayName의 소문자 형태. 프로필 URL이 소문자로 생성되므로 조회와
    // 중복 검사는 이 키를 쓴다. 백필 전 문서를 위해 optional로 둔다.
    displayNameLower: v.optional(v.string()),
  })
    .index('by_email', ['email'])
    .index('by_user', ['userId'])
    .index('by_display_name', ['displayName'])
    .index('by_display_name_lower', ['displayNameLower'])
    .index('by_githubId', ['githubId']),
  featureRequests: defineTable({
    title: v.string(),
    description: v.string(),
    votes: v.number(),
    status: v.string(), // "requested", "planned", "in-progress", "completed"
    userId: v.string(),
    userEmail: v.optional(v.string()), // Optional user identification
    voterIds: v.array(v.string()),
    deletedAt: v.optional(v.number()), // Add deletedAt field for soft deletion
    commentCount: v.optional(v.number()), // 댓글 수 필드 추가
  }).index('by_votes', ['votes']),
  // 기능 요청 댓글 테이블
  featureRequestComments: defineTable({
    featureRequestId: v.id('featureRequests'),
    authorId: v.id('users'),
    content: v.string(),
    updatedAt: v.optional(v.string()),
  })
    .index('by_featureRequest', ['featureRequestId'])
    .index('by_author', ['authorId']),
  files: defineTable({
    storageId: v.id('_storage'),
    fileName: v.string(),
    contentType: v.string(),
    userId: v.id('users'),
    postId: v.optional(v.id('posts')), // Optional reference to a post
    url: v.optional(v.string()), // Add URL field to store the direct access URL
  })
    .index('by_user', ['userId'])
    .index('by_storage_id', ['storageId'])
    .index('by_post', ['postId']),
  // 댓글 테이블 추가
  comments: defineTable({
    postId: v.id('posts'),
    authorId: v.id('users'),
    content: v.string(),
    likeCount: v.optional(v.number()),
    likedBy: v.optional(v.array(v.id('users'))),
    mentions: v.optional(v.array(v.id('users'))),
    mentionedUsers: v.optional(v.array(v.id('users'))), // 새 필드 추가
    updatedAt: v.optional(v.string()),
  })
    .index('by_post', ['postId'])
    .index('by_author', ['authorId']),
  // showcases 테이블 정의
  showcases: defineTable({
    title: v.string(),
    description: v.string(),
    category: v.string(), // SHOWCASE_CATEGORIES의 key 값
    // URLs - at least one of these is required (enforced in mutation)
    appStoreUrl: v.optional(v.string()),
    playStoreUrl: v.optional(v.string()),
    websiteUrl: v.optional(v.string()),
    otherLinks: v.optional(v.array(v.string())),
    tags: v.optional(v.array(v.string())),
    imageUrl: v.string(), // Changed to required (not optional)
    userId: v.id('users'), // 작성자 ID
    featured: v.optional(v.boolean()), // 추천 앱 여부
    viewCount: v.optional(v.number()), // 조회수 필드 추가
    likeCount: v.optional(v.number()), // 좋아요 수 필드 추가
    likedBy: v.optional(v.array(v.id('users'))), // 좋아요 누른 사용자 ID 배열 추가
  })
    .index('by_category', ['category'])
    .index('by_userId', ['userId'])
    .searchIndex('search', {
      searchField: 'title',
      filterFields: ['category'],
    }),
  // 알림 테이블 추가
  notifications: defineTable({
    userId: v.id('users'), // 알림을 받을 사용자
    type: getNotificationTypeValidator(),
    title: v.string(), // 알림 제목
    message: v.string(), // 알림 메시지
    // 관련 리소스 ID (optional - 알림 유형에 따라 다름)
    postId: v.optional(v.id('posts')), // 포스트 관련 알림일 때
    showcaseId: v.optional(v.id('showcases')), // showcase 관련 알림일 때
    commentId: v.optional(v.id('comments')), // 댓글 관련 알림일 때
    featureRequestId: v.optional(v.id('featureRequests')), // 기능 요청 관련 알림일 때
    // 알림을 발생시킨 사용자 (내가 아닌 다른 사용자)
    triggeredById: v.id('users'),
    isRead: v.boolean(), // 읽음 여부
    readAt: v.optional(v.string()), // 읽은 시간
    updatedAt: v.optional(v.number()), // Add the updatedAt field
  })
    .index('by_userId', ['userId'])
    .index('by_userId_isRead', ['userId', 'isRead'])
    // Lets posts/announce.ts ask whether a user already holds a post's mention
    // notification without reading anything else that user was sent.
    .index('by_userId_postId_type_commentId', ['userId', 'postId', 'type', 'commentId'])
    .index('by_type', ['type'])
    .index('by_post', ['postId'])
    .index('by_comment', ['commentId'])
    .index('by_showcase', ['showcaseId']),

  // 푸시 노티피케이션 구독 테이블
  pushSubscriptions: defineTable({
    userId: v.id('users'), // 구독한 사용자
    endpoint: v.string(), // 푸시 서비스 엔드포인트
    p256dh: v.string(), // 공개키
    auth: v.string(), // 인증키
    userAgent: v.optional(v.string()), // 브라우저 정보
    isActive: v.boolean(), // 활성 상태
    // The sign-in this browser subscribed under; see notifications/subscriptions.ts.
    sessionId: v.optional(v.string()),
    updatedAt: v.optional(v.string()), // 마지막 업데이트 시간
  })
    .index('by_userId', ['userId'])
    .index('by_userId_endpoint', ['userId', 'endpoint'])
    .index('by_endpoint', ['endpoint']),

  // ChatGPT 관련 테이블들
  conversations: defineTable({
    title: v.string(),
    userId: v.id('users'),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index('by_user', ['userId']),

  messages: defineTable({
    conversationId: v.id('conversations'),
    role: v.union(v.literal('user'), v.literal('assistant')),
    content: v.string(),
    streamId: v.optional(v.string()),
    isStreaming: v.optional(v.boolean()),
    createdAt: v.string(),
  })
    .index('by_conversation', ['conversationId'])
    .index('by_stream', ['streamId']),

  apiKeys: defineTable({
    userId: v.id('users'),
    encryptedKey: v.string(),
    createdAt: v.string(),
  }).index('by_user', ['userId']),
});
