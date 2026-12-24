import { defineApp } from 'convex/server';
import { v } from 'convex/values';
import auth from '@convex-dev/auth/convex.config.js';
import authGithub from '@convex-dev/auth/components/github/convex.config.js';
import persistentTextStreaming from '@convex-dev/persistent-text-streaming/convex.config';
import rateLimiter from '@convex-dev/rate-limiter/convex.config.js';

const app = defineApp({
  env: { AUTH_GITHUB_ID: v.string(), AUTH_GITHUB_SECRET: v.string() },
});
app.use(persistentTextStreaming);
app.use(rateLimiter);
app.use(auth);
app.use(authGithub, {
  // The component answers at <prefix>/callback. The GitHub OAuth app has
  // /api/auth/callback/github registered and allows the paths below it.
  httpPrefix: '/api/auth/callback/github',
  env: { CLIENT_ID: app.env.AUTH_GITHUB_ID, CLIENT_SECRET: app.env.AUTH_GITHUB_SECRET },
});
export default app;
