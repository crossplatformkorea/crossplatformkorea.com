import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { api } from '@convex/_generated/api';
import { cn } from '@/lib/utils';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/uis/Button';
import PostListItem from '../community/Post/posts/PostListItem';
import { resolvePostStatus } from '@convex/posts/visibility';
import ProfileHeader from './ProfileHeader';
import UserSkeleton from './UserSkeleton';
import NotFound from '../NotFound';
import { useMetaTags } from '@/hooks/useMetaTags';

export default function UserProfilePage() {
  const { t } = useTranslation();
  const { displayName } = useParams<{ displayName: string }>();
  const navigate = useNavigate();
  const [selectedTab, setSelectedTab] = useState<'posts' | 'about'>('posts');

  // Check if the displayName starts with @ and extract the actual display name
  const rawDisplayName = displayName || '';
  const isValidUserProfile = rawDisplayName.startsWith('@');

  // The router has already decoded the parameter; decoding again throws on a
  // name or a mistyped URL that contains a literal "%".
  const decodedDisplayName = isValidUserProfile ? rawDisplayName.slice(1) : '';

  // Fetch user data by display name (case-insensitive)
  const user = useQuery(
    api.users.query.getProfileByDisplayName,
    decodedDisplayName ? { displayName: decodedDisplayName } : 'skip',
  );

  // Fetch user's posts with pagination (only if we have a user and pass the correct userId)
  const userPosts = useQuery(
    api.posts.query.getPostsByAuthor,
    user && user !== null ? { authorId: user.userId, limit: 50 } : 'skip', // Use userId instead of _id
  );

  // The server only returns drafts and scheduled rows to their own author, so
  // these groups are non-empty exactly when you are looking at your own profile.
  const groupedPosts = useMemo(() => {
    const groups: {
      published: typeof userPosts;
      scheduled: typeof userPosts;
      draft: typeof userPosts;
    } = {
      published: [],
      scheduled: [],
      draft: [],
    };
    for (const post of userPosts ?? []) {
      groups[resolvePostStatus({ status: post.status, publishAt: post.publishAt })]?.push(post);
    }
    return groups;
  }, [userPosts]);

  // SEO optimization for user profile pages
  useMetaTags(
    user
      ? {
          title: `${user.displayName || 'User'} | Cross-Platform Korea`,
          description:
            user.description ||
            `${user.displayName}'s profile on Cross-Platform Korea - ${user.organization || ''}`.trim(),
          keywords: user.tags
            ? `${user.tags.join(', ')}, cross-platform, korea, developer, profile`
            : 'cross-platform, korea, developer, profile',
          ogTitle: `${user.displayName || 'User'} | Cross-Platform Korea`,
          ogDescription:
            user.description || `${user.displayName}'s profile on Cross-Platform Korea`,
          ogImage: user.avatarUrl || '/og-preview.jpg',
          twitterTitle: `${user.displayName || 'User'} | Cross-Platform Korea`,
          twitterDescription: user.description || `${user.displayName}'s profile`,
        }
      : {
          // This effect runs after the one of <NotFound>, so it has to agree with it.
          title: !isValidUserProfile
            ? `${t('errors.notFound.title')} | Cross-Platform Korea`
            : user === null
              ? `${t('user.userNotFound')} | Cross-Platform Korea`
              : 'Cross-Platform Korea',
          noindex: !isValidUserProfile || user === null,
        },
  );

  // Add JSON-LD structured data for user profiles
  useEffect(() => {
    if (user) {
      const structuredData = {
        '@context': 'https://schema.org',
        '@type': 'Person',
        name: user.displayName || 'Anonymous',
        description: user.description,
        url: `${window.location.origin}${window.location.pathname}`,
        image: user.avatarUrl,
        worksFor: user.organization
          ? {
              '@type': 'Organization',
              name: user.organization,
            }
          : undefined,
        sameAs: user.socialLinks,
      };

      // Remove existing structured data script if any
      const existingScript = document.querySelector('script[data-type="person-ld-json"]');
      if (existingScript) {
        existingScript.remove();
      }

      // Add new structured data script
      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.setAttribute('data-type', 'person-ld-json');
      script.text = JSON.stringify(structuredData);
      document.head.appendChild(script);

      // Cleanup on unmount
      return () => {
        const scriptToRemove = document.querySelector('script[data-type="person-ld-json"]');
        if (scriptToRemove) {
          scriptToRemove.remove();
        }
      };
    }
  }, [user]);

  // Only "/@name" is a profile; any other single-segment path is a real 404.
  if (!isValidUserProfile) {
    return <NotFound />;
  }

  // Loading state
  if (user === undefined) {
    return <UserSkeleton />;
  }

  // Handle back button click
  const handleGoBack = () => {
    void navigate(-1);
  };

  // User not found state
  if (user === null) {
    return (
      <div className="pt-6 max-w-4xl mx-auto px-4">
        <div className="flex items-center mb-6">
          <Button
            variant="ghost"
            onClick={handleGoBack}
            className="text-muted-foreground hover:text-foreground p-2"
          >
            <ArrowLeft size={18} className="mr-2" />
            {t('common.back')}
          </Button>
        </div>

        <div className="surface-card p-8 text-center">
          <h1 className="text-2xl font-bold mb-2">{t('user.userNotFound')}</h1>
          <p className="text-muted-foreground">{t('user.userNotFoundMessage')}</p>
        </div>
      </div>
    );
  }

  // Extract profile data
  const userDisplayName = user.displayName || '';
  const avatarUrl = user.avatarUrl || '';
  const organization = user.organization || '';
  const description = user.description || '';
  const lookingFor = user.lookingFor || '';
  const expectations = user.expectations || '';
  const socialLinks = user.socialLinks || [];
  const tags = user.tags || [];

  return (
    <div>
      {/* Back button */}
      <div className="flex items-center mb-6">
        <Button
          variant="ghost"
          onClick={handleGoBack}
          className="text-muted-foreground hover:text-foreground p-2"
        >
          <ArrowLeft size={18} className="mr-2" />
          {t('common.back')}
        </Button>
      </div>

      {/* Profile header */}
      <ProfileHeader
        displayName={userDisplayName}
        avatarUrl={avatarUrl}
        organization={organization}
        tags={tags}
        socialLinks={socialLinks}
      />

      {/* Tabs */}
      <div className="flex border-b border-border/50 mb-6">
        <Button
          variant="ghost"
          className={cn(
            'px-4 py-2 font-medium transition-colors rounded-none',
            selectedTab === 'posts'
              ? 'border-b-2 border-primary text-primary'
              : 'text-muted-foreground hover:text-foreground',
          )}
          aria-pressed={selectedTab === 'posts'}
          onClick={() => setSelectedTab('posts')}
        >
          {t('user.posts')}
        </Button>
        <Button
          variant="ghost"
          className={cn(
            'px-4 py-2 font-medium transition-colors rounded-none',
            selectedTab === 'about'
              ? 'border-b-2 border-primary text-primary'
              : 'text-muted-foreground hover:text-foreground',
          )}
          aria-pressed={selectedTab === 'about'}
          onClick={() => setSelectedTab('about')}
        >
          {t('user.about')}
        </Button>
      </div>

      {/* Tab content */}
      {selectedTab === 'posts' ? (
        <div className="space-y-4">
          <h2 className="text-xl font-bold mb-4">
            {t('user.postsBy', { name: userDisplayName || t('user.anonymousUser') })}
          </h2>

          {/* User's posts */}
          {userPosts === undefined ? (
            <div className="space-y-4">
              {/* Posts loading skeleton */}
              {Array.from({ length: 3 }).map((_, i) => (
                <div
                  key={i}
                  className="animate-pulse bg-card/30 border border-border/50 rounded-lg p-4 space-y-3"
                >
                  {/* Post header */}
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-muted/40 rounded-full"></div>
                    <div className="flex-1 space-y-2">
                      <div className="w-24 h-4 bg-muted/30 rounded-md"></div>
                      <div className="w-32 h-3 bg-muted/20 rounded-md"></div>
                    </div>
                  </div>
                  {/* Post title */}
                  <div className="w-3/4 h-5 bg-muted/40 rounded-md"></div>
                  {/* Post content */}
                  <div className="space-y-2">
                    <div className="w-full h-4 bg-muted/20 rounded-md"></div>
                    <div className="w-5/6 h-4 bg-muted/20 rounded-md"></div>
                  </div>
                  {/* Post actions */}
                  <div className="flex items-center justify-between pt-2">
                    <div className="flex gap-4">
                      <div className="w-12 h-6 bg-muted/30 rounded-md"></div>
                      <div className="w-12 h-6 bg-muted/30 rounded-md"></div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : userPosts.length > 0 ? (
            <div className="space-y-8">
              {(
                [
                  ['scheduled', groupedPosts.scheduled],
                  ['draft', groupedPosts.draft],
                  ['published', groupedPosts.published],
                ] as const
              )
                .filter(([, posts]) => posts && posts.length > 0)
                .map(([key, posts]) => (
                  <section key={key} className="space-y-4">
                    {/* Only the author ever sees more than one group, so a lone
                        published list stays unlabelled as before. */}
                    {groupedPosts.scheduled?.length || groupedPosts.draft?.length ? (
                      <div className="flex items-center gap-3">
                        <h3 className="text-sm font-semibold text-foreground">
                          {t(`posts.status.${key}Section`)}
                        </h3>
                        <span className="text-xs text-muted-foreground">{posts?.length}</span>
                        <span className="h-px flex-1 bg-border" />
                      </div>
                    ) : null}
                    <div className="space-y-4">
                      {posts?.map((post) => <PostListItem key={post._id} post={post} />)}
                    </div>
                  </section>
                ))}
            </div>
          ) : (
            <div className="text-center py-6 text-muted-foreground">{t('user.noPostsYet')}</div>
          )}
        </div>
      ) : (
        <div className="surface-card p-6">
          <h2 className="text-xl font-bold mb-4">
            {t('user.aboutUser', { name: userDisplayName || t('user.anonymousUser') })}
          </h2>
          {description && (
            <p className="text-muted-foreground mb-4 whitespace-pre-wrap">{description}</p>
          )}
          {lookingFor && (
            <div className="mb-4">
              <h3 className="font-bold text-foreground mb-1">{t('user.lookingFor')}</h3>
              <p className="text-muted-foreground whitespace-pre-wrap">{lookingFor}</p>
            </div>
          )}
          {expectations && (
            <div>
              <h3 className="font-bold text-foreground mb-1">{t('user.expectations')}</h3>
              <p className="text-muted-foreground whitespace-pre-wrap">{expectations}</p>
            </div>
          )}
          {!description && !lookingFor && !expectations && (
            <p className="text-muted-foreground">{t('user.noProfileDetails')}</p>
          )}
        </div>
      )}
    </div>
  );
}
