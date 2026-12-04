import 'server-only';

import http from 'node:http';
import https from 'node:https';

import { serverEnv } from '@/lib/env';
import { logger } from '@/server/logger';

/**
 * Talks to the local translation engine (translator/server.py).
 *
 * The engine is an open-source model running beside the website on the same
 * machine, so there is no key and no bill - but it can be down (still loading
 * after a deploy, or not installed yet). Every call here treats that as
 * "no translation right now" rather than an error a student would see: the
 * paper stays readable in English.
 */

export const ENGINE_NAME = 'indictrans2-en-indic-200m-int8';

/**
 * Sentences per request.
 *
 * Small, because the engine on the server is capped at a fraction of one CPU
 * so it cannot slow the website: there, a sentence can take tens of seconds.
 * At 24 per request every request outlived its timeout, and the engine kept
 * working on each abandoned one while the next queued behind it - so nothing
 * new ever finished. Four finish well inside the timeout, and each batch is
 * saved as it lands, so progress is never thrown away.
 */
export const ENGINE_BATCH = 4;
const HEALTH_TIMEOUT_MS = 2_500;
/**
 * Generous: a batch of long solution sentences on the capped server is slow, and nobody waits on it.
 *
 * Enforced by `postJson` below, not by `fetch`: Node's built-in fetch gives up
 * on any response whose headers take longer than 5 minutes (undici's
 * `headersTimeout`), whatever AbortSignal it is handed. The engine sends its
 * headers only when the whole batch is done, so every batch slower than 5
 * minutes failed with "fetch failed" while this setting claimed 15.
 */
export const TRANSLATE_TIMEOUT_MS = 15 * 60_000;

let lastHealth: { ok: boolean; at: number } | null = null;

/** Whether the engine is up, cached for a few seconds so polling is cheap. */
export async function engineAvailable(): Promise<boolean> {
  if (lastHealth && Date.now() - lastHealth.at < 5_000) return lastHealth.ok;
  let ok = false;
  try {
    const response = await fetch(`${serverEnv().TRANSLATOR_URL}/health`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      cache: 'no-store',
    });
    ok = response.ok && ((await response.json()) as { ok?: boolean }).ok === true;
  } catch {
    ok = false;
  }
  lastHealth = { ok, at: Date.now() };
  return ok;
}

/** The engine could not be reached, or did not answer in time: try the same work again later. */
export class EngineUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineUnavailableError';
  }
}

/**
 * The engine is up but answered this batch with an error. A fault of the
 * batch, not of the engine: retrying the same sentences at once would fail the
 * same way, so the caller moves on rather than holding up the queue.
 */
export class EngineRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineRefusedError';
  }
}

/**
 * POST JSON and read the whole answer, with one deadline for the lot.
 *
 * node:http rather than fetch because fetch cannot wait longer than 5 minutes
 * for headers (see TRANSLATE_TIMEOUT_MS). A fresh connection each time: the
 * engine speaks HTTP/1.0 and closes after every answer, so there is nothing to
 * reuse, and no pooled socket can be found already closed.
 */
export function postJson(url: string, body: unknown, timeoutMs: number): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    const transport = url.startsWith('https:') ? https : http;
    const request = transport.request(
      url,
      {
        method: 'POST',
        agent: false,
        headers: { 'content-type': 'application/json', 'content-length': payload.length },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
        response.on('error', reject);
      },
    );
    const timer = setTimeout(
      () => request.destroy(new Error(`no answer within ${Math.round(timeoutMs / 60_000)} minutes`)),
      timeoutMs,
    );
    request.on('close', () => clearTimeout(timer));
    request.on('error', reject);
    request.end(payload);
  });
}

/**
 * Translate English sentences to Kannada, in order.
 *
 * Throws EngineUnavailableError if the engine cannot be reached or does not
 * answer in time, and EngineRefusedError if it answers with an error.
 */
export async function translateSentences(sentences: string[]): Promise<string[]> {
  const results: string[] = [];
  for (let start = 0; start < sentences.length; start += ENGINE_BATCH) {
    const batch = sentences.slice(start, start + ENGINE_BATCH);
    let response: { status: number; text: string };
    try {
      response = await postJson(`${serverEnv().TRANSLATOR_URL}/translate`, { texts: batch }, TRANSLATE_TIMEOUT_MS);
    } catch (error) {
      lastHealth = { ok: false, at: Date.now() };
      throw new EngineUnavailableError(`translation engine unreachable: ${(error as Error).message}`);
    }
    if (response.status < 200 || response.status >= 300) {
      logger.warn({ status: response.status, detail: response.text.slice(0, 300) }, 'Translation engine refused a batch');
      throw new EngineRefusedError(`translation engine returned ${response.status}`);
    }
    let translations: unknown;
    try {
      translations = (JSON.parse(response.text) as { translations?: unknown }).translations;
    } catch {
      translations = undefined;
    }
    if (!Array.isArray(translations) || translations.length !== batch.length) {
      throw new EngineRefusedError('translation engine returned a malformed response');
    }
    results.push(...translations.map((t) => (typeof t === 'string' ? t : '')));
  }
  return results;
}
