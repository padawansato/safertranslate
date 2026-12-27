import { describe, it, expect } from 'vitest';
import { parseSubtitleRenditions, parseMediaPlaylist, pickRendition } from '@/content/video/hls';

const MASTER = `#EXTM3U
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-128000",URI="/v/pl/mp4a/128000/a.m3u8"
#EXT-X-MEDIA:NAME="Deutsch",TYPE=SUBTITLES,GROUP-ID="subs",LANGUAGE="de",URI="/subtitles/de/s.m3u8"
#EXT-X-MEDIA:NAME="English",TYPE=SUBTITLES,GROUP-ID="subs",FORCED=NO,LANGUAGE="en",URI="/subtitles/en/s.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=256000,RESOLUTION=480x270,SUBTITLES="subs"
/v/pl/avc1/480x270/v.m3u8
`;

describe('hls', () => {
  const base = 'https://video.example.com/v/pl/master.m3u8?tag=1';

  it('extracts only subtitle renditions with absolute URLs', () => {
    const renditions = parseSubtitleRenditions(MASTER, base);
    expect(renditions.map((r) => r.language)).toEqual(['de', 'en']);
    expect(renditions[1]?.url).toBe('https://video.example.com/subtitles/en/s.m3u8');
  });

  it('prefers English, falls back to the first rendition', () => {
    const renditions = parseSubtitleRenditions(MASTER, base);
    expect(pickRendition(renditions)?.language).toBe('en');
    expect(pickRendition(renditions, 'fr')?.language).toBe('de');
    expect(pickRendition([])).toBeUndefined();
  });

  it('reads segment URLs and total duration from a media playlist', () => {
    const playlist = parseMediaPlaylist(
      '#EXTM3U\n#EXT-X-TARGETDURATION:30\n#EXTINF:30.000,\n0.vtt\n#EXTINF:12.5,\n1.vtt\n#EXT-X-ENDLIST\n',
      'https://video.example.com/subtitles/en/s.m3u8',
    );
    expect(playlist.duration).toBeCloseTo(42.5);
    expect(playlist.segmentUrls).toEqual([
      'https://video.example.com/subtitles/en/0.vtt',
      'https://video.example.com/subtitles/en/1.vtt',
    ]);
  });
});
