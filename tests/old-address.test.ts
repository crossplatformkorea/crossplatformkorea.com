import { runInNewContext } from 'node:vm';
import { expect, test } from 'bun:test';

const html = await Bun.file(new URL('../apps/web/index.html', import.meta.url)).text();
const firstScript = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? '';

/** Run the page's first script at `address`; returns what it did, in order. */
function open(address: string): string[] {
  const { hostname, pathname, search, hash } = new URL(address);
  const steps: string[] = [];
  const location = { hostname, pathname, search, hash, replace: (to: string) => steps.push(to) };
  runInNewContext(firstScript, { window: { stop: () => steps.push('stop') }, location });
  return steps;
}

test('the old address opens the same page at the new one', () => {
  expect(open('https://crossplatformkorea.hyo.dev/post/hello?from=mail#comments')).toEqual([
    'stop',
    'https://crossplatformkorea.com/post/hello?from=mail#comments',
  ]);
  // A path that starts with two slashes must not name another site.
  expect(open('https://crossplatformkorea.hyo.dev//evil.example/')).toEqual([
    'stop',
    'https://crossplatformkorea.com//evil.example/',
  ]);
});

test.each([
  'https://crossplatformkorea.com/posts',
  'http://localhost:5173/posts',
  'https://cross-platform-korea-73395--pr62-abc.web.app/posts',
])('%s stays where it is', (address) => {
  expect(open(address)).toEqual([]);
});
