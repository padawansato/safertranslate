/**
 * Tests for src/content/index.ts
 *
 * Focus: the message listener contract that prevents the Safari
 * double-injection bug (#8). See rules/safari-messaging.md for the
 * full rationale.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { chromeMock } from '../setup';

// Mocks for content script dependencies.
vi.mock('@/services/translator', () => ({
  translate: vi.fn(async (text: string) => ({ translatedText: `[ja] ${text}` })),
  translateEach: vi.fn(async (texts: string[]) => texts.map((text) => `[ja] ${text}`)),
  batchSizeHint: vi.fn(async () => 1),
}));
vi.mock('@/content/textExtractor', () => ({
  extractTranslatableElements: vi.fn(() => []),
}));
vi.mock('@/content/domInjector', () => ({
  injectTranslation: vi.fn(),
  removeAllTranslations: vi.fn(),
  hasTranslations: vi.fn(() => false),
}));
// styles.css is imported for side effects; stub it out.
vi.mock('@/content/styles.css', () => ({}));

const WINDOW_GUARD_KEY = '__safertranslate_listener_v1';

function clearWindowGuard(): void {
  const w = window as unknown as Record<string, unknown>;
  delete w[WINDOW_GUARD_KEY];
}

type MessageListener = (
  message: unknown,
  sender: unknown,
  sendResponse: (value: unknown) => void,
) => boolean;

function getRegisteredListener(): MessageListener {
  const calls = chromeMock.runtime.onMessage.addListener.mock.calls;
  if (calls.length === 0) throw new Error('No listener registered yet');
  return calls[calls.length - 1][0] as MessageListener;
}

async function loadContentScript(): Promise<void> {
  await import('@/content/index');
}

describe('content script — listener registration', () => {
  beforeEach(() => {
    clearWindowGuard();
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('registers exactly one runtime.onMessage listener on first load', async () => {
    await loadContentScript();
    expect(chromeMock.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
  });

  it('sets the window-level guard flag after registration', async () => {
    await loadContentScript();
    const w = window as unknown as Record<string, unknown>;
    expect(w[WINDOW_GUARD_KEY]).toBe(true);
  });

  it('does NOT register a second listener if the module is loaded twice', async () => {
    await loadContentScript();
    expect(chromeMock.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);

    // Simulate executeScript re-injection: reset the module cache so the
    // top-level code runs again, but keep the window guard intact.
    vi.resetModules();
    await loadContentScript();

    // Still 1 — the guard prevented the second registration.
    expect(chromeMock.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
  });

  it('skips registration entirely if the guard is already set before first load', async () => {
    const w = window as unknown as Record<string, unknown>;
    w[WINDOW_GUARD_KEY] = true;

    await loadContentScript();
    expect(chromeMock.runtime.onMessage.addListener).not.toHaveBeenCalled();
  });
});

describe('content script — message handling contract', () => {
  beforeEach(() => {
    clearWindowGuard();
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('returns true for TRANSLATE_PAGE so Safari keeps the channel open', async () => {
    const extractor = await import('@/content/textExtractor');
    vi.mocked(extractor.extractTranslatableElements).mockReturnValueOnce([]);

    await loadContentScript();
    const listener = getRegisteredListener();

    const sendResponse = vi.fn();
    const result = listener({ type: 'TRANSLATE_PAGE' }, {}, sendResponse);

    expect(result).toBe(true);
  });

  it('stops the running translation loop when turned off', async () => {
    const extractor = await import('@/content/textExtractor');
    const domInjector = await import('@/content/domInjector');
    const translator = await import('@/services/translator');
    const fakeElements = Array.from({ length: 12 }, (_, i) => ({
      element: document.createElement('p'),
      text: `text ${i}`,
    }));
    vi.mocked(extractor.extractTranslatableElements).mockReturnValueOnce(fakeElements);

    await loadContentScript();
    const listener = getRegisteredListener();
    listener({ type: 'TRANSLATE_PAGE' }, {}, vi.fn()); // on: first batch of 5 goes out
    await vi.waitFor(() => expect(translator.translate).toHaveBeenCalledTimes(5));

    vi.mocked(domInjector.hasTranslations).mockReturnValueOnce(true);
    listener({ type: 'TRANSLATE_PAGE' }, {}, vi.fn()); // off, while 7 elements are still queued
    await new Promise((resolve) => setTimeout(resolve, 500)); // longer than the batch delay

    expect(translator.translate).toHaveBeenCalledTimes(5);
  });

  it('returns false for unrelated messages so other listeners can handle them', async () => {
    await loadContentScript();
    const listener = getRegisteredListener();

    const sendResponse = vi.fn();
    const result = listener({ type: 'SOMETHING_ELSE' }, {}, sendResponse);

    expect(result).toBe(false);
    expect(sendResponse).not.toHaveBeenCalled();
  });

  it('calls sendResponse synchronously with TRANSLATION_STARTED and the element count', async () => {
    const extractor = await import('@/content/textExtractor');
    const fakeElements = Array.from({ length: 7 }, (_, i) => ({
      element: document.createElement('p'),
      text: `text ${i}`,
    }));
    vi.mocked(extractor.extractTranslatableElements).mockReturnValueOnce(fakeElements);

    await loadContentScript();
    const listener = getRegisteredListener();

    const sendResponse = vi.fn();
    listener({ type: 'TRANSLATE_PAGE' }, {}, sendResponse);

    expect(sendResponse).toHaveBeenCalledTimes(1);
    expect(sendResponse).toHaveBeenCalledWith({
      type: 'TRANSLATION_STARTED',
      total: 7,
    });
  });

  it('acks with total:0 and emits COMPLETE when translations already exist (toggle off)', async () => {
    const domInjector = await import('@/content/domInjector');
    vi.mocked(domInjector.hasTranslations).mockReturnValueOnce(true);

    await loadContentScript();
    const listener = getRegisteredListener();

    const sendResponse = vi.fn();
    const result = listener({ type: 'TRANSLATE_PAGE' }, {}, sendResponse);

    expect(result).toBe(true);
    expect(domInjector.removeAllTranslations).toHaveBeenCalledTimes(1);
    expect(sendResponse).toHaveBeenCalledWith({ type: 'TRANSLATION_STARTED', total: 0 });
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'TRANSLATION_COMPLETE', translatedCount: 0 }),
    );
  });

  it('second click turns video subtitles off even when no text was translated', async () => {
    // A page with only a video: nothing is injected, so hasTranslations()
    // stays false, but the subtitle observer is running.
    const extractor = await import('@/content/textExtractor');
    const domInjector = await import('@/content/domInjector');
    const video = await import('@/content/video');
    vi.mocked(extractor.extractTranslatableElements).mockReturnValue([]);

    await loadContentScript();
    const listener = getRegisteredListener();

    listener({ type: 'TRANSLATE_PAGE' }, {}, vi.fn());
    expect(video.isVideoSubtitlesActive()).toBe(true);

    const sendResponse = vi.fn();
    listener({ type: 'TRANSLATE_PAGE' }, {}, sendResponse);

    expect(video.isVideoSubtitlesActive()).toBe(false);
    expect(domInjector.removeAllTranslations).toHaveBeenCalledTimes(1);
    expect(sendResponse).toHaveBeenCalledWith({ type: 'TRANSLATION_STARTED', total: 0 });
  });

  it('emits TRANSLATION_FAILED (not a deceptive COMPLETE 0件) when every element fails', async () => {
    const extractor = await import('@/content/textExtractor');
    const fakeElements = Array.from({ length: 3 }, (_, i) => ({
      element: document.createElement('p'),
      text: `text ${i}`,
    }));
    vi.mocked(extractor.extractTranslatableElements).mockReturnValueOnce(fakeElements);

    // Simulate a totally broken provider (e.g. local-llm relay never reaching
    // the model). Provider errors are plain objects, not Error instances.
    const translator = await import('@/services/translator');
    vi.mocked(translator.translate).mockRejectedValue({
      code: 'LOCAL_LLM_ERROR',
      message: 'Could not establish connection. Receiving end does not exist.',
    });

    await loadContentScript();
    const listener = getRegisteredListener();
    listener({ type: 'TRANSLATE_PAGE' }, {}, vi.fn());

    await vi.waitFor(() => {
      expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'TRANSLATION_FAILED',
          error: 'LOCAL_LLM_ERROR: Could not establish connection. Receiving end does not exist.',
          phase: 'translate',
        }),
      );
    });

    // It must NOT report a success-looking COMPLETE when nothing translated.
    expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'TRANSLATION_COMPLETE' }),
    );
  });

  it('starts translating again on the first click after every element failed', async () => {
    // e.g. no API key yet: the user fixes the setting and presses the button
    // again. That press must retry, not count as the "off" click.
    const extractor = await import('@/content/textExtractor');
    const translator = await import('@/services/translator');
    const fakeElements = Array.from({ length: 3 }, (_, i) => ({
      element: document.createElement('p'),
      text: `text ${i}`,
    }));
    vi.mocked(extractor.extractTranslatableElements).mockReturnValue(fakeElements);
    vi.mocked(translator.translate).mockRejectedValue({ code: 'OPENROUTER_NO_KEY', message: 'no key' });

    await loadContentScript();
    const listener = getRegisteredListener();
    listener({ type: 'TRANSLATE_PAGE' }, {}, vi.fn());
    await vi.waitFor(() => {
      expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'TRANSLATION_FAILED' }),
      );
    });

    const sendResponse = vi.fn();
    listener({ type: 'TRANSLATE_PAGE' }, {}, sendResponse);

    expect(sendResponse).toHaveBeenCalledWith({ type: 'TRANSLATION_STARTED', total: 3 });
  });

  it('a run that was turned off and replaced cannot fail the newer run', async () => {
    const extractor = await import('@/content/textExtractor');
    const translator = await import('@/services/translator');
    const video = await import('@/content/video');
    const fakeElements = Array.from({ length: 3 }, (_, i) => ({
      element: document.createElement('p'),
      text: `text ${i}`,
    }));
    vi.mocked(extractor.extractTranslatableElements).mockReturnValue(fakeElements);
    const rejectRequest: ((reason: unknown) => void)[] = [];
    vi.mocked(translator.translate).mockImplementation(
      () => new Promise((_, reject) => rejectRequest.push(reject)),
    );

    await loadContentScript();
    const listener = getRegisteredListener();
    listener({ type: 'TRANSLATE_PAGE' }, {}, vi.fn()); // on: 3 requests go out and hang
    await vi.waitFor(() => expect(translator.translate).toHaveBeenCalledTimes(3));
    listener({ type: 'TRANSLATE_PAGE' }, {}, vi.fn()); // off
    listener({ type: 'TRANSLATE_PAGE' }, {}, vi.fn()); // on again: a new run

    rejectRequest.slice(0, 3).forEach((reject) => reject({ code: 'TIMEOUT', message: 'late' }));
    await new Promise((resolve) => setTimeout(resolve, 50)); // let the first run finish

    expect(video.isVideoSubtitlesActive()).toBe(true);
    expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'TRANSLATION_FAILED' }),
    );
  });

  it('sends TRANSLATION_START_FAILED if element extraction throws', async () => {
    const extractor = await import('@/content/textExtractor');
    vi.mocked(extractor.extractTranslatableElements).mockImplementationOnce(() => {
      throw new Error('extractor boom');
    });

    await loadContentScript();
    const listener = getRegisteredListener();

    const sendResponse = vi.fn();
    const result = listener({ type: 'TRANSLATE_PAGE' }, {}, sendResponse);

    expect(result).toBe(true);
    expect(sendResponse).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'TRANSLATION_START_FAILED' }),
    );
  });
});
