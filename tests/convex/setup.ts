import { Glob } from 'bun';
import path from 'node:path';
import { convexTest } from 'convex-test';
import schema from '../../convex/schema';

const root = path.resolve(import.meta.dir, '../../convex');

/** convex-test expects Vite's import.meta.glob; build the same map for bun test. */
const modules: Record<string, () => Promise<unknown>> = Object.fromEntries(
  [...new Glob('**/*.{ts,js}').scanSync(root)]
    .filter((file) => !file.endsWith('.d.ts'))
    .map((file) => [`/convex/${file}`, () => import(path.join(root, file))]),
);

/** An in-memory backend running the real schema, indexes and validators. */
export const createBackend = () => convexTest(schema, modules);

export type Backend = ReturnType<typeof createBackend>;

/** Add a member and return their id with a client signed in as them. */
export async function addMember(t: Backend, name: string) {
  const email = `${name.toLowerCase()}@example.com`;
  const { userId, sessionId } = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { email, name });
    await ctx.db.insert('userProfiles', {
      userId: id,
      email,
      name: `${name} Real`,
      displayName: name,
      displayNameLower: name.toLowerCase(),
      locale: 'en',
    });
    const sessionId = await ctx.db.insert('authSessions', {
      userId: id,
      expirationTime: Date.now() + 60_000,
    });
    return { userId: id, sessionId };
  });
  return { userId, sessionId, as: t.withIdentity({ subject: `${userId}|${sessionId}` }) };
}

export const postFields = {
  category: 'NEWS',
  title: 'A post',
  content: 'Some content',
  tags: [] as string[],
  updatedAt: '2026-01-01T00:00:00.000Z',
};
