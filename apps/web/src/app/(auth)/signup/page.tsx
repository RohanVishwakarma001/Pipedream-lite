import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth/AuthForm';
import { safeNext } from '@/lib/safe-next';

export const metadata: Metadata = { title: 'Create an account · Pipedream-lite' };

export default function SignupPage({ searchParams }: { searchParams: { next?: string } }) {
  return <AuthForm mode="signup" next={safeNext(searchParams.next)} />;
}
