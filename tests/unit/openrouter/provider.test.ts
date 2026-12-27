import { describe, it, expect, vi, beforeEach } from 'vitest';
import { openRouterProvider } from '@/services/providers/openrouter';
import { getOpenRouterConfig, saveOpenRouterConfig, DEFAULT_OPENROUTER_MODEL } from '@/services/openrouter/config';

const sendMessage = chrome.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>;
const storageGet = chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>;
const storageSet = chrome.storage.local.set as unknown as ReturnType<typeof vi.fn>;

describe('openrouter provider (content-script side)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('asks the background for one text and never touches storage', async () => {
    sendMessage.mockResolvedValue({ translations: ['こんにちは'] });

    const result = await openRouterProvider.translate('Hello');

    expect(result).toEqual({ translatedText: 'こんにちは', sourceText: 'Hello' });
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'OPENROUTER_TRANSLATE',
      texts: ['Hello'],
      sourceLang: 'en',
      targetLang: 'ja',
    });
    expect(storageGet).not.toHaveBeenCalled(); // the key is read in the background only
  });

  it('sends a list as a single message', async () => {
    sendMessage.mockResolvedValue({ translations: ['こんにちは', '世界'] });

    const results = await openRouterProvider.translateMany?.(['Hello', 'World']);

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(results?.map((r) => r.translatedText)).toEqual(['こんにちは', '世界']);
  });

  it('skips the round trip for blank text', async () => {
    expect(await openRouterProvider.translate('   ')).toEqual({ translatedText: '', sourceText: '   ' });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('throws the error the background reported', async () => {
    sendMessage.mockResolvedValue({ error: { code: 'OPENROUTER_NO_KEY', message: 'no key' } });
    await expect(openRouterProvider.translate('Hello')).rejects.toEqual({ code: 'OPENROUTER_NO_KEY', message: 'no key' });
  });

  it('throws when the background does not answer', async () => {
    sendMessage.mockResolvedValue(undefined);
    await expect(openRouterProvider.translate('Hello')).rejects.toMatchObject({ code: 'OPENROUTER_NO_RESPONSE' });
  });
});

describe('openrouter config', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('falls back to the default model and an empty key', async () => {
    storageGet.mockResolvedValue({});
    expect(await getOpenRouterConfig()).toEqual({ apiKey: '', model: DEFAULT_OPENROUTER_MODEL });
  });

  it('is stored apart from the provider settings, trimmed', async () => {
    await saveOpenRouterConfig({ apiKey: ' sk-or-test \n', model: ' vendor/model ' });
    expect(storageSet).toHaveBeenCalledWith({ openrouter: { apiKey: 'sk-or-test', model: 'vendor/model' } });
  });
});
