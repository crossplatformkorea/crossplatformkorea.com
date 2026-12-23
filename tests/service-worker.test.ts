import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../apps/web/public/sw.js', import.meta.url), 'utf8');
const ASSET = 'https://example.com/assets/index-abcd1234.js';

/** Run sw.js with a stand-in for Cache Storage and answer one asset request. */
async function requestAsset(cache: Record<string, unknown>, open?: () => Promise<unknown>) {
  const handlers: Record<string, (event: unknown) => void> = {};
  runInNewContext(source, {
    URL,
    caches: { open: open ?? (() => Promise.resolve(cache)) },
    fetch: () =>
      Promise.resolve(new Response('code', { headers: { 'content-type': 'text/javascript' } })),
    self: {
      location: new URL('https://example.com'),
      addEventListener: (type: string, handler: (event: unknown) => void) => {
        handlers[type] = handler;
      },
    },
  });

  let answer: Promise<Response> | undefined;
  const background: Promise<unknown>[] = [];
  handlers.fetch({
    request: { url: ASSET, method: 'GET', mode: 'cors' },
    respondWith: (response: Promise<Response>) => (answer = response),
    waitUntil: (work: Promise<unknown>) => background.push(work),
  });
  const body = await (await answer!).text();
  await Promise.all(background);
  return body;
}

describe('service worker assets', () => {
  const empty = { match: async () => undefined, keys: async () => [], delete: async () => true };

  test('stores what the network returned', async () => {
    const stored: string[] = [];
    const put = async (request: { url: string }) => void stored.push(request.url);
    expect(await requestAsset({ ...empty, put })).toBe('code');
    expect(stored).toEqual([ASSET]);
  });

  test('answers from the cache', async () => {
    expect(await requestAsset({ ...empty, match: async () => new Response('cached') })).toBe(
      'cached',
    );
  });

  test('still answers when the disk is full', async () => {
    const put = () => Promise.reject(new Error('QuotaExceededError'));
    expect(await requestAsset({ ...empty, put })).toBe('code');
  });

  test('still answers when Cache Storage is unavailable', async () => {
    expect(await requestAsset({}, () => Promise.reject(new Error('UnknownError')))).toBe('code');
  });
});
