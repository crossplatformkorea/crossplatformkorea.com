import { Glob } from 'bun';
import path from 'node:path';
import { convexTest } from 'convex-test';
import { components } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { sessionLifetime } from '../../convex/members';
import schema from '../../convex/schema';

// The backend sets this itself; Convex Auth reads it to name the issuer of its tokens.
process.env.CONVEX_CLOUD_URL = 'https://test.convex.cloud';

/** convex-test expects Vite's import.meta.glob; build the same map for bun test. */
const modulesIn = (root: string, pattern: string): Record<string, () => Promise<unknown>> =>
  Object.fromEntries(
    [...new Glob(pattern).scanSync(root)]
      .filter((file) => !file.endsWith('.d.ts'))
      .map((file) => [`/convex/${file}`, () => import(path.join(root, file))]),
  );

const modules = modulesIn(path.resolve(import.meta.dir, '../../convex'), '**/*.{ts,js}');

/** The components of convex.config.ts, by the path they are mounted at. */
const mounted = await Promise.all(
  Object.entries({
    persistentTextStreaming: '@convex-dev/persistent-text-streaming/dist/component',
    rateLimiter: '@convex-dev/rate-limiter/dist/component',
    'rateLimiter/batchWorker':
      '@convex-dev/rate-limiter/node_modules/@convex-dev/batch-worker/dist/component',
    auth: '@convex-dev/auth/dist/component',
    authGithub: '@convex-dev/auth/dist/components/github',
  }).map(async ([name, folder]) => {
    const root = path.resolve(import.meta.dir, '../../node_modules', folder);
    const { default: componentSchema } = await import(path.join(root, 'schema.js'));
    return { name, schema: componentSchema, modules: modulesIn(root, '**/*.js') };
  }),
);

/** An in-memory backend running the real schema, indexes, validators and components. */
export function createBackend() {
  const t = convexTest(schema, modules);
  for (const component of mounted) {
    t.registerComponent(component.name, component.schema, component.modules);
  }
  return t;
}

export type Backend = ReturnType<typeof createBackend>;

/** A client using the session that `accessToken` was issued for. */
export function withToken(t: Backend, accessToken: string) {
  const { sub } = JSON.parse(atob(accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  return t.withIdentity({ subject: sub as string });
}

/** Start a session for a member, the way the sign-in methods do. */
export async function signIn(t: Backend, userId: Id<'users'>) {
  const tokens = await t.mutation(components.auth.public._internal_dangerous_signIn, {
    claims: { method: 'test', profile: {} },
    componentPath: 'test',
    userId,
    ...sessionLifetime,
  });
  return { as: withToken(t, tokens.accessToken), tokens };
}

/** Add a member and return their id with a client signed in as them. */
export async function addMember(t: Backend, name: string) {
  const email = `${name.toLowerCase()}@example.com`;
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { email, name, emailVerificationTime: Date.now() });
    await ctx.db.insert('userProfiles', {
      userId: id,
      email,
      name: `${name} Real`,
      displayName: name,
      displayNameLower: name.toLowerCase(),
      locale: 'en',
    });
    return id;
  });
  return { userId, ...(await signIn(t, userId)) };
}

export const postFields = {
  category: 'NEWS',
  title: 'A post',
  content: 'Some content',
  tags: [] as string[],
  updatedAt: '2026-01-01T00:00:00.000Z',
};
