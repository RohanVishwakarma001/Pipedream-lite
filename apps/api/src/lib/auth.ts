import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { AUTH_SECRET, CLIENT_URL, SIGNUPS_ENABLED } from './env';
import { allowLogin, CLIENT_IP_HEADER, loginSucceeded } from './loginLimits';
import { prisma } from './prisma';

/**
 * Browsers reach this through the website's own domain (see the rewrites in apps/web/next.config.js),
 * so the session cookie is first-party and `baseURL` is the website, not this server.
 */
export const auth = betterAuth({
  appName: 'Pipedream-lite',
  baseURL: CLIENT_URL,
  basePath: '/api/auth',
  secret: AUTH_SECRET,
  trustedOrigins: [CLIENT_URL],
  database: prismaAdapter(prisma, { provider: 'postgresql' }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: !SIGNUPS_ENABLED,
    minPasswordLength: 8,
    maxPasswordLength: 128,
  },
  // On by default only in production; keep staging and previews covered too.
  rateLimit: { enabled: process.env.NODE_ENV !== 'test' },
  telemetry: { enabled: false },
  // Better Auth turns this check off in test environments. Keep it on, so the tests cover it.
  advanced: { disableOriginCheck: false, ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/sign-in/email' || typeof ctx.body?.email !== 'string') return;
      if (!allowLogin(ctx.body.email)) {
        throw new APIError('TOO_MANY_REQUESTS', {
          code: 'ACCOUNT_THROTTLED',
          message: 'Too many failed logins for this account. Try again in a few minutes.',
        });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/sign-in/email' && ctx.context.newSession) {
        loginSucceeded(ctx.context.newSession.user.email);
      }
    }),
  },
});
