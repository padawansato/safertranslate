/**
 * Regression test for how X (x.com) delivers captions, as observed on a real
 * iPhone (iOS 27.2.1 Safari) on 2026-12-27:
 *
 * - video.textTracks is empty and video.src is "" (X uses its own player).
 * - The master .m3u8 appears in Resource Timing and advertises auto-generated
 *   captions as an HLS SUBTITLES rendition (URI before LANGUAGE).
 * - The rendition is a single WebVTT file whose cues are wrapped in X's own
 *   <X-word-ms ...> tag, and cues may overlap in time.
 *
 * Playlist structure is copied from the observation; IDs are shortened and
 * the cue text is replaced with placeholder sentences.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cuesFromHls, findCues, resetPlaylistsForTest } from '@/content/video/cueSource';

const MASTER_URL = 'https://video.twimg.com/amplify_video/111/pl/MASTER.m3u8?tag=29&v=936';
const SUBS_URL = 'https://video.twimg.com/amplify_video/111/pl/s0/SUBS.m3u8';
const VTT_URL = 'https://video.twimg.com/subtitles/amplify_video/111/0/CUES.vtt';

const MASTER = `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="en (auto-generated)",DEFAULT=NO,FORCED=NO,URI="/amplify_video/111/pl/s0/SUBS.m3u8",LANGUAGE="en",AUTOSELECT=YES,CHARACTERISTICS="twitter.show-text-when-muted,twitter.auto-generated"
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-32000",AUTOSELECT=YES,URI="/amplify_video/111/pl/mp4a/32000/AUDIO.m3u8"

#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=98468,BANDWIDTH=142817,RESOLUTION=408x270,CODECS="mp4a.40.2,avc1.4d4015",SUBTITLES="subs",AUDIO="audio-32000"
/amplify_video/111/pl/avc1/408x270/VIDEO.m3u8
`;

const SUBS = `#EXTM3U
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:84
#EXT-X-MEDIA-SEQUENCE:0
#EXTINF:83.733,
/subtitles/amplify_video/111/0/CUES.vtt
#EXT-X-ENDLIST
`;

const VTT = `WEBVTT

00:00:06.681 --> 00:00:12.042
<X-word-ms ms=519,179,4561 index=1 character_ranges=0-5,6-10,11-15>Hello there, team</X-word-ms>

00:00:49.027 --> 00:00:50.027
<X-word-ms ms=1000 index=2 character_ranges=0-2>Yes</X-word-ms>

00:00:49.647 --> 00:00:50.647
<X-word-ms ms=39,19,199 index=3 character_ranges=0-1,2-4,5-9>Is it ready?</X-word-ms>
`;

const FILES: Record<string, string> = {
  [MASTER_URL]: MASTER,
  [SUBS_URL]: SUBS,
  [VTT_URL]: VTT,
};

/** A <video> as X leaves it on iPhone: no native tracks, own player. */
function xVideo(duration: number): HTMLVideoElement {
  return { duration, textTracks: [] } as unknown as HTMLVideoElement;
}

function stubFetch(): string[] {
  const requested: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      requested.push(url);
      return {
        ok: url in FILES,
        status: url in FILES ? 200 : 404,
        text: async () => FILES[url] ?? '',
      };
    }),
  );
  return requested;
}

describe('X caption delivery (observed on iPhone Safari)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetPlaylistsForTest();
  });

  it('falls back from empty textTracks to the HLS subtitle rendition', async () => {
    const requested = stubFetch();
    resetPlaylistsForTest([MASTER_URL]);

    const cues = await findCues(xVideo(83.7));

    expect(requested).toEqual([MASTER_URL, SUBS_URL, VTT_URL]);
    expect(cues).toEqual([
      { start: 6.681, end: 12.042, text: 'Hello there, team' },
      { start: 49.027, end: 50.027, text: 'Yes' },
      { start: 49.647, end: 50.647, text: 'Is it ready?' },
    ]);
  });

  it('strips the X-word-ms wrapper completely', async () => {
    stubFetch();
    resetPlaylistsForTest([MASTER_URL]);
    const cues = await cuesFromHls(xVideo(83.7));
    expect(cues.some((cue) => /[<>]|X-word-ms/.test(cue.text))).toBe(false);
  });

  it('still finds cues before playback, when duration is NaN', async () => {
    stubFetch();
    resetPlaylistsForTest([MASTER_URL]);
    expect(await cuesFromHls(xVideo(Number.NaN))).toHaveLength(3);
  });

  it('ignores the audio and video playlists X also loads', async () => {
    stubFetch();
    resetPlaylistsForTest([
      MASTER_URL,
      'https://video.twimg.com/amplify_video/111/pl/mp4a/32000/AUDIO.m3u8',
      'https://video.twimg.com/amplify_video/111/pl/avc1/408x270/VIDEO.m3u8',
    ]);
    expect(await cuesFromHls(xVideo(83.7))).toHaveLength(3);
  });
});
