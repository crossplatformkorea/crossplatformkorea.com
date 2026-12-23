/**
 * Image URLs a post shows, HTML images first, then Markdown ones. A Markdown
 * image may carry a title, `![alt](url "title")`, which is not part of its URL.
 */
export function extractImageUrls(content: string): string[] {
  const html = content.matchAll(/<img[^>]+src="([^"]+)"[^>]*>/g);
  const markdown = content.matchAll(/!\[[^\]]*\]\(\s*<?([^\s)>]+)/g);
  return [...html, ...markdown].map((match) => match[1]);
}
