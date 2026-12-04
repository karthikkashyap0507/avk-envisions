import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The background worker's retry rules, against a fake translation service.
 * What matters: a job that cannot be done right now goes back in line, and a
 * job that fails for a reason of its own never holds up everyone else's.
 */

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), debug: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ serverEnv: () => ({ TRANSLATION_BACKGROUND: 'off', TRANSLATOR_URL: '' }) }));
vi.mock('./document-translation', () => ({
  findDocumentBacklog: async () => [],
  translateDocumentStep: async () => 'ready',
}));
vi.mock('./pdf-tool', () => ({ PdfToolUnavailableError: class extends Error {} }));

const service = { calls: [] as string[][], refuse: new Set<string>(), down: false };
vi.mock('./translation-service', async () => {
  const { EngineRefusedError, EngineUnavailableError } = await import('./engine-client');
  return {
    findBacklog: async () => ({ tests: [], stems: [], solutions: [], totals: { questions: 0, withSolution: 0 } }),
    translateTest: async () => true,
    translateQuestions: async (ids: string[]) => {
      service.calls.push(ids);
      if (service.down) throw new EngineUnavailableError('translation engine unreachable: connect ECONNREFUSED');
      if (ids.some((id) => service.refuse.has(id))) throw new EngineRefusedError('translation engine returned 500');
      return ids.length;
    },
  };
});

const { translationWorker } = await import('./worker');

function freshWorker() {
  delete (globalThis as { __avkTranslationWorker?: unknown }).__avkTranslationWorker;
  const worker = translationWorker();
  worker.start();
  return worker;
}

beforeEach(() => {
  vi.useFakeTimers();
  service.calls = [];
  service.refuse = new Set();
  service.down = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('translation worker', () => {
  it('does what a student asks for', async () => {
    const worker = freshWorker();
    await vi.advanceTimersByTimeAsync(0);
    worker.request(['stem:q1', 'stem:q2']);
    await vi.advanceTimersByTimeAsync(0);
    expect(service.calls).toEqual([['q1', 'q2']]);
    expect(worker.status().lastError).toBeNull();
    expect(worker.status().lastDoneAt).not.toBeNull();
  });

  it('puts a request back while the engine is down, and finishes it once it is up', async () => {
    const worker = freshWorker();
    await vi.advanceTimersByTimeAsync(0);
    service.down = true;
    worker.request(['stem:q1']);
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.status().queued).toBe(1);

    service.down = false;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(service.calls).toEqual([['q1'], ['q1']]);
    expect(worker.status().queued).toBe(0);
    expect(worker.status().lastError).toBeNull();
  });

  it('does not let a refused question hold up everyone else', async () => {
    const worker = freshWorker();
    await vi.advanceTimersByTimeAsync(0);
    service.refuse.add('bad');
    worker.request(['stem:bad'], { front: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(service.calls).toEqual([['bad']]);
    expect(worker.status().lastError).toMatch(/500/);

    // The student's next polls ask for it again at the front, every few
    // seconds. It is left alone, and the question behind it goes ahead.
    worker.request(['stem:bad', 'stem:good'], { front: true });
    await vi.advanceTimersByTimeAsync(3_000);
    worker.request(['stem:bad'], { front: true });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(service.calls).toEqual([['bad'], ['good']]);

    // After a while it is tried again.
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    worker.request(['stem:bad'], { front: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(service.calls.at(-1)).toEqual(['bad']);
  });
});
