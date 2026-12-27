/**
 * Video subtitle translation — toggled together with page translation.
 *
 * Attaches a translated-subtitle overlay to every <video> that has subtitle
 * data, including videos the page adds later (timelines, SPA navigation).
 */

import { findCues, observePlaylists } from './cueSource';
import { SubtitleOverlay } from './overlay';
import { batchSizeHint, translateEach } from '@/services/translator';
import { sessionMayTranslate, type TranslationSession } from '../pageTriggerGuard';

/** translateEach, minus paid calls in a session the page started (pageTriggerGuard.ts). */
async function guardedTranslate(texts: string[]): Promise<(string | null)[]> {
  const allowed = session ? await sessionMayTranslate(session) : true;
  return allowed ? translateEach(texts) : texts.map(() => null);
}

const overlays = new Map<HTMLVideoElement, SubtitleOverlay>();
const attaching = new WeakSet<HTMLVideoElement>();
let domObserver: MutationObserver | undefined;
/** The session subtitles are running for; undefined when started without one. */
let session: TranslationSession | undefined;

async function attach(video: HTMLVideoElement): Promise<void> {
  if (overlays.has(video) || attaching.has(video)) return;
  attaching.add(video);
  try {
    const cues = await findCues(video);
    if (cues.length === 0) return;
    const batchSize = await batchSizeHint();
    if (!domObserver) return; // stopped meanwhile
    overlays.set(video, new SubtitleOverlay(video, cues, { batchSize, translate: guardedTranslate }));
    console.log(`[SaferTranslate] Subtitles attached (${cues.length} cues)`);
  } catch (error) {
    console.warn('[SaferTranslate] Failed to attach subtitles:', error);
  } finally {
    attaching.delete(video);
  }
}

function scan(): void {
  for (const [video, overlay] of overlays) {
    if (!video.isConnected) {
      overlay.destroy();
      overlays.delete(video);
    }
  }
  document.querySelectorAll('video').forEach((video) => {
    // Cues and duration are only known once metadata has loaded.
    if (video.readyState >= 1) {
      void attach(video);
    } else {
      video.addEventListener('loadedmetadata', () => void attach(video), { once: true });
    }
    video.addEventListener('playing', () => void attach(video), { once: true });
  });
}

export function isVideoSubtitlesActive(): boolean {
  return domObserver !== undefined;
}

export function startVideoSubtitles(forSession?: TranslationSession): void {
  if (domObserver) return;
  session = forSession;
  observePlaylists();
  domObserver = new MutationObserver(() => scan());
  domObserver.observe(document.documentElement, { childList: true, subtree: true });
  scan();
}

export function stopVideoSubtitles(): void {
  domObserver?.disconnect();
  domObserver = undefined;
  session = undefined;
  overlays.forEach((overlay) => overlay.destroy());
  overlays.clear();
}
