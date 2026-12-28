'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { logIn, signUp, useUser } from '@/lib/auth';
import { Button } from '@/components/motion-primitives';

const COPY = {
  login: {
    title: 'Log in',
    intro: 'Pick up where your pipelines left off.',
    submit: 'Log in',
    busy: 'Logging in…',
    switchText: 'New here?',
    switchLink: 'Create an account',
    switchHref: '/signup',
  },
  signup: {
    title: 'Create your account',
    intro: 'Then add a webhook and draw your first pipeline.',
    submit: 'Create account',
    busy: 'Creating your account…',
    switchText: 'Already have an account?',
    switchLink: 'Log in',
    switchHref: '/login',
  },
} as const;

const labelCls = 'mb-1.5 block text-sm font-medium';

export function AuthForm({ mode, next }: { mode: keyof typeof COPY; next: string }) {
  const router = useRouter();
  const user = useUser();
  const copy = COPY[mode];
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Already signed in, perhaps in another tab.
  useEffect(() => {
    if (user) router.replace(next);
  }, [user, next, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'signup') await signUp({ name: name.trim(), email: email.trim(), password });
      else await logIn({ email: email.trim(), password });
      // A full load, so no data cached while signed out carries over.
      window.location.assign(next);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <>
      <h1 className="text-[32px] font-semibold leading-tight">{copy.title}</h1>
      <p className="mt-2 text-[15px] text-muted">{copy.intro}</p>

      {/* method="post" keeps the password out of the URL if this is submitted before the script loads. */}
      <form method="post" onSubmit={handleSubmit} className="mt-8 space-y-4">
        {mode === 'signup' && (
          <div>
            <label htmlFor="name" className={labelCls}>
              Name
            </label>
            <input
              id="name"
              name="name"
              required
              maxLength={100}
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="field h-10"
            />
          </div>
        )}
        <div>
          <label htmlFor="email" className={labelCls}>
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="field h-10"
          />
        </div>
        <div>
          <label htmlFor="password" className={labelCls}>
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              name="password"
              type={visible ? 'text' : 'password'}
              required
              minLength={mode === 'signup' ? 8 : undefined}
              maxLength={128}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              aria-describedby={mode === 'signup' ? 'password-hint' : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="field h-10 pr-11"
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label={visible ? 'Hide password' : 'Show password'}
              aria-pressed={visible}
              onClick={() => setVisible((v) => !v)}
              className="absolute right-1 top-1"
            >
              {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </Button>
          </div>
          {mode === 'signup' && (
            <p id="password-hint" className="mt-1.5 text-xs text-faint">
              At least 8 characters.
            </p>
          )}
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-failed/30 bg-failed/10 px-3 py-2.5 text-sm text-failed-soft"
          >
            {error}
          </p>
        )}

        <Button type="submit" variant="primary" disabled={busy} className="h-10 w-full text-sm">
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {busy ? copy.busy : copy.submit}
        </Button>
      </form>

      <p className="mt-6 text-sm text-muted">
        {copy.switchText}{' '}
        <Link
          href={next === '/pipelines' ? copy.switchHref : `${copy.switchHref}?next=${encodeURIComponent(next)}`}
          className="rounded text-fg underline decoration-line-strong underline-offset-4 transition-colors duration-150 ease-swift hover:decoration-fg"
        >
          {copy.switchLink}
        </Link>
      </p>
    </>
  );
}
