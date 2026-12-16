import type { Metadata } from 'next';

import { ForgotPasswordForm } from '@/features/auth/forgot-password-form';
import { features } from '@/lib/env';

export const metadata: Metadata = {
  title: 'Reset your password',
  robots: { index: false, follow: false },
};

// Read per request: whether email goes out is server configuration, and the
// page must not promise an email the server will not send.
export const dynamic = 'force-dynamic';

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm emailDelivery={features().email} />;
}
