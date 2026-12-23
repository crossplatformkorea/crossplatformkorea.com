import { v } from 'convex/values';
import { internalMutation } from '../_generated/server';
import { decryptApiKey, encryptApiKey, isEncrypted } from './apiKeyCrypto';

/**
 * Encrypts the keys stored before CHAT_KEY_SECRET existed. Safe to run again.
 *
 *   bunx convex run chats/migrations:encryptApiKeys --prod
 */
export const encryptApiKeys = internalMutation({
  args: {},
  returns: v.object({
    encrypted: v.number(),
    alreadyEncrypted: v.number(),
    unreadable: v.number(),
  }),
  handler: async (ctx) => {
    const counts = { encrypted: 0, alreadyEncrypted: 0, unreadable: 0 };
    for (const row of await ctx.db.query('apiKeys').collect()) {
      if (isEncrypted(row.encryptedKey)) {
        counts.alreadyEncrypted++;
        continue;
      }
      const apiKey = await decryptApiKey(row.encryptedKey, row.userId);
      if (!apiKey) {
        counts.unreadable++;
        continue;
      }
      await ctx.db.patch(row._id, { encryptedKey: await encryptApiKey(apiKey, row.userId) });
      counts.encrypted++;
    }
    return counts;
  },
});
