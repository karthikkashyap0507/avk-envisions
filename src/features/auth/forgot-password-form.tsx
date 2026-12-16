'use client';

import * as React from 'react';
import Link from 'next/link';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { ArrowLeft, MailCheck, MessageCircle, UserRound } from 'lucide-react';
import { z } from 'zod';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormField } from '@/components/ui/label';
import { InlineError } from '@/components/ui/states';
import { ApiClientError, api } from '@/lib/api-client';
import { forgotPasswordSchema } from '@/validations/auth';

type FormValues = z.infer<typeof forgotPasswordSchema>;

/**
 * Asking for a reset link, by email address or mobile number.
 *
 * `emailDelivery` says whether the server actually sends email. When it does
 * not, the request still reaches the team - admins see it on the Users page
 * and send the link on WhatsApp - and the confirmation says that, rather
 * than sending the student to an inbox where nothing will ever arrive.
 */
export function ForgotPasswordForm({ emailDelivery }: { emailDelivery: boolean }) {
  const [submittedTo, setSubmittedTo] = React.useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(forgotPasswordSchema), defaultValues: { email: '' } });

  const onSubmit = handleSubmit(async (values) => {
    try {
      await api.post('/api/auth/forgot-password', values);
      // The API is non-enumerating, so the UI must be too: show the same
      // confirmation whether or not that address has an account.
      setSubmittedTo(values.email);
    } catch (error) {
      setError('root', {
        type: 'server',
        message:
          error instanceof ApiClientError
            ? error.message
            : 'We could not process that request. Please try again.',
      });
    }
  });

  if (submittedTo) {
    const tryAgain = (
      <button
        type="button"
        onClick={() => setSubmittedTo(null)}
        className="font-medium text-primary underline underline-offset-4"
      >
        try a different email or number
      </button>
    );

    return (
      <div className="text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-success/10 text-success">
          {emailDelivery ? (
            <MailCheck className="size-6" aria-hidden="true" />
          ) : (
            <MessageCircle className="size-6" aria-hidden="true" />
          )}
        </div>

        {emailDelivery ? (
          <>
            <h1 className="mt-5 text-2xl font-semibold tracking-tight">Check your inbox</h1>
            <p className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">
              If an account exists for <span className="font-medium text-foreground">{submittedTo}</span>, we
              have sent a link to reset your password to the email address on it. It expires in one hour.
            </p>
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
              Nothing arrived? Check your spam folder. Our team also sees your request and can send the link
              to your registered mobile number on WhatsApp. Or {tryAgain}.
            </p>
          </>
        ) : (
          <>
            <h1 className="mt-5 text-2xl font-semibold tracking-tight">Request received</h1>
            <p className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">
              If an account exists for <span className="font-medium text-foreground">{submittedTo}</span>, the
              AVK Envisions team will send a password reset link to its registered mobile number on WhatsApp.
            </p>
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
              The link works once, for 24 hours. Use the latest one you receive. Wrong details? {tryAgain}.
            </p>
          </>
        )}

        <Button asChild variant="ghost" className="mt-6">
          <Link href="/login">
            <ArrowLeft aria-hidden="true" />
            Back to sign in
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
        {emailDelivery
          ? 'Enter the email address or mobile number on your account and we will send you a reset link.'
          : 'Enter the email address or mobile number on your account. We will send a reset link to your registered mobile number on WhatsApp.'}
      </p>

      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        {errors.root && <InlineError message={errors.root.message ?? 'Request failed.'} />}

        <FormField label="Email or mobile number" htmlFor="email" error={errors.email?.message} required>
          <Input
            type="text"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="you@example.com or 9876543210"
            startIcon={<UserRound />}
            invalid={Boolean(errors.email)}
            {...register('email')}
          />
        </FormField>

        <Button type="submit" fullWidth size="lg" loading={isSubmitting} loadingText="Sending…">
          Send reset link
        </Button>
      </form>

      <Button asChild variant="ghost" fullWidth className="mt-4">
        <Link href="/login">
          <ArrowLeft aria-hidden="true" />
          Back to sign in
        </Link>
      </Button>
    </div>
  );
}
