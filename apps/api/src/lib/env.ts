import 'dotenv/config';

// Strip any trailing slash — a browser's Origin header never has one,
// so 'https://site.com/' would fail to match and break CORS and sign-in.
export const CLIENT_URL = (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/+$/, '');

function authSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      'BETTER_AUTH_SECRET must be set to at least 32 random characters. ' +
        'Generate one with: node -p "crypto.randomBytes(32).toString(\'base64url\')"'
    );
  }
  return secret;
}
/** Signs sessions. Required everywhere, so a server can never run on a guessable default. */
export const AUTH_SECRET = authSecret();

/** Set SIGNUPS_ENABLED=false to stop new accounts. Existing ones can still log in. */
export const SIGNUPS_ENABLED = process.env.SIGNUPS_ENABLED !== 'false';

/** Turns on the AI half of codebase guides. Without it, guides still list the facts. */
export const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || undefined;

/** Optional. Raises GitHub's limit from 60 requests an hour to 5,000. */
export const GITHUB_TOKEN = process.env.GITHUB_TOKEN || undefined;

/** How many requests a minute each account, and each webhook URL, may make. */
export const REQUESTS_PER_MINUTE = Math.max(1, Number(process.env.REQUESTS_PER_MINUTE) || 300);
export const WEBHOOKS_PER_MINUTE = Math.max(1, Number(process.env.WEBHOOKS_PER_MINUTE) || 300);

/** Each guide costs money when AI is on, so every account gets a daily allowance. */
export const GUIDES_PER_DAY = Math.max(1, Number(process.env.GUIDES_PER_DAY) || 10);
