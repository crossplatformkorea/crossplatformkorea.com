/**
 * Escape text for a Slack `mrkdwn` field. Unescaped, `<!channel>` in a title
 * notifies the whole channel and `<url|label>` hides where a link leads.
 */
export function escapeSlackText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
