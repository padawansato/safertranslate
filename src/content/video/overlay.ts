/**
 * Translated-subtitle overlay for a single <video>.
 *
 * The overlay is position:fixed and re-anchored to the video's bounding box,
 * so it works without touching the host page's player DOM.
 */

import { translateEach } from '@/services/translator';
import { findActiveCue, type Cue } from './vtt';

const LOOKAHEAD_S = 20;
const OVERLAY_CLASS = 'safertranslate-subtitle';

/**
 * How the overlay gets translations. `translate` returns one entry per input
 * text, null where that text could not be translated. `batchSize` is how many
 * cues go into one call: 1 for per-request providers (results appear one by
 * one), more for providers that translate a list in a single round trip.
 */
export interface SubtitleTranslator {
  batchSize: number;
  translate(texts: string[]): Promise<(string | null)[]>;
}

const defaultTranslator: SubtitleTranslator = { batchSize: 1, translate: translateEach };

export class SubtitleOverlay {
  private readonly box: HTMLDivElement;
  private readonly cache = new Map<string, string>();
  private readonly pending = new Set<string>();
  /** Cues that failed once are not retried — avoids hammering a rate-limited provider. */
  private readonly failed = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  /** Set by destroy(); queued translations must not run (or send text out) after it. */
  private destroyed = false;
  private readonly onTick = (): void => this.render();

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly cues: readonly Cue[],
    private readonly translator: SubtitleTranslator = defaultTranslator,
  ) {
    this.box = document.createElement('div');
    this.box.className = OVERLAY_CLASS;
    this.box.hidden = true;
    document.body.appendChild(this.box);

    video.addEventListener('timeupdate', this.onTick);
    video.addEventListener('seeked', this.onTick);
    window.addEventListener('scroll', this.onTick, { passive: true });
    window.addEventListener('resize', this.onTick);
    this.render();
  }

  destroy(): void {
    this.destroyed = true;
    this.video.removeEventListener('timeupdate', this.onTick);
    this.video.removeEventListener('seeked', this.onTick);
    window.removeEventListener('scroll', this.onTick);
    window.removeEventListener('resize', this.onTick);
    this.box.remove();
  }

  private render(): void {
    if (this.destroyed) return;
    const time = this.video.currentTime;
    this.prefetch(time);

    const cue = findActiveCue(this.cues, time);
    const translated = cue ? this.cache.get(cue.text) : undefined;
    if (!cue || !this.video.isConnected) {
      this.box.hidden = true;
      return;
    }

    // Show the original while the translation is still in flight.
    this.box.textContent = translated ?? cue.text;
    this.box.classList.toggle(`${OVERLAY_CLASS}--pending`, translated === undefined);
    this.position();
    this.box.hidden = false;
  }

  private position(): void {
    const rect = this.video.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      this.box.hidden = true;
      return;
    }
    this.box.style.left = `${rect.left + rect.width * 0.05}px`;
    this.box.style.width = `${rect.width * 0.9}px`;
    this.box.style.bottom = `${window.innerHeight - rect.bottom + rect.height * 0.12}px`;
  }

  /** Queue translation of the cues coming up, `batchSize` at a time. */
  private prefetch(time: number): void {
    const wanted: string[] = [];
    for (const cue of this.cues) {
      if (cue.end < time) continue;
      if (cue.start > time + LOOKAHEAD_S) break;
      if (this.cache.has(cue.text) || this.pending.has(cue.text) || this.failed.has(cue.text)) continue;
      this.pending.add(cue.text);
      wanted.push(cue.text);
    }

    const size = Math.max(1, this.translator.batchSize);
    for (let i = 0; i < wanted.length; i += size) {
      const batch = wanted.slice(i, i + size);
      this.queue = this.queue.then(() => this.translateBatch(batch));
    }
  }

  private async translateBatch(batch: string[]): Promise<void> {
    if (this.destroyed) return;
    try {
      const results = await this.translator.translate(batch);
      batch.forEach((text, i) => {
        const result = results[i];
        if (result) this.cache.set(text, result);
        else this.failed.add(text);
      });
    } catch (error) {
      batch.forEach((text) => this.failed.add(text));
      console.warn('[SaferTranslate] Subtitle translation failed:', error);
    } finally {
      batch.forEach((text) => this.pending.delete(text));
      this.render();
    }
  }

  /** Resolves when all queued translations have settled (tests). */
  whenIdle(): Promise<void> {
    return this.queue;
  }
}
