import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { OpenRouterTranslateResponse } from '@/services/types';

vi.mock('@/services/openrouter/config', () => ({
  getOpenRouterConfig: vi.fn(async () => ({ apiKey: 'sk-or-test', model: 'vendor/model' })),
}));
vi.mock('@/services/openrouter/client', () => ({
  translateTexts: vi.fn(async (texts: string[]) => texts.map((t) => `ja:${t}`)),
}));

import { answerOpenRouterTranslate } from '@/background/openrouterRelay';
import { getOpenRouterConfig } from '@/services/openrouter/config';
import { translateTexts } from '@/services/openrouter/client';

const SELF = { id: chrome.runtime.id };

/** Sends a message through the relay and resolves with what it answered. */
function ask(message: object, sender: { id?: string } = SELF): Promise<OpenRouterTranslateResponse> {
  return new Promise((resolve) => {
    answerOpenRouterTranslate(message, sender, resolve);
  });
}

describe('openrouter background relay', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('translates with the stored key and model, and answers without the key', async () => {
    const response = await ask({ type: 'OPENROUTER_TRANSLATE', texts: ['Hello'], sourceLang: 'en', targetLang: 'ja' });

    expect(response).toEqual({ translations: ['ja:Hello'] });
    expect(translateTexts).toHaveBeenCalledWith(['Hello'], {
      apiKey: 'sk-or-test',
      model: 'vendor/model',
      sourceLang: 'en',
      targetLang: 'ja',
    });
    expect(JSON.stringify(response)).not.toContain('sk-or-test');
  });

  it('refuses a sender that is not this extension', async () => {
    const response = await ask({ type: 'OPENROUTER_TRANSLATE', texts: ['Hello'] }, { id: 'someone-else' });
    expect(response).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(translateTexts).not.toHaveBeenCalled();
  });

  it.each([
    ['not an array', 'Hello'],
    ['empty', []],
    ['non-strings', [1, 2]],
    ['too many', Array.from({ length: 201 }, () => 'a')],
    ['too long', ['a'.repeat(60001)]],
  ])('rejects texts that are %s', async (_label, texts) => {
    const response = await ask({ type: 'OPENROUTER_TRANSLATE', texts });
    expect(response).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    expect(translateTexts).not.toHaveBeenCalled();
  });

  it('says so when no API key is saved', async () => {
    vi.mocked(getOpenRouterConfig).mockResolvedValueOnce({ apiKey: '', model: 'vendor/model' });
    const response = await ask({ type: 'OPENROUTER_TRANSLATE', texts: ['Hello'] });
    expect(response).toMatchObject({ error: { code: 'OPENROUTER_NO_KEY' } });
    expect(translateTexts).not.toHaveBeenCalled();
  });

  it('passes a client failure back as an error response', async () => {
    vi.mocked(translateTexts).mockRejectedValueOnce({ code: 'RATE_LIMITED', message: 'slow down' });
    const response = await ask({ type: 'OPENROUTER_TRANSLATE', texts: ['Hello'] });
    expect(response).toEqual({ error: { code: 'RATE_LIMITED', message: 'slow down' } });
  });
});
