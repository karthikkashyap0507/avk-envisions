import { requireAdmin } from '@/server/auth/guards';
import { paperPdf } from '@/server/services/paper-pdf';
import { logger } from '@/server/logger';

/**
 * GET /api/admin/tests/[id]/paper-pdf?lang=en|kn — the question paper as a
 * PDF file, ready to share in WhatsApp and other groups.
 *
 * Questions, options and figures only: no answers, explanations or question
 * codes (the proof copy at `/export` is the one with the answer key).
 *
 * Admin only. In Kannada, while any question is still being translated, this
 * answers 409 with how many, having moved them to the front of the queue;
 * `&force=1` prints those few in English instead of waiting.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// A hundred-question paper with figures renders in a few seconds, but a cold
// Chrome on a busy server can take longer.
export const maxDuration = 180;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
  } catch {
    return Response.json({ error: 'Not permitted.' }, { status: 403 });
  }

  const { id } = await params;
  const search = new URL(request.url).searchParams;
  const language = search.get('lang') === 'kn' ? 'kn' : 'en';
  const allowPending = search.get('force') === '1';

  try {
    const result = await paperPdf(id, language, { allowPending });

    if (result.kind === 'not-found') {
      return Response.json({ error: 'Test not found.' }, { status: 404 });
    }
    if (result.kind === 'pending') {
      return Response.json(
        {
          error: 'translation-pending',
          pending: result.pending,
          total: result.total,
        },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return new Response(new Uint8Array(result.pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': String(result.pdf.length),
        'Content-Disposition': `attachment; filename="${result.fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    logger.error({ err: error, testId: id, language }, 'question paper PDF failed');
    return Response.json(
      { error: 'The PDF could not be made. Please try again in a minute.' },
      { status: 500 },
    );
  }
}
