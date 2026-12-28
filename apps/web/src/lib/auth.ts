import useSWR from 'swr';

export interface User {
  id: string;
  name: string;
  email: string;
}

const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'That email and password don’t match an account.',
  USER_ALREADY_EXISTS: 'An account already uses that email. Log in instead.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'An account already uses that email. Log in instead.',
  INVALID_EMAIL: 'Enter a valid email address.',
  PASSWORD_TOO_SHORT: 'Use at least 8 characters for the password.',
  PASSWORD_TOO_LONG: 'Use at most 128 characters for the password.',
  ACCOUNT_THROTTLED: 'Too many failed logins for this account. Try again in a few minutes.',
  EMAIL_PASSWORD_SIGN_UP_DISABLED: 'New accounts are closed right now.',
};

async function post(path: string, body: unknown): Promise<void> {
  const res = await fetch(`/api/auth${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (res?.ok) return;
  const code = (await res?.json().catch(() => null))?.code;
  if (res?.status === 429 && !MESSAGES[code]) {
    throw new Error('Too many attempts. Wait a few seconds, then try again.');
  }
  throw new Error(MESSAGES[code] ?? 'We couldn’t reach the server. Try again in a moment.');
}

export const signUp = (input: { name: string; email: string; password: string }) =>
  post('/sign-up/email', input);

export const logIn = (input: { email: string; password: string }) => post('/sign-in/email', input);

/** Ends the session, then loads the page afresh so nothing from this account stays in memory. */
export async function logOut() {
  await post('/sign-out', {});
  window.location.assign('/login');
}

/** `undefined` while loading, `null` when signed out. */
export function useUser(): User | null | undefined {
  const { data, error } = useSWR<User | null>(
    'session',
    async () => {
      const res = await fetch('/api/auth/get-session');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json())?.user ?? null;
    },
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  return error ? null : data;
}
