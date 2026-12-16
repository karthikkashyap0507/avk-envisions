'use client';

import * as React from 'react';
import Link from 'next/link';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Lock } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormField } from '@/components/ui/label';
import { InlineError } from '@/components/ui/states';
import { ApiClientError, api, applyFieldErrors } from '@/lib/api-client';
import { resetPasswordSchema, type ResetPasswordInput } from '@/validations/auth';

import { PasswordStrength } from './password-strength';

const FIELDS = ['password', 'confirmPassword'] as const;

/**
 * Choosing a new password from a reset link.
 *
 * The page checks the link before showing this, so it opens only for a link
 * that still works. Finishing signs the account out everywhere, so the
 * student signs in again with the new password.
 */
export function ResetPasswordForm({ token }: { token: string }) {
  const [done, setDone] = React.useState(false);
  const [showPassword, setShowPassword] = React.useState(false);

  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { token, password: '', confirmPassword: '' },
    mode: 'onBlur',
  });

  const password = watch('password') ?? '';

  const onSubmit = handleSubmit(async (values) => {
    try {
      await api.post('/api/auth/reset-password', values);
      setDone(true);
    } catch (error) {
      if (applyFieldErrors(error, setError as never, FIELDS as unknown as string[])) return;
      setError('root', {
        type: 'server',
        message:
          error instanceof ApiClientError ? error.message : 'We could not reset your password. Please try again.',
      });
    }
  });

  if (done) {
    return (
      <div className="text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-success/10 text-success">
          <CheckCircle2 className="size-6" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight">Password changed</h1>
        <p className="mt-2 text-pretty text-sm leading-relaxed text-muted-foreground">
          Sign in with your new password. For your safety, you have been signed out on every device.
        </p>
        <Button asChild fullWidth size="lg" className="mt-6">
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
        You will use it to sign in from now on, with your email address or mobile number.
      </p>

      <form onSubmit={onSubmit} className="mt-8 space-y-4" noValidate>
        {errors.root && <InlineError message={errors.root.message ?? 'Reset failed.'} />}
        <input type="hidden" {...register('token')} />

        <div className="space-y-1.5">
          <label htmlFor="password" className="text-sm font-medium leading-none">
            New password
            <span aria-hidden="true" className="ml-0.5 text-destructive">
              *
            </span>
          </label>
          <Input
            id="password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder="Create a strong password"
            startIcon={<Lock />}
            invalid={Boolean(errors.password)}
            endIcon={
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="rounded p-0.5 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff /> : <Eye />}
              </button>
            }
            {...register('password')}
          />
          {errors.password && <p className="text-xs font-medium text-destructive">{errors.password.message}</p>}
          <PasswordStrength password={password} className="pt-1" />
        </div>

        <FormField label="Confirm new password" htmlFor="confirmPassword" error={errors.confirmPassword?.message} required>
          <Input
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder="Re-enter your password"
            startIcon={<Lock />}
            invalid={Boolean(errors.confirmPassword)}
            {...register('confirmPassword')}
          />
        </FormField>

        <Button type="submit" fullWidth size="lg" loading={isSubmitting} loadingText="Saving…">
          Save new password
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
