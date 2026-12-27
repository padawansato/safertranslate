import { describe, it, expect, vi, beforeEach } from 'vitest';
import { pageTriggerAllowed, sessionMayTranslate } from '@/content/pageTriggerGuard';

const storageGet = chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>;

describe('pageTriggerAllowed', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it.each([
    ['no settings yet', {}],
    ['mymemory', { settings: { provider: 'mymemory' } }],
    ['test-stub', { settings: { provider: 'test-stub' } }],
    ['local-llm', { settings: { provider: 'local-llm' } }],
  ])('allows a page-started translation with %s', async (_label, stored) => {
    storageGet.mockResolvedValue(stored);
    expect(await pageTriggerAllowed()).toBe(true);
  });

  it('refuses it with a paid provider', async () => {
    storageGet.mockResolvedValue({ settings: { provider: 'openrouter' } });
    expect(await pageTriggerAllowed()).toBe(false);
  });

  it('allows a paid provider only with the exact storage flag', async () => {
    storageGet.mockResolvedValue({ settings: { provider: 'openrouter' }, e2eAllowPaidProvider: 'true' });
    expect(await pageTriggerAllowed()).toBe(false);
    storageGet.mockResolvedValue({ settings: { provider: 'openrouter' }, e2eAllowPaidProvider: true });
    expect(await pageTriggerAllowed()).toBe(true);
  });

  it('refuses when storage cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    storageGet.mockRejectedValue(new Error('storage unavailable'));
    expect(await pageTriggerAllowed()).toBe(false);
  });
});

describe('sessionMayTranslate', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('stops a page-started session once the provider becomes a paid one', async () => {
    const session = { pageStarted: true, cancelled: false };
    storageGet.mockResolvedValue({ settings: { provider: 'mymemory' } });
    expect(await sessionMayTranslate(session)).toBe(true);
    storageGet.mockResolvedValue({ settings: { provider: 'openrouter' } }); // switched mid-session
    expect(await sessionMayTranslate(session)).toBe(false);
  });

  it('never blocks a running session the user started from the popup', async () => {
    storageGet.mockResolvedValue({ settings: { provider: 'openrouter' } });
    expect(await sessionMayTranslate({ pageStarted: false, cancelled: false })).toBe(true);
    expect(storageGet).not.toHaveBeenCalled();
  });

  it('refuses any cancelled session, whoever started it', async () => {
    storageGet.mockResolvedValue({ settings: { provider: 'mymemory' } });
    expect(await sessionMayTranslate({ pageStarted: false, cancelled: true })).toBe(false);
    expect(await sessionMayTranslate({ pageStarted: true, cancelled: true })).toBe(false);
  });
});
