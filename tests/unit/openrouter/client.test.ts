import { describe, it, expect, vi } from 'vitest';
import {
  MAX_TEXTS_PER_REQUEST,
  OPENROUTER_URL,
  parseTranslations,
  translateTexts,
} from '@/services/openrouter/client';

const REQUEST = { apiKey: 'sk-or-test', model: 'vendor/model', sourceLang: 'en', targetLang: 'ja' };

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function completion(content: string): Response {
  return reply({ choices: [{ message: { role: 'assistant', content } }] });
}

/** Input texts of the request the client sent (the user message is a JSON array). */
function sentTexts(init: RequestInit): string[] {
  const body = JSON.parse(String(init.body)) as { messages: { role: string; content: string }[] };
  return JSON.parse(body.messages[1]?.content ?? '[]') as string[];
}

describe('openrouter client', () => {
  it('sends every text in one request with the key as a bearer token', async () => {
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => completion('["こんにちは","世界"]'));

    const result = await translateTexts(['Hello', 'World'], REQUEST, fetchFn);

    expect(result).toEqual(['こんにちは', '世界']);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(OPENROUTER_URL);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer sk-or-test' });
    const body = JSON.parse(String(init?.body)) as { model: string; messages: { role: string }[] };
    expect(body.model).toBe('vendor/model');
    expect(body.messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(sentTexts(init as RequestInit)).toEqual(['Hello', 'World']);
  });

  it('splits long lists into consecutive requests and keeps the order', async () => {
    const texts = Array.from({ length: MAX_TEXTS_PER_REQUEST + 2 }, (_, i) => `t${i}`);
    const fetchFn = vi.fn(async (_url: string, init: RequestInit) =>
      completion(JSON.stringify(sentTexts(init).map((t) => `ja:${t}`))),
    );

    const result = await translateTexts(texts, REQUEST, fetchFn);

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(result).toEqual(texts.map((t) => `ja:${t}`));
  });

  it.each([
    [401, 'OPENROUTER_AUTH'],
    [402, 'OPENROUTER_CREDITS'],
    [429, 'RATE_LIMITED'],
    [503, 'OPENROUTER_ERROR'],
  ])('maps HTTP %i to %s', async (status, code) => {
    const fetchFn = async (): Promise<Response> => reply({ error: { code: status, message: 'nope' } }, status);
    await expect(translateTexts(['Hello'], REQUEST, fetchFn)).rejects.toMatchObject({ code });
  });

  it('treats an error object inside a 200 response as a failure', async () => {
    const fetchFn = async (): Promise<Response> => reply({ error: { code: 429, message: 'slow down' } });
    await expect(translateTexts(['Hello'], REQUEST, fetchFn)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('reports a network failure', async () => {
    const fetchFn = async (): Promise<Response> => Promise.reject(new TypeError('Load failed'));
    await expect(translateTexts(['Hello'], REQUEST, fetchFn)).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      message: 'Load failed',
    });
  });

  it('never puts the API key into an error', async () => {
    const fetchFn = async (): Promise<Response> => reply({ error: { code: 500, message: 'boom' } }, 500);
    const error: unknown = await translateTexts(['Hello'], REQUEST, fetchFn).catch((e: unknown) => e);
    expect(JSON.stringify(error)).not.toContain('sk-or-test');
  });
});

describe('parseTranslations', () => {
  it('accepts an array wrapped in a code fence or prose', () => {
    expect(parseTranslations('```json\n["a","b"]\n```', 2)).toEqual(['a', 'b']);
    expect(parseTranslations('Here you go: ["a","b"]', 2)).toEqual(['a', 'b']);
  });

  it('rejects a reply with the wrong number of items', () => {
    expect(() => parseTranslations('["a"]', 2)).toThrowError(
      expect.objectContaining({ code: 'OPENROUTER_BAD_RESPONSE' }),
    );
  });

  it('rejects non-string items and empty replies', () => {
    expect(() => parseTranslations('[1,2]', 2)).toThrow();
    expect(() => parseTranslations('', 1)).toThrow();
    expect(() => parseTranslations(undefined, 1)).toThrow();
  });

  it('accepts plain text when a single string was asked for', () => {
    expect(parseTranslations('こんにちは', 1)).toEqual(['こんにちは']);
    expect(parseTranslations('[音楽] こんにちは', 1)).toEqual(['[音楽] こんにちは']);
  });
});
