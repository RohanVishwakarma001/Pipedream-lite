import { NextResponse, type NextRequest } from 'next/server';

/**
 * Sends visitors without a session cookie to the login page before the app loads.
 * This is a convenience, not the lock: the API checks the session on every request.
 */
export function middleware(req: NextRequest) {
  const hasSession = ['better-auth.session_token', '__Secure-better-auth.session_token'].some((name) =>
    req.cookies.has(name)
  );
  if (hasSession) return NextResponse.next();

  const login = new URL('/login', req.url);
  login.searchParams.set('next', req.nextUrl.pathname);
  return NextResponse.redirect(login);
}

export const config = { matcher: ['/pipelines/:path*', '/guides/:path*'] };
