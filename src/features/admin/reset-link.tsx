'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Copy, KeyRound, MessageCircle } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ApiClientError, api } from '@/lib/api-client';
import { formatDate, formatRelativeTime } from '@/lib/utils';

/**
 * A password reset link an admin sends a student by hand.
 *
 * How a student gets back in when no email reaches them: the admin makes a
 * one-time link here and sends it on WhatsApp to the number on the account -
 * that number, not whoever happened to ask, is what makes it safe to send.
 */

export interface IssuedLink {
  url: string;
  expiresAt: string;
  name: string;
  phone: string | null;
}

/** Makes a fresh link for a student; any older link stops working. */
export function useResetLink() {
  const router = useRouter();
  const [link, setLink] = React.useState<IssuedLink | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  const issue = React.useCallback(
    async (userId: string) => {
      setBusy(userId);
      try {
        setLink(await api.post<IssuedLink>('/api/admin/users/reset-link', { userId }));
        router.refresh();
      } catch (caught) {
        toast.error(caught instanceof ApiClientError ? caught.message : 'We could not make a reset link.');
      } finally {
        setBusy(null);
      }
    },
    [router],
  );

  const dialog = <ResetLinkDialog link={link} onClose={() => setLink(null)} />;
  return { issue, busy, dialog };
}

function whatsappUrl(link: IssuedLink): string | null {
  if (!link.phone) return null;
  const firstName = link.name.split(' ')[0] || link.name;
  const text =
    `Hello ${firstName}, here is your AVK Envisions password reset link:\n${link.url}\n\n` +
    'Open it, choose a new password, then sign in with your email or mobile number. ' +
    'It works once, for the next 24 hours.';
  return `https://wa.me/91${link.phone}?text=${encodeURIComponent(text)}`;
}

function ResetLinkDialog({ link, onClose }: { link: IssuedLink | null; onClose: () => void }) {
  const whatsapp = link ? whatsappUrl(link) : null;

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success('Link copied.');
    } catch {
      toast.error('Could not copy. Select the link and copy it by hand.');
    }
  }

  return (
    <Dialog open={link !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {link && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
                Reset link for {link.name}
              </DialogTitle>
              <DialogDescription>
                {whatsapp ? (
                  <>
                    Send it only to the number on their account,{' '}
                    <span className="font-medium text-foreground">{link.phone}</span>.{' '}
                  </>
                ) : (
                  <>This account has no mobile number. Send the link only once you are sure who is asking. </>
                )}
                It works once, until {formatDate(link.expiresAt, 'full')}. Making another link cancels this one.
              </DialogDescription>
            </DialogHeader>

            <Input readOnly value={link.url} onFocus={(event) => event.currentTarget.select()} aria-label="Reset link" />

            <DialogFooter>
              <Button variant="outline" onClick={copy}>
                <Copy aria-hidden="true" />
                Copy link
              </Button>
              {whatsapp && (
                <Button asChild>
                  <a href={whatsapp} target="_blank" rel="noopener noreferrer">
                    <MessageCircle aria-hidden="true" />
                    Send on WhatsApp
                  </a>
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export interface ResetRequestRow {
  user: { id: string; name: string; email: string; phone: string | null };
  requestedAt: string;
  linkIssuedAt: string | null;
}

/** Students waiting for a reset link, each with a button that makes one. */
export function ResetRequestList({ rows }: { rows: ResetRequestRow[] }) {
  const { issue, busy, dialog } = useResetLink();

  return (
    <>
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row.user.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-medium leading-tight">
                {row.user.name}
                {row.linkIssuedAt && (
                  <Badge variant="info" size="sm">
                    Link made {formatRelativeTime(row.linkIssuedAt)}
                  </Badge>
                )}
              </p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {row.user.email}
                {row.user.phone && ` · ${row.user.phone}`} · asked {formatRelativeTime(row.requestedAt)}
              </p>
            </div>
            <Button
              size="sm"
              variant={row.linkIssuedAt ? 'outline' : 'default'}
              loading={busy === row.user.id}
              onClick={() => void issue(row.user.id)}
            >
              <KeyRound aria-hidden="true" />
              {row.linkIssuedAt ? 'Make a new link' : 'Send reset link'}
            </Button>
          </li>
        ))}
      </ul>
      {dialog}
    </>
  );
}
