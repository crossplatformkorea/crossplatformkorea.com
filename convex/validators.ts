import { ConvexError, v } from 'convex/values';
import { ErrorCode, SHOWCASE_CATEGORIES } from './constants';

// URL validator - supports query parameters, hashes, and special characters.
// The path must not be a repeated group: that takes exponential time to reject.
export const urlPattern =
  /^(https?:\/\/)?([\da-z.-]+)\.([a-z.]{2,6})([\w\-._~:/?#[\]@!$&'()*+,;=%]*)$/i;

// Upper bounds on stored text, far above normal use. Lists return whole rows, so
// one oversized row would make every page that shows it slow or fail.
const MAX_URL_LENGTH = 4000;
const MAX_SHORT_TEXT_LENGTH = 1000;
const MAX_LONG_TEXT_LENGTH = 50_000;
const MAX_LIST_ITEMS = 200;
export const MAX_CHAT_MESSAGE_LENGTH = 200_000;

type SizedInput = Record<string, string | string[] | undefined>;

/**
 * Reject text over `max` characters, or lists over `MAX_LIST_ITEMS` entries.
 * Values equal to `stored` pass, so an old oversized one does not block editing
 * the rest.
 */
function assertTextSize(input: SizedInput, max: number, stored: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || JSON.stringify(value) === JSON.stringify(stored[key])) continue;
    const texts = typeof value === 'string' ? [value] : value;
    if (texts.length > MAX_LIST_ITEMS || texts.some((text) => text.length > max)) {
      throw new ConvexError(ErrorCode.INPUT_TOO_LONG);
    }
  }
}

export const assertUrlSize = (input: SizedInput, stored: Record<string, unknown> = {}) =>
  assertTextSize(input, MAX_URL_LENGTH, stored);
export const assertShortTextSize = (input: SizedInput, stored: Record<string, unknown> = {}) =>
  assertTextSize(input, MAX_SHORT_TEXT_LENGTH, stored);
export const assertLongTextSize = (input: SizedInput, stored: Record<string, unknown> = {}) =>
  assertTextSize(input, MAX_LONG_TEXT_LENGTH, stored);

// Showcase validators
export const showcaseValidator = {
  // Validate title (required, between 2-100 characters)
  title: v.string(),

  // Description (can be empty but must be a string)
  description: v.string(),

  // Category must be one of the defined categories
  category: v.union(...SHOWCASE_CATEGORIES.map((cat) => v.literal(cat.key))),

  // URL fields - optional but must follow URL pattern if provided
  appStoreUrl: v.optional(v.string()),
  playStoreUrl: v.optional(v.string()),
  websiteUrl: v.optional(v.string()),

  // Other links (comma-separated string)
  otherLinks: v.optional(v.string()),

  // Tags (array of strings)
  tags: v.optional(v.array(v.string())),

  // Image URL (required)
  imageUrl: v.string(),
};

// Validate if a string is a valid URL
export function isValidUrl(url: string): boolean {
  return url.length <= MAX_URL_LENGTH && urlPattern.test(url.trim());
}

// Validate if at least one URL field is provided
export function hasAtLeastOneUrl(
  websiteUrl?: string,
  appStoreUrl?: string,
  playStoreUrl?: string,
): boolean {
  return Boolean(
    (websiteUrl && websiteUrl.trim()) ||
      (appStoreUrl && appStoreUrl.trim()) ||
      (playStoreUrl && playStoreUrl.trim()),
  );
}

// Ensure URL has https:// prefix
export function ensureHttpsPrefix(url: string): string {
  if (!url) return url;
  return url.startsWith('http') ? url : `https://${url}`;
}

// GitHub-style username validation
const GITHUB_USERNAME_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/;
const MIN_USERNAME_LENGTH = 1;
export const MAX_USERNAME_LENGTH = 39;

// Validate GitHub-style username
export function isValidGitHubUsername(username: string): boolean {
  if (!username) return false;

  // Check length
  if (username.length < MIN_USERNAME_LENGTH || username.length > MAX_USERNAME_LENGTH) {
    return false;
  }

  // Check pattern (alphanumeric + hyphens, cannot start/end with hyphen)
  if (!GITHUB_USERNAME_PATTERN.test(username)) {
    return false;
  }

  // Cannot be only hyphens
  if (username.replace(/-/g, '').length === 0) {
    return false;
  }

  return true;
}

// Get detailed validation error for username
export function getUsernameValidationError(username: string): string | null {
  if (!username) {
    return 'errors.username.required';
  }

  if (username.length < MIN_USERNAME_LENGTH) {
    return 'errors.username.tooShort';
  }

  if (username.length > MAX_USERNAME_LENGTH) {
    return 'errors.username.tooLong';
  }

  if (!GITHUB_USERNAME_PATTERN.test(username)) {
    if (username.startsWith('-') || username.endsWith('-')) {
      return 'errors.username.cannotStartOrEndWithHyphen';
    }

    if (username.includes('--')) {
      return 'errors.username.consecutiveHyphens';
    }

    if (!/^[a-zA-Z0-9-]+$/.test(username)) {
      return 'errors.username.invalidCharacters';
    }
  }

  if (username.replace(/-/g, '').length === 0) {
    return 'errors.username.onlyHyphens';
  }

  return null;
}

// Reserved usernames that should not be allowed
const RESERVED_USERNAMES = [
  'admin',
  'administrator',
  'root',
  'api',
  'www',
  'ftp',
  'mail',
  'blog',
  'help',
  'support',
  'about',
  'contact',
  'terms',
  'privacy',
  'security',
  'login',
  'signin',
  'signup',
  'register',
  'logout',
  'profile',
  'user',
  'users',
  'account',
  'settings',
  'config',
  'system',
  'test',
  'demo',
  'example',
  'sample',
  'null',
  'undefined',
  'true',
  'false',
  'index',
  'home',
  'dashboard',
  'assets',
  'static',
  'public',
  'private',
  'internal',
];

// Check if username is reserved
export function isReservedUsername(username: string): boolean {
  return RESERVED_USERNAMES.includes(username.toLowerCase());
}

// Complete username validation (pattern + reserved check)
export function validateUsername(username: string): { isValid: boolean; error?: string } {
  // Check basic validation
  const basicError = getUsernameValidationError(username);
  if (basicError) {
    return { isValid: false, error: basicError };
  }

  // Check if reserved
  if (isReservedUsername(username)) {
    return { isValid: false, error: 'errors.username.reserved' };
  }

  return { isValid: true };
}

/**
 * Normalize username by replacing spaces and special characters with hyphens
 * and ensuring it follows GitHub username rules
 */
export function normalizeUsername(input: string): string {
  if (!input || typeof input !== 'string') {
    return '';
  }

  // Step 1: Replace spaces and special characters with hyphens
  // Allow only alphanumeric characters, keep existing hyphens, replace everything else with hyphens
  let normalized = input
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-') // Replace non-alphanumeric (except hyphens) with hyphens
    .replace(/^-+/, '') // Remove leading hyphens
    .replace(/-+$/, '') // Remove trailing hyphens
    .replace(/-{2,}/g, '-'); // Replace multiple consecutive hyphens with single hyphen

  // Step 2: Ensure it doesn't start or end with hyphen and handle edge cases
  if (normalized.length === 0) {
    return '';
  }

  // Step 3: Truncate to maximum length (39 characters for GitHub style)
  if (normalized.length > 39) {
    normalized = normalized.substring(0, 39);
    // Remove trailing hyphen if truncation created one
    normalized = normalized.replace(/-+$/, '');
  }

  return normalized;
}

/** Clamp a caller-supplied page size so a public query cannot be asked for everything. */
export function clampLimit(limit: number | undefined, fallback: number, max: number): number {
  if (limit === undefined || !Number.isFinite(limit)) return fallback;
  return Math.min(Math.max(Math.floor(limit), 1), max);
}

/** Interface languages the site ships; anything else would fall back to English copy. */
export const localeValidator = v.union(v.literal('ko'), v.literal('en'), v.literal('ja'));

export function isSupportedLocale(locale: string | undefined): locale is 'ko' | 'en' | 'ja' {
  return locale === 'ko' || locale === 'en' || locale === 'ja';
}

const MAX_SOCIAL_LINKS = 10;

/**
 * Profile links are rendered as anchors for every visitor, so keep only web
 * addresses. A bare "github.com/me" gets https://; any other scheme is dropped.
 */
export function normalizeSocialLinks(links: string[] | undefined): string[] | undefined {
  if (links === undefined) return undefined;
  const normalized = links.flatMap((link) => {
    const trimmed = link.trim();
    if (!trimmed || trimmed.length > MAX_URL_LENGTH) return [];
    const candidate = /^[a-z][a-z\d+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return isWebUrl(candidate) ? [candidate] : [];
  });
  return [...new Set(normalized)].slice(0, MAX_SOCIAL_LINKS);
}

export function isWebUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

export const MAX_COMMENT_LENGTH = 5000;
export const MAX_MENTIONS = 20;
