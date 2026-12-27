/**
 * Finds subtitle cues for a <video> element.
 *
 * 1. Native text tracks (<track>, or HLS subtitles exposed by Safari).
 * 2. HLS master playlists the page has loaded (seen via Resource Timing),
 *    matched to the video by duration. This covers players that render
 *    captions in their own DOM and never populate video.textTracks.
 */

import { parseVtt, cleanCueText, type Cue } from './vtt';
import { parseSubtitleRenditions, parseMediaPlaylist, pickRendition } from './hls';

const DURATION_TOLERANCE_S = 2;
const MAX_PLAYLIST_CANDIDATES = 8;

const seenPlaylists = new Set<string>();
let observing = false;

function rememberIfPlaylist(url: string): void {
  if (/\.m3u8(\?|$)/.test(url)) seenPlaylists.add(url);
}

/** Start recording .m3u8 requests. Safe to call repeatedly. */
export function observePlaylists(): void {
  if (observing) return;
  observing = true;
  try {
    performance.getEntriesByType('resource').forEach((e) => rememberIfPlaylist(e.name));
    const observer = new PerformanceObserver((list) => {
      list.getEntries().forEach((e) => rememberIfPlaylist(e.name));
    });
    observer.observe({ type: 'resource', buffered: true });
  } catch (error) {
    console.warn('[SaferTranslate] Resource timing unavailable:', error);
  }
}

export function cuesFromTextTracks(video: HTMLVideoElement): Cue[] {
  const tracks = Array.from(video.textTracks ?? []).filter(
    (t) => t.kind === 'subtitles' || t.kind === 'captions',
  );
  const track = tracks.find((t) => t.language.toLowerCase().startsWith('en')) ?? tracks[0];
  if (!track) return [];

  // Cues only load once the track is not "disabled"; "hidden" loads them
  // without the browser drawing its own (untranslated) captions.
  if (track.mode === 'disabled') track.mode = 'hidden';

  return Array.from(track.cues ?? [])
    .map((cue) => ({
      start: cue.startTime,
      end: cue.endTime,
      text: cleanCueText((cue as VTTCue).text ?? ''),
    }))
    .filter((cue) => cue.text.length > 0);
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.text();
}

async function cuesFromMaster(masterUrl: string, videoDuration: number): Promise<Cue[]> {
  const master = await fetchText(masterUrl);
  const rendition = pickRendition(parseSubtitleRenditions(master, masterUrl));
  if (!rendition) return [];

  const playlist = parseMediaPlaylist(await fetchText(rendition.url), rendition.url);
  const durationKnown = Number.isFinite(videoDuration) && videoDuration > 0;
  if (durationKnown && Math.abs(playlist.duration - videoDuration) > DURATION_TOLERANCE_S) {
    return []; // subtitles of a different video on the same page
  }

  const segments = await Promise.all(playlist.segmentUrls.map(fetchText));
  return segments.flatMap(parseVtt).sort((a, b) => a.start - b.start);
}

export async function cuesFromHls(video: HTMLVideoElement): Promise<Cue[]> {
  const candidates = Array.from(seenPlaylists).reverse().slice(0, MAX_PLAYLIST_CANDIDATES);
  for (const url of candidates) {
    try {
      const cues = await cuesFromMaster(url, video.duration);
      if (cues.length > 0) return cues;
    } catch (error) {
      console.warn('[SaferTranslate] Subtitle playlist failed:', url, error);
    }
  }
  return [];
}

export async function findCues(video: HTMLVideoElement): Promise<Cue[]> {
  const native = cuesFromTextTracks(video);
  if (native.length > 0) return native;
  return cuesFromHls(video);
}

/** Test helper. */
export function resetPlaylistsForTest(urls: string[] = []): void {
  seenPlaylists.clear();
  urls.forEach((u) => seenPlaylists.add(u));
}
