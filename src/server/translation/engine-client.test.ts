import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The engine client against a real HTTP server on a spare port, so what is
 * tested is the transport itself: answers, refusals and timeouts each come
 * back as the error the worker expects.
 *
 * Not tested here, because it takes five minutes: that a slow answer is
 * waited for past undici's 300-second headers timeout, which is why the
 * client uses node:http and not fetch.
 */

vi.mock('server-only', () => ({}));
vi.mock('@/server/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), debug: vi.fn(), info: vi.fn() } }));

const env = { TRANSLATOR_URL: '' };
vi.mock('@/lib/env', () => ({ serverEnv: () => env }));

const { EngineRefusedError, EngineUnavailableError, postJson, translateSentences } = await import('./engine-client');

type Reply = (body: { texts: string[] }, response: http.ServerResponse) => void;
let reply: Reply;
let received: string[][];
let server: http.Server;

beforeEach(async () => {
  received = [];
  reply = ({ texts }, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ translations: texts.map((t) => `ಕ ${t}`) }));
  };
  server = http.createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk) => (raw += chunk));
    request.on('end', () => {
      const body = JSON.parse(raw) as { texts: string[] };
      received.push(body.texts);
      reply(body, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  env.TRANSLATOR_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

describe('translateSentences', () => {
  it('translates in order, four sentences per request', async () => {
    const sentences = ['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.'];
    expect(await translateSentences(sentences)).toEqual(sentences.map((s) => `ಕ ${s}`));
    expect(received).toEqual([sentences.slice(0, 4), sentences.slice(4)]);
  });

  it('carries Kannada intact both ways', async () => {
    reply = (_body, response) => {
      response.writeHead(200);
      response.end(JSON.stringify({ translations: ['ಕರ್ನಾಟಕ'] }));
    };
    expect(await translateSentences(['Karnataka'])).toEqual(['ಕರ್ನಾಟಕ']);
  });

  it('reports an error answer as refused, not as the engine being down', async () => {
    reply = (_body, response) => {
      response.writeHead(500);
      response.end(JSON.stringify({ error: 'translation failed: boom' }));
    };
    await expect(translateSentences(['One.'])).rejects.toBeInstanceOf(EngineRefusedError);
  });

  it('reports a malformed answer as refused', async () => {
    reply = (_body, response) => {
      response.writeHead(200);
      response.end(JSON.stringify({ translations: ['only one'] }));
    };
    await expect(translateSentences(['One.', 'Two.'])).rejects.toBeInstanceOf(EngineRefusedError);
  });

  it('reports a closed port as the engine being down', async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await expect(translateSentences(['One.'])).rejects.toBeInstanceOf(EngineUnavailableError);
    server = http.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
});

describe('postJson', () => {
  it('gives up at its own deadline', async () => {
    reply = () => {
      // Never answers.
    };
    const started = Date.now();
    await expect(postJson(`${env.TRANSLATOR_URL}/translate`, { texts: ['x'] }, 300)).rejects.toThrow(/no answer/);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
