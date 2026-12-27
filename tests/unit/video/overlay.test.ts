import { describe, it, expect, afterEach, vi } from 'vitest';
import { SubtitleOverlay, type SubtitleTranslator } from '@/content/video/overlay';

const CUES = [
  { start: 0, end: 2, text: 'Hello' },
  { start: 2, end: 4, text: 'World' },
  { start: 100, end: 102, text: 'Far away' },
];

/** One call per cue, a rejected call counting as a failed cue (per-request providers). */
function perCue(translateText: (text: string) => Promise<string>): SubtitleTranslator {
  return {
    batchSize: 1,
    translate: (texts) => Promise.all(texts.map((t) => translateText(t).catch(() => null))),
  };
}

function setup(translateText = vi.fn(async (t: string) => `ja:${t}`), translator?: SubtitleTranslator) {
  const video = document.createElement('video');
  document.body.appendChild(video);
  video.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 320, bottom: 180, width: 320, height: 180 }) as DOMRect;
  const overlay = new SubtitleOverlay(video, CUES, translator ?? perCue(translateText));
  const box = document.querySelector<HTMLElement>('.safertranslate-subtitle');
  return { video, overlay, box, translateText };
}

describe('SubtitleOverlay', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('shows the original first, then the translation', async () => {
    const { overlay, box } = setup();
    expect(box?.hidden).toBe(false);
    expect(box?.textContent).toBe('Hello');
    await overlay.whenIdle();
    expect(box?.textContent).toBe('ja:Hello');
  });

  it('only translates cues inside the lookahead window', async () => {
    const { overlay, translateText } = setup();
    await overlay.whenIdle();
    expect(translateText.mock.calls.map((c) => c[0])).toEqual(['Hello', 'World']);
  });

  it('follows playback and hides between cues', async () => {
    const { video, overlay, box } = setup();
    await overlay.whenIdle();
    video.currentTime = 3;
    video.dispatchEvent(new Event('timeupdate'));
    expect(box?.textContent).toBe('ja:World');
    video.currentTime = 50;
    video.dispatchEvent(new Event('timeupdate'));
    expect(box?.hidden).toBe(true);
  });

  it('keeps showing the original when translation fails', async () => {
    const { overlay, box } = setup(vi.fn(async (_t: string): Promise<string> => Promise.reject(new Error('rate limit'))));
    await overlay.whenIdle();
    expect(box?.textContent).toBe('Hello');
  });

  it('sends no queued cue to the translator after destroy', async () => {
    const { overlay, translateText } = setup();
    overlay.destroy(); // "off" clicked before the queue started draining
    await overlay.whenIdle();
    expect(translateText).not.toHaveBeenCalled();
  });

  it('stops translating the rest of the queue when destroyed mid-way', async () => {
    const holder: { overlay?: SubtitleOverlay } = {};
    const translateText = vi.fn(async (t: string) => {
      holder.overlay?.destroy(); // destroyed while the first cue is in flight
      return `ja:${t}`;
    });
    holder.overlay = setup(translateText).overlay;
    await holder.overlay.whenIdle();
    expect(translateText.mock.calls.map((c) => c[0])).toEqual(['Hello']);
  });

  it('sends the upcoming cues in one call when the provider batches', async () => {
    const translate = vi.fn(async (texts: string[]) => texts.map((t) => `ja:${t}`));
    const { overlay, box } = setup(undefined, { batchSize: 20, translate });
    await overlay.whenIdle();
    expect(translate.mock.calls).toEqual([[['Hello', 'World']]]);
    expect(box?.textContent).toBe('ja:Hello');
  });

  it('keeps the original for cues a batch could not translate', async () => {
    const translate = vi.fn(async (): Promise<(string | null)[]> => [null, 'ja:World']);
    const { video, overlay, box } = setup(undefined, { batchSize: 20, translate });
    await overlay.whenIdle();
    expect(box?.textContent).toBe('Hello');
    video.currentTime = 3;
    video.dispatchEvent(new Event('timeupdate'));
    expect(box?.textContent).toBe('ja:World');
    expect(translate).toHaveBeenCalledTimes(1); // failed cues are not retried
  });

  it('removes its element on destroy', () => {
    const { overlay } = setup();
    overlay.destroy();
    expect(document.querySelector('.safertranslate-subtitle')).toBeNull();
  });
});
