/**
 * Encrypts members' OpenAI keys before they reach the database.
 *
 * A stored value is `v1.<iv>.<ciphertext>`, both base64, encrypted with
 * AES-256-GCM under the deployment's CHAT_KEY_SECRET. The owner's id is bound to
 * the ciphertext, so a value copied to another member's row does not decrypt.
 */
const PREFIX = 'v1.';
const IV_BYTES = 12;
const SECRET_BYTES = 32;

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

async function importSecret(): Promise<CryptoKey> {
  const secret = process.env.CHAT_KEY_SECRET;
  if (!secret) throw new Error('CHAT_KEY_SECRET is not set on this deployment');
  const bytes = fromBase64(secret.trim());
  if (bytes.length !== SECRET_BYTES) {
    throw new Error(`CHAT_KEY_SECRET must be ${SECRET_BYTES} bytes in base64`);
  }
  return await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function cipher(iv: Uint8Array<ArrayBuffer>, userId: string) {
  return { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(userId) };
}

export function isEncrypted(stored: string): boolean {
  return stored.startsWith(PREFIX);
}

export async function encryptApiKey(apiKey: string, userId: string): Promise<string> {
  const secret = await importSecret();
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    cipher(iv, userId),
    secret,
    new TextEncoder().encode(apiKey),
  );
  return `${PREFIX}${toBase64(iv)}.${toBase64(new Uint8Array(sealed))}`;
}

/** `null` when the stored value cannot be read, so the member can enter the key again. */
export async function decryptApiKey(stored: string, userId: string): Promise<string | null> {
  // Rows written before encryption hold plain base64 until
  // chats/migrations:encryptApiKeys has run.
  if (!isEncrypted(stored)) {
    try {
      return atob(stored);
    } catch {
      return null;
    }
  }

  const secret = await importSecret();
  try {
    const [iv, sealed] = stored.slice(PREFIX.length).split('.').map(fromBase64);
    const opened = await crypto.subtle.decrypt(cipher(iv, userId), secret, sealed);
    return new TextDecoder().decode(opened);
  } catch {
    return null;
  }
}
