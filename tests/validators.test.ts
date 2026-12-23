import { describe, expect, test } from 'bun:test';
import { isValidUrl } from '../convex/validators';
import { takeWithinBudget } from '../convex/utils/boundedRead';
import { extractImageUrls } from '../convex/utils/postImages';
import { escapeSlackText } from '../convex/utils/slack';

describe('isValidUrl', () => {
  test('accepts the addresses the showcase form takes', () => {
    for (const url of [
      'example.com',
      'https://example.com/',
      'https://play.google.com/store/apps/details?id=com.example&hl=ko#top',
      ' example.com/a-b_c ',
    ]) {
      expect(isValidUrl(url)).toBe(true);
    }
    expect(isValidUrl('not a url')).toBe(false);
  });

  test('rejects a long bad address without freezing the page', () => {
    const start = performance.now();
    expect(isValidUrl(`example.com/${'a'.repeat(2000)} b`)).toBe(false);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

test('image addresses are read without their Markdown title', () => {
  expect(extractImageUrls('![a](https://x.dev/1.png "One") ![b](https://x.dev/2.png)')).toEqual([
    'https://x.dev/1.png',
    'https://x.dev/2.png',
  ]);
});

test('a post title cannot notify a whole Slack channel', () => {
  expect(escapeSlackText('<!channel> a & b')).toBe('&lt;!channel&gt; a &amp; b');
});

test('a bounded read stops at its budget and shares it with the next read', async () => {
  const rows = async function* () {
    for (let i = 0; i < 10; i++) yield { text: 'x'.repeat(1000) };
  };
  const budget = { bytes: 3500, rows: 100 };
  expect(await takeWithinBudget(rows(), budget)).toHaveLength(4);
  expect(await takeWithinBudget(rows(), budget)).toEqual([]);
  expect(await takeWithinBudget(rows())).toHaveLength(10);
});
