/**
 * Minimal HLS playlist reader for subtitle discovery.
 *
 * A master playlist advertises subtitle renditions as
 *   #EXT-X-MEDIA:TYPE=SUBTITLES,LANGUAGE="en",URI="subs/en.m3u8"
 * and each rendition is a media playlist whose segments are WebVTT files.
 */

export interface SubtitleRendition {
  language: string;
  name: string;
  url: string;
}

export interface MediaPlaylist {
  segmentUrls: string[];
  /** Sum of #EXTINF durations, in seconds. */
  duration: number;
}

function parseAttributes(line: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const body = line.slice(line.indexOf(':') + 1);
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(body)) !== null) {
    const key = match[1];
    const value = match[2];
    if (key === undefined || value === undefined) continue;
    attributes[key] = value.replace(/^"|"$/g, '');
  }
  return attributes;
}

export function parseSubtitleRenditions(master: string, baseUrl: string): SubtitleRendition[] {
  const renditions: SubtitleRendition[] = [];
  for (const line of master.split(/\r?\n/)) {
    if (!line.startsWith('#EXT-X-MEDIA:')) continue;
    const attrs = parseAttributes(line);
    if (attrs['TYPE'] !== 'SUBTITLES' || !attrs['URI']) continue;
    renditions.push({
      language: (attrs['LANGUAGE'] ?? '').toLowerCase(),
      name: attrs['NAME'] ?? '',
      url: new URL(attrs['URI'], baseUrl).href,
    });
  }
  return renditions;
}

export function parseMediaPlaylist(playlist: string, baseUrl: string): MediaPlaylist {
  const segmentUrls: string[] = [];
  let duration = 0;
  for (const rawLine of playlist.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      duration += parseFloat(line.slice('#EXTINF:'.length)) || 0;
      continue;
    }
    if (line.startsWith('#')) continue;
    segmentUrls.push(new URL(line, baseUrl).href);
  }
  return { segmentUrls, duration };
}

/** Prefer the source language (English first), fall back to the first one. */
export function pickRendition(
  renditions: readonly SubtitleRendition[],
  preferred = 'en',
): SubtitleRendition | undefined {
  return (
    renditions.find((r) => r.language === preferred) ??
    renditions.find((r) => r.language.startsWith(`${preferred}-`)) ??
    renditions[0]
  );
}
