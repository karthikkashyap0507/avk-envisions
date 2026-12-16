import { parseBody, route } from '@/server/api-handler';
import { requestPasswordReset } from '@/server/services/auth-service';
import { forgotPasswordSchema } from '@/validations/auth';

/**
 * POST /api/auth/forgot-password
 *
 * Deliberately non-enumerating: the response is identical whether or not the
 * address has an account, so this endpoint cannot be used to discover which
 * emails are registered.
 */
export const POST = route(
  async ({ request, ip, requestId }) => {
    const input = await parseBody(request, forgotPasswordSchema);

    await requestPasswordReset(input.email, {
      ipAddress: ip,
      userAgent: request.headers.get('user-agent'),
      requestId,
    });

    return {
      data: { submitted: true },
      // Says nothing about where the link goes: by email when email is set
      // up, otherwise by an admin on WhatsApp. The form words it for each.
      message: 'If an account exists for those details, a password reset link is on its way.',
    };
  },
  { rateLimit: 'forgotPassword' },
);
