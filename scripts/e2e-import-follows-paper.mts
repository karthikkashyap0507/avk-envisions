/**
 * Two fixes from the KEA FDA / SDA launch, checked in a real browser.
 *
 *   A. Import from PDF follows the paper. Opened from the sidebar — not from a
 *      paper's own Import button — the form starts on KAS. Ticking a KEA FDA /
 *      SDA paper used to leave KAS selected, with KAS marks, and Import stayed
 *      disabled. Now the exam, subject and marks follow the ticked paper, the
 *      import goes through, and the questions land at +1 / −0.25. Ticking
 *      papers from two exams at once is still refused, and KAS papers import
 *      as before.
 *
 *   B. A signed-out visitor who presses Pay is sent to create an account, and
 *      brought back to the page they were buying from, signed in. Sign in /
 *      Register links on the way keep the return address.
 *
 * Runs against a local server on the dev database and removes what it made.
 *
 *   npx tsx scripts/e2e-import-follows-paper.mts
 */
import { readFileSync } from 'node:fs';

import { PrismaClient } from '@prisma/client';
import { chromium, type Page } from 'playwright';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const SHOTS = process.env.SHOTS_DIR ?? '';
const SOURCE = 'E2E import follows paper';
const SERIES_HREF = '/test-series/kea-fda-sda-test-series';

function envValue(key: string, fallback: string): string {
  if (process.env[key]) return process.env[key]!;
  try {
    const line = readFileSync('.env', 'utf8')
      .split(/\r?\n/)
      .find((l) => l.startsWith(`${key}=`));
    if (line) return line.slice(key.length + 1).replace(/^"|"$/g, '');
  } catch {
    /* no .env */
  }
  return fallback;
}
const ADMIN = {
  email: envValue('SEED_ADMIN_EMAIL', 'admin@avkvisions.com'),
  password: envValue('SEED_ADMIN_PASSWORD', 'ChangeMe!Admin2024'),
};

const db = new PrismaClient();
let passed = 0;
let failed = 0;

function check(ok: boolean, label: string, detail = '') {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
  if (ok) passed += 1;
  else {
    failed += 1;
    process.exitCode = 1;
  }
}

/** A real, single-page PDF in the format the importer reads. */
function makePdf(count: number): Buffer {
  const lines: string[] = [];
  for (let n = 1; n <= count; n++) {
    lines.push(`Q${n}. Which dynasty built the temple in history fact number ${n}?`);
    lines.push('Options:');
    lines.push(`1. Hoysala ${n}`);
    lines.push(`2. Chalukya ${n}`);
    lines.push(`3. Rashtrakuta ${n}`);
    lines.push(`4. Kadamba ${n}`);
    lines.push(`CORRECT ANSWER: ${((n - 1) % 4) + 1}`);
    lines.push('');
  }
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const content = `BT /F1 10 Tf 40 780 Td 12 TL\n${lines.map((l) => `(${esc(l)}) Tj T*`).join('\n')}\nET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

/** The import page with a parsed paper, as the admin sees it after uploading. */
async function openReview(page: Page) {
  await page.goto(`${BASE}/admin/import`, { waitUntil: 'networkidle' });
  await page.setInputFiles('input[type=file]', {
    name: '1.FDA_SDA_History_6_Questions.pdf',
    mimeType: 'application/pdf',
    buffer: makePdf(6),
  });
  await page.waitForSelector('#i-exam');
}

/** Ticks one paper in the picker, opening its series' group first. */
async function tick(page: Page, group: string, paper: string) {
  const search = page.getByRole('searchbox', { name: 'Search destinations' });
  await search.fill(paper);
  // Named by its title; the button's name also carries the count and status.
  void group;
  await page.getByRole('button', { name: paper }).first().click();
  await search.fill('');
}

async function blockerText(page: Page): Promise<string> {
  // The line beside the Import button: why it is disabled, or that it is ready.
  return (await page.locator('.sticky [role="status"]').first().innerText()).trim();
}

async function main() {
  const fda = await db.exam.findUniqueOrThrow({ where: { slug: 'kea-fda-sda' }, select: { id: true, name: true } });
  const kas = await db.exam.findUniqueOrThrow({ where: { slug: 'kas' }, select: { id: true } });
  const history = await db.test.findUniqueOrThrow({
    where: { slug: 'kea-fda-sda-1' },
    select: { id: true, title: true, subjectId: true, status: true, totalQuestions: true, totalMarks: true },
  });
  const kasPaper = await db.test.findFirstOrThrow({
    where: { examId: kas.id, deletedAt: null, status: { not: 'ARCHIVED' }, subjectId: { not: null }, slug: { startsWith: 'kas-50-days-' } },
    orderBy: { sortOrder: 'asc' },
    select: { id: true, title: true, subjectId: true },
  });

  const browser = await chromium.launch();
  try {
    // =====================================================================
    console.log('\nA. Import from PDF, opened from the sidebar');
    const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 1100 } });
    check((await adminCtx.request.post(`${BASE}/api/auth/login`, { data: ADMIN })).ok(), 'admin signs in');
    const admin = await adminCtx.newPage();

    await openReview(admin);
    check((await admin.inputValue('#i-exam')) === kas.id, 'starts on KAS, as before');
    check((await admin.inputValue('#i-marks')) === '2', 'with KAS marks');

    await admin.getByRole('button', { name: /Existing tests only/ }).click();
    await tick(admin, 'KEA FDA / SDA Test Series', history.title);
    check((await admin.inputValue('#i-exam')) === fda.id, 'ticking the FDA History paper switches the exam to KEA FDA / SDA');
    check((await admin.inputValue('#i-subject')) === history.subjectId, 'and the subject to History and Culture');
    check((await admin.inputValue('#i-marks')) === '1' && (await admin.inputValue('#i-neg')) === '0.25', 'and the marks to +1 / −0.25');
    check(await admin.getByText(`Exam set to ${fda.name}`).isVisible(), 'the page says the exam was set to match');
    check((await blockerText(admin)) === '6 questions ready to import', 'nothing blocks the import', await blockerText(admin));
    if (SHOTS) await admin.screenshot({ path: `${SHOTS}/import-follows-paper.png`, fullPage: false });

    // Papers from two exams cannot share one import.
    await tick(admin, 'KAS 50 Questions · 50 Days', kasPaper.title);
    check(/different exams/.test(await blockerText(admin)), 'adding a KAS paper too is refused, and says why', await blockerText(admin));
    check(await admin.getByRole('button', { name: /^Import 6/ }).isDisabled(), 'Import is disabled meanwhile');
    await tick(admin, 'KAS 50 Questions · 50 Days', kasPaper.title);
    check((await blockerText(admin)) === '6 questions ready to import', 'unticking it clears the refusal');

    // Changing the exam by hand afterwards is still caught.
    await admin.selectOption('#i-exam', kas.id);
    check(/belongs to another exam/.test(await blockerText(admin)), 'switching the exam back to KAS by hand is caught', await blockerText(admin));
    check(!(await admin.getByText(`Exam set to ${fda.name}`).isVisible()), 'and the "set to match" note goes');
    await admin.selectOption('#i-exam', fda.id);
    await admin.selectOption('#i-subject', history.subjectId!);

    await admin.fill('#i-source', SOURCE);
    await admin.getByRole('checkbox', { name: /Publish the questions immediately/ }).check();
    await admin.getByRole('button', { name: /^Import 6/ }).click();
    await admin.getByText('Imported 6 questions').waitFor({ timeout: 30_000 });
    check(true, 'six questions imported');

    const rows = await db.testQuestion.findMany({
      where: { testId: history.id, question: { source: SOURCE } },
      select: { marks: true, negativeMarks: true, question: { select: { examId: true, subjectId: true } } },
    });
    check(rows.length === 6, 'all six on the History and Culture paper', String(rows.length));
    check(rows.every((r) => r.marks === 1 && r.negativeMarks === 0.25), 'each marked +1 / −0.25');
    check(rows.every((r) => r.question.examId === fda.id && r.question.subjectId === history.subjectId), 'filed under KEA FDA / SDA, History and Culture');

    // A new test placed in the FDA series follows the series too.
    await admin.getByRole('button', { name: 'Import another' }).click();
    await admin.setInputFiles('input[type=file]', { name: 'new-paper.pdf', mimeType: 'application/pdf', buffer: makePdf(6) });
    await admin.waitForSelector('#i-exam');
    await admin.getByRole('button', { name: /Create a new test/ }).click();
    const fdaSeries = await db.testSeries.findUniqueOrThrow({ where: { slug: 'kea-fda-sda-test-series' }, select: { id: true } });
    await admin.selectOption('#i-series', fdaSeries.id);
    check((await admin.inputValue('#i-exam')) === fda.id && (await admin.inputValue('#i-marks')) === '1', 'choosing the FDA series for a new test switches the exam and marks');

    // KAS imports are unchanged: the exam stays, the paper's subject is offered.
    await admin.selectOption('#i-exam', kas.id);
    await admin.getByRole('button', { name: /Existing tests only/ }).click();
    // "Import another" keeps the papers ticked for the last file, on purpose;
    // start this one from a clear selection.
    await admin.getByRole('button', { name: /^Clear \d+ selected/ }).click();
    await tick(admin, 'KAS 50 Questions · 50 Days', kasPaper.title);
    check((await admin.inputValue('#i-exam')) === kas.id, 'ticking a KAS paper keeps KAS');
    check((await admin.inputValue('#i-subject')) === kasPaper.subjectId, 'and fills in that paper\'s subject');
    check((await admin.inputValue('#i-marks')) === '2' && (await admin.inputValue('#i-neg')) === '0.5', 'at KAS marks');
    await adminCtx.close();

    // =====================================================================
    console.log('\nB. A signed-out visitor pressing Pay');
    const visitor = await browser.newContext({
      viewport: { width: 420, height: 900 },
      extraHTTPHeaders: { 'x-forwarded-for': `10.${Math.floor(Math.random() * 250) + 1}.9.9` },
    });
    const page = await visitor.newPage();
    await page.goto(`${BASE}${SERIES_HREF}`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Proceed to pay' }).click();
    await page.waitForURL(/\/register\?next=/, { timeout: 20_000 });
    check(new URL(page.url()).searchParams.get('next') === SERIES_HREF, 'sent to create an account, with the way back', page.url());

    const signIn = page.getByRole('link', { name: 'Sign in' });
    check((await signIn.getAttribute('href')) === `/login?next=${encodeURIComponent(SERIES_HREF)}`, '"Sign in" keeps the way back');
    await signIn.click();
    await page.waitForURL(/\/login/);
    const registerLink = page.getByRole('link', { name: 'Create an account' });
    check((await registerLink.getAttribute('href')) === `/register?next=${encodeURIComponent(SERIES_HREF)}`, 'and "Register" on the sign-in page keeps it too');
    await registerLink.click();
    await page.waitForURL(/\/register/, { waitUntil: 'networkidle' });

    const stamp = Date.now().toString().slice(-6).replace(/\d/g, (d) => 'abcdefghij'[Number(d)]!);
    const email = `e2e.buyer.${stamp}@avk.test`;
    await page.fill('#name', `Buyer Return ${stamp}`);
    await page.fill('#email', email);
    await page.fill('#phone', '9000000021');
    await page.fill('#password', 'Kea-Fda-Buyer-2026!');
    await page.fill('#confirmPassword', 'Kea-Fda-Buyer-2026!');
    await page.locator('#acceptTerms').click();
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL((url) => url.pathname === SERIES_HREF, { timeout: 30_000 });
    check(true, 'after creating the account, back on the FDA / SDA page');

    const pay = await page.request.post(`${BASE}/api/checkout`, { data: { seriesSlug: 'kea-fda-sda-test-series' } });
    check(pay.status() !== 401, 'and signed in: checkout no longer says "sign in"', `status ${pay.status()}`);
    await visitor.close();
  } finally {
    await browser.close();

    // --- Put everything back --------------------------------------------
    const made = await db.question.findMany({ where: { source: SOURCE }, select: { id: true } });
    const ids = made.map((q) => q.id);
    await db.testQuestion.deleteMany({ where: { questionId: { in: ids } } });
    await db.questionStat.deleteMany({ where: { questionId: { in: ids } } });
    await db.contentTranslation.deleteMany({ where: { entityId: { in: ids } } });
    await db.question.deleteMany({ where: { id: { in: ids } } });
    await db.test.update({
      where: { id: history.id },
      data: { status: history.status, totalQuestions: history.totalQuestions, totalMarks: history.totalMarks },
    });
    await db.user.deleteMany({ where: { emailNormal: { startsWith: 'e2e.buyer.' } } });
    await db.$disconnect();
  }

  console.log(`\n${passed} passed, ${failed} failed\n`);
}

main().catch(async (error) => {
  console.error(error);
  process.exitCode = 1;
  await db.$disconnect();
});
