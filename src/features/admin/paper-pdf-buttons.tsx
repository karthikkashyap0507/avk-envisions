'use client';

import * as React from 'react';
import { FileDown, Loader2, Share2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * "Download English PDF" / "Download Kannada PDF" for one question paper.
 *
 * The file is the paper as students sit it — questions, options, figures, no
 * answers — for sharing in WhatsApp and other groups. On a phone that can
 * share files, a Share button is offered once it has downloaded, so it can go
 * straight to a WhatsApp group without hunting through Downloads.
 */
type Language = 'en' | 'kn';

const LABEL: Record<Language, { full: string; short: string }> = {
  en: { full: 'Download English PDF', short: 'English PDF' },
  kn: { full: 'Download Kannada PDF', short: 'ಕನ್ನಡ PDF' },
};

function fileNameFrom(response: Response, fallback: string): string {
  const header = response.headers.get('Content-Disposition') ?? '';
  return /filename="([^"]+)"/.exec(header)?.[1] ?? fallback;
}

function saveFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoked later, not at once: some browsers are still reading it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function canShare(file: File): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  );
}

async function share(file: File) {
  try {
    await navigator.share({ files: [file], title: file.name });
  } catch (error) {
    // Closing the share sheet is not a failure.
    if ((error as Error)?.name !== 'AbortError') toast.error('Could not open sharing on this device.');
  }
}

export function PaperPdfButtons({
  testId,
  compact = false,
  className,
}: {
  testId: string;
  /** Shorter labels, for a row in a list. */
  compact?: boolean;
  className?: string;
}) {
  const [busy, setBusy] = React.useState<Language | null>(null);
  const [ready, setReady] = React.useState<File | null>(null);

  async function download(language: Language, force = false) {
    if (busy) return;
    setBusy(language);
    setReady(null);
    const toastId = toast.loading(
      language === 'kn' ? 'Preparing the Kannada PDF…' : 'Preparing the English PDF…',
    );

    try {
      const response = await fetch(
        `/api/admin/tests/${testId}/paper-pdf?lang=${language}${force ? '&force=1' : ''}`,
        { cache: 'no-store' },
      );

      if (response.status === 409) {
        const body = (await response.json().catch(() => ({}))) as { pending?: number; total?: number };
        toast.warning(
          `${body.pending ?? 'Some'} of ${body.total ?? 'the'} questions are still being translated into Kannada.`,
          {
            id: toastId,
            description:
              'They have been moved to the front of the queue. Try again in a few minutes, or download now with those questions in English.',
            duration: 15_000,
            action: { label: 'Download anyway', onClick: () => void download('kn', true) },
          },
        );
        return;
      }

      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        toast.error(body.error ?? 'The PDF could not be made. Please try again.', { id: toastId });
        return;
      }

      const blob = await response.blob();
      const file = new File(
        [blob],
        fileNameFrom(response, `question-paper-${language === 'kn' ? 'kannada' : 'english'}.pdf`),
        { type: 'application/pdf' },
      );
      saveFile(file);

      if (canShare(file)) {
        setReady(file);
        toast.success('PDF downloaded.', {
          id: toastId,
          duration: 10_000,
          action: { label: 'Share', onClick: () => void share(file) },
        });
      } else {
        toast.success(`Downloaded ${file.name}`, { id: toastId });
      }
    } catch {
      toast.error('The PDF could not be downloaded. Check the connection and try again.', {
        id: toastId,
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {(['en', 'kn'] as const).map((language) => (
        <Button
          key={language}
          type="button"
          size="sm"
          variant="outline"
          disabled={busy !== null}
          onClick={(event) => {
            // Inside a clickable list row, the row must not open as well.
            event.preventDefault();
            event.stopPropagation();
            void download(language);
          }}
          lang={language === 'kn' && compact ? 'kn' : undefined}
          title={LABEL[language].full}
        >
          {busy === language ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <FileDown aria-hidden="true" />
          )}
          {compact ? LABEL[language].short : LABEL[language].full}
        </Button>
      ))}
      {ready && (
        <Button
          type="button"
          size="sm"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void share(ready);
          }}
        >
          <Share2 aria-hidden="true" />
          Share PDF
        </Button>
      )}
    </div>
  );
}
