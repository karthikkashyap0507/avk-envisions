import { parseBody, route } from '@/server/api-handler';
import { requirePermission } from '@/server/auth/guards';
import { PERMISSIONS } from '@/server/auth/permissions';
import { issuePasswordResetLink } from '@/server/services/auth-service';
import { resetLinkSchema } from '@/validations/admin';

/**
 * POST /api/admin/users/reset-link — a one-time password reset link for a
 * student, for the admin to send them on WhatsApp.
 *
 * The way a student who cannot get in gets back in without an email - the
 * admin sends it to the number on the account, which is what proves the
 * person asking is its owner. Students only; see `issuePasswordResetLink`.
 */
export const POST = route(async ({ request, ip, requestId }) => {
  const admin = await requirePermission(PERMISSIONS.USER_UPDATE);
  const input = await parseBody(request, resetLinkSchema);

  const link = await issuePasswordResetLink(
    input.userId,
    { id: admin.id, email: admin.email, role: admin.role },
    { ipAddress: ip, requestId },
  );

  return {
    data: { ...link, expiresAt: link.expiresAt.toISOString() },
    headers: { 'Cache-Control': 'no-store' },
  };
});
