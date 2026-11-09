import type { Metadata } from 'next';

import { RegisterForm } from '@/features/auth/register-form';
import { redirectIfAuthenticated } from '@/server/auth/guards';
import { safeRedirectPath } from '@/validations/auth';

export const metadata: Metadata = {
  title: 'Create your account',
  description:
    'Create a free AVK Envisions account to access mock tests, practice questions and performance analytics.',
};

/**
 * `?next=` is where they were going — a series they were about to buy — and
 * where they are sent once the account exists. It was ignored, so every
 * "Get this series" link dropped a new student on onboarding instead.
 */
export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  // Normalised before use so a crafted `?next=//evil.com` cannot turn the
  // sign-up into an open redirect.
  const safeNext = next ? safeRedirectPath(next, '/dashboard') : undefined;

  await redirectIfAuthenticated(safeNext);

  return <RegisterForm next={safeNext} />;
}
