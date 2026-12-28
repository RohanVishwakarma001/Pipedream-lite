import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth/AuthForm';
import { safeNext } from '@/lib/safe-next';

export const metadata: Metadata = { title: 'Log in · Pipedream-lite' };

export default function LoginPage({ searchParams }: { searchParams: { next?: string } }) {
  return <AuthForm mode="login" next={safeNext(searchParams.next)} />;
}
