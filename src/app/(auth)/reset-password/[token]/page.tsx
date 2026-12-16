import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, LinkIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { ResetPasswordForm } from '@/features/auth/reset-password-form';
import { isPasswordResetTokenValid } from '@/server/services/auth-service';

export const metadata: Metadata = {
  title: 'Choose a new password',
  robots: { index: false, follow: false },
  // The token is in the address; never hand it to another site in a Referer.
  referrer: 'no-referrer',
};

export const dynamic = 'force-dynamic';

/**
 * `/reset-password/[token]` - where every reset link lands, from the email or
 * from a link an admin sent on WhatsApp.
 *
 * The link is checked first, so a used or expired one says so at once
 * instead of after the student has typed a new password twice.
 */
export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  if (!(await isPasswordResetTokenValid(token))) {
    return (
      <div className="text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-warning/10 text-warning">
          <LinkIcon className="size-6" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight">This link no longer works</h1>
        <p className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">
          Reset links work once, and only for a limited time. A newer link also replaces any older one.
          Ask for a new link and use the latest one you receive.
        </p>
        <Button asChild fullWidth size="lg" className="mt-6">
          <Link href="/forgot-password">Get a new reset link</Link>
        </Button>
        <Button asChild variant="ghost" fullWidth className="mt-3">
          <Link href="/login">
            <ArrowLeft aria-hidden="true" />
            Back to sign in
          </Link>
        </Button>
      </div>
    );
  }

  return <ResetPasswordForm token={token} />;
}
