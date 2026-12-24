/**
 * The question paper as a PDF, for sharing with students.
 *
 * Unlike the proof copy at `/api/admin/tests/[id]/export`, this carries no
 * answer key, no explanations and no internal question codes: it is the paper
 * exactly as a student sits it — title, questions, options and figures — so
 * the admin can drop it straight into a WhatsApp or Telegram group.
 *
 * Rendered by headless Google Chrome. Kannada needs real complex-script
 * shaping (conjuncts, vowel signs above and below), which only a browser text
 * engine gets right; the fonts are embedded so the PDF looks the same on any
 * phone, whatever fonts it has.
 *
 * Everything the page needs is inlined — fonts, logo and figures as data URIs
 * — and the page renders with JavaScript off and every network request
 * refused. Nothing it shows can come from anywhere but this server's disk.
 */
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { db } from '@/server/db';
import { figuresDir, imageKind } from '@/server/services/figure-storage';
import { readQuestionTranslations, readTestTranslation } from '@/server/translation/translation-service';
import { translationWorker } from '@/server/translation/worker';

export type PaperLanguage = 'en' | 'kn';

export type PaperPdfResult =
  | { kind: 'pdf'; pdf: Buffer; fileName: string }
  | { kind: 'not-found' }
  /** Kannada asked for while some questions are still being translated. */
  | { kind: 'pending'; pending: number; total: number };

// ---------------------------------------------------------------------------
// Fonts and logo, read once and kept
// ---------------------------------------------------------------------------

let fontCss: string | undefined;
function fonts(): string {
  if (fontCss !== undefined) return fontCss;
  const dir = path.join(process.cwd(), 'translator', 'fonts');
  const face = (family: string, file: string, weight: number) => {
    try {
      const data = readFileSync(path.join(dir, file)).toString('base64');
      return (
        `@font-face { font-family: '${family}'; font-weight: ${weight}; font-style: normal;` +
        ` src: url(data:font/ttf;base64,${data}) format('truetype'); }`
      );
    } catch {
      // A missing font falls back to the system's own; the paper still prints.
      return '';
    }
  };
  fontCss =
    face('Paper Sans', 'NotoSans-Regular.ttf', 400) +
    face('Paper Sans', 'NotoSans-Bold.ttf', 700) +
    face('Paper Kannada', 'NotoSansKannada-Regular.ttf', 400) +
    face('Paper Kannada', 'NotoSansKannada-Bold.ttf', 700);
  return fontCss;
}

let logoDataUri: string | null | undefined;
function logo(): string | null {
  if (logoDataUri !== undefined) return logoDataUri;
  try {
    const file = path.join(process.cwd(), 'public', 'brand', 'avk-logo-print.jpg');
    logoDataUri = `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`;
  } catch {
    logoDataUri = null;
  }
  return logoDataUri;
}

// ---------------------------------------------------------------------------
// Figures, inlined from disk
// ---------------------------------------------------------------------------

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

/** `uploads/` — the directory Caddy serves at `/uploads/*`. */
function uploadsRoot(): string {
  return path.dirname(figuresDir());
}

/**
 * The file on disk behind a stored image URL, or null if it is not one of
 * ours. Stored URLs are absolute (`https://avkenvisions.com/uploads/...`) or,
 * in older rows and in development, `/uploads/...`.
 */
function localPath(url: string): string | null {
  let pathname: string;
  try {
    pathname = new URL(url, 'http://local').pathname;
  } catch {
    return null;
  }
  const match = /^\/uploads\/(.+)$/.exec(decodeURIComponent(pathname));
  if (!match) return null;

  const root = uploadsRoot();
  const file = path.resolve(root, match[1]!);
  // Never outside the uploads directory, whatever the URL says.
  return file.startsWith(root + path.sep) ? file : null;
}

async function imageDataUri(url: string): Promise<string | null> {
  let data: Buffer | null = null;

  const file = localPath(url);
  if (file) data = await readFile(file).catch(() => null);

  // Not on this disk (an image hosted elsewhere, or a dev machine without the
  // production uploads): fetch it, briefly.
  if (!data && /^https?:\/\//i.test(url)) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (response.ok) data = Buffer.from(await response.arrayBuffer());
    } catch {
      data = null;
    }
  }
  if (!data) return null;

  const kind = imageKind(data);
  return kind ? `data:${MIME[kind]};base64,${data.toString('base64')}` : null;
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

const TEXT = {
  en: {
    summary: (questions: number, marks: number, minutes: number) =>
      `${questions} question${questions === 1 ? '' : 's'} · ${marks} marks · ${minutes} minutes`,
    page: `"Page " counter(page) " of " counter(pages)`,
    figureMissing: 'Figure not available.',
    empty: 'This paper has no questions yet.',
  },
  kn: {
    summary: (questions: number, marks: number, minutes: number) =>
      `${questions} ಪ್ರಶ್ನೆಗಳು · ${marks} ಅಂಕಗಳು · ${minutes} ನಿಮಿಷಗಳು`,
    page: `"ಪುಟ " counter(page) " / " counter(pages)`,
    figureMissing: 'ಚಿತ್ರ ಲಭ್ಯವಿಲ್ಲ.',
    empty: 'ಈ ಪತ್ರಿಕೆಯಲ್ಲಿ ಇನ್ನೂ ಪ್ರಶ್ನೆಗಳಿಲ್ಲ.',
  },
} as const;

function escape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Line breaks kept as written, the same as the exam screen shows them. */
function text(value: string): string {
  return escape(value.replace(/\r\n?/g, '\n').trim());
}

async function figure(url: string | null | undefined, missing: string): Promise<string> {
  if (!url) return '';
  const src = await imageDataUri(url);
  return src
    ? `<div class="figure"><img src="${src}" alt=""></div>`
    : `<p class="missing">${missing}</p>`;
}

/** The paper's file name: its slug, ASCII only, then the language. */
function fileNameFor(slug: string, language: PaperLanguage): string {
  const base =
    slug
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80) || 'question-paper';
  return `${base}-${language === 'kn' ? 'kannada' : 'english'}.pdf`;
}

export async function buildPaperHtml(
  testId: string,
  language: PaperLanguage,
  options: { allowPending?: boolean } = {},
): Promise<
  | { kind: 'html'; html: string; fileName: string }
  | { kind: 'not-found' }
  | { kind: 'pending'; pending: number; total: number }
> {
  const t = TEXT[language];

  const test = await db.test.findFirst({
    where: { id: testId, deletedAt: null },
    select: {
      title: true,
      slug: true,
      durationMinutes: true,
      totalMarks: true,
      questions: {
        orderBy: { sortOrder: 'asc' },
        select: {
          question: {
            select: {
              id: true,
              body: true,
              passage: true,
              imageUrl: true,
              options: {
                orderBy: { sortOrder: 'asc' },
                select: { id: true, label: true, body: true, imageUrl: true },
              },
            },
          },
        },
      },
    },
  });
  if (!test) return { kind: 'not-found' };

  const questionIds = test.questions.map((row) => row.question.id);

  // Kannada from the same translations students take the test in. Anything
  // not ready yet goes to the front of the queue, and the admin is told,
  // rather than handed a paper that is quietly half English.
  const kannada = language === 'kn' ? await readQuestionTranslations(questionIds, ['stem']) : null;
  const kannadaTest = language === 'kn' ? await readTestTranslation(testId) : null;
  if (kannada && (kannada.pending.stem.length > 0 || !kannadaTest)) {
    translationWorker().request(
      [
        ...kannada.pending.stem.map((id) => `stem:${id}` as const),
        ...(kannadaTest ? [] : [`test:${testId}` as const]),
      ],
      { front: true },
    );
    if (kannada.pending.stem.length > 0 && !options.allowPending) {
      return { kind: 'pending', pending: kannada.pending.stem.length, total: questionIds.length };
    }
  }

  const title = kannadaTest?.title ?? test.title;

  // Numbered by position from one, never by `sortOrder` (an ordering key that
  // can start anywhere).
  const rows = await Promise.all(
    test.questions.map(async (row, index) => {
      const q = row.question;
      const stem = kannada?.stems[q.id];
      const passage = stem?.passage ?? q.passage;

      const optionItems = await Promise.all(
        q.options.map(
          async (option) =>
            `<li><span class="label">(${escape(option.label)})</span>` +
            `<span class="option">${text(stem?.options[option.id] ?? option.body)}` +
            `${await figure(option.imageUrl, t.figureMissing)}</span></li>`,
        ),
      );

      return `
        <article>
          ${passage ? `<div class="passage">${text(passage)}</div>` : ''}
          <div class="question">
            <span class="num">${index + 1}.</span>
            <div class="body">
              <div class="stem">${text(stem?.body ?? q.body)}</div>
              ${await figure(q.imageUrl, t.figureMissing)}
              <ol class="options">${optionItems.join('')}</ol>
            </div>
          </div>
        </article>`;
    }),
  );

  const html = `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<title>${escape(title)}</title>
<style>
  ${fonts()}
  @page {
    size: A4;
    margin: 14mm 14mm 16mm;
    @bottom-left {
      content: "AVK Envisions · avkenvisions.com";
      font: 8pt 'Paper Sans', sans-serif; color: #6b7280;
    }
    @bottom-right {
      content: ${t.page};
      font: 8pt 'Paper Sans', 'Paper Kannada', sans-serif; color: #6b7280;
    }
  }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body {
    margin: 0; color: #111;
    font: 11pt/1.5 'Paper Sans', 'Paper Kannada', sans-serif;
  }
  /* Kannada first in the stack, with room between lines for the vowel signs
     above and the subscript consonants below. */
  html[lang="kn"] body { font-family: 'Paper Kannada', 'Paper Sans', sans-serif; line-height: 1.7; }

  .letterhead { display: flex; align-items: center; gap: 14px;
                padding-bottom: 10px; margin-bottom: 14px;
                border-bottom: 2px solid #c9a24a; }
  .letterhead img { height: 20mm; width: auto; flex-shrink: 0; }
  .letterhead .titles { min-width: 0; flex: 1; }
  .brand { font: 700 8pt 'Paper Sans', sans-serif; letter-spacing: .14em;
           text-transform: uppercase; color: #1e3a5f; margin: 0 0 2px; }
  h1 { font-size: 16pt; line-height: 1.3; margin: 0 0 2px; }
  .sub { color: #4b5563; font-size: 9.5pt; margin: 0; }

  article { padding: 9px 0; border-top: 1px solid #e5e7eb; break-inside: avoid; }
  .letterhead + article { border-top: 0; padding-top: 2px; }
  .passage { white-space: pre-line; background: #f3f4f6; border-left: 3px solid #9ca3af;
             padding: 8px 10px; margin-bottom: 8px; font-size: 10.5pt; }
  .question { display: flex; gap: 8px; }
  .num { font-weight: 700; min-width: 2.2em; flex-shrink: 0; }
  .body { min-width: 0; flex: 1; }
  .stem { white-space: pre-line; font-weight: 400; }
  .options { list-style: none; margin: 6px 0 0; padding: 0; }
  .options li { display: flex; gap: 6px; padding: 2px 0; }
  .options .label { font-weight: 700; min-width: 2em; flex-shrink: 0; }
  .options .option { white-space: pre-line; min-width: 0; flex: 1; }
  .figure { margin: 6px 0; break-inside: avoid; }
  .figure img { display: block; max-width: 100%; max-height: 110mm; height: auto;
                object-fit: contain; border: 1px solid #e5e7eb; border-radius: 3px; }
  .options .figure { white-space: normal; }
  .options .figure img { max-height: 60mm; }
  .missing { font-size: 9pt; color: #b91c1c; margin: 4px 0; }
</style>
</head>
<body>
  <header class="letterhead">
    ${logo() ? `<img src="${logo()}" alt="AVK Envisions">` : ''}
    <div class="titles">
      <p class="brand">AVK Envisions · KAS Prelims</p>
      <h1>${escape(title)}</h1>
      <p class="sub">${t.summary(questionIds.length, test.totalMarks, test.durationMinutes)}</p>
    </div>
  </header>
  ${rows.join('') || `<p>${t.empty}</p>`}
</body>
</html>`;

  return { kind: 'html', html, fileName: fileNameFor(test.slug, language) };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/**
 * One render at a time. The server has one CPU and a translator beside the
 * app; two Chromes at once would only make both slower and risk memory.
 */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

const PAPER_URL = 'https://paper.invalid/';

async function renderPdf(html: string): Promise<Buffer> {
  // Loaded on demand: playwright-core is only needed here, and only on the
  // rare request that asks for a PDF.
  const { chromium } = await import('playwright-core');

  const executablePath = process.env.PDF_CHROME_PATH || undefined;
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : { channel: 'chrome' }),
    headless: true,
    timeout: 30_000,
    // The page is our own HTML with JavaScript off and the network refused,
    // so Chrome's sandbox adds nothing here — and under the service's
    // NoNewPrivileges hardening it cannot start.
    chromiumSandbox: false,
    args: ['--disable-dev-shm-usage', '--disable-gpu', '--no-first-run'],
    env: { ...process.env, HOME: process.env.TMPDIR || '/tmp' },
  });

  try {
    const context = await browser.newContext({ javaScriptEnabled: false });
    // The paper is served from an address that never leaves this process.
    // Every figure and font inside it is a data URI; any other request is
    // refused.
    await context.route('**/*', (route) =>
      route.request().url() === PAPER_URL
        ? route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html })
        : route.abort(),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.goto(PAPER_URL, { waitUntil: 'load', timeout: 90_000 });
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export async function paperPdf(
  testId: string,
  language: PaperLanguage,
  options: { allowPending?: boolean } = {},
): Promise<PaperPdfResult> {
  const built = await buildPaperHtml(testId, language, options);
  if (built.kind !== 'html') return built;

  const pdf = await oneAtATime(() => renderPdf(built.html));
  return { kind: 'pdf', pdf, fileName: built.fileName };
}
