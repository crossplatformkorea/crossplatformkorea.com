import { Navigate, Routes, Route, useLocation } from 'react-router-dom';
import { Suspense, lazy } from 'react';
import { AppLayout } from './layout';
import { Toaster } from 'sonner';
import { cn } from '@/lib/utils';
import AppLoading from '../AppLoading';
import { ErrorBoundary } from '../uis/ErrorBoundary';
import SummaryPage from './community/Summary';
import { loadRouteModule } from '@/lib/routeImport';
import { useIsDarkTheme } from '@/hooks/useTheme';
import { useTranslation } from 'react-i18next';

const lazyPage: typeof lazy = (load) => lazy(() => loadRouteModule(load));

// Lazy load pages for better performance
const PostsPage = lazyPage(() => import('./community/Post/posts'));
const PostDetailsPage = lazyPage(() => import('./community/Post/post-details'));
const SignInPage = lazyPage(() => import('./sign-in'));
const ProfilePage = lazyPage(() => import('./profile'));
const UserProfilePage = lazyPage(() => import('./user'));
const FeatureRequestsPage = lazyPage(() => import('./feature-requests'));
const FeatureRequestDetailPage = lazyPage(() => import('./feature-request-detail'));
const ShowcasePage = lazyPage(() => import('./showcase'));
const NotificationsPage = lazyPage(() => import('./notifications'));
const ChatGptPage = lazyPage(() => import('./chatgpt'));
const NotFoundPage = lazyPage(() => import('./NotFound'));

// Vite drops this import from production builds.
const DevPanel = import.meta.env.DEV ? lazy(() => import('../DevPanel')) : null;

// This component only handles routing
export default function AppRoutes() {
  const location = useLocation();
  // Many pages read the static `t`. Subscribing here re-renders them on a switch.
  useTranslation();
  const isSignInPage = location.pathname === '/sign-in';
  const isChatGptPage = location.pathname === '/chatgpt';
  // Follow the in-app theme choice, not only the OS preference.
  const isDark = useIsDarkTheme();

  return (
    <AppLayout>
      {/* Keyed on the path so navigating away clears a crashed page. Inside the
          layout, so a page-level throw keeps the nav usable instead of blanking
          the app — a failing Convex `useQuery` throws during render. */}
      <ErrorBoundary key={location.pathname}>
        <Suspense fallback={<AppLoading />}>
          {isSignInPage ? (
            <Routes>
              <Route path="/sign-in" element={<SignInPage />} />
              <Route
                path="/*"
                element={
                  <div className="h-full w-full">
                    <PostsPage />
                  </div>
                }
              />
            </Routes>
          ) : isChatGptPage ? (
            // ChatGPT page takes full screen without container styles
            <div className="h-full w-full">
              <Routes>
                <Route path="/chatgpt" element={<ChatGptPage />} />
              </Routes>
            </div>
          ) : (
            // Apply the container styles to all other pages
            <div
              className={cn(
                // flex-1 keeps the surface full height on short pages.
                'site-canvas bg-background min-h-0 w-full flex-1 overflow-y-auto',
                'px-5 py-4 sm:px-8 lg:px-12 sm:pt-6 sm:pb-16 md:pt-8 md:pb-20',
              )}
            >
              <div className="mx-auto max-w-6xl">
                <Routes>
                  <Route path="/profile" element={<ProfilePage />} />
                  <Route path="/showcase" element={<ShowcasePage />} />
                  {/* Notifications sent before entries lost their own page. */}
                  <Route
                    path="/showcase/:showcaseId"
                    element={<Navigate to="/showcase?collection=community" replace />}
                  />
                  <Route path="/notifications" element={<NotificationsPage />} />
                  <Route path="/feature-request" element={<FeatureRequestsPage />} />
                  <Route
                    path="/feature-request/:featureRequestId"
                    element={<FeatureRequestDetailPage />}
                  />
                  <Route path="/posts" element={<PostsPage />} />
                  <Route path="/post/:slugOrId" element={<PostDetailsPage />} />
                  <Route path="/" element={<SummaryPage />} />
                  {/* @로 시작하는 모든 경로를 UserProfilePage로 라우팅 */}
                  <Route path="/:displayName" element={<UserProfilePage />} />
                  {/* 404 Catch-all route - must be last */}
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </div>
            </div>
          )}
        </Suspense>
      </ErrorBoundary>
      <Toaster theme={isDark ? 'dark' : 'light'} position="bottom-right" richColors closeButton />
      {DevPanel && (
        <Suspense fallback={null}>
          <DevPanel />
        </Suspense>
      )}
    </AppLayout>
  );
}
