'use client';

import { ArrowRight } from 'lucide-react';
import { useUser } from '@/lib/auth';
import { ButtonLink, Magnetic } from '@/components/motion-primitives';

/** The page is static, so it starts in the signed-out state and swaps if there is a session. */
export function HeaderLinks() {
  const user = useUser();
  if (user) {
    return (
      <ButtonLink href="/pipelines" variant="primary">
        Open pipelines
      </ButtonLink>
    );
  }
  return (
    <>
      <ButtonLink href="/login" variant="ghost">
        Log in
      </ButtonLink>
      <ButtonLink href="/signup" variant="primary">
        Create account
      </ButtonLink>
    </>
  );
}

export function StartButton() {
  const user = useUser();
  return (
    <Magnetic>
      <ButtonLink
        href={user ? '/pipelines' : '/signup'}
        variant="primary"
        size="md"
        className="h-11 px-5 text-[15px]"
      >
        {user ? 'Open your pipelines' : 'Build a pipeline'}
        <ArrowRight className="h-4 w-4" />
      </ButtonLink>
    </Magnetic>
  );
}
